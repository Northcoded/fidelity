import test from "node:test";
import assert from "node:assert/strict";
import {samples,gpuTimer,renderProfile} from "../app/js/gpu-profile.js";
import {workerRenderer} from "../app/js/projectm-transport.js";

test("rolling samples are bounded and discard invalid values",()=>{
  const s=samples(3);
  for(const v of [999,1,2,3,NaN,Infinity,-1])s.add(v);
  assert.deepEqual(s.report(),{n:3,p95:3,max:3,mean:2});
  assert.equal(samples().report().p95,null);
});

test("GPU queries are asynchronous, bounded, and disjoint results are discarded",()=>{
  let available=false,disjoint=false,created=0,deleted=0;
  const gl={getExtension:()=>({GPU_DISJOINT_EXT:0,TIME_ELAPSED_EXT:1}),getParameter:()=>disjoint,
    QUERY_RESULT_AVAILABLE:2,QUERY_RESULT:3,createQuery:()=>++created,beginQuery(){},endQuery(){},
    getQueryParameter:(_,p)=>p===2?available:2500000,deleteQuery(){deleted++;}};
  const timer=gpuTimer(gl), got=[];
  for(let i=0;i<8;i++){timer.begin();timer.end();}
  assert.equal(created,4);
  timer.poll(x=>got.push(x));assert.deepEqual(got,[]);
  available=true;timer.poll(x=>got.push(x));assert.deepEqual(got,[2.5,2.5,2.5,2.5]);
  timer.begin();timer.end();disjoint=true;timer.poll(x=>got.push(x));
  assert.equal(got.length,4);assert.equal(deleted,5);
  timer.dispose();assert.equal(timer.available(),false);
});

test("profile measures CPU and intervals but never invents unsupported GPU timing",()=>{
  let now=0;
  const profile=renderProfile(null,()=>now);
  profile.reset(20);
  const draw=()=>profile.draw(()=>{now+=3;},64);
  assert.equal(draw().gpu_p95,null);
  let result;
  for(let i=0;i<20;i++){now+=30;result=draw()||result;}
  assert.equal(result.frame_p95,33);assert.equal(result.cpu_p95,3);
  assert.equal(result.gpu_samples,0);assert.equal(result.heap_mb,64);
  now+=10000;profile.resume();assert.equal(draw().frame_p95,null);
  profile.dispose();
});

test("single in-flight worker frame copies PCM and drains before a preset load",async()=>{
  let worker,terminated=false;
  class FakeWorker{
    constructor(){worker=this;this.messages=[];}
    postMessage(m){this.messages.push(m);}
    terminate(){terminated=true;}
    ack(result){const m=this.messages.at(-1);this.onmessage({data:{id:m.id,result}});}
  }
  const canvas={width:960,height:540,transferControlToOffscreen:()=>({})};
  const r=workerRenderer(canvas,{WorkerClass:FakeWorker});
  const starting=r.init();worker.ack({heap_mb:32,gpu:"test"});await starting;
  assert.equal(r.gpu(),"test");
  const wave=new Uint8Array(512).fill(128), reports=[];
  assert.equal(r.frame(wave,1,x=>reports.push(x)),true);
  assert.equal(r.frame(wave,1,()=>assert.fail("queued second frame")),false);
  assert.notEqual(worker.messages.at(-1).wave,wave.buffer);
  let drained=false;
  const draining=r.drain().then(()=>drained=true);
  await Promise.resolve();assert.equal(drained,false);
  worker.ack({heap_mb:64,fps:30});await draining;
  assert.equal(reports.length,1);assert.equal(r.heap(),64);
  const loading=r.load("synthetic");worker.ack({heap_mb:65});await loading;
  const resizing=r.resize(640,360);
  r.dispose(true);
  await assert.rejects(resizing,/closed/);assert.equal(terminated,true);
});

test("worker fault rejects pending commands and prevents more PCM",async()=>{
  let worker, faults=0;
  class FakeWorker{constructor(){worker=this;}postMessage(){}terminate(){}}
  const r=workerRenderer({width:640,height:360,transferControlToOffscreen:()=>({})},
    {WorkerClass:FakeWorker,onFault:()=>faults++});
  const pending=r.init();
  worker.onmessage({data:{fault:"context lost"}});
  await assert.rejects(pending,/context lost/);
  assert.equal(r.frame(new Uint8Array(512),1,()=>{}),false);
  await assert.rejects(r.drain(),/failed/);
  assert.equal(faults,1);r.dispose(true);
});
