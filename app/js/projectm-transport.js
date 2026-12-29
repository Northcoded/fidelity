import {openEngine} from "./projectm-engine.js";
export const workerCapable=canvas=>typeof Worker==="function"&&typeof canvas.transferControlToOffscreen==="function";

// One command in flight per renderer, one frame at a time. No PCM backlog
// builds up during shader compilation, a slow frame, or a hung GPU.
export function workerRenderer(canvas,{onFault=()=>{},WorkerClass=globalThis.Worker}={}) {
  const worker=new WorkerClass("/js/projectm-worker.js"), pending=new Map();
  let id=0, closed=false, faulted=false, flight=null, heap=0, gpu=null;
  function settle(error) {
    for(const p of pending.values()){clearTimeout(p.timer);p.reject(error);}
    pending.clear();
  }
  function fail(error) {
    if(closed||faulted)return;
    faulted=true;settle(error);onFault(error);
  }
  worker.onmessage=({data:m})=>{
    if(closed)return;
    if(m.fault){fail(Error(m.fault));return;}
    const p=pending.get(m.id);
    if(!p)return;
    pending.delete(m.id);clearTimeout(p.timer);
    if(m.error)p.reject(Error(m.error));else p.resolve(m.result);
  };
  worker.onerror=e=>{e.preventDefault?.();fail(Error(e.message||"Render worker failed"));};
  worker.onmessageerror=()=>fail(Error("Render worker message failed"));
  function rpc(op,body={},transfer=[],timeout=6000) {
    if(closed||faulted)return Promise.reject(Error("Render worker closed"));
    return new Promise((resolve,reject)=>{
      const key=++id;
      const timer=setTimeout(()=>{pending.delete(key);reject(Error("projectM "+op+" timed out"));},timeout);
      pending.set(key,{resolve,reject,timer});
      try {worker.postMessage({id:key,op,...body},transfer);}
      catch(error){clearTimeout(timer);pending.delete(key);reject(error);}
    });
  }
  return {
    mode:"worker",
    async init() {
      const width=canvas.width,height=canvas.height, surface=canvas.transferControlToOffscreen();
      const r=await rpc("init",{canvas:surface,width,height},[surface],20000);heap=r.heap_mb;gpu=r.gpu;
    },
    heap:()=>heap,gpu:()=>gpu,
    async load(text){const r=await rpc("load",{text},[],15000);heap=r.heap_mb;},
    resize(width,height){return rpc("resize",{width,height});},
    frame(wave,gain,complete,reset=false) {
      if(closed||faulted||flight)return false;
      // The listener owns its original waveform buffer; copy only 512 bytes.
      const copy=Uint8Array.from(wave);
      flight=rpc("frame",{wave:copy.buffer,gain,reset},[copy.buffer]).then(result=>{
        if(!closed){if(result)heap=result.heap_mb;complete(result);}
      }).catch(error=>{if(!closed)fail(error);}).finally(()=>{flight=null;});
      return true;
    },
    async drain(){if(flight)await flight;if(faulted)throw Error("Render worker failed");},
    dispose(fault=false) {
      if(closed)return;
      closed=true;settle(Error("Render worker closed"));
      // Normal disposal can free GL resources. Give the worker a bounded period
      // to do so; a hung/lost context must not delay UI scene changes.
      if(!fault&&!faulted) {try{worker.postMessage({op:"dispose"});}catch{}setTimeout(()=>worker.terminate(),250);}
      else worker.terminate();
    },
  };
}

export function mainRenderer(canvas) {
  let engine,closed=false;
  return {
    mode:"main",
    async init(){engine=await openEngine(canvas,canvas.width,canvas.height,{active:()=>!closed});if(closed)engine.dispose();},
    heap:()=>engine?.heap()||0,gpu:()=>engine?.gpu??null,
    async load(text){engine.load(text);},
    async resize(w,h){engine.resize(w,h);},
    frame(wave,gain,complete,reset=false){complete(engine.frame(wave,gain,reset));return true;},
    async drain(){},
    dispose(fault=false){closed=true;engine?.dispose(fault);engine=null;},
  };
}
