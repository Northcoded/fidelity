import test from "node:test";
import assert from "node:assert/strict";
import {lookahead} from "../app/js/projectm-lookahead.js";
test("prefetch reuses the next entry and abandons wrong directions",async()=>{
  let calls=[];
  const next=lookahead(async(index,signal)=>{calls.push([index,signal]);return index;});
  next.prime(3);next.prime(3);
  assert.equal(await next.take(3),3);
  assert.equal(calls.length,1);
  next.prime(4);await Promise.resolve();
  next.prime(7);await Promise.resolve();
  assert.equal(calls[1][1].aborted,true);
  assert.equal(await next.take(4),null);
  assert.equal(await next.take(7),7);
});
test("failed lookahead allows normal fetch",async()=>{
  const next=lookahead(()=>Promise.reject(Error("offline")));
  next.prime(1);assert.equal(await next.take(1),null);
});
