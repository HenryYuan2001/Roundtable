'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { setImmediate } = require('node:timers/promises')
const { Workspace, RequestError } = require('../src/workspace')
const { createNativeLink } = require('../src/native-link')
const { createPilot } = require('../server')
const { parseMembers } = require('../src/google-login')

const origin = 'https://team.example.edu'
const browser = { actor: 'maya', sessionId: randomUUID() }
const peer = { actor: 'alex', sessionId: randomUUID() }
const fail = status => error => error instanceof RequestError && error.status === status
const message = (body, room = 'cycle') => ({ id: randomUUID(), room, body })

function fixture(t, provider) {
  const workspace = new Workspace(':memory:', () => {}, provider, provider ? 1 : null)
  t.after(() => workspace.close())
  const sessions = new Map([[browser.sessionId, browser.actor], [peer.sessionId, peer.actor]])
  const validSession = (id, actor) => sessions.get(id) === actor
  const start = () => createNativeLink({ workspace, origin, validSession })
  const handle = start()
  const send = (name, body = {}, { token, method = 'POST', headers, beforeRead, handler = handle, actor, sessionId } = {}) => {
    const route = '/api/native/' + name
    return handler({
      route, actor, sessionId, res: {},
      req: { method, url: route, headers: { origin, ...(token && { authorization: 'Bearer ' + token }), ...headers } },
      readBody: async () => { await beforeRead?.(); return body },
      json: (res, status, data) => { assert.equal(status, 200); return data }
    })
  }
  const link = async (settings = {}, who = browser) => {
    const { code } = await send('code', { room: 'cycle', ...settings }, who)
    return send('exchange', { code })
  }
  return { workspace, sessions, send, link, start }
}

test('pairing is restricted to a valid browser session and a selected thread', async t => {
  const { send } = fixture(t)
  const request = { room: 'cycle' }
  await assert.rejects(send('code', request), fail(401))
  await assert.rejects(send('code', request, { ...browser, actor: 'alex' }), fail(401))
  await assert.rejects(send('code', request, { ...browser, method: 'GET' }), fail(405))
  for (const from of [null, 'null', 'https://elsewhere.example.edu']) {
    await assert.rejects(send('code', request, { ...browser, headers: { origin: from } }), fail(403))
  }
  await assert.rejects(send('code', { room: 'missing' }, browser), fail(404))
  for (const value of [null, [], {}, { room: ['cycle'] }, { ...request, allowAsk: 1 }, { ...request, actor: 'alex' }]) {
    await assert.rejects(send('code', value, browser), fail(400))
  }
  await assert.rejects(send('revoke'), fail(401))
  await assert.rejects(send('unknown', {}, browser), fail(404))
})

test('only the authorizing browser can see its link status and no secret is echoed', async t => {
  const { send } = fixture(t)
  const status = who => send('status', {}, who)
  await assert.rejects(status({}), fail(401))
  const { code } = await send('code', { room: 'cycle', allowAsk: true }, browser)
  assert.equal((await status(browser)).state, 'pending')
  assert.equal((await status(peer)).state, 'off')
  const { token } = await send('exchange', { code })
  const info = await status(browser)
  assert.equal(info.state, 'connected')
  assert.equal(info.allowAsk, true)
  assert.equal(info.room, 'cycle')
  for (const secret of [token, code, browser.sessionId]) assert.ok(!JSON.stringify(info).includes(secret))
  await send('revoke', {}, browser)
  assert.equal((await status(browser)).state, 'off')
})

