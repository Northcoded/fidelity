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
  const rotation=["Hold",10,20,30,60], gains=[.5,1,1.5,2];
  const read=(key,list)=>list.includes(saved.get(key)) ? saved.get(key) : list[1];
  const state={rotation:read("projectm.rotation",rotation),gain:read("projectm.gain",gains)};
  function cycle(key,list,by) {
    state[key]=list[(list.indexOf(state[key])+by+list.length)%list.length];
    saved.set("projectm."+key,state[key]);
  }
  return {state, rotate:by=>cycle("rotation",rotation,by), gain:by=>cycle("gain",gains,by)};
}

// ZIP entries have stable numeric offsets. Only the group counts travel at startup.
export function collections(local, groups) {
  const all={name:"All presets",start:0,count:local};
  const list=[all];
  if (groups?.length) {
    list.push({name:"ZIP only",start:local,count:0},{name:"Local",start:0,count:local});
    for (const [name,count] of groups) {
      list.push({name,start:all.count,count});
      all.count+=count;
      list[1].count+=count;
    }
  }
  return list;
}

export function step(group,index,by) {
  return group.start+(index-group.start+by+group.count)%group.count;
}

export default {
  id:"projectm", name:"projectM", set:"projectm", energy:.7, height:540, resizes:true, card:true,
  create({canvas,signal,saved}) {
    const controls=settings(saved), {state}=controls;
    let bank=defaults, index=0, mod, ptr, load, failure, gone=false, ready=false;
    let width=canvas.width, height=canvas.height, started=null;
    let groups, group, name="", loading=false, request, generation=0, failed=0;
    const position=()=>index-group.start+1;
    function select(choice) {
      index=choice;
      started=null;
      const current=++generation;
      request?.abort();
      request=null;
      function apply(entry) {
        if (gone || current!==generation) return;
        try {
          load(entry[1]);
          name=entry[0];
          failed=0;
          saved.set("projectm.cursor",{group:group.name,index});
        } catch (error) {
          failure=error;
          saved.set("projectm.cursor",{group:"All presets",index:0});
        }
        loading=false;
      }
      if (index<bank.length) return apply(bank[index]);
      loading=true;
      request=new AbortController();
      fetch("/api/projectm/pack/"+(index-bank.length),
        {signal:AbortSignal.any([request.signal,AbortSignal.timeout(5000)])})
        .then(response=>{if (!response.ok) throw Error("Unreadable preset"); return response.json();})
        .then(apply).catch(()=>{
          if (gone || current!==generation) return;
          if (++failed<Math.min(4,group.count)) return nextPreset(1);
          group=groups[0];
          select(0);
        });
    }
    function cycleGroup(by) {
      if (!ready) return;
      group=groups[(groups.indexOf(group)+by+groups.length)%groups.length];
      select(group.start);
    }
    canvas.id="projectm-screen";
    const label=document.createElement("div");
    label.textContent="Loading projectM…";
    label.style.cssText="position:absolute;inset:0;display:grid;place-items:center;color:white;font-size:36px";
    canvas.after(label);
    async function start() {
      const [extra,pack]=await Promise.all([
        fetch("/api/projectm").then(r=>r.json()).catch(()=>[]),
        fetch("/api/projectm/pack").then(r=>r.json()).catch(()=>({})), runtime(),
      ]);
      if (gone) return;
      if (Array.isArray(extra)) bank=defaults.concat(extra);
      groups=collections(bank.length,pack.groups);
      const cursor=saved.get("projectm.cursor");
      group=groups.find(g=>g.name===cursor?.group) || groups[0];
      const previous=saved.get("projectm.preset");
      index=Number.isInteger(cursor?.index) && cursor.index>=group.start && cursor.index<group.start+group.count
        ? cursor.index : group.start || Math.max(0,bank.findIndex(([title])=>title===previous));
      const instance=await window.KoelProjectM({canvas, locateFile:name=>"/projectm/"+name});
      if (gone) return;
      mod=instance;
      const init=mod.cwrap("koel_projectm_init","number",["string","number","number"]);
      if (init("#"+canvas.id,width,height)!==0) throw Error("projectM requires WebGL 2");
      ptr=mod._malloc(512*4);
      load=mod.cwrap("koel_projectm_load_preset",null,["string"]);
      select(index);
      ready=true;
      label.remove();
    }
    start().catch(error=>{failure=error;});
    function nextPreset(by) {
      if (!ready || group.count<2) return false;
      select(step(group,index,by));
      return true;
    }
    return {
      nextPreset, artwork(){}, busy:()=>!ready || loading,
      presetKey:()=>ready && !loading ? "projectm:"+index+":"+name.slice(0,60) : null,
      options:()=>[
        {name:"Cycle through",value:ready ? group.name+" ("+group.count+")" : "Loading…",change:cycleGroup},
        {name:"Change every",value:state.rotation==="Hold"?"Hold":state.rotation===60?"1 min":state.rotation+" s",
          change(by){controls.rotate(by);started=null;}},
        {name:"projectM preset",value:ready ? position()+" · "+(loading?"Loading…":name) : "Loading…",change:nextPreset},
        {name:"Visual sensitivity",value:state.gain+"×",change:controls.gain},
      ],
      frame(t,dt) {
        if (failure) throw failure;
        if (!ready) return;
        if (width!==canvas.width || height!==canvas.height) {
          width=canvas.width; height=canvas.height;
          mod._koel_projectm_resize(width,height);
        }
        if (!loading) {
          started??=t;
          if (state.rotation!=="Hold" && t-started>=state.rotation) nextPreset(1);
        }
        if (!name) return;
        const wave=signal.wave(512), samples=mod.HEAPF32, offset=ptr>>>2;
        for(let i=0;i<512;i++) samples[offset+i]=Math.max(-1,Math.min(1,(wave[i]-128)*state.gain/128));
        mod._koel_projectm_add_pcm(ptr,512);
        mod._koel_projectm_render();
      },
      dispose() {
        gone=true;
        request?.abort();
        label.remove();
        if (ptr) mod._free(ptr);
        mod?._koel_projectm_destroy();
      },
    };
  },
};
