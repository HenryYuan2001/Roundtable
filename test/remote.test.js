'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {request} = require('node:http')
const {randomUUID} = require('node:crypto')
const {spawnSync} = require('node:child_process')
const {createPilot} = require('../server')
const {parseMembers} = require('../src/google-login')

const defaultSite = 'https://lab.example.edu'
const members = parseMembers('Avery <avery@example.edu>, Sam <sam@example.edu>')

// Only the proxy-facing message is simulated. All sockets go to the real
// server on loopback, and redirects and OAuth URLs are never followed.
async function fixture(t, {publicOrigin = defaultSite, provider} = {}) {
  const auth = {exchanges: []}
  const client = {
    authorization(input) {
      auth.flow = input
      return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({state: input.state})
    },
    async verify(input) {
      auth.exchanges.push(input)
      auth.onVerify?.()
      return {nonce: auth.flow.nonce, sub: '1001', email: 'avery@example.edu', email_verified: true, hd: 'example.edu'}
    }
  }
  const app = createPilot({google: {members, client}, publicOrigin, provider, limitUsd: 1})
  t.after(() => app.close())
  const upstream = await app.listen(0)
  assert.equal(app.server.address().address, '127.0.0.1')
  const port = new URL(upstream).port
  const host = new URL(publicOrigin).host
  function send(path, {body, cookie, headers: extra} = {}) {
    const headers = {Host: host, 'X-Forwarded-Proto': 'https'}
    if (body) Object.assign(headers, {Origin: publicOrigin, 'Content-Type': 'application/json'})
    if (cookie) headers.Cookie = cookie
    for (const [key, value] of Object.entries(extra ?? {})) {
      if (value === null) delete headers[key]
      else headers[key] = value
    }
    return new Promise((resolve, reject) => {
      const req = request({
        hostname: '127.0.0.1', port, agent: false, path, headers,
        method: body ? 'POST' : 'GET', signal: AbortSignal.any([t.signal, AbortSignal.timeout(4000)])
      }, async res => {
        try {
          res.setEncoding('utf8')
          let text = ''
          for await (const part of res) text += part
          const data = res.headers['content-type']?.includes('application/json') ? JSON.parse(text) : null
          resolve({status: res.statusCode, headers: res.headers, data})
        } catch (error) { reject(error) }
      })
      req.on('error', reject)
      req.end(JSON.stringify(body))
    })
  }
  async function begin(headers) {
    const response = await send('/api/google/start', {body: {}, headers})
    assert.equal(response.status, 200)
    const state = new URL(response.data.url).searchParams.get('state')
    assert.ok(state)
    assert.equal(auth.flow.redirectUri, publicOrigin + '/auth/google/callback')
    const cookie = secureCookie(response, 'Lax', 300)
    return {cookie, path: '/auth/google/callback?' + new URLSearchParams({state, code: 'fake-code'})}
  }
  return {auth, begin, send}
}

function secureCookie(response, sameSite, maxAge) {
  const lines = response.headers['set-cookie']
  const line = lines.find(value => value.includes('SameSite=' + sameSite))
  assert.ok(line)
  assert.match(line, /^__Host-/)
  for (const flag of ['Secure', 'HttpOnly', 'Path=/', 'Max-Age=' + maxAge]) {
    assert.ok(line.split('; ').includes(flag), 'Missing ' + flag)
  }
  assert.doesNotMatch(line, /;\s*Domain=/i)
  return line.split(';')[0]
}

test('public mode rejects local identities, mixed login methods and malformed sites at startup', () => {
  const google = {members, client: {}}
  assert.throws(() => createPilot({publicOrigin: defaultSite}), /Google/)
  assert.throws(() => createPilot({publicOrigin: defaultSite, paired: true}), /Google/)
  assert.throws(() => createPilot({publicOrigin: defaultSite, google, paired: true}), /invitations/)
  for (const publicOrigin of [
    '', 'http://lab.example.edu', 'https://localhost', 'https://127.0.0.1',
    'https://bad host.example.edu', 'https://user@lab.example.edu', 'https://lab..edu',
    defaultSite + '/', defaultSite + '/lab/..', defaultSite + '?x', defaultSite + '#frag',
    defaultSite + ':', defaultSite + ':0', defaultSite + ':65536', defaultSite + ':xyz'
  ]) assert.throws(() => createPilot({publicOrigin, google}), /TEAM_PUBLIC_ORIGIN/)
})

