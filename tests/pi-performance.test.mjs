import test from "node:test";
import assert from "node:assert/strict";
import {quality,profile,STRONG} from "../app/js/performance.js";
import {structure} from "../app/js/structure.js";
import {director} from "../app/js/director.js";
import feedback from "../app/js/scenes/feedback.js";
import {validateVisual} from "../app/js/scenes/plugins.js";

test("quality probes require sustained music and back off after a miss",()=>{
  const next=quality();
  const run=(n,t,playing=true)=>Array.from({length:n},(_,i)=>next("ink",540,720,30,t+i*1000,playing));
  assert.equal(Math.max(...run(30,0,false)),540);
  assert.equal(run(20,30000).at(-1),720);
  next("ink",720,720,14,51000,true);
  assert.equal(Math.max(...run(70,52000)),540);
  assert.equal(run(20,142000).at(-1),720);
  assert.equal(next("ink",720,720,30,163000,true),720);
});

test("a computer gets its lines back after a slow moment, and waits longer each time that fails",()=>{
  const next=quality(STRONG);
  let now=0;
  const run=(seconds,height,fps)=>{for(let i=0;i<seconds;i++){now+=1000;const h=next("living",height,2160,fps,now,true);if(h!==height)return [h,i];}return [height,seconds];};
  run(6,1080,30);
  let [height,waited]=run(400,1080,60);
  assert.equal(height,1440);
  assert.ok(waited>=119&&waited<160,"waited "+waited);
  run(6,1440,30);
  [height,waited]=run(900,1080,60);
  assert.equal(height,1440);
  assert.ok(waited>=239,"waited "+waited);
  assert.equal(run(30,1800,60)[0],2160);
});

test("frame profile retains recent stalls separately from event delay",()=>{
  const p=profile();
  p.frame(500);
  for(let i=0;i<179;i++)p.frame(33);
  p.frame(171);p.remote(22.6);
  assert.deepEqual(p.report(),{frame_max:171,frame_p95:33,remote_frame:23});
});

test("bass loss, build, return and silence",()=>{
  const hear=structure(), tick=(t,bass)=>hear(t,{bass,phase:-1,music:true,energy:.6,brightness:.9,onset:.7});
  for(let i=0;i<7;i++)tick(i,.45);
  tick(7,0);tick(8,0);
  assert.equal(tick(9,0).event,"breakdown");
  assert.ok(tick(10,0).build>.5);
  tick(11,0);
  assert.equal(tick(12,.6).event,"drop");
  assert.equal(tick(13,.6).event,null);
  assert.equal(hear(14,{music:false}).bar,0);
});

test("sixteen beats mark a phrase and manual hold wins over a drop",()=>{
  const hear=structure();
  let f;
  for(let i=0;i<32;i++) f=hear(i*.25,{bass:.4,phase:i%2?.1:.9,music:true,energy:.5});
  assert.equal(f.event,"phrase");
  let now=0;
  const d=director(feedback,()=>now,()=>.2);
  d.side(); now=80;
  const cue={event:"drop",current:feedback[0].id,energy:.5};
  assert.ok(d.tick(cue));
  d.hold();assert.equal(d.tick(cue),null);
});

test("all ten feedback scenes are distinct and use the shared renderer",()=>{
  assert.equal(new Set(feedback.map(s=>validateVisual(s).id)).size,10);
  assert.equal(new Set(feedback.map(s=>s.shape)).size,10);
  assert.ok(feedback.every(s=>s.resizes && s.engine==="feedback"));
});

test("capture queue is bounded and gaps remain visible after a stall",async t=>{
  let Processor;
  globalThis.currentTime=1;
  globalThis.AudioWorkletProcessor=class {port={postMessage:({sequence})=>seen.push(sequence)}};
  globalThis.registerProcessor=(_,p)=>Processor=p;
  t.after(()=>{delete globalThis.registerProcessor;delete globalThis.AudioWorkletProcessor;delete globalThis.currentTime;});
  await import("../app/js/capture.js");
  const seen=[], capture=new Processor();
  for(let i=0;i<80;i++)capture.process([[new Float32Array(128)]]);
  assert.equal(seen.length,8);
  capture.port.onmessage();
  capture.process([[new Float32Array(1024)]]);
  assert.equal(seen.at(-1),11);
});

test("local Feedback profiles are bounded and cannot replace a builtin",async()=>{
  const {profiles}=await import("../app/js/scenes/feedback.js");
  const p={id:"abcd0123456789ef",name:"Wave",mode:1,zoom:.1,turn:0,decay:2,scale:1};
  const rows=profiles([null,{...p,mode:10},{...p,zoom:NaN},{...p,scale:200},p,p]);
  assert.equal(rows.length,1);
  assert.equal(validateVisual(rows[0]).id,"milk-"+p.id);
  assert.equal(rows[0].engine,"feedback");
});
