'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {createHash, randomUUID} = require('node:crypto')
const {join} = require('node:path')
const {mkdirSync, rmSync} = require('node:fs')
const {createPilot} = require('../server')
const {parseMembers} = require('../src/google-login')

const sam = {email: 'sam@example.edu', sub: '100000000000000000001'}
const alex = {email: 'alex.lee@example.edu', sub: '100000000000000000002'}
const dana = {email: 'dana@example.edu', sub: '100000000000000000003'}
const list = 'Sam Doe <sam@example.edu>, alex.lee@example.edu, dana@example.edu'
const idFor = member => Object.keys(parseMembers(member.email))[0]

test('member IDs are independent of order, capitalization, and display names', () => {
  const members = parseMembers(list)
  const renamed = parseMembers('DANA@example.edu, Sam D. <SAM@EXAMPLE.EDU>, alex.lee@example.edu')
  assert.deepEqual(Object.keys(members).sort(), Object.keys(renamed).sort())
  for (const id of Object.keys(members)) assert.match(id, /^g-[a-f0-9]{32}$/)
  assert.deepEqual(renamed[idFor(sam)], {name: 'Sam D.', email: sam.email})
  assert.equal(members[idFor(alex)].name, 'Alex Lee')
  assert.equal(Object.values(parseMembers('kai_river+lab@example.edu'))[0].name, 'Kai River')
  for (const invalid of [undefined, '', ' ', 'sam', 'Sam <bad>', 'sam@example.edu,', list + ',SAM@example.edu']) {
    assert.throws(() => parseMembers(invalid), /TEAM_MEMBER_EMAILS/)
  }
})

function cookies(response) {
  return response.headers.getSetCookie().filter(line => !/^[^=]+=;|;\s*Max-Age=0\b/i.test(line))
    .map(line => {
      assert.match(line, /;\s*HttpOnly\b/i)
      return line.split(';')[0]
    }).join('; ')
}

// Keep both the identity provider and browser fake. Never follow the Google URL.
async function fixture(t, {persistent = false, emails = list, mode = 'google'} = {}) {
  let app, origin, filename, authorization, exchange, claims
  if (persistent) {
    const dir = join(__dirname, '..', 'data')
    mkdirSync(dir, {recursive: true})
    filename = join(dir, 'google-test-' + randomUUID() + '.sqlite')
  }
  t.after(async () => {
    if (app) await app.close()
    if (filename) {
      for (const ext of ['', '-journal', '-shm', '-wal']) rmSync(filename + ext, {force: true})
    }
  })
  const client = {
    authorization(input) {
      authorization = input
      return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({state: input.state})
    },
    async verify(input) {
      exchange = input
      return {email_verified: true, hd: 'example.edu', nonce: authorization.nonce, ...claims}
    }
  }
  async function restart(target = 'google', invited = emails) {
    if (app) await app.close()
    app = null
    const google = target === 'google' ? {members: parseMembers(invited), client} : null
    app = createPilot({filename, google})
    origin = await app.listen(0)
  }
  await restart(mode)
  async function request(path, cookie, body, status = 200, expectedMember) {
    const headers = cookie ? {Cookie: cookie} : {}
    if (expectedMember) headers['X-Team-Member'] = expectedMember
    if (body) Object.assign(headers, {Origin: origin, 'Content-Type': 'application/json'})
    const response = await fetch(origin + path, {
      redirect: 'manual', method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body),
      signal: AbortSignal.any([t.signal, AbortSignal.timeout(4000)])
    })
    assert.ok([status].flat().includes(response.status), path.split('?')[0] + ' returned ' + response.status)
    const text = await response.text()
    return {headers: response.headers, data: response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null}
  }
  async function begin() {
    const response = await request('/api/google/start', '', {})
    const cookie = cookies(response)
    assert.ok(cookie)
    const url = new URL(response.data.url)
    assert.equal(url.origin, 'https://accounts.google.com')
    assert.equal(url.searchParams.get('state'), authorization.state)
    assert.equal(authorization.redirectUri, origin + '/auth/google/callback')
    assert.ok(authorization.state && authorization.nonce && authorization.challenge)
    return {state: authorization.state, cookie}
  }
  async function finish({state, cookie}, identity, ok = true) {
    claims = identity
    exchange = null
    const query = new URLSearchParams({state, code: 'example-code'})
    const response = await request('/auth/google/callback?' + query, cookie, undefined, 303)
    assert.equal(response.headers.get('location'), ok ? '/' : '/?login=error')
    const session = cookies(response)
    if (!ok) {
      assert.equal(session, '')
      return
    }
    assert.ok(session && session !== cookie)
    assert.equal(exchange.code, 'example-code')
    assert.equal(exchange.redirectUri, authorization.redirectUri)
    assert.equal(createHash('sha256').update(exchange.verifier).digest('base64url'), authorization.challenge)
    return session
  }
  const login = async (identity, ok) => finish(await begin(), identity, ok)
  return {restart, request, begin, finish, login}
}

