import test from "node:test";
import assert from "node:assert/strict";
import {playHistory,qualifyingSeconds} from "../app/js/play-history.js";

function room(save) {
  let t=0, n=0, events=[];
  const history=playHistory({id:()=>`occurrence_${++n}`,wall:()=>10000+t,save:async event=>{
    events.push(event); return save?save(event):{ok:true};
  }});
  const song={id:1,began:0,song:{title:"One",artist:"Band",seconds:40}};
  return {events, song, history, async run(n, settings={}) {
    for(let i=0;i<n;i++){
      history.tick({now:t++,verified:song,audible:true,enabled:true,album:{id:"A",album:"Record"},...settings});
      await new Promise(setImmediate);
    }
  }};
}
test("only verified audible time counts, only once per occurrence",async()=>{
  const r=room();
  await r.run(25,{verified:null});
  await r.run(10);
  await r.run(30,{audible:false});
  await r.run(5,{verified:null});
  assert.equal(r.events.length,0);
  await r.run(15);
  assert.equal(r.events.length,1);
  assert.equal(r.events[0].heard,20);
  await r.run(50);
  assert.equal(r.events.length,1);
  r.song.id=2;
  await r.run(22);
  assert.equal(r.events.length,2);
});
test("off and cancelled history do not log; unknown tracks require four minutes",async()=>{
  const r=room();
  assert.equal(qualifyingSeconds(null),240);
  await r.run(50,{enabled:false});
  r.song.song.seconds=0;
  await r.run(100);
  r.history.clear();
  await r.run(240);
  assert.equal(r.events.length,0);
  await r.run(1);
  assert.equal(r.events.length,1);
});
test("a lost local response retries the same id",async()=>{
  let tries=0;
  const r=room(()=>{if(++tries===1) throw Error("lost"); return {ok:true};});
  await r.run(60);
  assert.equal(r.events.length,2);
  assert.equal(r.events[0].id,r.events[1].id);
});
