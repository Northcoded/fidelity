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

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(condition,timeout=3000) {
  const end=Date.now()+timeout;
  while(!condition()) {
    if (Date.now()>end) throw Error("Timed out");
    await delay(10);
  }
}

test("kiosk coalesces preset presses, waits for durable acknowledgement and reports a render fault",async t=>{
  const {default:projectm,presetIdentity}=await import("../app/js/scenes/projectm.js");
  const calls=[], loads=[], events=[];
  const memory=new Float32Array(1024);
  let acknowledge;
  t.mock.method(globalThis,"fetch",async (path,opts)=>{
    if (path==="/api/projectm/recovery" && opts?.method==="POST") {
      const body=JSON.parse(opts.body);
      events.push(body);
      calls.push(body.action);
      if(body.action==="prepare" && !acknowledge) {
        await new Promise(resolve=>{acknowledge=resolve;});
      }
      return {ok:true,json:async()=>({ok:true})};
    }
    return {ok:true,json:async()=>path==="/api/projectm"?[]:path==="/api/projectm/pack"?{groups:[]}:{}};
  });
  const oldWindow=globalThis.window, oldDocument=globalThis.document;
  globalThis.window={KoelProjectM:async()=>({
    HEAPF32:memory,
    cwrap: name=>name.endsWith("_init")?()=>0:text=>{calls.push("load");loads.push(text);},
    _malloc:()=>4,_free(){},_koel_projectm_destroy(){},
    _koel_projectm_add_pcm(){},_koel_projectm_render(){},_koel_projectm_resize(){},
  })};
  globalThis.document={createElement:()=>({style:{},remove(){}})};
  t.after(()=>{globalThis.window=oldWindow;globalThis.document=oldDocument;});
  const saved=new Map();
  const run=projectm.create({canvas:{width:960,height:540,after(){}},signal:{wave:()=>new Uint8Array(512).fill(128)},saved,kiosk:true});
  await until(()=>acknowledge);
  assert.equal(loads.length,0,"WASM must not load before prepare is acknowledged");
  acknowledge();
  await until(()=>loads.length===1);
  for(let i=0;i<12;i++) run.frame(i/30,1/30);
  await until(()=>calls.includes("ready"));
  assert.equal(events[0].entry.key,await presetIdentity(loads[0]));
  assert.equal(saved.get("projectm.cursor").index,0);
  run.nextPreset(1); run.nextPreset(1); run.nextPreset(1);
  await until(()=>loads.length===2);
  assert.equal(events.filter(e=>e.action==="prepare").length,2);
  assert.equal(events.filter(e=>e.action==="prepare")[1].entry.index,3);
  assert.equal(run.diagnostics().loads,2);
  run.fault(Error("Graphics context lost"));
  run.dispose();
  await until(()=>calls.includes("fault"));
  assert.equal(events.at(-1).token,events.filter(e=>e.action==="prepare").at(-1).token);
  assert.equal(calls.includes("clear"),false);
});