test('CLI checks required flags, local port and absolute storage before opening a provider', () => {
  for (const [args, env, reason] of [
    [[], {TEAM_PUBLIC_ORIGIN: defaultSite}, /--google/],
    [['--live'], {}, /--google/],
    [['--google', '--invites'], {}, /invitations/],
    [['--google'], {TEAM_PUBLIC_ORIGIN: defaultSite, TEAM_CODEX_PORT: '0'}, /TEAM_CODEX_PORT/],
    [['--google'], {TEAM_CODEX_DATA_DIR: 'relative'}, /TEAM_CODEX_DATA_DIR/]
  ]) {
    const result = spawnSync(process.execPath, [require.resolve('../server'), ...args], {
      env: {...(process.platform === 'win32' ? {SystemRoot: process.env.SystemRoot} : {}), ...env},
      windowsHide: true, timeout: 4000, encoding: 'utf8'
    })
    assert.equal(result.status, 1)
    assert.match(result.stderr, reason)
  }
})

test('only the configured host and HTTPS proxy are accepted, and POST requires the exact public origin', async t => {
  const {send, auth} = await fixture(t)
  const health = await send('/healthz')
  assert.deepEqual(health.data, {ok: true})
  assert.equal(health.headers['cache-control'], 'no-store')
  for (const headers of [
    {Host: 'other.example.edu'}, {Host: 'lab.example.edu:8443'},
    {'X-Forwarded-Proto': null}, {'X-Forwarded-Proto': 'http'}, {'X-Forwarded-Proto': 'https, http'}
  ]) assert.equal((await send('/healthz', {headers})).status, 403)
  for (const Origin of [null, 'null', 'http://lab.example.edu', 'https://other.example.edu', defaultSite + ':8443']) {
    assert.equal((await send('/api/google/start', {body: {}, headers: {Origin}})).status, 403)
  }
  assert.equal(auth.flow, undefined)
  const headers = {'X-Forwarded-User': 'Avery', 'X-Auth-Request-Email': 'avery@example.edu',
    'X-Team-Member': Object.keys(members)[0], Authorization: 'Bearer fake'}
  assert.equal((await send('/api/state', {headers})).status, 401)
  assert.equal((await send('/api/join', {body: {name: 'Avery'}})).status, 403)
})

test('custom TLS port, browser-bound callback, protected cookies and attributed provider calls', async t => {
  const calls = []
  const provider = {
    model: 'mock', rates: {input: 2, cached: 1, output: 8}, requiresBudget: true,
    async reply({actor, question, onUsage}) {
      calls.push({actor, question})
      onUsage({inputTokens: 10, cachedInputTokens: 0, outputTokens: 2})
      return {reply: 'Mock answer', sessionId: 'mock-session'}
    }
  }
  const {send, begin, auth} = await fixture(t, {publicOrigin: defaultSite + ':8443', provider})
  const headers = {'X-Forwarded-Host': 'untrusted.example.edu', 'X-Forwarded-User': 'Sam'}
  const {cookie: binding, path} = await begin(headers)
  assert.equal((await send(path, {headers})).headers.location, '/?login=error')
  assert.equal(auth.exchanges.length, 0)
  const response = await send(path, {cookie: binding, headers})
  assert.equal(response.status, 303)
  assert.equal(response.headers.location, '/')
  secureCookie(response, 'Lax', 0)
  const cookie = secureCookie(response, 'Strict', 8 * 3600)
  assert.equal(auth.exchanges[0].redirectUri, defaultSite + ':8443/auth/google/callback')
  assert.equal((await send(path, {cookie: binding})).headers.location, '/?login=error')
  assert.equal(auth.exchanges.length, 1)
  const state = await send('/api/state', {cookie, headers})
  assert.equal(state.data.members[state.data.actor], 'Avery')
  const body = {id: randomUUID(), kind: 'ask', room: 'cycle', body: 'Compare'}
  assert.equal((await send('/api/actions', {cookie, body, headers: {Origin: defaultSite}})).status, 403)
  assert.equal(calls.length, 0)
  assert.equal((await send('/api/actions', {cookie, body, headers})).status, 200)
  assert.deepEqual(calls, [{actor: 'Avery', question: 'Compare'}])
  secureCookie(await send('/api/logout', {cookie, body: {}}), 'Strict', 0)
  assert.equal((await send('/api/state', {cookie})).status, 401)
})

test('login flow expires before or during verification and a stale session cannot fetch state', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const {auth, send, begin} = await fixture(t)
  const expired = await begin()
  now += 300_001
  assert.equal((await send(expired.path, expired)).headers.location, '/?login=error')
  assert.equal(auth.exchanges.length, 0)
  const slow = await begin()
  auth.onVerify = () => { now += 300_001 }
  assert.equal((await send(slow.path, slow)).headers.location, '/?login=error')
  assert.equal(auth.exchanges.length, 1)
  auth.onVerify = null
  const fresh = await begin()
  const cookie = secureCookie(await send(fresh.path, fresh), 'Strict', 8 * 3600)
  assert.equal((await send('/api/mode', {cookie})).data.signedIn, true)
  now += 8 * 3600_000
  assert.equal((await send('/api/state', {cookie})).status, 401)
  assert.equal((await send('/api/mode', {cookie})).data.signedIn, false)
})
