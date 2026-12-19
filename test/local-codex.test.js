'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const {EventEmitter} = require('node:events')
const {PassThrough} = require('node:stream')
const childProcess = require('node:child_process')
const {createLocalCodex} = require('../src/local-codex')

// Exercise the real newline protocol in memory. Never start Codex or inspect
// the machine running these tests, even if it has an authenticated profile.
function fixture(t, handle) {
  const calls = [], launches = []
  t.mock.method(childProcess, 'spawn', (binary, args, options) => {
    launches.push({binary, args, options})
    const child = new EventEmitter()
    child.stdin = new PassThrough()
    child.stdout = new PassThrough()
    child.kill = () => { child.stdout.end(); child.emit('close') }
    child.stdin.once('finish', child.kill)
    child.stdin.on('data', buf => {
      const msg = JSON.parse(buf.toString())
      calls.push(msg)
      if (msg.method === 'initialized') return
      const reply = msg.method === 'initialize' ? {result: {}} : handle(msg)
      child.stdout.write(JSON.stringify({id: msg.id, ...reply}) + '\n')
    })
    return child
  })
  return {adapter: createLocalCodex({home: 'synthetic-only'}), calls, launches}
}

const thread = {id: 'native-secret-id', cwd: 'C:\\SECRET\\Graphs', name: 'A cycle', projectId: 'p',
  updatedAt: 100, preview: 'SECRET', path: 'SECRET', extra: {key: 'SECRET'}}
const user = text => ({type: 'userMessage', content: [{type: 'text', text}, {type: 'localImage', path: 'SECRET'}]})
const answer = (text, phase = 'final_answer') => ({type: 'agentMessage', text, phase})
const completed = (id, ...items) => ({status: 'completed', id, items})
const page = (data, nextCursor = null) => ({result: {data, nextCursor}})

test('only metadata is listed, with opaque IDs, project names, basename fallback and scoped pagination', async t => {
  const {adapter, calls, launches} = fixture(t, ({method, params}) => {
    if (method === 'project/list') return params.cursor ? page([{id: 'p', name: 'My research', roots: ['SECRET']}]) : page([], 'project-2')
    if (method === 'thread/list') {
      if (params.cursor === 'native-secret-cursor') return page([])
      return page([thread, {...thread, id: 'other', name: null, projectId: null}, {...thread, ephemeral: true}], 'native-secret-cursor')
    }
    throw new Error('Unexpected method')
  })
  assert.equal(calls.length, 0)
  const first = await adapter.list()
  assert.equal(first.items.length, 2)
  const [a, b] = first.items
  assert.equal(a.project, 'My research')
  assert.equal(a.title, 'A cycle')
  assert.equal(a.updatedAt, 100000)
  assert.equal(b.project, 'Graphs')
  assert.match(a.group, /^[0-9a-f-]{36}$/)
  assert.notEqual(a.group, b.group)
  assert.equal(b.title, 'Untitled conversation')
  assert.doesNotMatch(JSON.stringify(first), /secret/i)
  assert.deepEqual(await adapter.list(first.cursor), {items: [], cursor: null})
  assert.equal(launches.length, 2)
  for (const {args, options} of launches) {
    assert.deepEqual(args.slice(0, 2), ['app-server', '--stdio'])
    assert.equal(options.shell, false)
    assert.equal(options.env.CODEX_HOME, 'synthetic-only')
    assert.equal(options.env.TEAM_CODEX_API_KEY, undefined)
    assert.equal(options.env.TEAM_GOOGLE_CLIENT_SECRET, undefined)
  }
  for (const call of calls.filter(c => c.method === 'thread/list')) {
    assert.equal(call.params.currentAccountOnly, true)
    assert.equal(call.params.useStateDbOnly, true)
    assert.equal(call.params.archived, false)
  }
  assert.equal(calls.filter(c => c.method === 'project/list').length, 2)
})

