'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { mkdtempSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { setImmediate } = require('node:timers/promises')
const { Workspace } = require('../src/workspace')
const { CodexProvider } = require('../src/codex-provider')
const { createPilot } = require('../server')

const selection = (length = 2) => ({
  id: randomUUID(), kind: 'import', source: 'Codex', body: 'Shared excerpt',
  turns: Array.from({ length }, (_, i) => ({ body: 'Question ' + i, reply: '  Edited reply ' + i + '\n' }))
})
const action = (kind, room, body, point) => ({ id: randomUUID(), kind, room, body, point })
const room = (db, id) => db.state('alex', id).rooms.find(r => r.id === id)

function mockProvider() {
  return {
    model: 'mock', requiresBudget: true, rates: { input: 1, cached: 0.5, output: 2 }, calls: [],
    validateForkHistory: CodexProvider.prototype.validateForkHistory,
    async reply({ onUsage, ...request }) {
      this.calls.push(request)
      onUsage({ inputTokens: 1000, cachedInputTokens: 0, outputTokens: 500 })
      return { sessionId: 'mock-' + request.threadId, reply: 'Group answer' }
    }
  }
}

test('import publishes complete attributed turns once, at zero cost, even while spending is paused', t => {
  const model = mockProvider()
  let revisions = 0
  const db = new Workspace(':memory:', () => revisions++, model, 1)
  t.after(() => db.close())
  db.pause(true)
  const cmd = selection(100)
  assert.deepEqual(db.command('maya', cmd), { id: cmd.id, replay: false })
  assert.equal(db.command('maya', { ...cmd, turns: cmd.turns.map(({ body, reply }) => ({ reply, body })) }).replay, true)
  assert.throws(() => db.command('alex', cmd), { status: 409 })
  assert.throws(() => db.command('maya', { ...cmd, turns: cmd.turns.slice(1) }), { status: 409 })
  assert.throws(() => db.command('maya', { ...cmd, source: 'Text' }), { status: 409 })
  assert.throws(() => db.command('maya', { ...cmd, body: 'Different title' }), { status: 409 })
  assert.throws(() => db.command('alex', action('ask', cmd.id, 'Follow up')), { status: 409 })
  assert.equal(revisions, 2)
  const shared = room(db, cmd.id)
  assert.equal(shared.source, cmd.source)
  assert.equal(shared.author, 'maya')
  assert.equal(shared.parent, null)
  assert.equal(shared.busy, false)
  assert.deepEqual(shared.posts, [])
  assert.deepEqual(shared.costs, { turn: 0, member: 0, thread: 0, group: 0 })
  assert.deepEqual(shared.turns.map(({ body, reply }) => ({ body, reply })), cmd.turns)
  assert.equal(new Set(shared.turns.map(m => m.id)).size, 100)
  for (const m of shared.turns) {
    assert.equal(m.source, 'Codex')
    assert.equal(m.actor, 'maya')
    assert.equal(m.status, 'done')
    assert.equal(m.file, null)
    assert.deepEqual(m.quotes, [])
  }
  assert.equal(model.calls.length, 0)
  assert.doesNotMatch(db.get('SELECT request FROM receipts WHERE id=?', cmd.id).request, /Question|Edited reply/)
})

test('a different member continues the whole selection once, then can fork at an imported or native turn', async t => {
  const model = mockProvider()
  const db = new Workspace(':memory:', () => {}, model, 1)
  t.after(() => db.close())
  const cmd = { ...selection(20), source: 'ChatGPT', body: 'New research' }
  db.command('maya', cmd)
  db.command('jordan', action('post', cmd.id, 'Keep in discussion'))
  db.command('alex', action('ask', cmd.id, 'Check this result'))
  await setImmediate()
  const prefix = cmd.turns.map(t => ({ ...t, source: 'ChatGPT', author: 'Maya Chen', quotes: [] }))
  const [first] = model.calls
  assert.deepEqual(first.forkHistory, prefix)
  assert.equal(first.actor, 'Alex Rivera')
  assert.equal(first.sessionId, null)
  assert.deepEqual(first.history, prefix.slice(-12))
  assert.doesNotMatch(JSON.stringify(first), /Keep in discussion/)
  const shared = room(db, cmd.id)
  assert.equal(shared.title, cmd.body)
  assert.equal(shared.source, 'ChatGPT')
  assert.equal(shared.costs.member, 0.002)
  assert.equal(shared.turns.at(-1).source, null)
  db.command('jordan', action('ask', cmd.id, 'Keep going'))
  await setImmediate()
  assert.deepEqual(model.calls[1].forkHistory, [])
  assert.equal(model.calls[1].sessionId, 'mock-' + cmd.id)
  for (const index of [2, 20]) {
    const fork = action('fork', cmd.id, 'A branch', shared.turns[index].id)
    db.command('jordan', fork)
    const branch = room(db, fork.id)
    assert.equal(branch.source, null)
    assert.deepEqual(branch.turns.map(m => ({ ...m })), shared.turns.slice(0, index + 1).map(m => ({ ...m, inherited: 1 })))
    assert.deepEqual(branch.posts, [])
    assert.equal(branch.costs.thread, 0)
    db.command('maya', action('ask', fork.id, 'Another approach'))
    await setImmediate()
    assert.deepEqual(model.calls.at(-1).forkHistory, [
      ...prefix, { author: 'Alex Rivera', body: 'Check this result', reply: 'Group answer', quotes: [] }
    ].slice(0, index + 1))
  }
  assert.equal(room(db, cmd.id).turns.length, 22)
})

