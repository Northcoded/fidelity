import {mainRenderer,workerRenderer,workerCapable} from "./projectm-transport.js";
import {pacer} from "./listening.js";

const token=new URLSearchParams(location.search).get("token"), status=document.getElementById("status");
let renderer;
async function finish(result) {
  document.getElementById("report").textContent=JSON.stringify(result,null,2);
  status.textContent=result.error?"Benchmark failed":"Benchmark complete";
  if(token){
    const response=await fetch("/api/projectm/bench",{method:"POST",body:JSON.stringify({token,result}),signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw Error("Benchmark report was rejected");
  }
}
async function run() {
  const response=await fetch("/api/projectm/bench?token="+encodeURIComponent(token||""));
  if(!response.ok)throw Error("Launch using fidelity projectm-bench");
  const config=await response.json(), {engine,height,width,seconds,fps,text}=config;
  const canvas=document.getElementById("projectm-screen");
  canvas.width=width;canvas.height=height;
  if(engine==="worker"&&!workerCapable(canvas))throw Error("OffscreenCanvas unavailable");
  let error=null;
  renderer=engine==="worker"?workerRenderer(canvas,{onFault:e=>{error=e;}}):mainRenderer(canvas);
  await renderer.init();
  status.textContent=engine+" · warming up";
  const loadStart=performance.now();
  await renderer.load(text);
  const wave=new Uint8Array(512).fill(128);
  let count=0, latest=null, first=null, reset=false, measuring=false;
  const gate=pacer();
  const warm=performance.now()+2000;
  let start=warm;
  await new Promise((resolve,reject)=>{
    function tick(now){
      if(error)return reject(error);
      if(now>=warm&&!measuring){
        measuring=true;start=now;reset=true;count=0;latest=null;status.textContent=engine+" · measuring";
      }
      if(measuring&&now-start>=seconds*1000)return resolve();
      if(gate(now,fps)){
        const isMeasured=measuring;
        try{
          if(renderer.frame(wave,1,report=>{
            if(first===null)first=performance.now()-loadStart;
            if(isMeasured){count++;if(report)latest=report;}
          },reset))reset=false;
        }catch(e){return reject(e);}
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
  await renderer.drain();
  const elapsed=(performance.now()-start)/1000;
  if(!latest||!count)throw Error("No benchmark frames");
  await finish({...latest,engine,library:"4.1.8 (WASM)",gpu:renderer.gpu(),width,height,target_fps:fps,
    frames:count,seconds:elapsed,fps:count/elapsed,first_frame_ms:first});
}
run().catch(async e=>{try{await finish({error:String(e.message||e)});}catch{status.textContent=String(e);}})
  .finally(()=>renderer?.dispose());
