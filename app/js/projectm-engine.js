import {renderProfile} from "./gpu-profile.js";

// Shared by the control-thread compatibility renderer, worker and benchmark.
let script;
export async function runtime() {
  if(globalThis.KoelProjectM||globalThis.window?.KoelProjectM)return;
  // Classic worker: the pinned Emscripten wrapper discovers importScripts.
  if(typeof importScripts==="function") {
    importScripts("/projectm/koel_projectm.js");
    return;
  }
  return script??=new Promise((resolve,reject)=>{
    const tag=document.createElement("script");
    tag.src="/projectm/koel_projectm.js";
    tag.onload=resolve;
    tag.onerror=()=>{script=null;tag.remove();reject(Error("Could not load projectM"));};
    document.head.append(tag);
  });
}

export async function openEngine(canvas,width,height,{active=()=>true}={}) {
  await runtime();
  if(!active())throw Error("Renderer closed");
  const mod=await (globalThis.KoelProjectM||globalThis.window?.KoelProjectM)({canvas,locateFile:name=>"/projectm/"+name});
  if(!active())throw Error("Renderer closed");
  let ptr=0, profile;
  try {
    const init=mod.cwrap("koel_projectm_init","number",["string","number","number"]);
    if(init("#"+canvas.id,width,height)!==0)throw Error("projectM requires WebGL 2");
    ptr=mod._malloc(512*4);
    if(!ptr)throw Error("projectM PCM allocation failed");
    const load=mod.cwrap("koel_projectm_load_preset",null,["string"]);
    // Module.ctx is Emscripten's existing context, not a new context.
    profile=renderProfile(mod.ctx);
    let gpu=null;
    try {
      const gl=mod.ctx, info=gl.getExtension("WEBGL_debug_renderer_info");
      gpu=gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
    } catch {}
    const heap=()=>Math.round(mod.HEAPF32.buffer.byteLength/1048576);
    return {
      heap,gpu,
      load(text) {const start=performance.now();load(text);profile.reset(Math.round((performance.now()-start)*100)/100);},
      resize(w,h) {canvas.width=w;canvas.height=h;mod._koel_projectm_resize(w,h);profile.reset();},
      frame(wave,gain,reset=false) {
        if(reset)profile.resume();
        const pcm=mod.HEAPF32, offset=ptr>>>2;
        for(let i=0;i<512;i++)pcm[offset+i]=Math.max(-1,Math.min(1,(wave[i]-128)*gain/128));
        return profile.draw(()=>{
          mod._koel_projectm_add_pcm(ptr,512);
          mod._koel_projectm_render();
        },heap());
      },
      dispose(faulted=false) {
        // On a lost context, don't send any more GL calls.
        if(faulted)return;
        try{profile.dispose();}finally{try{mod._free(ptr);}finally{mod._koel_projectm_destroy();}}
      },
    };
  } catch(error) {
    if(ptr)mod._free(ptr);
    try{mod._koel_projectm_destroy();}catch{}
    throw error;
  }
}
