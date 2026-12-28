import test from "node:test";
import assert from "node:assert/strict";
import {audioFeatures,visualEnergy} from "../app/js/audio-features.js";
import {extendVisuals,validateVisual} from "../app/js/scenes/plugins.js";
import {tracePoints} from "../app/js/scenes/oscilloscope.js";
function mic(){return {music:true,bpm:120,energy:.65,env:()=>({kick:.8,hat:.35,horn:.4}),level:()=>.7,bands:n=>Array(n).fill(.5),wave:n=>Uint8Array.from({length:n},(_,i)=>128+i%10),phase:()=>.5};}
test("shared audio state uses one analyzer and is idempotent per render frame",()=>{
  let calls=0;
  const s=mic(), old=s.bands;s.bands=n=>(calls++,old(n));
  const a=audioFeatures(s),one=a.update(1,.033),two=a.update(1,.033);
  assert.strictEqual(one,two);assert.equal(calls,1);
  assert.equal(one.bpm,120);assert.equal(one.waveform.length,256);
  assert.ok(visualEnergy(one)>=0 && visualEnergy(one)<=1);
  assert.ok(a.update(2,.033).bass>one.bass);
});
test("empty wave and mono trace stay finite",()=>{
  assert.deepEqual(tracePoints(new Uint8Array()),[]);
  const points=tracePoints(Uint8Array.of(128,255,0),3);
  assert.equal(points.length,3); assert.ok(points.every(([x,y])=>Number.isFinite(x)&&Number.isFinite(y)));
});
test("only explicit, valid local visual packs extend the built-ins",()=>{
  const a={id:"record",name:"Record",height:1080,energy:.5,create(){}};
  const b={id:"oil",name:"Oil",height:540,energy:.5,create(){}};
  assert.equal(extendVisuals([a],[{id:"local",visuals:[b]}]).length,2);
  assert.equal(extendVisuals([a],[{id:"off",enabled:false,visuals:[b]}]).length,1);
  assert.throws(()=>extendVisuals([a],[{visuals:[a]}]),/Duplicate/);
  assert.throws(()=>validateVisual({...b,energy:2}),/Invalid/);
});