test('rechecks access and reads completed user and final assistant text in chronological order', async t => {
  const {adapter, calls} = fixture(t, ({method, params}) => {
    if (method === 'thread/list') return page([thread])
    if (method === 'project/list') return {error: {message: 'SECRET'}}
    if (method === 'thread/turns/list') {
      if (params.cursor) return page([completed('b', user('Next'), answer('Two', null))])
      return page([
        completed('a', user('Start'), answer('SECRET', 'commentary'), {type: 'tool', output: 'SECRET'}, answer('One')),
        completed('hidden', user('SECRET'), {...answer('SECRET'), moderation: {moderated: true}}),
        completed('part', user('SECRET'), answer('SECRET', 'partial_answer')),
        completed('private', user('OPENAI_API_KEY=SECRET'), answer('SECRET')),
        {...completed('failed', user('SECRET'), answer('SECRET')), status: 'interrupted'}
      ], 'older')
    }
    throw new Error('Unexpected method')
  })
  const {items} = await adapter.list()
  assert.equal(items[0].project, 'Graphs')
  const result = await adapter.read(items[0].id)
  assert.equal(result.source, 'Codex')
  assert.equal(result.title, 'A cycle')
  assert.deepEqual(result.turns, [{body: 'Start', reply: 'One'}, {body: 'Next', reply: 'Two'}])
  assert.ok(result.warnings.length)
  assert.doesNotMatch(JSON.stringify(result), /SECRET/)
  const [check, first, second] = calls.slice(-3)
  assert.equal(check.method, 'thread/list')
  assert.deepEqual(check.params.includedThreadIds, [thread.id])
  assert.equal(check.params.currentAccountOnly, true)
  assert.equal(first.params.sortDirection, 'asc')
  assert.equal(first.params.itemsView, 'summary')
  assert.equal(second.params.cursor, 'older')
  assert.ok(calls.every(c => ['initialize', 'initialized', 'thread/list', 'project/list', 'thread/turns/list'].includes(c.method)))
})

test('rejects arbitrary local IDs, unknown cursors, cross-instance handles and revoked accounts before reading', async t => {
  const {adapter, calls} = fixture(t, ({method, params}) => {
    if (method === 'thread/list' && !params.includedThreadIds) return page([thread])
    return page([])
  })
  await assert.rejects(adapter.read(thread.id), /Refresh/)
  await assert.rejects(adapter.list('../SECRET'), /Refresh/)
  assert.equal(calls.length, 0)
  const {items} = await adapter.list()
  await assert.rejects(createLocalCodex().read(items[0].id), /Refresh/)
  await assert.rejects(adapter.read(items[0].id), /Refresh/)
  assert.ok(calls.every(c => c.method !== 'thread/turns/list'))
})

test('native path errors and reverse RPCs fail closed without diagnostics or approvals', async t => {
  let reversed = false
  const {adapter, calls} = fixture(t, () => reversed
    ? {method: 'command/exec', id: 'sensitive', params: {command: 'SECRET'}}
    : {error: {message: 'SECRET'}})
  await assert.rejects(adapter.list(), /unavailable/)
  reversed = true
  await assert.rejects(adapter.list(), /unavailable/)
  assert.deepEqual(calls.map(c => c.method), ['initialize', 'initialized', 'thread/list', 'initialize', 'initialized', 'thread/list'])
})

test('repeated cursors or changed history during pagination do not return a partial transcript', async t => {
  const {adapter} = fixture(t, ({method}) => {
    if (method === 'thread/list') return page([{...thread, projectId: null}])
    return page([], 'repeat')
  })
  const {items} = await adapter.list()
  await assert.rejects(adapter.read(items[0].id), /Refresh/)
})

test('missing native binary has an actionable error and never leaks launch details', async t => {
  t.mock.method(childProcess, 'spawn', () => { throw new Error('SECRET') })
  await assert.rejects(createLocalCodex({home: 'synthetic-only'}).list(), e =>
    /import an exported file/.test(e.message) && !e.message.includes('SECRET'))
})