test('invalid imports and selections that overflow a native snapshot leave no shared rows or receipts', t => {
  const model = mockProvider()
  const db = new Workspace(':memory:', () => {}, model, 1)
  t.after(() => db.close())
  const cmd = selection()
  const before = db.state('maya')
  assert.throws(() => db.command('stranger', cmd), { status: 403 })
  for (const bad of [
    { id: 'x' }, { source: 'Unknown' }, { source: null }, { room: 'cycle' }, { actor: 'alex' }, { refs: [] },
    { point: 'sample' }, { session: 'private' }, { turns: [] }, { turns: selection(101).turns },
    { body: 'a'.repeat(89) }, { body: ' ' }, { body: 'Title\n' }, { body: null }, { turns: 'raw log' }
  ]) assert.throws(() => db.command('maya', { ...cmd, ...bad }), { status: 400 })
  for (const bad of [
    null, 0, [], {}, { body: 'No reply' }, { body: '', reply: 'Answer' },
    ...[{ actor: 'alex' }, { quotes: [] }, { file: 'log' }, { role: 'system' }, { source: 'Text' },
      { body: '\ud800' }, { body: 'Text\0suffix' }, { reply: '  ' }, { reply: false }]
      .map(change => ({ ...cmd.turns[0], ...change }))
  ]) assert.throws(() => db.command('maya', { ...cmd, turns: [cmd.turns[0], bad] }), { status: 400 })
  // Escaping quotes in the serialized provider reference can exhaust its
  // 120,000-character capacity before the 100,000-character text limit.
  for (const reply of ['x'.repeat(100000), '"'.repeat(61000)]) {
    assert.throws(() => db.command('maya', { ...cmd, turns: [{ body: 'q', reply }] }), { status: 413 })
  }
  assert.deepEqual(db.state('maya'), before)
  assert.equal(db.get('SELECT COUNT(*) AS n FROM receipts').n, 0)
  assert.equal(db.get('SELECT COUNT(*) AS n FROM imported').n, 0)
  const limit = { ...cmd, source: 'Text', body: 'a'.repeat(88), turns: [{ body: 'q', reply: 'x'.repeat(99999) }] }
  assert.equal(db.command('maya', limit).replay, false)
  assert.equal(room(db, cmd.id).turns[0].reply.length, 99999)
  assert.equal(model.calls.length, 0)
})

test('existing workspaces gain imports on restart and can continue them after a second restart', async t => {
  const path = mkdtempSync(join(tmpdir(), 'team-codex-import-'))
  const file = join(path, 'lab.sqlite')
  const model = mockProvider()
  const open = () => new Workspace(file, () => {}, model, 1)
  let db = open()
  t.after(() => { db.close(); rmSync(path, { recursive: true, force: true }) })
  db.command('maya', action('post', 'cycle', 'Earlier discussion'))
  db.db.exec('DROP TABLE imported')
  db.close()
  db = open()
  const cmd = { ...selection(), source: 'Team Codex' }
  db.command('jordan', cmd)
  const original = room(db, cmd.id)
  assert.equal(original.source, 'Roundtable')
  assert.equal(original.turns[0].source, 'Roundtable')
  db.close()
  db = open()
  assert.equal(room(db, 'cycle').posts.at(-1).body, 'Earlier discussion')
  assert.deepEqual(room(db, cmd.id), original)
  assert.equal(db.command('jordan', cmd).replay, true)
  db.command('alex', action('ask', cmd.id, 'Continue'))
  await setImmediate()
  assert.equal(model.calls.length, 1)
  assert.equal(model.calls[0].forkHistory[0].source, 'Roundtable')
  assert.equal(model.calls[0].forkHistory[0].author, 'Jordan Lee')
})

test('HTTP imports require a valid session and respect the byte limit independently of text length', async t => {
  const pilot = createPilot()
  t.after(() => pilot.close())
  const origin = await pilot.listen(0)
  const post = async (path, payload, token) => {
    const headers = { 'Content-Type': 'application/json', Origin: origin }
    if (token) headers.Authorization = 'Bearer ' + token
    return fetch(origin + '/api/' + path, {
      method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(5000)
    })
  }
  const cmd = { ...selection(), source: 'Roundtable' }
  assert.equal((await post('actions', cmd)).status, 401)
  const { token } = await (await post('join', { actor: 'maya' })).json()
  const oversized = { ...cmd, turns: [{ body: 'q', reply: 'π'.repeat(70000) }] }
  assert.equal((await post('actions', oversized, token)).status, 413)
  assert.deepEqual(await (await post('actions', cmd, token)).json(), { id: cmd.id, replay: false })
})
