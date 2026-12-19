'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { randomBytes, randomUUID } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const { mkdtempSync, readdirSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { createPilot } = require('../server')

const site = 'https://lab.example.edu'
function library(destination = null) {
  const key = randomBytes(32).toString('hex')
  const id = randomUUID(), cursor = randomUUID()
  const calls = []
  const preview = {
    title: 'Personal draft title', source: 'Codex', warnings: [],
    turns: [{ body: 'Unselected question', reply: 'Unselected reply' }, { body: 'Chosen question', reply: 'Chosen reply' }]
  }
  const client = {
    async list(page) {
      calls.push(['list', page])
      return { items: [{ id, title: preview.title, project: 'Personal project' }], cursor: page ? null : cursor }
    },
    async read(selected) {
      calls.push(['read', selected])
      return preview
    }
  }
  return { config: { key, destination, client }, id, cursor, calls, preview }
}

// Only synthetic data on temporary loopback servers. A separate key is
// generated for each launcher. No real desktop history or accounts are read.
async function start(t, config) {
  const app = createPilot({ privateLibrary: config })
  t.after(() => app.close())
  const origin = await app.listen()
  assert.equal(app.server.address().address, '127.0.0.1')
  return async (path, body, status, { token = config?.key, from = origin, method, headers = {} } = {}) => {
    const res = await fetch(origin + path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      body: JSON.stringify(body), signal: AbortSignal.any([t.signal, AbortSignal.timeout(4000)]),
      headers: {
        ...(token && { Authorization: 'Bearer ' + token }), ...(from && { Origin: from }),
        'Content-Type': 'application/json', ...headers
      }
    })
    assert.equal(res.status, status, path)
    assert.equal(res.headers.get('cache-control'), 'no-store')
    assert.equal(res.headers.get('access-control-allow-origin'), null)
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer')
    const text = await res.text()
    if (config) assert.ok(!text.includes(config.key))
    return res.headers.get('content-type')?.startsWith('application/json') ? JSON.parse(text) : text
  }
}

test('private library rejects malformed local configuration and every shared server mode', () => {
  const { config } = library()
  for (const change of [
    { key: undefined }, { key: 'a'.repeat(63) }, { key: 'F'.repeat(64) }, { key: [config.key] },
    { destination: undefined }, { destination: 'http://lab.example.edu' }, { destination: site + '/' },
    { destination: site + '/team' }, { destination: site + '?redirect=other' },
    { client: null }, { client: { list() {} } }, { client: { read() {} } }
  ]) assert.throws(() => createPilot({ privateLibrary: { ...config, ...change } }))
  for (const options of [{ paired: true }, { google: {} }, { publicOrigin: site }, { provider: {} }]) {
    assert.throws(() => createPilot({ privateLibrary: config, ...options }), /loopback/)
  }
})

test('private routes require an exact local Origin, a per-launch bearer key and JSON POST', async t => {
  const { config, calls, id } = library()
  const send = await start(t, config)
  const { token } = await send('/api/join', { actor: 'alex' }, 200, { token: null })
  for (const path of ['/private/check', '/private/list', '/private/read']) {
    const body = path.endsWith('read') ? { id } : {}
    for (const options of [
      { from: null }, { from: 'null' }, { from: site }, { from: 'http://127.0.0.1:0' },
      { token: null }, { token }, { token: library().config.key },
      { headers: { Authorization: 'Basic ' + config.key } },
      { headers: { 'X-Forwarded-Proto': 'https' } }, { method: 'PUT' }
    ]) await send(path, body, 403, options)
    await send(path, undefined, 403)
    await send(path + '?key=' + config.key, body, 403, { token: null })
    await send(path, body, 415, { headers: { 'Content-Type': 'text/plain' } })
  }
  await send('/private/unknown', {}, 404)
  assert.deepEqual(await send('/private/check', {}, 200), { destination: null })
  assert.deepEqual(calls, [])
})

test('only the local client can list or read, and no preview enters the workspace without a separate import', async t => {
  const { config, id, cursor, calls, preview } = library()
  const send = await start(t, config)
  const { token } = await send('/api/join', { actor: 'maya' }, 200, { token: null })
  await send('/api/state', undefined, 401)
  const before = await send('/api/state', undefined, 200, { token })
  const page = await send('/private/list', {}, 200)
  assert.equal(page.items[0].id, id)
  assert.equal(page.cursor, cursor)
  assert.equal((await send('/private/list', { cursor }, 200)).cursor, null)
  assert.deepEqual(await send('/private/read', { id }, 200), preview)
  assert.deepEqual(calls, [['list', null], ['list', cursor], ['read', id]])
  assert.deepEqual(await send('/api/state', undefined, 200, { token }), before)
  const selected = { id: randomUUID(), kind: 'import', source: 'Codex', body: 'Shared study', turns: [preview.turns[1]] }
  await send('/api/actions', selected, 401)
  await send('/api/actions', selected, 200, { token })
  const shared = JSON.stringify(await send('/api/state', undefined, 200, { token }))
  assert.match(shared, /Chosen reply/)
  assert.doesNotMatch(shared, /Unselected|Personal project|Personal draft title/)
  assert.ok(!shared.includes(id) && !shared.includes(cursor))
})