test('Google mode requires a bound login and invalidates the logged-out session', async t => {
  const api = await fixture(t)
  await api.request('/api/join', '', {actor: idFor(sam)}, 403)
  await api.request('/api/join', '', {name: 'Uninvited'}, 403)
  await api.request('/api/state', '', undefined, 401)
  const flow = await api.begin()
  await api.request('/api/state', flow.cookie, undefined, 401)
  const session = await api.finish(flow, sam)
  assert.equal((await api.request('/api/state', session)).data.actor, idFor(sam))
  // A stale browser tab must not post under a different signed-in account.
  const create = {id: randomUUID(), kind: 'create', body: 'Fresh room'}
  await api.request('/api/actions', session, create, 401, idFor(alex))
  assert.equal((await api.request('/api/actions', session, create, 200, idFor(sam))).data.replay, false)
  await api.finish(flow, sam, false)
  await api.request('/api/logout', session, {})
  await api.request('/api/state', session, undefined, 401)
})

test('three invited members share a discussion with equal access and no email disclosure', async t => {
  const api = await fixture(t)
  const people = [sam, alex, dana]
  const sessions = []
  const room = randomUUID()
  for (const person of people) {
    const session = await api.login(person)
    sessions.push(session)
    const {data} = await api.request('/api/state', session)
    assert.equal(data.actor, idFor(person))
    assert.equal(data.members[idFor(person)], parseMembers(list)[idFor(person)].name)
    assert.ok(!JSON.stringify(data).includes('@example.edu'))
    await api.request('/api/policy', session, {paused: true}, [403, 404])
    if (person === sam) await api.request('/api/actions', session, {id: room, kind: 'create', body: 'Study'})
    await api.request('/api/actions', session, {id: randomUUID(), kind: 'post', room, body: 'Hello'})
  }
  for (const session of sessions) {
    const {data} = await api.request('/api/state', session)
    const {posts} = data.rooms.find(item => item.id === room)
    assert.deepEqual(posts.map(post => post.actor), people.map(idFor))
  }
})

test('rejects unknown or unverified accounts and callbacks with mismatched nonce, state or browser', async t => {
  const api = await fixture(t)
  await api.login({...sam, email: 'other@example.edu'}, false)
  await api.login({...sam, email_verified: false}, false)
  await api.login({...sam, hd: undefined}, false)
  await api.login({...sam, nonce: 'wrong'}, false)
  await api.finish({...await api.begin(), state: 'wrong'}, sam, false)
  await api.finish({...await api.begin(), cookie: ''}, sam, false)
  const first = await api.begin()
  const second = await api.begin()
  assert.notEqual(first.state, second.state)
  await api.finish({...second, cookie: first.cookie}, sam, false)
})

test('an invited personal Gmail account needs a verified email but no hosted-domain claim', async t => {
  const personal = {...sam, email: `test-${randomUUID()}@gmail.com`, hd: undefined}
  const api = await fixture(t, {emails: personal.email})
  await api.login({...personal, email_verified: false}, false)
  const session = await api.login(personal)
  assert.equal((await api.request('/api/state', session)).data.actor, idFor(personal))
})

test('removing an invitation blocks login after restart and preserves the original subject binding', async t => {
  const api = await fixture(t, {persistent: true})
  const member = await api.login(sam)
  await api.login({...alex, sub: sam.sub}, false)
  await api.restart('google', alex.email + ',' + dana.email)
  await api.request('/api/state', member, undefined, 401)
  await api.login(sam, false)
  await api.login({...alex, sub: sam.sub}, false)
  await api.login(alex)
  await api.restart()
  await api.login({...sam, sub: dana.sub}, false)
  const fresh = await api.login(sam)
  await api.request('/api/state', fresh)
  await api.login(dana)
})

for (const [mode, other] of [['google', 'offline'], ['offline', 'google']]) {
  test('database isolation blocks switching from ' + mode + ' to ' + other, async t => {
    const api = await fixture(t, {persistent: true, mode})
    await assert.rejects(api.restart(other), /separate databases/)
    await api.restart(mode)
    assert.equal(Boolean((await api.request('/api/mode')).data.google), mode === 'google')
  })
}
