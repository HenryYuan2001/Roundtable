'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {randomUUID} = require('node:crypto')
const {mkdtempSync, rmSync} = require('node:fs')
const {tmpdir} = require('node:os')
const {join} = require('node:path')
const {setImmediate} = require('node:timers/promises')
const {Workspace, RequestError, demo} = require('../src/workspace')

const fast = {model: 'fast', reasoningEffort: 'high'}
const deep = {model: 'deep', reasoningEffort: 'max'}
const request = (choice, room = 'cycle') => ({id: randomUUID(), kind: 'ask', body: 'Check the bound.', room, ...choice})
const room = (ws, actor = 'maya', id = 'cycle') => ws.state(actor, id).rooms.find(r => r.id === id)
const profile = ({model, reasoningEffort}) => ({model, reasoningEffort})
const denied = status => err => err instanceof RequestError && err.status === status

function provider() {
  return {
    ...fast, requiresBudget: true, calls: [],
    // These decoy rates must never be used for a catalog selection.
    rates: {input: 99, cached: 99, output: 99},
    catalog: [
      {model: 'fast', efforts: ['high', 'xhigh'], defaultEffort: 'xhigh', rates: {input: 1, cached: 0.5, output: 2}},
      {model: 'deep', efforts: ['xhigh', 'max'], defaultEffort: 'max', rates: {input: 5, cached: 2, output: 10}}
    ],
    async reply(turn) {
      this.calls.push(turn)
      await setImmediate()
      const usage = {inputTokens: 1000, cachedInputTokens: 200, outputTokens: 400}
      turn.onUsage({...usage, rates: this.rates, model: 'ignored'})
      turn.onUsage(usage)
      return {reply: 'Here is the bound.', sessionId: 'session-' + turn.threadId}
    }
  }
}

function setup(t, model = provider(), file = ':memory:') {
  const ws = new Workspace(file, () => {}, model, 1)
  t.after(() => ws.close())
  return ws
}

test('members can change models on one native session and pay only the selected rates for each delta', async t => {
  const ws = setup(t)
  const first = request()
  ws.command('maya', first)
  const pending = room(ws).turns.at(-1)
  assert.equal(pending.status, 'running')
  assert.deepEqual(profile(pending), fast)
  await setImmediate()
  assert.equal(room(ws).costs.turn, 0.0017)
  const second = request(deep)
  ws.command('alex', second)
  const {calls, catalog} = ws.provider
  assert.deepEqual(calls.map(profile), [fast, deep])
  assert.equal(calls[1].sessionId, 'session-cycle')
  assert.equal(calls[1].actor, 'Alex Rivera')
  assert.equal(Object.hasOwn(calls[1], 'rates'), false)
  catalog[1].rates.output = 1000
  await setImmediate()
  assert.deepEqual(room(ws, 'alex').costs, {turn: 0.0084, group: 0.0101, thread: 0.0101, member: 0.0084})
  assert.equal(room(ws).costs.member, 0.0017)
  assert.deepEqual(room(ws).turns.map(profile), [fast, deep])
  assert.deepEqual(ws.ledger.events().map(e => [e.model, e.actor, e.rates.output]), [['fast', 'maya', 2], ['deep', 'alex', 10]])
  ws.command('jordan', request())
  await setImmediate()
  assert.deepEqual(profile(calls[2]), fast)
  assert.equal(room(ws).costs.group, 0.0118)
})

test('forked history retains model labels while imported answers and discussion acquire no model or charge', async t => {
  const ws = setup(t)
  const id = randomUUID()
  ws.command('maya', {kind: 'import', id, body: 'My study', source: 'Codex', turns: [{body: 'Why?', reply: 'Observe.'}]})
  ws.command('alex', {id: randomUUID(), kind: 'post', room: id, body: 'Interesting.'})
  const follow = request(deep, id)
  ws.command('alex', follow)
  await setImmediate()
  const original = room(ws, 'alex', id)
  for (const row of [original.turns[0], original.posts[0]]) {
    assert.equal(Object.hasOwn(row, 'model'), false)
    assert.equal(Object.hasOwn(row, 'reasoningEffort'), false)
  }
  const fork = randomUUID()
  ws.command('jordan', {kind: 'fork', id: fork, room: id, point: follow.id, body: 'Second path'})
  assert.equal(room(ws, 'jordan', fork).costs.thread, 0)
  ws.command('jordan', request(fast, fork))
  await setImmediate()
  const branch = room(ws, 'jordan', fork)
  assert.equal(branch.turns[0].source, 'Codex')
  assert.equal(Object.hasOwn(branch.turns[0], 'model'), false)
  assert.deepEqual(branch.turns.slice(1).map(profile), [deep, fast])
  assert.equal(branch.turns[1].inherited, 1)
  assert.equal(ws.provider.calls[1].forkHistory.length, 2)
  assert.equal(branch.costs.thread, 0.0017)
  assert.equal(branch.costs.group, 0.0101)
})

