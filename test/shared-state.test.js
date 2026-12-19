'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { setImmediate, setTimeout: wait } = require('node:timers/promises')
const { join } = require('node:path')
const { mkdirSync, rmSync } = require('node:fs')
const { Workspace } = require('../src/workspace')

const rates = { input: 1, cached: 0.5, output: 2 }
const usage = inputTokens => ({ inputTokens, cachedInputTokens: 0, outputTokens: 0 })
const request = (room = 'cycle') => ({ id: randomUUID(), room, kind: 'ask', body: 'Next question' })
const view = (ws, room = 'cycle', actor = 'maya') => ws.state(actor, room).rooms.find(r => r.id === room)
const latest = ws => view(ws).turns.at(-1)
const family = 'ab'.repeat(32)
const base = n => ({ turnId: 'native-turn-' + n, inputTokens: 100 * n, cachedInputTokens: 10 * n, outputTokens: 3 * n, family })

// Test explicit delivery order without a browser, credentials or a model.
function fixture(t, options = {}, limit = 5, persistent = false) {
  let ws, changes = 0, file = ':memory:'
  if (persistent) {
    const dir = join(__dirname, '..', 'data')
    mkdirSync(dir, { recursive: true })
    file = join(dir, 'shared-state-' + randomUUID() + '.sqlite')
  }
  const runs = []
  const provider = {
    model: 'synthetic', rates, requiresBudget: true, ...options,
    reply(input) {
      const done = Promise.withResolvers()
      runs.push({ ...input, finish: (answer = {}) => done.resolve({ reply: 'Verified answer', ...answer }) })
      return done.promise
    }
  }
  const restart = () => {
    ws?.close()
    ws = new Workspace(file, () => changes++, provider, limit)
    return ws
  }
  t.after(() => {
    ws.close()
    if (persistent) rmSync(file, { force: true })
  })
  return { ws: restart(), runs, provider, restart, revisions: () => changes }
}

test('live snapshots coalesce, stay scoped to the active turn and disappear on completion', async t => {
  const { ws, runs, revisions } = fixture(t)
  const other = randomUUID()
  ws.command('alex', { id: other, kind: 'create', body: 'Independent' })
  const cmd = request()
  ws.command('maya', cmd)
  const before = revisions()
  const { onProgress, finish } = runs[0]
  onProgress({ progress: 'Checking a result', toolLog: 'private log' })
  for (let i = 0; i <= 100; i++) onProgress({ preview: 'Partial text ' + i })
  assert.equal(revisions(), before)
  await wait(170)
  assert.equal(revisions(), before + 1)
  for (const who of ['maya', 'alex']) {
    const turn = view(ws, 'cycle', who).turns.at(-1)
    assert.equal(turn.preview, 'Partial text 100')
    assert.equal(turn.progress, 'Checking a result')
    assert.equal(turn.reply, null)
    assert.equal(turn.actor, 'maya')
    assert.equal(turn.toolLog, undefined)
  }
  assert.doesNotMatch(JSON.stringify(ws.state('alex', other)), /Partial text|Checking a result/)
  assert.doesNotMatch(JSON.stringify(ws.transcript('cycle')), /Partial text|Checking a result/)
  assert.throws(() => ws.command('alex', { id: randomUUID(), kind: 'fork', room: 'cycle', point: cmd.id }), { status: 400 })
  finish()
  await setImmediate()
  assert.equal(latest(ws).reply, 'Verified answer')
  assert.equal(latest(ws).preview, undefined)
  assert.equal(latest(ws).progress, undefined)
  ws.command('alex', request())
  onProgress({ preview: 'late text' })
  assert.equal(latest(ws).preview, undefined)
  assert.doesNotMatch(JSON.stringify(runs[1].history), /Partial text|Checking a result|late text/)
  runs[1].finish()
  await setImmediate()
})

test('stopping a turn immediately removes progress and blocks late previews and charges', async t => {
  const { ws, runs, revisions } = fixture(t)
  const cmd = request()
  ws.command('maya', cmd)
  const run = runs[0]
  run.onProgress({ progress: 'Working', preview: 'Transient result' })
  assert.throws(() => ws.stop('alex', cmd.id), { status: 403 })
  ws.stop('maya', cmd.id)
  run.onProgress({ preview: 'Late text' })
  run.onUsage(usage(1000))
  assert.equal(latest(ws).preview, undefined)
  assert.equal(latest(ws).progress, undefined)
  run.finish()
  await setImmediate()
  assert.equal(latest(ws).status, 'stopped')
  assert.equal(view(ws).costs.group, 0)
  assert.ok(ws.policy().paused)
  const after = revisions()
  await wait(160)
  assert.equal(revisions(), after)
})

