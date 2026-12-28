import test from "node:test";
import assert from "node:assert/strict";
import {menuNavigation,groupRows} from "../app/js/menu.js";
import {benchmark,presetIndex,slowPreset} from "../app/js/benchmark.js";
const rows=[{name:"Visual",value:"Acid"},{name:"Preset",value:"One"},{name:"Listening history",group:"Listening",value:"Off"},{name:"Phone remote",group:"System"}];
test("menu groups, row focus, changing scene options and back",()=>{
  const n=menuNavigation();
  assert.equal(groupRows(rows).length,3);
  n.key("ok",rows); n.key("down",rows);
  assert.equal(n.key("left",rows).row.name,"Preset");
  assert.equal(n.state(rows.filter(r=>r.name!=="Preset")).row.name,"Visual");
  n.key("back",rows); n.key("up",rows); n.key("ok",rows);
  assert.equal(n.key("right",rows),undefined);
  assert.equal(n.key("ok",rows).row.name,"Phone remote");
  n.key("back",rows); assert.equal(n.key("back",rows),"close");
});
test("slow Pi presets survive an update and explicit retesting clears them",()=>{
  const saved=new Map(), old=benchmark(saved,"a");
  old.record("acid:fast",30,360,true);
  old.record("acid:slow",2,360,true);
  old.record("acid:high",5,540,true);
  old.record("acid:quiet",2,360,false);
  const next=benchmark(saved,"b");
  assert.deepEqual(Object.keys(next.data.rows),["acid:slow"]);
  const names=[["slow"],["fast"],["other"]];
  const blocked=k=>slowPreset(next.data.rows["acid:"+k]);
  assert.equal(presetIndex(names,0,1,blocked,["slow"]),1);
  assert.equal(presetIndex(names,0,-1,blocked),2);
  assert.equal(presetIndex(names,1,1,blocked,["other"]),2);
  assert.equal(presetIndex(names,0,1,()=>true),-1);
  next.reset();assert.equal(blocked("slow"),false);
});

test("Acid rotates past slow presets without a dual-render fade on Pi",async t=>{
  const {default:acid}=await import("../app/js/scenes/acid.js");
  const loaded=[];
  const visualizer={loadPreset:(preset,fade)=>loaded.push([preset.id,fade]),render(){}};
  const {HOUSE}=await import("../app/js/palette.js");
  const saved=new Map(), timing=benchmark(saved,"v");
  timing.record("acid:bad",3,360,true);
  const original=globalThis.window;
  t.after(()=>{globalThis.window=original;});
  globalThis.window={butterchurn:{createVisualizer:()=>visualizer}};
  t.mock.method(globalThis,"fetch",async()=>({ok:true,json:async()=>({bad:{id:"bad"},a:{id:"a"},b:{id:"b"}})}));
  t.mock.method(Math,"random",()=>0);
  const run=acid.create({canvas:{getContext:()=>({getExtension:()=>null})},
    signal:{wave:()=>new Uint8Array(1024)},palette:HOUSE,saved,timing,rich:false});
  await new Promise(setImmediate);
  run.artwork({palette:{...HOUSE}});
  assert.equal(loaded.length,1);
  for(const time of [1,26,51])run.frame(time,.033);
  assert.deepEqual(loaded,[["a",0],["b",0],["a",0]]);
  timing.record("acid:a",4,360,true);
  assert.equal(run.skipSlow(),true);
  assert.equal(run.presetKey(),"acid:b");
  run.dispose();
});
