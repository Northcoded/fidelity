// Follow the listener's beat clock. Phrase boundaries are estimates in 4/4.
// Only count a wrap once, even if the tempo tracker shifts its phase.
export function structure() {
  let last, phase, beatAt, beats, bass, energy, quietAt, pending, changed;
  function reset() {
    last = pending = quietAt = null;
    phase = -1; beatAt = changed = -Infinity;
    beats = bass = energy = 0;
  }
  reset();
  return (t, f) => {
    if (!f.music || (last !== null && (t-last>2 || t<last))) reset();
    if (!f.music) return {event:null,build:0,bar:0};
    if (last===null) { bass=f.bass; energy=f.energy; changed=t; }
    const dt = Math.min(.25,t-(last??t));
    last=t;
    const beat = phase>.65 && f.phase>=0 && f.phase<.35 && t-beatAt>.25;
    phase=f.phase;
    if (beat) { beatAt=t; beats++; }
    const bar = Math.floor(beats/4);
    let event=null, build=0;
    if (f.bass<.09 && bass>.14 && quietAt===null) quietAt=t;
    if (quietAt!==null) {
      const length=t-quietAt;
      build=Math.min(1,length/4)*f.brightness;
      if (f.bass>.25) {
        if (length>=2 && f.onset>.35 && t-changed>2) event="drop";
        quietAt=null;
      } else if (length>=2 && t-changed>5 && changed<quietAt) event="breakdown";
    }
    if (Math.abs(f.energy-energy)>.25 && t-changed>6 && !pending)
      pending={at:t, direction:f.energy>energy?"rise":"fall"};
    if (pending && t-pending.at>2) pending=null;
    if (!event && pending && beat) event=pending.direction;
    if (event) { changed=t; pending=null; }
    else if (beat && beats%16===0) event="phrase";
    const blend=1-Math.exp(-dt/5);
    bass+=(f.bass-bass)*blend;
    energy+=(f.energy-energy)*blend;
    return {event, build, bar};
  };
}