test('a destination-bound picker has no lab API and a normal workspace has no picker endpoints', async t => {
  const { config, calls } = library(site)
  const local = await start(t, config)
  assert.match(await local('/picker', undefined, 200, { token: null, from: null }), /Roundtable/)
  assert.deepEqual(await local('/private/check', {}, 200), { destination: site })
  await local('/api/mode', undefined, 404)
  await local('/api/state', undefined, 404)
  await local('/api/join', { actor: 'maya' }, 404)
  await local('/api/actions', { kind: 'import' }, 404)
  await local('/private/list', {}, 403, { from: site })
  const lab = await start(t, null)
  const { token } = await lab('/api/join', { actor: 'maya' }, 200)
  await lab('/picker', undefined, 404, { token })
  await lab('/private/list', {}, 404, { token })
  await lab('/private/list', {}, 401, { token: config.key })
  assert.deepEqual(calls, [])
})

test('invalid selectors never reach the client, concurrent reads are blocked, and failures are sanitized', async t => {
  const { config, calls, id } = library()
  const send = await start(t, config)
  for (const value of ['invalid', 'a'.repeat(91), '../private/file', [id], 123456789012, {}]) {
    await send('/private/list', { cursor: value }, 400)
    await send('/private/read', { id: value }, 400)
  }
  for (const body of [null, [], {}, { id: null }, { id, file: 'local' }, { cursor: id }]) {
    await send('/private/read', body, 400)
  }
  await send('/private/list', { id }, 400)
  assert.deepEqual(calls, [])
  const started = Promise.withResolvers(), release = Promise.withResolvers()
  t.after(() => release.resolve())
  config.client.read = async () => {
    started.resolve()
    await release.promise
    throw new Error('Private path ' + config.key)
  }
  const pending = send('/private/read', { id }, 422)
  await Promise.race([started.promise, pending])
  await send('/private/list', {}, 409)
  release.resolve()
  assert.doesNotMatch((await pending).error, /Private path/)
  await send('/private/list', {}, 200)
  config.client.list = async () => { throw new Error('Private project ' + config.key) }
  assert.doesNotMatch((await send('/private/list', {}, 422)).error, /Private project/)
})

test('paid preflight allows different defaults and refuses unknown effort values without starting a model process', t => {
  try { require.resolve('google-auth-library') }
  catch { return t.skip('Install the pinned Google dependency for paid preflight checks.') }
  const dir = mkdtempSync(join(tmpdir(), 'lab-profile-check-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const win = process.platform === 'win32'
  const binary = join(dir, win ? 'codex.exe' : 'codex')
  const magic = win ? '4d5a7800' : process.platform === 'darwin' ? 'cffaedfe' : '7f454c46'
  writeFileSync(binary, Buffer.from(magic, 'hex'), { mode: 0o700 })
  const env = {
    ...(win && { SystemRoot: process.env.SystemRoot }), TEAM_PUBLIC_ORIGIN: site,
    TEAM_GOOGLE_CLIENT_ID: 'test.apps.googleusercontent.com', TEAM_GOOGLE_CLIENT_SECRET: 'synthetic-oauth-value',
    TEAM_MEMBER_EMAILS: 'maya@example.edu', TEAM_CODEX_BINARY: binary, TEAM_CODEX_API_KEY: 'synthetic-lab-value',
    TEAM_CODEX_DATA_DIR: join(dir, 'data'), TEAM_CODEX_ROOT: join(dir, 'runtime'), TEAM_CODEX_LIMIT_USD: '1',
    TEAM_CODEX_INPUT_USD_PER_MILLION: '1', TEAM_CODEX_CACHED_USD_PER_MILLION: '0.5', TEAM_CODEX_OUTPUT_USD_PER_MILLION: '2',
    TEAM_CODEX_MODEL: 'gpt-6.3-astra', TEAM_CODEX_REASONING_EFFORT: 'max'
  }
  for (const change of [{}, { TEAM_CODEX_MODEL: 'another-model' }, { TEAM_CODEX_REASONING_EFFORT: 'xhigh' }, { TEAM_CODEX_REASONING_EFFORT: 'ultra' }]) {
    const check = spawnSync(process.execPath, [join(__dirname, '..', 'server.js'), '--google', '--live', '--check'], {
      env: { ...env, ...change }, windowsHide: true, timeout: 15000, encoding: 'utf8'
    })
    assert.ifError(check.error)
    assert.doesNotMatch(check.stdout + check.stderr, /synthetic-lab-value|synthetic-oauth-value/)
    if (change.TEAM_CODEX_REASONING_EFFORT === 'ultra') {
      assert.equal(check.status, 1)
      assert.match(check.stderr, /TEAM_CODEX_REASONING_EFFORT/)
    } else {
      assert.equal(check.status, 0, check.stderr)
      assert.match(check.stdout, /Configuration check passed/)
    }
    assert.deepEqual(readdirSync(env.TEAM_CODEX_DATA_DIR), [])
    assert.deepEqual(readdirSync(env.TEAM_CODEX_ROOT), [])
  }
})
