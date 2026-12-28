import test from "node:test";
import assert from "node:assert/strict";
import {matchReference,acceptMatch,parseReference,referencePulse,WIDTH,WINDOW,RATE} from "../app/js/reference-core.js";
import {Listener} from "../app/js/listener.js";
import {webgpuScene} from "../app/js/scenes/webgpu.js";
import {audioFeatures} from "../app/js/audio-features.js";

function signal(length=1200) {
  let seed=73, x=Array(WIDTH).fill(-40);
  const data=new Float32Array(length*WIDTH);
  for(let i=0;i<length;i++)for(let b=0;b<WIDTH;b++) {
    seed=(seed*16807)%2147483647;
    x[b]=.7*x[b]+.3*(-52+40*seed/2147483647);
    data[i*WIDTH+b]=x[b];
  }
  return data;
}
function window(ref,end,speed=1) {
  return Float32Array.from({length:WINDOW*WIDTH},(_,j)=>{
    const i=end-(WINDOW-1-Math.floor(j/WIDTH))*speed,b=j%WIDTH;
    const k=Math.floor(i),f=i-k;
    // Volume and room EQ differ by band; add deterministic measurement noise.
    return (ref[k*WIDTH+b]*(1-f)+ref[(k+1)*WIDTH+b]*f)*.9+8-b*2+Math.sin(j*7)*.4;
  });
}
test("aligns spectral envelopes without absolute loudness, estimates speed, requires two windows",()=>{
  const ref=signal(), now=100, end=640, speed=1.02;
  const first=matchReference(ref,window(ref,end,speed));
  assert.ok(first.score>.9,JSON.stringify(first));
  assert.ok(Math.abs(first.position-(end+1)/RATE)<.08,JSON.stringify(first));
  assert.ok(Math.abs(first.speed-speed)<.012);
  const lock=acceptMatch(null,first,now);
  assert.equal(lock.locked,false);
  const next=matchReference(ref,window(ref,end+2*RATE*speed,speed),first.position+2);
  assert.equal(acceptMatch(lock,next,now+2).locked,true);
  assert.equal(acceptMatch(lock,{...next,position:3},now+2).locked,false);
  assert.equal(acceptMatch(lock,{...next,margin:.01},now+2),null);
});
test("rejects silence, unrelated and ambiguous repeated material",()=>{
  const ref=signal(900), repeated=new Float32Array(ref.length*2);
  repeated.set(ref);repeated.set(ref,ref.length);
  const a=matchReference(repeated,window(ref,650));
  assert.equal(acceptMatch(null,a,1),null);
  assert.equal(acceptMatch(null,matchReference(ref,new Float32Array(WINDOW*WIDTH).fill(-70)),1),null);
  const unrelated=window(ref,620).reverse();
  assert.equal(acceptMatch(null,matchReference(ref,unrelated),1),null);
});
test("validates bounds and reference prediction remains finite",()=>{
  const ref=signal();
  assert.equal(parseReference({version:1,rate:RATE,width:WIDTH,frames:Array.from(ref)}).length,ref.length);
  assert.throws(()=>parseReference({version:1,rate:RATE,width:WIDTH,frames:[NaN]}));
  assert.equal(referencePulse(ref,-5),0);
  assert.ok(referencePulse(ref,20)>=0 && referencePulse(ref,20)<=1);
});
test("Listener shares bands across sizes without mutating another consumer",()=>{
  const l=Listener(48000);
  const wave=Float32Array.from({length:48000},(_,i)=>.2*Math.sin(i*.031));
  l.push(wave);const a=l.bands(32);l.bands(48);
  assert.deepEqual(l.bands(32),a);
  const reference=[];l.reference=f=>reference.push(f);l.push(wave);
  assert.ok(reference.length>=19 && reference.length<=21);
  assert.ok(reference.every(f=>f.values.length===WIDTH && f.values.every(Number.isFinite)));
});
test("prediction is optional and quiet music drops it",()=>{
  const l=Listener(48000),a=audioFeatures(l);
  assert.equal(a.update(1,.03,{pulse:1}).prediction,null);
});
test("WebGPU capability failure is safe",{timeout:2500},async()=>{
  assert.equal(await webgpuScene(null),null);
  assert.equal(await webgpuScene({requestAdapter:async()=>null}),null);
  assert.equal(await webgpuScene({requestAdapter:async()=>{throw Error("no device");}}),null);
  assert.equal(await webgpuScene({requestAdapter:async()=>({info:{isFallbackAdapter:true}})}),null);
});
test("reference controller uses a worker only when opted in and clears locks on silence",async()=>{
  const {referenceSync}=await import("../app/js/reference-sync.js");
  const oldFetch=globalThis.fetch, oldWorker=globalThis.Worker;
  let now=100, posts=[], fetches=0, worker;
  const listener={music:true,db:-24,floor:-60,calibrating:()=>1};
  const sync=referenceSync(listener,{clock:()=>now});
  try {
    globalThis.fetch=async()=>{fetches++;return {ok:true,json:async()=>({version:1,rate:RATE,width:WIDTH,frames:Array.from(signal())})};};
    globalThis.Worker=class {
      constructor(){worker=this;}
      postMessage(data){posts.push(data);}
      terminate(){this.terminated=true;}
    };
    assert.equal(sync.update("Off",null,null,now),null);
    assert.equal(fetches,0);
    sync.update("Manual",null,null,now);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(fetches,1);
    assert.equal(posts.length,1);
    for(let i=0;i<WINDOW;i++)listener.reference({at:now,values:new Float32Array(WIDTH).fill(-40)});
    sync.update("Manual",null,null,now);
    assert.equal(posts.length,2);
    worker.onmessage({data:{at:now,result:{position:15,speed:1,score:.95,margin:.2}}});
    assert.equal(sync.update("Manual",null,null,now),null);
    now+=2;
    for(let i=0;i<WINDOW;i++)listener.reference({at:now,values:new Float32Array(WIDTH).fill(-40)});
    sync.update("Manual",null,null,now);
    worker.onmessage({data:{at:now,result:{position:17,speed:1,score:.95,margin:.2}}});
    assert.equal(sync.update("Manual",null,null,now).position,17);
    listener.db=-60;
    assert.equal(sync.update("Manual",null,null,now),null);
    assert.equal(sync.update("Off",null,null,now),null);
    assert.equal(listener.reference,null);
    assert.equal(worker.terminated,true);
  } finally {sync.close();globalThis.fetch=oldFetch;globalThis.Worker=oldWorker;}
});
