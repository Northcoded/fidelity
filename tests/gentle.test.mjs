import test from "node:test";
import assert from "node:assert/strict";
import {director} from "../app/js/director.js";
import {gentleSignal,gentleAudio} from "../app/js/gentle.js";

test("gentle motion swells instead of jumping, and still reads the real listener",()=>{
  const beat=ago=>ago%.5<.05?1:.1;
  const real={music:true,bpm:120,energy:.4,env:ago=>({kick:beat(ago),hat:beat(ago),horn:.5,pad:.5}),wave:n=>new Uint8Array(n).fill(228),phase:()=>.3};
  const calm=gentleSignal(real);
  const spread=s=>{const v=Array.from({length:50},(_,i)=>s.env(i*.01).kick);return Math.max(...v)-Math.min(...v);};
  assert.ok(spread(calm)<spread(real)*.35);
  assert.equal(calm.phase(),-1);
  assert.equal(calm.bpm,0);
  assert.equal(calm.wave(4)[0],173);
  real.music=false; real.energy=.9;
  assert.equal(calm.music,false);
  assert.equal(calm.energy,.9);
});

test("gentle audio softens hits, drops surprises and advances once per update",()=>{
  let t=0;
  const audio={current:{bass:0,mid:0,treble:0,level:0,motion:0,onset:0,energy:.5,waveform:new Uint8Array([28]),bands:[],structure:{event:"drop",build:1,bar:3}}};
  const calm=gentleAudio(audio,()=>t);
  calm.current;
  t=.1; audio.current={...audio.current,bass:1,onset:1};
  const first=calm.current;
  assert.ok(first.bass>0&&first.bass<.3&&first.onset<.1);
  t=5;
  assert.equal(calm.current,first);
  assert.deepEqual(first.structure,{event:null,build:0,bar:3});
  assert.equal(first.energy,.5);
});

test("a visual that gentle motion rules out is never picked",()=>{
  let t=0, picked=0;
  const crew=director([{id:"record",energy:.1},{id:"acid",energy:.35},{id:"ink",energy:.3}],()=>t,Math.random);
  crew.side(); crew.changed("record");
  for(let i=0;i<200;i++){
    t+=1000;crew.song();
    const to=crew.tick({current:"record",energy:.35,likes:{acid:0},quiet:true,busy:false});
    assert.notEqual(to,"acid");
    if(to)picked++;
  }
  assert.ok(picked>20,"picked "+picked);
});
