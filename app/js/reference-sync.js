import {parseReference, acceptMatch, referencePulse, WINDOW, WIDTH, RATE} from "./reference-core.js";

// A per-listening-session experiment. Matching runs off the rendering/audio thread.
// Never saves live descriptors or sends them to a server.
export function referenceSync(listener, {clock=()=>performance.now()/1000}={}) {
  let key="", ref=null, worker=null, controller=null, match=null, busy=false;
  let history=[], last=0, retry=0, status="Off", token=0, misses=0;
  function reset() {
    token++; controller?.abort(); controller=null;
    worker?.terminate(); worker=null;
    listener.reference=null;
    ref=null; match=null; history=[]; busy=false; last=0; misses=0;
  }
  function load(mode, song) {
    const mine=++token;
    controller=new AbortController();
    retry=clock()+20;
    status="Looking for reference";
    const query=new URLSearchParams(mode==="Manual" ? {manual:"1"} :
      {artist:song.artist,title:song.title});
    fetch("/api/reference?"+query,{signal:controller.signal}).then(r=>{
      if (!r.ok) throw new Error("No reference");
      return r.json();
    }).then(data=>{
      if(token!==mine) return;
      ref=parseReference(data);
      worker=new Worker(new URL("./reference-worker.js",import.meta.url),{type:"module"});
      worker.onmessage=({data:{result,at}})=>{
        if(token!==mine) return;
        busy=false;
        match=clock()-at<3 ? acceptMatch(match,result,at) : null;
        misses=match ? 0 : misses+1;
        status=match?.locked ? "Locked" : "Aligning";
      };
      worker.onerror=()=>{
        if(token!==mine) return;
        reset(); retry=clock()+20; status="Matcher unavailable";
      };
      worker.postMessage({reference:ref});
      listener.reference=frame=>{
        history.push(frame);
        if(history.length>WINDOW) history.shift();
      };
      status="Listening for alignment";
    }).catch(()=>{
      if(token!==mine) return;
      reset(); retry=clock()+20; status="No local reference";
    });
  }
  return {
    update(mode,song,position,now) {
      if (mode==="Off" || !listener.music || (mode==="Named tracks" && !(song?.artist && song?.title))) {
        if(key || ref) reset();
        key="";
        status=mode==="Off"?"Off":mode==="Named tracks"&&!song?"Waiting for track":"Waiting for music";
        return null;
      }
      const next=mode==="Manual"?"manual":JSON.stringify([song.artist,song.title]);
      if(next!==key) {reset(); key=next; retry=0;}
      if(!ref && now>=retry) load(mode,song);
      // Do not anticipate in silence or when microphone reception has stalled.
      if(listener.db<listener.floor+6 || listener.calibrating()<1) {
        match=null; history=[]; status=ref?"Waiting for music":status;
        return null;
      }
      if(busy && now-last>4) {
        reset(); retry=now+5; status="Matcher timed out";
        return null;
      }
      if(ref && worker && history.length===WINDOW && !busy && now-last>=2 && now-history.at(-1).at<.3) {
        last=now;busy=true;
        const live=Float32Array.from(history.flatMap(row=>Array.from(row.values)));
        const at=history.at(-1).at;
        const hint=match?match.position+(at-match.at)*match.speed:
          Number.isFinite(position) && misses<2 ? position-(now-at):null;
        worker.postMessage({live,at,hint},[live.buffer]);
      }
      if(!match?.locked || now-match.at>3.5 || now-(history.at(-1)?.at??-Infinity)>.3) {
        if(status==="Locked")status="Aligning";
        return null;
      }
      const aligned=match.position+(now-match.at)*match.speed;
      if (aligned<0 || aligned*RATE>=ref.length/WIDTH-2) return null;
      return {position:aligned, confidence:match.score, speed:match.speed,
        pulse:referencePulse(ref,aligned+.08)};
    },
    get status(){return status;},
    close(){reset();key="";status="Off";},
  };
}