test('invalid, partial, unpriced and forged model settings create no run, message, receipt or usage', t => {
  const ws = setup(t)
  for (const choice of [
    {model: 'fast'}, {reasoningEffort: 'high'}, {...fast, model: 'other'}, {...fast, reasoningEffort: 'max'},
    {...fast, model: ['fast']}, {...fast, model: null}, {...deep, reasoningEffort: undefined},
    {...fast, reasoningEffort: 1}, {...fast, rates: {input: 0}}, {...fast, effort: 'max'},
    {...fast, modelProvider: 'custom'}, {...fast, model: '__proto__'}
  ]) assert.throws(() => ws.command('maya', request(choice)), denied(400))
  for (const kind of ['create', 'post', 'fork', 'import']) {
    const cmd = {...request(fast), kind}
    if (kind === 'fork') cmd.point = 'some-message'
    if (kind === 'import') {
      delete cmd.room
      cmd.source = 'Text'
      cmd.turns = [{body: 'Test', reply: 'Test'}]
    }
    assert.throws(() => ws.command('maya', cmd), denied(400))
  }
  ws.provider.catalog[0].rates.input = NaN
  assert.throws(() => ws.command('maya', request(fast)), denied(503))
  assert.equal(ws.provider.calls.length, 0)
  assert.equal(room(ws).turns.length, 0)
  assert.equal(room(ws).costs.group, 0)
  assert.equal(ws.all('SELECT id FROM receipts').length, 0)
  assert.equal(ws.running.size, 0)
})

test('selected and default receipts preserve identity and historical charges across restarts and catalog changes', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'team-choice-'))
  let restarted
  t.after(() => { restarted?.close(); rmSync(dir, {recursive: true, force: true}) })
  const file = join(dir, 'pilot.sqlite')
  const chosen = request(deep)
  const implicit = request()
  const ws = new Workspace(file, () => {}, provider(), 1)
  try {
    ws.command('alex', chosen)
    assert.equal(ws.command('alex', chosen).replay, true)
    await setImmediate()
    ws.command('maya', implicit)
    await setImmediate()
    assert.throws(() => ws.command('alex', {...chosen, ...fast}), denied(409))
    assert.throws(() => ws.command('alex', {...chosen, reasoningEffort: 'xhigh'}), denied(409))
    assert.throws(() => ws.command('maya', chosen), denied(409))
    assert.equal(ws.provider.calls.length, 2)
  } finally { ws.close() }
  const replacement = provider()
  replacement.catalog.pop()
  replacement.catalog[0].rates.input = 300
  replacement.reasoningEffort = 'xhigh'
  restarted = new Workspace(file, () => {}, replacement, 1)
  assert.equal(restarted.command('alex', chosen).replay, true)
  assert.equal(restarted.command('maya', implicit).replay, true)
  assert.deepEqual(room(restarted).turns.map(profile), [deep, fast])
  assert.equal(room(restarted).costs.group, 0.0101)
  assert.equal(replacement.calls.length, 0)
})

test('legacy providers and demo messages retain their original shape, and a configured demo can select a model', async t => {
  const legacy = provider()
  delete legacy.catalog
  const ws = setup(t, legacy)
  assert.throws(() => ws.command('maya', request(fast)), denied(400))
  ws.command('maya', request())
  await setImmediate()
  assert.equal(Object.hasOwn(legacy.calls[0], 'model'), false)
  assert.equal(Object.hasOwn(room(ws).turns[0], 'model'), false)
  const preview = setup(t, {...demo, reasoningEffort: 'high', catalog: [
    {model: 'demo-only', efforts: ['high'], defaultEffort: 'high', rates: demo.rates},
    {model: 'deep', efforts: ['max'], defaultEffort: 'max', rates: demo.rates}
  ]})
  assert.equal(Object.hasOwn(room(preview).turns[0], 'model'), false)
  preview.command('maya', {...request(deep), body: 'What about 14 nodes?'})
  assert.deepEqual(profile(room(preview).turns.at(-1)), deep)
  assert.equal(preview.ledger.events()[0].model, 'deep')
  assert.equal(preview.provider.model, 'demo-only')
})

test('the model endpoint requires membership and publishes only names, efforts and unit rates', async t=>{
  const {createPilot}=require('../server')
  const p=provider()
  p.catalog[0].internalNote='private lab settings'
  const app=createPilot({paired:true,provider:p,limitUsd:5})
  t.after(()=>app.close())
  const origin=await app.listen()
  assert.equal((await fetch(origin+'/api/models')).status,401)
  const {token}=await (await fetch(origin+'/api/join',{method:'POST',headers:{
    Origin:origin,'Content-Type':'application/json'
  },body:JSON.stringify({invite:[...app.invites.keys()][0]})})).json()
  const res=await fetch(origin+'/api/models',{headers:{Authorization:'Bearer '+token}})
  assert.equal(res.status,200)
  const value=await res.json()
  assert.equal(value.preview,false)
  assert.equal(value.model,p.model)
  assert.deepEqual(value.models,p.catalog.map(({model,defaultEffort,efforts,rates})=>({model,defaultEffort,efforts,rates})))
  assert.ok(!JSON.stringify(value).includes('private lab settings'))
})
