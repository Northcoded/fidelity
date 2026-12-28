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
  assert.equal(settings(saved).state.rotation,120);
  assert.equal(saved.get("scene"),"acid");
});
