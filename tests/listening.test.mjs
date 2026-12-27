import test from "node:test";
import assert from "node:assert/strict";
import { cardTimer, pacer, tune } from "../app/js/listening.js";
test("track starts, recall and periodic boundaries use elapsed time", () => {
  const card = cardTimer();
  card.song(100);
  assert.equal(card.visible(60099,"Automatic"),true);
  assert.equal(card.visible(60100,"Automatic"),false);
  assert.equal(card.visible(60100,"Always"),true);
  assert.equal(card.visible(15100,"Periodic"),false);
  assert.equal(card.visible(120100,"Periodic"),true);
  card.recall(121000);
  assert.equal(card.visible(135999,"Minimal"),true);
  assert.equal(card.visible(136000,"Minimal"),false);
  card.song(140000);
  assert.equal(card.visible(140001,"Automatic"),true);
  assert.equal(card.visible(140001,"Minimal"),false);
});
test("pace at 30 on both common TV refresh rates", () => {
  for(const hz of [50,60]) {
    const due = pacer();
    const times = Array.from({length:hz*10}, (_,i)=>100+i*1000/hz);
    assert.equal(times.filter(t=>due(t,30)).length,300);
    assert.ok(due(30000,30));
    assert.ok(!due(30001,30));
  }
});
test("adaptive detail has a lower floor on the Pi", () => {
  assert.equal(tune(720,19,true),540);
  assert.equal(tune(540,5,true),360);
  assert.equal(tune(540,5,false),540);
  assert.equal(tune(360,2,true),360);
});