test('private checkpoints survive restart and native forks refer to the selected original turn', async t => {
  const { ws, runs, restart, provider } = fixture(t, {}, 10, true)
  const first = request()
  ws.command('maya', first)
  assert.equal(runs[0].nativeBase, null)
  assert.equal(runs[0].forkFrom, null)
  runs[0].onUsage(usage(500))
  runs[0].finish({ sessionId: 'native-original', nativeBase: { ...base(1), privateData: 'never persist' } })
  await setImmediate()
  const reopened = restart()
  const checks = []
  provider.canContinue = (...args) => { checks.push(args); return true }
  assert.equal(reopened.command('maya', first).replay, true)
  wsCheckPrivacy(reopened)
  reopened.command('alex', request())
  assert.deepEqual(checks[0], ['cycle', 'native-original', base(1)])
  assert.deepEqual(runs[1].nativeBase, base(1))
  assert.equal(runs[1].forkFrom, null)
  runs[1].onUsage(usage(200))
  runs[1].finish({ sessionId: 'native-original', nativeBase: base(2) })
  await setImmediate()
  assert.equal(view(reopened).costs.group, 0.0007)
  const original = { ...base(1), threadId: 'cycle', sessionId: 'native-original' }
  provider.validateForkHistory = () => { throw new Error('Test snapshot limit') }
  provider.canFork = source => {
    assert.deepEqual(source, original)
    return true
  }
  const fork = (room, point) => {
    const id = randomUUID()
    reopened.command('alex', { id, kind: 'fork', room, point })
    return id
  }
  const branch = fork('cycle', first.id)
  const nested = fork(branch, first.id)
  reopened.command('alex', request(nested))
  assert.deepEqual(runs[2].forkFrom, original)
  assert.equal(runs[2].nativeBase, null)
  assert.equal(runs[2].sessionId, null)
  runs[2].onUsage(usage(30))
  runs[2].finish({ sessionId: 'native-branch', nativeBase: base(3) })
  await setImmediate()
  assert.equal(view(reopened, nested).costs.thread, 0.00003)
  reopened.command('maya', request(nested))
  assert.equal(runs[3].forkFrom, null)
  assert.deepEqual(runs[3].nativeBase, base(3))
  runs[3].finish({ sessionId: 'native-branch', nativeBase: base(4) })
  await setImmediate()
  assert.deepEqual(reopened.nativeBase('cycle'), base(2))
  wsCheckPrivacy(reopened)
  provider.canContinue = () => false
  assert.throws(() => reopened.command('alex', request()), /unavailable.*Fork/)
  assert.equal(runs.length, 4)
  function wsCheckPrivacy(db) {
    assert.doesNotMatch(JSON.stringify(db.state('maya')), /native-original|native-branch|native-turn-|never persist|abababab/)
    assert.throws(() => db.command('alex', { ...request(), nativeBase: base(1) }), { status: 400 })
    assert.throws(() => db.command('maya', { ...request(), forkFrom: {} }), { status: 400 })
  }
})

test('missing or invalid counters and a changed runtime cannot replace a completed checkpoint', async t => {
  const { ws, runs } = fixture(t)
  const sessionId = 'native-session'
  ws.command('maya', request())
  runs[0].finish({ sessionId, nativeBase: base(2) })
  await setImmediate()
  for (const invalid of [undefined, base(1), base(2), { ...base(3), inputTokens: 1 },
    { ...base(3), turnId: '' }, { ...base(3), family: '../path' }, { ...base(3), family: '1'.repeat(64) }]) {
    ws.pause(false)
    ws.command('alex', request())
    runs.at(-1).finish({ sessionId, nativeBase: invalid })
    await setImmediate()
    assert.equal(latest(ws).status, 'failed')
    assert.equal(latest(ws).reply, null)
    assert.ok(ws.policy().paused)
    assert.deepEqual(ws.nativeBase('cycle'), base(2))
    assert.equal(ws.all('SELECT * FROM native_turns').length, 1)
  }
})

test('parallel lab turns reserve only outstanding costs and preserve one writer per room', async t => {
  const { ws, runs } = fixture(t, { maxConcurrent: 3, reserveUsd: 1 }, 2.4)
  const [a,b,c] = ['cycle',randomUUID(),randomUUID()]
  for (const id of [b,c]) ws.command('alex', { id, kind: 'create' })
  const first = request(a)
  ws.command('maya', first)
  runs[0].onUsage(usage(300000))
  assert.equal(ws.policy().maxParallel, 3)
  assert.equal(ws.policy().reserveBlocked, false)
  assert.throws(() => ws.command('alex', request(a)), { status: 409 })
  ws.command('alex', request(b))
  runs[1].onUsage(usage(200000))
  assert.equal(ws.policy().reserveBlocked, true)
  assert.equal(ws.command('maya', first).replay, true)
  const pending = request(c)
  assert.throws(() => ws.command('alex', pending), /reservation/)
  assert.equal(runs.length, 2)
  runs[0].finish()
  await setImmediate()
  assert.equal(ws.policy().reserveBlocked, false)
  assert.equal(ws.command('alex', pending).replay, false)
  runs[2].onUsage(usage(1200000))
  runs[2].onUsage(usage(1200000))
  runs[2].finish()
  runs[1].finish()
  await setImmediate()
  assert.deepEqual(view(ws, c, 'alex').costs, { group: 1.7, thread: 1.2, turn: 1.2, member: 1.4 })
  assert.equal(ws.policy().reached, false)
  assert.equal(ws.policy().reserveBlocked, true)
  assert.throws(() => ws.command('maya', request()), /reservation/)
  ws.command('maya', { ...request(), kind: 'post' })
  assert.equal(view(ws).posts.length, 1)
})

test('parallel spending requires explicit configuration and enforces the active turn limit', async t => {
  for (const settings of [{maxConcurrent:2}, {maxConcurrent:0}, {maxConcurrent:17}, {maxConcurrent:1.2},
    {maxConcurrent:2,reserveUsd:0}, {maxConcurrent:2,reserveUsd:Infinity}, {maxConcurrent:2,reserveUsd:6}]) {
    assert.throws(() => new Workspace(':memory:', () => {}, settings, 5), /Parallel runs/)
  }
  const { ws, runs } = fixture(t, { maxConcurrent: 2, reserveUsd: 0.2 }, 1)
  const b = randomUUID(), c = randomUUID()
  for (const id of [b,c]) ws.command('maya', { id, kind: 'create' })
  ws.command('maya', request())
  ws.command('alex', request(b))
  assert.equal(ws.policy().reserveBlocked, false)
  assert.throws(() => ws.command('jordan', request(c)), /active lab run/)
  runs[0].finish()
  runs[1].finish()
  await setImmediate()
  assert.equal(ws.policy().reserveBlocked, false)
})
