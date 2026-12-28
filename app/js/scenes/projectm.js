import {presetIndex, slowPreset} from "../benchmark.js";

// Original, shader-free MilkDrop presets for the Pi. Keep the same WASM instance
// across preset changes, album reveals and adaptive resolution changes.
function milk(mode, zoom, rotation, warp, rgb) {
  return `[preset00]
fRating=3
fGammaAdj=1.6
fDecay=0.965
nWaveMode=${mode}
bAdditiveWaves=1
bWaveThick=1
fWaveAlpha=1
fWaveScale=1.1
fWaveSmoothing=0.6
zoom=${zoom}
rot=${rotation}
warp=${warp}
wave_r=${rgb[0]}
wave_g=${rgb[1]}
wave_b=${rgb[2]}
wave_x=0.5
wave_y=0.5
per_frame_1=zoom=${zoom}+0.008*sin(time*1.7)+0.003*bass;
per_frame_2=rot=${rotation}*cos(time*0.45);
`;
}

const defaults = [
  ["Solar Rings", milk(0,1.018,.012,.18,[1,.55,.18])],
  ["Tidal Fold", milk(4,1.01,.035,.62,[.14,.78,1])],
  ["Violet Rail", milk(7,.986,.018,.25,[.78,.28,1])],
  ["Sea Glass", milk(5,1.03,.045,.45,[.21,1,.63])],
];

let script;
function runtime() {
  if (window.KoelProjectM) return Promise.resolve();
  return script ??= new Promise((resolve,reject)=>{
    const tag=document.createElement("script");
    tag.src="/projectm/koel_projectm.js";
    tag.onload=resolve;
    tag.onerror=()=>{ script=null; tag.remove(); reject(Error("Could not load projectM")); };
    document.head.append(tag);
  });
}

export function settings(saved) {
  const rotation=["Hold",15,30,60,120], gains=[.5,1,1.5,2];
  const read=(key,list)=>list.includes(saved.get(key)) ? saved.get(key) : list[1];
  const state={rotation:read("projectm.rotation",rotation),gain:read("projectm.gain",gains)};
  function cycle(key,list,by) {
    state[key]=list[(list.indexOf(state[key])+by+list.length)%list.length];
    saved.set("projectm."+key,state[key]);
  }
  return {state, rotate:by=>cycle("rotation",rotation,by), gain:by=>cycle("gain",gains,by)};
}

export default {
  id:"projectm", name:"projectM", set:"projectm", energy:.7, height:540, resizes:true, card:true,
  create({canvas,signal,saved,timing,rich}) {
    const controls=settings(saved), {state}=controls;
    let bank=defaults, index=0, mod, ptr, load, failure, gone=false, ready=false;
    let width=canvas.width, height=canvas.height, elapsed=0;
    canvas.id="projectm-screen";
    const label=document.createElement("div");
    label.textContent="Loading projectM…";
    label.style.cssText="position:absolute;inset:0;display:grid;place-items:center;color:white;font-size:36px";
    canvas.after(label);
    async function start() {
      const [extra]=await Promise.all([
        fetch("/api/projectm").then(r=>r.json()).catch(()=>[]), runtime(),
      ]);
      if (gone) return;
      if (Array.isArray(extra)) bank=defaults.concat(extra);
      index=Math.max(0,bank.findIndex(([name])=>name===saved.get("projectm.preset")));
      const instance=await window.KoelProjectM({canvas, locateFile:name=>"/projectm/"+name});
      if (gone) return;
      mod=instance;
      const init=mod.cwrap("koel_projectm_init","number",["string","number","number"]);
      if (init("#"+canvas.id,width,height)!==0) throw Error("projectM requires WebGL 2");
      ptr=mod._malloc(512*4);
      load=mod.cwrap("koel_projectm_load_preset",null,["string"]);
      load(bank[index][1]);
      ready=true;
      label.remove();
    }
    start().catch(error=>{failure=error;});
    function nextPreset(by,manual=true) {
      if (!ready) return false;
      const start=(index+by+bank.length)%bank.length;
      const choice=manual || rich ? start : presetIndex(bank,start,by,
        name=>slowPreset(timing?.data.rows["projectm:"+name]));
      if (choice<0 || choice===index) {elapsed=0;return false;}
      index=choice;
      elapsed=0;
      if (manual) saved.set("projectm.preset",bank[index][0]);
      try { load(bank[index][1]); } catch (error) { failure=error; }
      return true;
    }
    return {
      nextPreset, artwork(){}, busy:()=>!ready,
      presetKey:()=>ready ? "projectm:"+bank[index][0] : null,
      skipSlow(){ return nextPreset(1,false); },
      options:()=>[
        {name:"projectM preset",value:ready?bank[index][0]:"Loading…",change:nextPreset},
        {name:"Rotate presets",value:state.rotation==="Hold"?"Hold":state.rotation+" s",
          change(by){controls.rotate(by);elapsed=0;}},
        {name:"Visual sensitivity",value:state.gain+"×",change:controls.gain},
      ],
      frame(t,dt) {
        if (failure) throw failure;
        if (!ready) return;
        if (width!==canvas.width || height!==canvas.height) {
          width=canvas.width; height=canvas.height;
          mod._koel_projectm_resize(width,height);
        }
        if (state.rotation!=="Hold" && (elapsed+=dt)>=state.rotation) nextPreset(1,false);
        const wave=signal.wave(512), samples=mod.HEAPF32, offset=ptr>>>2;
        for(let i=0;i<512;i++) samples[offset+i]=Math.max(-1,Math.min(1,(wave[i]-128)*state.gain/128));
        mod._koel_projectm_add_pcm(ptr,512);
        mod._koel_projectm_render();
      },
      dispose() {
        gone=true;
        label.remove();
        if (ptr) mod._free(ptr);
        mod?._koel_projectm_destroy();
      },
    };
  },
};