test('a one-use code and its bearer token are distinct and cannot authorize browser actions', async t => {
  const { send } = fixture(t)
  const info = await send('code', { room: 'cycle' }, browser)
  assert.match(info.code, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(info.allowAsk, false)
  assert.equal(info.mode, 'demo')
  assert.equal(info.member, 'Maya Chen')
  assert.equal(info.title, 'Shortest paths on a cycle')
  await assert.rejects(send('read', {}, { token: info.code }), fail(401))
  const attempts = await Promise.allSettled([send('exchange', { code: info.code }), send('exchange', { code: info.code })])
  assert.equal(attempts.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal(attempts.find(r => r.status === 'rejected').reason.status, 401)
  const linked = attempts.find(r => r.status === 'fulfilled').value
  assert.match(linked.token, /^[A-Za-z0-9_-]{43}$/)
  assert.notEqual(linked.token, info.code)
  assert.equal(linked.room, 'cycle')
  assert.ok(!JSON.stringify(linked).includes(browser.sessionId))
  await assert.rejects(send('exchange', { code: linked.token }), fail(401))
  await assert.rejects(send('revoke', {}, { token: linked.token }), fail(401))
  await assert.rejects(send('read', {}, browser), fail(401))
  await assert.rejects(send('read', {}, { headers: { authorization: linked.token } }), fail(401))
  await assert.rejects(send('read', {}, { token: linked.token, headers: { origin: 'https://unrelated.example.edu' } }), fail(403))
  assert.equal((await send('read', {}, { token: linked.token })).room, 'cycle')
})

test('codes expire after three minutes, bearer tokens after thirty, and a restart forgets both', async t => {
  let now = 1700000000000
  t.mock.method(Date, 'now', () => now)
  const { send, link, start } = fixture(t)
  const pending = await send('code', { room: 'cycle' }, browser)
  assert.equal(pending.expiresAt, now + 180000)
  await assert.rejects(send('exchange', { code: pending.code }, { handler: start() }), fail(401))
  now = pending.expiresAt
  await assert.rejects(send('exchange', { code: pending.code }), fail(401))
  const { token, expiresAt } = await link()
  assert.equal(expiresAt, now + 1800000)
  await assert.rejects(send('read', {}, { token, handler: start() }), fail(401))
  now = expiresAt
  await assert.rejects(send('read', {}, { token }), fail(401))
})

test('replacement, logout and revocation while reading the request body stop access immediately', async t => {
  const { sessions, send, link } = fixture(t)
  const a = await link()
  const b = await link({ room: 'odd' }, peer)
  const pending = await send('code', { room: 'diameter' }, browser)
  await assert.rejects(send('read', {}, { token: a.token }), fail(401))
  await send('revoke', {}, browser)
  await assert.rejects(send('exchange', { code: pending.code }), fail(401))
  const c = await link()
  await assert.rejects(send('post', message('stale'), {
    token: c.token, beforeRead: () => send('revoke', {}, browser)
  }), fail(401))
  assert.equal((await send('read', {}, { token: b.token })).room, 'odd')
  sessions.delete(peer.sessionId)
  await assert.rejects(send('read', {}, { token: b.token }), fail(401))
  const { code } = await send('code', { room: 'cycle' }, browser)
  sessions.delete(browser.sessionId)
  await assert.rejects(send('exchange', { code }), fail(401))
})

test('reads project only bounded selected conversation text and never expose internal metadata', async t => {
  const { workspace, send, link } = fixture(t)
  workspace.command('alex', { ...message('Other project text', 'odd'), kind: 'post' })
  const { token } = await link()
  const view = await send('read', {}, { token })
  assert.deepEqual(Object.keys(view).sort(), ['allowAsk', 'expiresAt', 'member', 'mode', 'posts', 'room', 'title', 'truncated', 'turns'])
  assert.equal(view.mode, 'demo')
  assert.deepEqual(Object.keys(view.turns[0]).sort(), ['author', 'body', 'id', 'reply', 'status'])
  assert.deepEqual(Object.keys(view.posts[0]).sort(), ['author', 'body', 'id'])
  assert.ok(view.turns[0].reply.includes('12-node'))
  assert.equal(view.posts[0].author, 'Alex Rivera')
  const encoded = JSON.stringify(view)
  for (const value of [token, browser.sessionId, 'Other project text', 'Odd vs. even', '.csv', 'prices', 'rates', 'session']) {
    assert.ok(!encoded.includes(value))
  }
  for (const bad of [{ room: 'odd' }, { turns: -1 }, { turns: '3' }, { posts: 1.5 }, { posts: 13 }]) {
    await assert.rejects(send('read', bad, { token }), fail(400))
  }
  for (const body of ['first', 'second', 'third', 'Bearer synthetic-credential', '/home/user/private']) {
    workspace.command('jordan', { ...message(body), kind: 'post' })
  }
  const latest = await send('read', { turns: 0, posts: 4 }, { token })
  assert.deepEqual(latest.turns, [])
  assert.deepEqual(latest.posts.map(m => m.body), ['second', 'third', '[Withheld]', '[Withheld]'])
  assert.equal(latest.truncated, true)
  const id = randomUUID()
  workspace.command('maya', { id, kind: 'import', body: 'Long study', source: 'Text',
    turns: [{ body: 'q'.repeat(3000), reply: 'a'.repeat(5000) }] })
  const next = await link({ room: id })
  const clipped = await send('read', { posts: 0 }, { token: next.token })
  assert.equal(clipped.turns[0].body.length, 2000)
  assert.equal(clipped.turns[0].reply.length, 4000)
  assert.ok(clipped.truncated)
})

test('posting is idempotent, attributed to the paired member, and cannot submit a model prompt', async t => {
  const { workspace, send, link } = fixture(t)
  const { token } = await link()
  const post = message('Please compare the graphs.')
  for (const change of [{ actor: 'alex' }, { kind: 'ask' }, { refs: [] }, { room: undefined },
    { body: token }, { body: 'x'.repeat(2001) }, { model: 'test' }, { body: ' ' }]) {
    await assert.rejects(send('post', { ...post, ...change }, { token }), fail(400))
  }
  await assert.rejects(send('post', { ...post, room: 'odd' }, { token }), fail(403))
  await assert.rejects(send('ask', post, { token }), fail(403))
  assert.deepEqual(await send('post', post, { token }), { id: post.id, replay: false })
  assert.deepEqual(await send('post', post, { token }), { id: post.id, replay: true })
  const room = workspace.state('alex', 'cycle').rooms.find(r => r.id === 'cycle')
  assert.equal(room.posts.filter(p => p.id === post.id).length, 1)
  assert.equal(room.posts.at(-1).actor, browser.actor)
  assert.equal(room.costs.group, 0)
})

test('an opted-in model turn uses the existing workspace catalog, usage ledger, receipts and pause policy', async t => {
  const rates = { input: 1, cached: 0.5, output: 2 }
  const calls = []
  const provider = {
    model: 'mock', rates, requiresBudget: true, reasoningEffort: 'high',
    catalog: [{ model: 'mock', rates, efforts: ['high', 'max'], defaultEffort: 'high' }],
    async reply({ actor, question, onUsage, model, reasoningEffort }) {
      calls.push({ actor, question, model, reasoningEffort })
      onUsage({ inputTokens: 1000, cachedInputTokens: 0, outputTokens: 500 })
      return { reply: 'Synthetic answer' }
    }
  }
  const { workspace, send, link } = fixture(t, provider)
  const { token, allowAsk, mode } = await link({ allowAsk: true })
  assert.equal(allowAsk, true)
  assert.equal(mode, 'live')
  const cmd = { ...message('Compare'), model: 'mock', reasoningEffort: 'max' }
  await assert.rejects(send('ask', { ...cmd, room: 'wrong' }, { token }), fail(403))
  await assert.rejects(send('ask', { ...cmd, model: 'other' }, { token }), fail(400))
  await assert.rejects(send('ask', { ...cmd, body: 'x'.repeat(20001) }, { token }), fail(400))
  assert.equal((await send('ask', cmd, { token })).replay, false)
  await setImmediate()
  assert.equal((await send('ask', cmd, { token })).replay, true)
  assert.deepEqual(calls, [{ actor: 'Maya Chen', question: 'Compare', model: 'mock', reasoningEffort: 'max' }])
  assert.equal((await send('read', {}, { token })).turns.at(-1).reply, 'Synthetic answer')
  assert.equal(workspace.ledger.summary({ actor: 'maya' }).member, 0.002)
  workspace.pause(true)
  await assert.rejects(send('ask', message('Paused'), { token }), fail(409))
  await send('post', message('Still discussing'), { token })
  assert.equal(calls.length, 1)
})

test('a real loopback handler keeps native tokens out of browser routes and invalidates them on logout', async t => {
  let flow
  const google = {
    members: parseMembers('Maya <maya@example.edu>'),
    client: {
      authorization(params) { flow = params; return 'https://unused.example.edu/' },
      async verify() { return { email: 'maya@example.edu', hd: 'example.edu', sub: 'synthetic', email_verified: true, nonce: flow.nonce } }
    }
  }
  const pilot = createPilot({ google, legacyPlugin:true })
  t.after(() => pilot.close())
  const base = await pilot.listen(0)
  async function request(path, body, status, headers = {}) {
    const response = await fetch(base + path, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body), redirect: 'manual',
      headers: { Origin: base, 'Content-Type': 'application/json', ...headers }, signal: AbortSignal.timeout(4000)
    })
    assert.equal(response.status, status, path)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return response
  }
  const cookies = res => res.headers.getSetCookie().filter(s => !s.includes('Max-Age=0;')).map(s => s.split(';')[0]).join('; ')
  const begin = await request('/api/google/start', {}, 200)
  const callback = await request('/auth/google/callback?code=fake&state=' + flow.state, undefined, 303, { Cookie: cookies(begin) })
  const web = { Cookie: cookies(callback) }
  const issue = await request('/api/native/code', { room: 'cycle' }, 200, web)
  const { code } = await issue.json()
  await request('/api/native/exchange', { code }, 403, { Origin: 'https://other.example.edu' })
  const { token, member, mode } = await (await request('/api/native/exchange', { code }, 200)).json()
  assert.equal(member, 'Maya')
  assert.equal(mode, 'demo')
  const native = { Authorization: 'Bearer ' + token }
  await request('/api/native/revoke', {}, 401, native)
  await request('/api/state', undefined, 401, native)
  await request('/api/native/read', {}, 401, web)
  await request('/api/native/post', message('From native'), 200, native)
  const state = await (await request('/api/state', undefined, 200, web)).json()
  assert.equal(state.rooms[0].posts[0].body, 'From native')
  await request('/api/logout', {}, 200, web)
  await request('/api/native/read', {}, 401, native)
  await request('/api/native/post', message('After logout'), 401, native)
})
