import {workerCapable,workerRenderer,mainRenderer} from "../projectm-transport.js";
import {lookahead} from "../projectm-lookahead.js";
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
  create({canvas,signal,saved,kiosk=false,refresh=()=>{},workerPreferred=true}) {
    const controls=settings(saved), {state}=controls;
    const session=kiosk ? crypto.randomUUID() : null;
    let bank=defaults, index=0, loadedIndex=-1, renderer, failure, gone=false, ready=false;
    let width=canvas.width, height=canvas.height, started=null;
    let groups, group, name="", loading=false, request, generation=0, failed=0;
    let timer, lastLoad=-Infinity, token=null, frames=0, loads=0, faulted=false, gpuFailure=false, fallback=false;
    let transitioning=false, resizing=false, requestedSize=null, metrics=null, key=null, switchStarted=0, firstFrameMs=null;
    let retryMain=false, mode="main", priority=false, resetTiming=false, lastFrameRequest=-Infinity;
    const preferred=()=>saved.get("projectm.renderer") || (workerPreferred?"worker":"main");
    const send=(action,extra={})=>recovery({session,action,...extra});
    const heap=()=>renderer?.heap()||0;
    const position=()=>index-group.start+1;
    async function readEntry(choice,abort) {
      let entry;
      if(choice<bank.length)entry=bank[choice];
      else {
        const response=await fetch("/api/projectm/pack/"+(choice-bank.length),
          {signal:AbortSignal.any([abort,AbortSignal.timeout(5000)])});
        if(!response.ok)throw Error("Unreadable preset");
        entry=await response.json();
      }
      if(!Array.isArray(entry)||typeof entry[0]!=="string"||typeof entry[1]!=="string")
        throw Error("Unreadable preset");
      const identity=kiosk?await presetIdentity(entry[1]):null;
      return {entry,identity};
    }
    const prepared=lookahead(readEntry);
    function primeNext() {
      if(!gone&&group?.count>1)prepared.prime(step(group,index,1));
    }

    function diagnostic(){return {preset:name,key,index:loadedIndex,requested:index,
      loading:loading||transitioning||resizing,loads,heap_mb:heap(),engine:mode,height,
      profile:metrics,switch_ms:firstFrameMs,priority};}
    function saveProfile(){
      if(kiosk&&key&&metrics&&!priority)fetch("/api/projectm/profile",{
        method:"POST",body:JSON.stringify({...diagnostic(),loading:false}),
        signal:AbortSignal.timeout(3000),keepalive:true,
      }).catch(()=>{});
    }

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
      const current=++generation, requestedAt=performance.now();
      request?.abort();
      request=null;
      clearTimeout(timer);
      const wantedGroup=group.name;
      const valid=()=>!gone && current===generation;
      async function apply() {
        let entry,identity;
        try {
          request=new AbortController();
          const cached=await prepared.take(choice,request.signal);
          if(!valid())return;
          const value=cached || await readEntry(choice,request.signal);
          ({entry,identity}=value);
        } catch {
          if(valid())retry(by);
          return;
        }
        if(!valid())return;
        // A previous scene may still be clearing its flight recorder.
        await serialized(async()=>{
          if (!valid()) return;
          const wait=SWITCH_SPACING_MS-(performance.now()-lastLoad);
          if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait));
          if(!valid())return;
          transitioning=true;
          try {
            // The previous frame must finish before the flight recorder changes
            // its active token. A cancelled request never enters the renderer.
            await renderer.drain();
            if(!valid())return;
            saveProfile();
            const next=kiosk ? crypto.randomUUID() : null;
            if (kiosk) {
              const result=await send("prepare",{token:next,entry:{
                key:identity,name:entry[0],group:wantedGroup,index:choice,height,heap_mb:heap(),
              }});
              if (result.safe) throw Error("projectM cooling down after repeated GPU failures");
              if (result.blocked) { if (valid()) retry(by); return; }
              if (!result.ok) throw Error("Preset not acknowledged");
              if (!valid()) {
                await send("cancel",{token:next});
                return;
              }
            }
            token=next;
            frames=0; metrics=null; firstFrameMs=null; switchStarted=requestedAt;
            try { await renderer.load(entry[1]); }
            catch (error) { if(!gone){gpuFailure=true;fault(error);} throw error; }
            if(gone)return;
            lastLoad=performance.now();
            loads++;
            name=entry[0];key=identity;
            loadedIndex=choice;
            if(valid()){failed=0;fallback=false;loading=false;primeNext();}
            started=null;
          } finally { transitioning=false; }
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
      prepared.clear();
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
        fetch("/api/projectm/pack").then(r=>r.json()).catch(()=>({})),
      ]);
      if (gone) return;
      if (Array.isArray(extra)) bank=defaults.concat(extra);
      groups=collections(bank.length,pack.groups);
      const cursor=saved.get("projectm.cursor");
      group=groups.find(g=>g.name===cursor?.group) || groups[0];
      const previous=saved.get("projectm.preset");
      index=Number.isInteger(cursor?.index) && cursor.index>=group.start && cursor.index<group.start+group.count
        ? cursor.index : group.start || Math.max(0,bank.findIndex(([title])=>title===previous));
      mode=preferred()==="worker" && workerCapable(canvas) ? "worker":"main";
      try {
        renderer=mode==="worker"?workerRenderer(canvas,{onFault:error=>{
          if(!gone){gpuFailure=ready;failure=error;if(ready)fault(error);}
        }}):mainRenderer(canvas);
        await renderer.init();
      } catch(error) {
        // The canvas was transferred and cannot be reclaimed. Rebuild the
        // scene on a fresh canvas, once, using the compatibility renderer.
        if(mode==="worker"&&!gone){retryMain=true;saved.set("projectm.renderer","main");}
        throw error;
      }
      if(gone){renderer.dispose();return;}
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
      if (faulted || (error===failure && !gpuFailure)) return;
      faulted=true;
      if (kiosk && token) {
        const last=token;
        serialized(()=>send("fault",{token:last,reason:String(error)})).catch(()=>{});
      }
    }
    return {
      nextPreset, artwork(){}, busy:()=>!ready || loading || transitioning || resizing || !!requestedSize,
      fault,
      retryMain:()=>retryMain,
      renderFps:()=>metrics?.fps ?? (mode==="worker" ? 0 : undefined),
      priority(on){if(priority!==on){priority=on;metrics=null;resetTiming=true;}},
      resume(){metrics=null;resetTiming=true;},
      resize(w,h){requestedSize=[w,h];},
      diagnostics:diagnostic,
      presetKey:()=>ready && !loading && name ? "projectm:"+loadedIndex+":"+name.slice(0,60) : null,
      options:()=>[
        {name:"Render engine",value:mode==="worker"?"Dedicated worker":"Main thread",change(){
          if(!workerCapable(canvas))return;
          saved.set("projectm.renderer",mode==="worker"?"main":"worker");refresh();
        }},
        {name:"Cycle through",value:ready ? group.name+" ("+group.count+")" : "Loading…",change:cycleGroup},
        {name:"Change every",value:state.rotation==="Hold"?"Hold":state.rotation===60?"1 min":state.rotation+" s",
          change(by){controls.rotate(by);started=null;}},
        {name:"projectM preset",value:ready ? position()+" · "+(loading?"Loading…":name) : "Loading…",change:nextPreset},
        {name:"Visual sensitivity",value:state.gain+"×",change:controls.gain},
      ],
      frame(t,dt) {
        if (failure) throw failure;
        if (!ready) return;
        if(mode==="main" && !requestedSize && (width!==canvas.width || height!==canvas.height))
          requestedSize=[canvas.width,canvas.height];
        if(requestedSize&&!resizing&&!transitioning){
          const [w,h]=requestedSize;requestedSize=null;resizing=true;
          serialized(async()=>{
            if(gone)return;
            await renderer.drain();
            if(gone)return;
            saveProfile();
            await renderer.resize(w,h);width=w;height=h;metrics=null;
          }).catch(error=>{if(!gone){gpuFailure=true;failure=error;}}).finally(()=>{resizing=false;});
        }
        if (!loading&&!transitioning&&!resizing) {
          started??=t;
          if (state.rotation!=="Hold" && t-started>=state.rotation) nextPreset(1);
        }
        if (!name||transitioning||resizing) return;
        // During navigation, offer the browser compositor and menu the budget.
        const now=performance.now();
        if(priority&&now-lastFrameRequest<65)return;
        const wave=signal.wave(512);
        if(renderer.frame(wave,state.gain,report=>{
          if(gone)return;
          if(report)metrics=report;
          if(++frames===1) {
            firstFrameMs=Math.round(performance.now()-switchStarted);
            label.remove();
            if (loadedIndex===index && !loading) saved.set("projectm.cursor",{group:group.name,index:loadedIndex});
          }
          if(frames===12&&kiosk) {
            const last=token;
            serialized(()=>send("ready",{token:last})).catch(()=>{});
          }
        },resetTiming)){lastFrameRequest=now;resetTiming=false;}
      },
      dispose() {
        saveProfile();
        gone=true;
        clearTimeout(timer);
        request?.abort();
        prepared.clear();
        label.remove();
        // Preserve the suspect on a fault. A normal scene change is not a crash.
        if (kiosk && (!faulted || !token)) serialized(()=>send("clear")).catch(()=>{});
        renderer?.dispose(faulted);
      },
    };
  },
};

