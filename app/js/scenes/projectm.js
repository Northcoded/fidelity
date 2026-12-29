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

// Serialize the small writes across scene lifetimes. Never enter WASM until
// the kiosk's server has acknowledged the incoming preset on disk.
let writes=Promise.resolve();
function serialized(work) {
  const result=writes.then(work);
  writes=result.catch(()=>{});
  return result;
}

async function recovery(message) {
  const response=await fetch("/api/projectm/recovery",{
    method:"POST",body:JSON.stringify(message),signal:AbortSignal.timeout(4000),
  });
  if (!response.ok) throw Error("projectM recovery storage unavailable");
  return response.json();
}

export const SWITCH_QUIET_MS=180, SWITCH_SPACING_MS=750;
export async function presetIdentity(text) {
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
}

export default {
  id:"projectm", name:"projectM", set:"projectm", energy:.7, height:540, resizes:true, card:true,
  create({canvas,signal,saved,kiosk=false}) {
    const controls=settings(saved), {state}=controls;
    const session=kiosk ? crypto.randomUUID() : null;
    let bank=defaults, index=0, loadedIndex=-1, mod, ptr, load, failure, gone=false, ready=false;
    let width=canvas.width, height=canvas.height, started=null;
    let groups, group, name="", loading=false, request, generation=0, failed=0;
    let timer, lastLoad=-Infinity, token=null, frames=0, loads=0, faulted=false, loadFailed=false, fallback=false;
    const send=(action,extra={})=>recovery({session,action,...extra});
    const heap=()=>Math.round((mod?.HEAPF32.buffer.byteLength || 0)/1048576);
    const position=()=>index-group.start+1;

    function retry(by) {
      if (fallback) {
        if (index+1>=defaults.length) throw Error("No safe projectM presets");
        return select(index+1,1);
      }
      if (++failed<Math.min(32,group.count)) return select(step(group,index,by),by);
      // The built-ins are the last resort, and still consult the recorder.
      fallback=true;
      group=groups[0];
      select(0,1);
    }
    function select(choice,by=1) {
      index=choice;
      started=null;
      loading=true;
      const current=++generation;
      request?.abort();
      request=null;
      clearTimeout(timer);
      const wantedGroup=group.name;
      const valid=()=>!gone && current===generation;
      async function apply() {
        let entry;
        try {
          if (choice<bank.length) entry=bank[choice];
          else {
            request=new AbortController();
            const response=await fetch("/api/projectm/pack/"+(choice-bank.length),
              {signal:AbortSignal.any([request.signal,AbortSignal.timeout(5000)])});
            if (!response.ok) throw Error("Unreadable preset");
            entry=await response.json();
          }
          if (!Array.isArray(entry) || typeof entry[0]!=="string" || typeof entry[1]!=="string")
            throw Error("Unreadable preset");
        } catch {
          if (valid()) retry(by);
          return;
        }
        if (!valid()) return;
        const key=kiosk ? await presetIdentity(entry[1]) : null;
        // A previous scene may still be clearing its flight recorder.
        await serialized(async()=>{
          if (!valid()) return;
          const next=kiosk ? crypto.randomUUID() : null;
          if (kiosk) {
            const result=await send("prepare",{token:next,entry:{
              key,name:entry[0],group:wantedGroup,index:choice,height,heap_mb:heap(),
            }});
            if (result.safe) throw Error("projectM cooling down after repeated GPU failures");
            if (result.blocked) { if (valid()) retry(by); return; }
            if (!result.ok) throw Error("Preset not acknowledged");
            if (!valid()) {
              await send("cancel",{token:next});
              return;
            }
          }
          // Persist incoming cursor only after a frame is actually rendered.
          // If a shader hangs here, the recorder already knows both presets.
          token=next;
          frames=0;
          try { load(entry[1]); }
          catch (error) { loadFailed=true; fault(error); throw error; }
          lastLoad=performance.now();
          loads++;
          name=entry[0];
          loadedIndex=choice;
          failed=0;
          fallback=false;
          loading=false;
          started=null;
        });
      }
      timer=setTimeout(()=>apply().catch(error=>{
        if (!gone) { failure=error; loading=false; }
      }),Math.max(SWITCH_QUIET_MS,SWITCH_SPACING_MS-(performance.now()-lastLoad)));
    }
    function cycleGroup(by) {
      if (!ready) return;
      failed=0;
      fallback=false;
      group=groups[(groups.indexOf(group)+by+groups.length)%groups.length];
      select(group.start,by);
    }
    canvas.id="projectm-screen";
    const label=document.createElement("div");
    label.textContent="Loading projectM…";
    label.style.cssText="position:absolute;inset:0;display:grid;place-items:center;color:white;font-size:36px";
    canvas.after(label);
    async function start() {
      if (kiosk) {
        const status=await fetch("/api/projectm/recovery",{signal:AbortSignal.timeout(4000)});
        if (!status.ok) throw Error("projectM recovery unavailable");
        if ((await status.json()).safe) throw Error("projectM cooling down after repeated GPU failures");
      }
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
      if (!ptr) throw Error("projectM PCM allocation failed");
      load=mod.cwrap("koel_projectm_load_preset",null,["string"]);
      select(index);
      ready=true;
    }
    start().catch(error=>{failure=error;});
    function nextPreset(by) {
      if (!ready || group.count<2) return false;
      failed=0;
      fallback=false;
      select(step(group,index,by),by);
      return true;
    }
    function fault(error) {
      if (faulted || (error===failure && !loadFailed)) return;
      faulted=true;
      if (kiosk && token) {
        const last=token;
        serialized(()=>send("fault",{token:last,reason:String(error)})).catch(()=>{});
      }
    }
    return {
      nextPreset, artwork(){}, busy:()=>!ready || loading,
      fault,
      diagnostics:()=>({preset:name,index:loadedIndex,requested:index,loading,loads,heap_mb:heap()}),
      presetKey:()=>ready && !loading && name ? "projectm:"+loadedIndex+":"+name.slice(0,60) : null,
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
        if (++frames===1) {
          label.remove();
          if (loadedIndex===index && !loading) saved.set("projectm.cursor",{group:group.name,index:loadedIndex});
        }
        if (frames===12 && kiosk) {
          const last=token;
          serialized(()=>send("ready",{token:last})).catch(()=>{});
        }
      },
      dispose() {
        gone=true;
        clearTimeout(timer);
        request?.abort();
        label.remove();
        // Preserve the suspect on a fault. A normal scene change is not a crash.
        if (kiosk && (!faulted || !token)) serialized(()=>send("clear")).catch(()=>{});
        // A lost context is already invalid; do not send more GL work into it.
        if (!faulted) {
          if (ptr) mod._free(ptr);
          mod?._koel_projectm_destroy();
        }
        ptr=0;
        mod=null;
      },
    };
  },
};
