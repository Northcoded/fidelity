import test from "node:test";
import assert from "node:assert/strict";
import {settings} from "../app/js/scenes/projectm.js";
import {load, setOf} from "../app/js/scenes/index.js";

test("projectM is isolated from the automatic Feedback and Originals rotations",async t=>{
  const calls=[];
  t.mock.method(globalThis,"fetch",async path=>{calls.push(path);return {ok:false};});
  const scenes=await load(false,false);
  assert.deepEqual(scenes.filter(s=>setOf(s)==="projectm").map(s=>s.id),["projectm"]);
  assert.deepEqual(calls,["/api/feedback"]);
});

test("projectM sensitivity and timing persist independently and wrap",()=>{
  const saved=new Map([["projectm.gain",999],["scene","acid"]]);
  const controls=settings(saved);
  assert.equal(controls.state.gain,1);
  controls.rotate(-1);
  controls.gain(1);
  assert.deepEqual(settings(saved).state,{rotation:"Hold",gain:1.5});
  controls.rotate(-1);
  assert.equal(settings(saved).state.rotation,60);
  assert.equal(saved.get("scene"),"acid");
});

test("every entry plays once before wrap, including the last category",async()=>{
  const {collections,step}=await import("../app/js/scenes/projectm.js");
  const [all,zip,local,first,last]=collections(4,[["First",1351],["Last",8444]]);
  for(const group of [all,zip,local,first,last]){
    const seen=new Set();
    let index=group.start;
    for(let n=0;n<group.count;n++){
      seen.add(index);
      index=step(group,index,1);
    }
    assert.equal(seen.size,group.count);
    assert.equal(index,group.start);
    assert.equal(step(group,index,-1),group.start+group.count-1);
  }
  assert.equal(all.count,9799);
  assert.equal(zip.count,9795);
});

test("interval choices cover Hold, 10, 20, 30 and one minute",()=>{
  const controls=settings(new Map());
  for(const value of [10,20,30,60,"Hold",10]){
    assert.equal(controls.state.rotation,value);
    controls.rotate(1);
  }
});

test("long rotations bound timing reports without expiring other scenes",async()=>{
  const {benchmark}=await import("../app/js/benchmark.js");
  const timing=benchmark(new Map(),"test");
  timing.record("feedback-afterglow",30,540,true);
  for(let i=0;i<100;i++) timing.record("projectm:"+i,30,540,true);
  assert.equal(Object.keys(timing.data.rows).length,49);
  assert.ok(timing.data.rows["feedback-afterglow"]);
  assert.ok(timing.data.rows["projectm:99"]);
});
