// Nonblocking, bounded measurements. GPU timing is optional, never inferred
// from CPU time. Disjoint measurements (driver reset/clock change) are dropped.
export function samples(limit=120) {
  const values=[];
  return {
    add(value) { if (Number.isFinite(value) && value>=0) { values.push(value); if(values.length>limit) values.shift(); } },
    report() {
      const sorted=values.slice().sort((a,b)=>a-b), n=sorted.length;
      const round=x=>Math.round(x*100)/100;
      return {n, p95:n?round(sorted[Math.ceil(n*.95)-1]):null,
        max:n?round(sorted[n-1]):null, mean:n?round(values.reduce((a,b)=>a+b,0)/n):null};
    },
  };
}

export function gpuTimer(gl) {
  let ext;
  try { ext=gl?.getExtension("EXT_disjoint_timer_query_webgl2"); } catch {}
  let pending=[], active=null, enabled=Boolean(ext);
  function clear() {
    for(const q of pending) gl.deleteQuery(q);
    pending=[];
  }
  function poll(add) {
    if(!enabled)return;
    try {
      if(gl.getParameter(ext.GPU_DISJOINT_EXT)) {clear();return;}
      while(pending.length && gl.getQueryParameter(pending[0],gl.QUERY_RESULT_AVAILABLE)) {
        const q=pending.shift(), ns=gl.getQueryParameter(q,gl.QUERY_RESULT);
        gl.deleteQuery(q); add(ns/1e6);
      }
    } catch {enabled=false; try{clear();}catch{}}
  }
  return {
    available:()=>enabled,
    poll,
    begin() {
      if(!enabled||active||pending.length>=4)return;
      try {
        active=gl.createQuery();
        if(active) gl.beginQuery(ext.TIME_ELAPSED_EXT,active);
      } catch {enabled=false;active=null;}
    },
    end() {
      if(!active)return;
      const q=active;active=null;
      try {gl.endQuery(ext.TIME_ELAPSED_EXT);pending.push(q);}
      catch {enabled=false;try{gl.deleteQuery(q);}catch{}}
    },
    reset(){try{clear();}catch{}},
    dispose(){try{clear();}catch{} enabled=false;},
  };
}

export function renderProfile(gl,now=()=>performance.now()) {
  const timer=gpuTimer(gl);
  let frame, cpu, gpu, last, total, loadMs, firstMs, began, nextReport;
  function reset(ms=null) {
    timer.reset();
    frame=samples();cpu=samples();gpu=samples();
    last=null;total=0;loadMs=ms;began=now();firstMs=null;nextReport=0;
  }
  reset();
  return {
    reset,
    resume(){timer.reset();frame=samples();cpu=samples();gpu=samples();last=null;nextReport=0;},
    draw(render,heap) {
      const start=now();
      if(last!==null)frame.add(start-last);
      last=start;
      timer.poll(ms=>gpu.add(ms));
      if(total%8===0)timer.begin();
      try { render(); } finally {timer.end();}
      cpu.add(now()-start);
      total++;
      if(total===1)firstMs=now()-began;
      if(now()<nextReport && total!==12)return null;
      nextReport=now()+500;
      const f=frame.report(), c=cpu.report(), g=gpu.report();
      return {frames:total,fps:f.mean?Math.round(1000/f.mean*10)/10:null,
        frame_p95:f.p95,frame_max:f.max,cpu_p95:c.p95,gpu_p95:g.p95,
        gpu_samples:g.n,gpu_timing:timer.available(),load_ms:loadMs,first_frame_ms:firstMs,heap_mb:heap};
    },
    dispose(){timer.dispose();},
  };
}
