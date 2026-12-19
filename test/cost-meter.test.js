const test = require('node:test')
const assert = require('node:assert/strict')
const ProjectMeter = require('../src/cost-meter.js')
const pricing = {model:'mock',input:2,cached:0.25,output:8}
const totals = (inputTokens=0,cachedInputTokens=0,outputTokens=0) =>
  ({inputTokens,cachedInputTokens,outputTokens,reasoningOutputTokens:0})
const event = (total,threadId='x',turnId='turn1') => ({threadId,turnId,tokenUsage:{total}})
function setup(){
  const m = new ProjectMeter()
  m.register('x',totals())
  return m
}
test('counts cache discounts, includes reasoning only once and ignores last',()=>{
  const m=setup(), e=event({...totals(1000,400,500),reasoningOutputTokens:400})
  e.tokenUsage.last=totals(1,0,1)
  m.record(e,'a',pricing)
  assert.equal(m.estimate(),0.0053)
})
test('multiple events within a turn, duplicate delivery and replay',()=>{
  const m=setup(), a=event(totals(1000,0,0)), b=event(totals(1500,0,20))
  m.record(a,'a',pricing)
  assert.equal(m.record(a,'a',pricing),null)
  m.record(b,'a',pricing)
  assert.throws(()=>m.record(a,'a',pricing),/Stale/)
  assert.equal(m.estimate(),0.00316)
})
test('separate members, threads and price changes, no historical charges on resume',()=>{
  const m=setup()
  m.record(event(totals(1000)),'a',pricing)
  m.record(event(totals(1010),'x','turn2'),'b',{...pricing,input:1})
  m.register('y',totals(6000,100,200))
  m.record(event(totals(6100,100,200),'y','turn3'),'a',pricing)
  assert.equal(m.estimate({threadId:'x'}),0.00201)
  assert.equal(m.estimate({actor:'a'}),0.0022)
  assert.equal(m.estimate({turnId:'turn2'}),0.00001)
  assert.equal(m.estimate(),0.00221)
})
test('reject invalid counters, missing actor, unknown baseline or rates without moving the meter',()=>{
  const m=setup()
  assert.throws(()=>m.register('x',totals()))
  assert.throws(()=>m.record(event(totals(1),'y'),'a',pricing))
  assert.throws(()=>m.record(event(totals(1,2)),'a',pricing))
  assert.throws(()=>m.record(event(totals(12)),null,pricing))
  assert.throws(()=>m.record(event(totals(7)),'a',{}))
  assert.throws(()=>m.record(event(undefined),'a',pricing))
  assert.equal(m.estimate(),0)
  m.record(event(totals(20)),'a',pricing)
  assert.equal(m.estimate(),0.00004)
})
