// Count actual observed listening, not the estimated position in the recording.
// The server's idempotent ledger is the final safeguard across page reloads.
export const qualifyingSeconds = length => length > 0 ? Math.min(length/2,240) : 240;

export function playHistory({save, id=()=>crypto.randomUUID(), wall=()=>Date.now()/1000}) {
  let current=null, last=null, pending=[], generation=0, sending=false;
  function clear() {
    generation++; current=null; last=null; pending=[];
  }
  function send(now) {
    if(sending || !pending.length || pending[0].retry>now) return;
    const item=pending[0], mine=generation;
    sending=true;
    Promise.resolve().then(()=>save(item.event)).then(result=>{
      if(!result?.ok) throw new Error("Listen not saved");
      if(mine===generation) pending.shift();
    }).catch(()=>{
      if(mine!==generation) return;
      if(++item.attempts>=5) pending.shift();
      else item.retry=now+15;
    }).finally(()=>sending=false);
  }
  return {
    clear,
    tick({now, verified, audible, enabled, album}) {
      if(!enabled) {if(current||pending.length) clear(); return;}
      const delta=last==null?0:now-last;
      last=now;
      if(verified && audible) {
        if(current?.occurrence!==verified.id) {
          current={occurrence:verified.id, id:id(), first_at:wall(),
            anchor:verified.began==null?null:wall()-(now-verified.began),heard:0,queued:false};
        } else if(current.wasAudible && delta>0 && delta<=1 && !current.queued) {
          current.heard+=delta;
        }
        current.wasAudible=true;
        const duration=verified.song.seconds||null;
        if(!current.queued && current.heard>=qualifyingSeconds(duration)) {
          current.queued=true;
          const {id,first_at,anchor,heard}=current;
          // A stalled local server must not accumulate an unbounded queue.
          if(pending.length<8) pending.push({retry:now,attempts:0,event:{id,first_at,anchor,heard,duration,
            song:{artist:verified.song.artist,title:verified.song.recording_title||verified.song.title,provider_id:verified.song.provider_id},
            album:album?.album||verified.song.album||"",album_id:String(album?.id||"")}});
        }
      } else if(current) current.wasAudible=false;
      send(now);
    },
  };
}
