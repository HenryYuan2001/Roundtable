'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {randomUUID} = require('node:crypto')
const {once} = require('node:events')
const {mkdirSync, rmSync} = require('node:fs')
const {join} = require('node:path')
const {createPilot} = require('../server')

const action = (kind, body, room = 'cycle', refs = []) => ({id: randomUUID(), kind, room, body, refs})
const forkAt = (room, point, title = '') => ({...action('fork', title, room), point})
const roomOf = (state, id = 'cycle') => state.rooms.find(r => r.id === id)
const zero = {group: 0, thread: 0, turn: 0, member: 0}

// Use the real HTTP handlers on an ephemeral loopback port. Bound every fetch
// independently so a lost notification cannot strand a test on an open socket.
function fixture(t, persistent = false) {
  let pilot, filename
  if (persistent) {
    const dir = join(__dirname, '..', 'data')
    mkdirSync(dir, {recursive: true})
    filename = join(dir, 'server-test-' + randomUUID() + '.sqlite')
  }
  t.after(async () => {
    if (pilot) await pilot.close()
    if (filename) {
      for (const suffix of ['', '-journal', '-shm', '-wal']) rmSync(filename + suffix, {force: true})
    }
  })
  return async function start(options = {}) {
    if (pilot) await pilot.close()
    pilot = createPilot({filename, ...options})
    const origin = await pilot.listen(0)
    const invites = new Map(Array.from(pilot.invites ?? [], ([code, actor]) => [actor, code]))
    async function request(path, {token, body, status = 200, from = origin, signal} = {}) {
      const headers = {}
      if (from) headers.Origin = from
      if (token) headers.Authorization = 'Bearer ' + token
      if (body !== undefined) headers['Content-Type'] = 'application/json'
      const response = await fetch(origin + '/api/' + path, {
        method: body === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(body),
        signal: AbortSignal.any([t.signal, AbortSignal.timeout(4000), ...(signal ? [signal] : [])])
      })
      const result = await response.json()
      assert.equal(response.status, status, path + ' returned ' + response.status)
      return result
    }
    const state = (token, after, signal) =>
      request('state' + (after ? '?after=' + encodeURIComponent(after) : ''), {token, signal})
    return {
      request, state, invites,
      nextRequest: () => once(pilot.server, 'request', {signal: AbortSignal.timeout(4000)}),
      async join(actor) {
        const body = options.paired ? {invite: invites.get(actor)} : {actor}
        const joined = await request('join', {body})
        assert.equal(joined.actor, actor)
        assert.ok(joined.token)
        return joined.token
      },
      act: (token, body, status) => request('actions', {token, body, status}),
      stop: (token, id, status) => request('stop', {token, body: {id}, status}),
      async finished(token, cmd) {
        // Other studies can stream many revisions during one model turn.
        // Bound elapsed time, not the number of updates seen by this viewer.
        const deadline = AbortSignal.timeout(6000)
        let snapshot = await state(token, undefined, deadline)
        while (!deadline.aborted) {
          const room = roomOf(snapshot, cmd.room)
          const turn = room.turns.find(turn => turn.id === cmd.id)
          assert.ok(turn)
          if (turn.status !== 'running') return {turn, room}
          snapshot = await state(token, snapshot.revision, deadline)
        }
        assert.fail('Turn did not finish')
      }
    }
  }
}

// Simulate multiple usage updates, duplicate delivery and a late update after
// cancellation. No child process, provider credentials or outbound model calls.
function fakeProvider() {
  return {
    calls: [], model: 'fake', rates: {input: 2, cached: 0.25, output: 8},
    async reply({onUsage, signal, ...request}) {
      this.calls.push(request)
      const first = {inputTokens: 1000, cachedInputTokens: 400, outputTokens: 100}
      onUsage(first)
      onUsage(first)
      if (request.question === 'hold') {
        await new Promise(resolve => signal.addEventListener('abort', resolve, {once: true}))
      }
      onUsage({...first, inputTokens: 1200, outputTokens: 200})
      return {sessionId: 'session-' + request.threadId, reply: 'Answer ' + this.calls.length}
    }
  }
}

test('paired mode binds each one-use invitation to its member and rejects cross-origin actions', async t => {
  assert.throws(() => createPilot({provider: fakeProvider()}), /paired/)
  const api = await fixture(t)({paired: true})
  const invite = api.invites.get('maya')
  const wrongOrigin = 'http://127.0.0.1:0'
  await api.request('state', {status: 401})
  await api.request('files/sample', {token: 'unknown', status: 401})
  await api.request('join', {body: {actor: 'alex'}, status: 403})
  await api.request('join', {body: {invite}, from: null, status: 403})
  await api.request('join', {body: {invite}, from: wrongOrigin, status: 403})
  const {token, actor} = await api.request('join', {body: {invite, actor: 'alex'}})
  assert.equal(actor, 'maya')
  await api.request('join', {body: {invite}, status: 403})
  const alex = await api.join('alex')
  const post = action('post', 'Test attribution')
  await api.request('actions', {token, body: post, from: wrongOrigin, status: 403})
  await api.act(token, {...post, actor: 'alex'}, 400)
  assert.equal((await api.act(token, post)).replay, false)
  const shared = await api.state(alex)
  assert.equal(shared.actor, 'alex')
  assert.equal(roomOf(shared).posts.at(-1).actor, 'maya')
  assert.ok(!JSON.stringify(shared).includes(token))
})

test('a waiting collaborator sees discussion immediately, only selected quotes reach the shared agent', async t => {
  const provider = fakeProvider()
  const api = await fixture(t)({paired: true, provider})
  const maya = await api.join('maya')
  const alex = await api.join('alex')
  const {id} = await api.act(maya, action('create', 'New study'))
  const before = await api.state(maya)
  const cancel = new AbortController()
  const connected = api.nextRequest()
  await Promise.all([
    assert.rejects(api.state(maya, before.revision, cancel.signal), {name: 'AbortError'}),
    connected.then(() => cancel.abort())
  ])
  const privatePost = action('post', 'Human-only note', id)
  const listening = api.nextRequest()
  const [changed] = await Promise.all([
    api.state(maya, before.revision),
    listening.then(() => api.act(alex, privatePost))
  ])
  assert.notEqual(changed.revision, before.revision)
  assert.equal(roomOf(changed, id).posts.at(-1).body, privatePost.body)
  assert.deepEqual(roomOf(changed, id).costs, zero)
  const selected = action('post', 'Compare the two graphs', id)
  await api.act(alex, selected)
  await api.act(maya, action('ask', '', id, ['proposal']), 400)
  await api.act(maya, action('ask', '', id, [selected.id, selected.id]), 400)
  assert.equal(provider.calls.length, 0)
  const ask = action('ask', 'Explain', id, [selected.id])
  await api.act(maya, ask)
  const first = await api.finished(alex, ask)
  assert.equal(first.turn.reply, 'Answer 1')
  assert.deepEqual(first.room.costs, {group: 0.0033, thread: 0.0033, turn: 0.0033, member: 0})
  assert.deepEqual(provider.calls[0].quotes, [
    {id: selected.id, body: selected.body, actor: 'alex', author: before.members.alex}
  ])
  assert.deepEqual(provider.calls[0].history, [])
  const follow = action('ask', 'Why?', id)
  await api.act(alex, follow)
  const second = await api.finished(maya, follow)
  assert.deepEqual(second.room.costs, {group: 0.0066, thread: 0.0066, turn: 0.0033, member: 0.0033})
  assert.equal(provider.calls[1].sessionId, 'session-' + id)
  assert.equal(provider.calls[1].actor, before.members.alex)
  assert.deepEqual(provider.calls[1].history, [
    {author: before.members.maya, body: ask.body, quotes: first.turn.quotes, reply: 'Answer 1'}
  ])
  assert.equal(provider.calls.length, 2)
  assert.ok(!JSON.stringify(provider.calls).includes(privatePost.body))
})

test('the ten-quote limit rejects an oversized set before consuming the action ID', async t => {
  const provider = fakeProvider()
  const api = await fixture(t)({paired: true, provider})
  const maya = await api.join('maya')
  const alex = await api.join('alex')
  const refs = []
  for (let i = 0; i < 11; i++) {
    refs.push((await api.act(alex, action('post', 'Note ' + i))).id)
  }
  const ask = action('ask', '', 'cycle', refs)
  await api.act(maya, ask, 400)
  assert.equal(provider.calls.length, 0)
  assert.deepEqual(roomOf(await api.state(maya)).costs, zero)
  const valid = {...ask, refs: refs.slice(1)}
  assert.equal((await api.act(maya, valid)).replay, false)
  assert.deepEqual(provider.calls[0].quotes.map(q => q.id), valid.refs)
})

test('retries never run twice, only the initiator can stop and earlier charges remain', async t => {
  const provider = fakeProvider()
  const api = await fixture(t)({paired: true, provider})
  const maya = await api.join('maya')
  const alex = await api.join('alex')
  const ask = action('ask', 'hold')
  assert.equal((await api.act(maya, ask)).replay, false)
  assert.equal((await api.act(maya, ask)).replay, true)
  await api.act(maya, {...ask, body: 'modified'}, 409)
  await api.act(alex, ask, 409)
  await api.act(alex, action('ask', 'Overlapping turn'), 409)
  await api.act(alex, action('post', 'Discussion stays open'))
  await api.stop(alex, ask.id, 403)
  const running = roomOf(await api.state(alex))
  assert.equal(running.turns.at(-1).status, 'running')
  assert.deepEqual(running.costs, {group: 0.0021, thread: 0.0021, turn: 0.0021, member: 0})
  await api.stop(maya, ask.id)
  const {turn, room} = await api.finished(maya, ask)
  assert.equal(turn.status, 'stopped')
  assert.equal(turn.reply, null)
  assert.deepEqual(room.costs, {...running.costs, member: 0.0021})
  await api.stop(maya, ask.id, 409)
  assert.equal((await api.act(maya, ask)).replay, true)
  assert.equal(provider.calls.length, 1)
})

test('restart preserves CSVs, posts, receipts and cost baselines, but invalidates login tokens', async t => {
  const start = fixture(t, true)
  const api = await start()
  const maya = await api.join('maya')
  const post = action('post', 'Use the smaller graph')
  await api.act(maya, post)
  const ask = action('ask', '10-node cycle', 'cycle', [post.id])
  await api.act(maya, ask)
  const {turn, room} = await api.finished(maya, ask)
  assert.equal(turn.status, 'done')
  assert.equal(turn.file, 'cycle-10.csv')
  assert.equal(room.costs.member, 0.0091)
  const path = 'files/' + ask.id
  const file = await api.request(path, {token: maya})
  assert.equal(file.name, turn.file)
  assert.match(file.content, /^nodes,shortcut_length,distance_sum,pairs,mean_distance,diameter\r\n10,,125,45,/)

  const next = await start()
  await next.request('state', {token: maya, status: 401})
  const sameActor = await next.join('maya')
  const alex = await next.join('alex')
  assert.deepEqual(roomOf(await next.state(sameActor)), room)
  assert.deepEqual(await next.request(path, {token: alex}), file)
  assert.equal((await next.act(sameActor, ask)).replay, true)
  await next.act(alex, ask, 409)
  const follow = action('ask', '8-node cycle')
  await next.act(alex, follow)
  const after = await next.finished(alex, follow)
  assert.equal(after.turn.file, 'cycle-8.csv')
  assert.deepEqual(after.room.costs, {group: 0.0182, thread: 0.0182, turn: 0.0091, member: 0.0091})
})

test('restart marks an unfinished turn interrupted, retains reported usage and never resubmits it', async t => {
  const start = fixture(t, true)
  const api = await start({paired: true, provider: fakeProvider()})
  const maya = await api.join('maya')
  const ask = action('ask', 'hold')
  await api.act(maya, ask)
  const prior = roomOf(await api.state(maya))
  assert.equal(prior.turns.at(-1).status, 'running')
  const provider = fakeProvider()
  const next = await start({paired: true, provider})
  const sameActor = await next.join('maya')
  const restored = roomOf(await next.state(sameActor))
  assert.equal(restored.turns.at(-1).status, 'interrupted')
  assert.deepEqual(restored.costs, prior.costs)
  assert.equal((await next.act(sameActor, ask)).replay, true)
  assert.equal(provider.calls.length, 0)
  const alex = await next.join('alex')
  const follow = action('ask', 'Continue')
  await next.act(alex, follow)
  const {room} = await next.finished(alex, follow)
  assert.equal(provider.calls[0].history.some(item => item.body === ask.body), false)
  assert.deepEqual(room.costs, {group: 0.0054, thread: 0.0054, turn: 0.0033, member: 0.0033})
})

test('three invited peers can contribute equally and none can change lab settings', async t => {
  const provider = fakeProvider()
  const api = await fixture(t)({paired: true, provider})
  await api.request('join', {body: {name: 'Extra Person'}, status: 403})
  const peers = ['maya', 'alex', 'jordan']
  const tokens = await Promise.all(peers.map(actor => api.join(actor)))
  for (const [i, token] of tokens.entries()) {
    await api.request('policy', {token, body: {paused: true}, status: 403})
    const ask = action('ask', 'Question ' + i)
    await api.act(token, ask)
    const {turn} = await api.finished(tokens[(i + 1) % tokens.length], ask)
    assert.equal(turn.actor, peers[i])
    assert.equal(turn.status, 'done')
  }
  for (const token of tokens) {
    const state = await api.state(token)
    assert.equal(state.policy.paused, false)
    assert.deepEqual(roomOf(state).turns.slice(-3).map(m => m.actor), peers)
    assert.deepEqual(roomOf(state).costs, {group: 0.0099, thread: 0.0099, turn: 0.0033, member: 0.0033})
    assert.deepEqual(provider.calls.map(m => m.actor), peers.map(id => state.members[id]))
  }
})

test('two browsers can share an offline summary without adding a chat or billing event', async t => {
  const api = await fixture(t)()
  const maya = await api.join('maya'), alex = await api.join('alex')
  const body = { id:randomUUID(), room:'cycle', kind:'summary' }
  await api.request('actions', {body, status:401})
  await api.request('actions', {body, token:maya, from:'https://other.example', status:403})
  const before = roomOf(await api.state(maya))
  assert.equal(before.summary, undefined)
  await api.act(maya, body)
  const after = roomOf(await api.state(alex))
  assert.equal(after.summary.status, 'ready')
  assert.match(after.summary.text, /Maya Chen.*181\/66.*\[1\]/s)
  assert.doesNotMatch(after.summary.text, /Try 10 nodes|Alex Rivera|Jordan Lee/)
  assert.equal((await api.act(alex, {...body, id:randomUUID()})).replay, true)
  assert.deepEqual(after.costs, zero)
  assert.deepEqual(after.turns, before.turns)
  assert.deepEqual(after.posts, before.posts)
})

test('a named demo member can join, post and return after a restart', async t => {
  const start = fixture(t, true)
  const api = await start()
  const maya = await api.join('maya')
  const before = await api.state(maya)
  const {actor, token} = await api.request('join', {body: {name: 'Extra Person'}})
  assert.ok(actor && token)
  assert.ok(!Object.hasOwn(before.members, actor))
  await api.request('join', {body: {name: ' extra person '}, status: 409})
  await api.request('join', {body: {name: '  '}, status: 400})
  await api.request('policy', {token, body: {paused: true}, status: 403})
  const post = action('post', 'Keep the original example for comparison.')
  await api.act(token, post)
  const shared = await api.state(maya)
  assert.equal(shared.members[actor], 'Extra Person')
  assert.equal(roomOf(shared).posts.at(-1).actor, actor)
  const next = await start()
  await next.request('state', {token, status: 401})
  const restored = await next.join(actor)
  const state = await next.state(restored)
  assert.equal(state.names[actor], 'Extra Person')
  assert.deepEqual(roomOf(state).posts, roomOf(shared).posts)
  assert.equal((await next.act(restored, post)).replay, true)
})

test('a provider switch preserves browser sessions and closes the active provider on shutdown',async t=>{
  const start=fixture(t)
  const first=fakeProvider(),second=fakeProvider()
  second.close=t.mock.fn()
  let workspace
  const updates={start:ws=>{workspace=ws},stop:t.mock.fn()}
  const api=await start({paired:true,provider:first,updates})
  const token=await api.join('maya')
  const cmd=action('ask','A new direction')
  workspace.updating=true
  await api.act(token,cmd,409)
  await api.act(token,action('post','A note during the update'))
  workspace.provider=second
  workspace.updating=false
  await api.act(token,cmd)
  const {room,turn}=await api.finished(token,cmd)
  assert.equal(turn.status,'done')
  assert.equal(room.posts.at(-1).body,'A note during the update')
  assert.equal(first.calls.length,0)
  assert.equal(second.calls.length,1)
  await start()
  assert.equal(updates.stop.mock.callCount(),1)
  assert.equal(second.close.mock.callCount(),1)
})

test('a rejected startup policy check leaves reading and lab discussion available',async t=>{
  const provider=fakeProvider()
  provider.persistent=true
  provider.verifyCoordinator=t.mock.fn(async()=>{throw Error('private probe details')})
  const log=t.mock.method(console,'error',()=>{})
  const api=await fixture(t)({paired:true,provider})
  assert.equal(provider.verifyCoordinator.mock.callCount(),1)
  assert.doesNotMatch(JSON.stringify(log.mock.calls.map(c=>c.arguments)),/private probe details/)
  const token=await api.join('maya')
  assert.equal((await api.state(token)).coordinator.blocked,true)
  await api.act(token,{id:randomUUID(),kind:'projectAsk',project:'cycle',body:'Blocked'},503)
  await api.act(token,action('post','Open to members'))
  const state=await api.state(token)
  assert.equal(state.coordinator.chat.length,0)
  assert.equal(roomOf(state,'cycle').posts.at(-1).body,'Open to members')
  assert.equal(provider.calls.length,0)
})

test('project presence, shared briefs and attributed coordinator discussion work over HTTP',async t=>{
  const api=await fixture(t)()
  const maya=await api.join('maya'),alex=await api.join('alex')
  const view=randomUUID()
  const path='state?room=odd&coordinator=1&view='+view
  const initial=await api.request(path,{token:maya})
  assert.deepEqual(initial.watching['project:cycle'],['maya'])
  assert.equal(initial.watching.odd,undefined)
  assert.equal(initial.coordinator.project,'cycle')
  const cmd={id:randomUUID(),kind:'projectAsk',project:'cycle',body:'Where was 15 discussed?'}
  await api.request('actions',{body:{...cmd,kind:'coordinate'},token:maya,status:409})
  await api.request('actions',{body:cmd,status:401})
  await api.request('actions',{body:cmd,token:maya,from:'https://other.example',status:403})
  await api.act(maya,cmd)
  await api.act(alex,{id:randomUUID(),kind:'brief',project:'cycle'})
  const after=await api.request(path,{token:maya})
  assert.equal(after.coordinator.chat.length,1)
  assert.equal(after.coordinator.chat[0].sources[0].room,'odd')
  const shared=await api.state(alex)
  assert.equal(shared.coordinator.chat.length,1)
  assert.equal(shared.coordinator.chat[0].question,cmd.body)
  assert.equal(shared.coordinator.chat[0].actor,'maya')
  assert.deepEqual(shared.coordinator.chat,after.coordinator.chat)
  await api.request('project-history?project=cycle',{status:401})
  const history=await api.request('project-history?project=cycle',{token:alex})
  assert.deepEqual(history.entries,after.coordinator.chat)
  assert.equal(history.hasEarlier,false)
  await api.request('project-discussion?project=cycle&number=1',{status:401})
  const original=await api.request('project-discussion?project=cycle&number=1',{token:alex})
  assert.deepEqual(original,after.coordinator.chat[0])
  assert.equal(after.coordinator.brief.throughDiscussion,1)
  await api.request('project-discussion?project=cycle&number=2',{token:alex,status:404})
  await api.request('project-discussion?project=odd&number=1',{token:alex,status:404})
  await api.request('project-discussion?project=cycle&number=0',{token:alex,status:400})
  await api.request('project-history?project=cycle&archive=1&before='+cmd.id,{token:alex,status:404})
  assert.equal(after.coordinator.brief.status,'done')
  assert.deepEqual(after.coordinator.brief,shared.coordinator.brief)
  const moved=await api.request('state?room=odd&view='+view,{token:maya})
  assert.equal(moved.watching['project:cycle'],undefined)
  assert.deepEqual(moved.watching.odd,['maya'])
  assert.deepEqual(moved.rooms,initial.rooms)
})

test('room selection limits detail to one thread and presence follows each tab', async t => {
  const api = await fixture(t)()
  const maya = await api.join('maya')
  const alex = await api.join('alex')
  const full = await api.state(maya)
  assert.ok(full.rooms.length > 1)
  assert.ok(full.rooms.every(r => Array.isArray(r.turns) && Array.isArray(r.posts)))
  const view = randomUUID()
  const selected = await api.request('state?room=odd&view=' + view, {token: maya})
  assert.equal(selected.current, 'odd')
  assert.deepEqual(roomOf(selected, 'odd'), roomOf(full, 'odd'))
  assert.deepEqual(selected.rooms.map(r => r.id), full.rooms.map(r => r.id))
  for (const room of selected.rooms.filter(r => r.id !== 'odd')) {
    for (const key of ['turns', 'posts', 'costs']) assert.ok(!Object.hasOwn(room, key))
  }
  assert.deepEqual((await api.state(alex)).watching.odd, ['maya'])
  await api.request('state?room=cycle&view=' + view, {token: maya})
  const changed = await api.state(alex)
  assert.deepEqual(changed.watching.cycle, ['maya'])
  assert.equal(changed.watching.odd, undefined)
})

test('a fork shares only the selected prefix and starts a separate provider session', async t => {
  const provider = fakeProvider()
  const api = await fixture(t)({paired: true, provider})
  const maya = await api.join('maya')
  const alex = await api.join('alex')
  const jordan = await api.join('jordan')
  const note = action('post', 'For people only')
  const selected = action('post', 'Compare both distances')
  await api.act(maya, note)
  await api.act(alex, selected)
  const point = action('ask', 'Analyze the comparison', 'cycle', [selected.id])
  await api.act(jordan, point)
  await api.finished(maya, point)
  const newer = action('ask', 'Later work in the original thread')
  await api.act(maya, newer)
  const {room: original} = await api.finished(alex, newer)

  const fork = forkAt('cycle', point.id, 'Compare a different metric')
  assert.deepEqual(await api.act(alex, fork), {id: fork.id, replay: false})
  assert.equal((await api.act(alex, fork)).replay, true)
  await api.act(maya, fork, 409)
  await api.act(alex, {...fork, point: newer.id}, 409)
  const state = await api.state(alex)
  const branch = roomOf(state, fork.id)
  assert.equal(state.rooms.filter(r => r.id === fork.id).length, 1)
  assert.equal(branch.title, fork.body)
  assert.equal(branch.parent, 'cycle')
  assert.equal(branch.point, point.id)
  assert.equal(branch.author, 'alex')
  assert.deepEqual(branch.posts, [])
  assert.deepEqual(branch.turns, original.turns.slice(0, -1).map(m => ({...m, inherited: 1})))
  assert.deepEqual(branch.turns.at(-1).quotes.map(q => q.id), [selected.id])
  assert.deepEqual(branch.costs, {...zero, group: 0.0066})
  assert.deepEqual(roomOf(state), original)
  assert.equal(provider.calls.length, 2)
  await api.act(alex, action('ask', '', fork.id, [selected.id]), 400)

  const follow = action('ask', 'Use median distance', fork.id)
  await api.act(alex, follow)
  const first = await api.finished(alex, follow)
  assert.deepEqual(first.room.costs, {group: 0.0099, thread: 0.0033, turn: 0.0033, member: 0.0033})
  const request = provider.calls[2]
  const prefix = branch.turns.map(m => ({
    author: state.names[m.actor], body: m.body, quotes: m.quotes, reply: m.reply
  }))
  assert.equal(request.threadId, fork.id)
  assert.equal(request.sessionId, null)
  assert.deepEqual(request.forkHistory, prefix)
  assert.deepEqual(request.history, prefix)
  assert.ok(!JSON.stringify(request).includes(note.body))
  assert.ok(!JSON.stringify(request).includes(newer.body))
  const again = action('ask', 'Explain the difference', fork.id)
  await api.act(jordan, again)
  const second = await api.finished(maya, again)
  assert.equal(provider.calls[3].sessionId, 'session-' + fork.id)
  assert.deepEqual(provider.calls[3].forkHistory, [])
  assert.equal(provider.calls[3].history.at(-1).body, follow.body)
  assert.equal(second.room.costs.thread, 0.0066)
  const parent = roomOf(await api.state(alex))
  assert.deepEqual(parent, {...original, costs: {...original.costs, group: 0.0132, member: 0.0033}})
})

test('nested forks preserve file access, attribution and receipts across restart', async t => {
  const start = fixture(t, true)
  const api = await start()
  const maya = await api.join('maya')
  const alex = await api.join('alex')
  const jordan = await api.join('jordan')
  const ten = action('ask', '', 'cycle', ['proposal'])
  await api.act(maya, ten)
  const {turn} = await api.finished(alex, ten)
  assert.equal(turn.file, 'cycle-10.csv')
  const csv = await api.request('files/' + ten.id, {token: alex})
  const child = forkAt('cycle', ten.id)
  await api.act(alex, child)
  await api.act(alex, action('post', 'Discussion in this fork only', child.id))
  const fourteen = action('ask', 'What about 14 nodes?', child.id)
  await api.act(jordan, fourteen)
  await api.finished(maya, fourteen)
  const nested = forkAt(child.id, fourteen.id)
  const earlier = forkAt(child.id, 'sample')
  await api.act(jordan, nested)
  await api.act(maya, earlier)
  const before = await api.state(jordan)
  const branch = roomOf(before, nested.id)
  assert.equal(branch.parent, child.id)
  assert.equal(branch.point, fourteen.id)
  assert.deepEqual(branch.posts, [])
  assert.deepEqual(branch.turns.map(m => m.id), ['sample', ten.id, fourteen.id])
  assert.deepEqual(branch.turns.map(m => m.file), ['cycle-12.csv', 'cycle-10.csv', 'cycle-14.csv'])
  assert.deepEqual(branch.turns.map(m => m.actor), ['maya', 'maya', 'jordan'])
  assert.ok(branch.turns.every(m => m.inherited))
  assert.deepEqual(branch.costs, {...zero, group: 0.0182, member: 0.0091})
  assert.deepEqual(roomOf(before, earlier.id).turns.map(m => m.id), ['sample'])
  assert.deepEqual(roomOf(before).turns.map(m => m.id), ['sample', ten.id])
  await api.request('files/' + nested.id, {token: maya, status: 404})

  const next = await start()
  const token = await next.join('jordan')
  assert.equal((await next.act(token, nested)).replay, true)
  const restored = await next.state(token)
  assert.deepEqual(restored.rooms, before.rooms)
  assert.deepEqual(await next.request('files/' + branch.turns[1].id, {token}), csv)
  const follow = action('ask', 'Try 16 nodes.', nested.id)
  await next.act(token, follow)
  const after = await next.finished(token, follow)
  assert.equal(after.turn.file, 'cycle-16.csv')
  assert.deepEqual(after.room.costs, {group: 0.0273, thread: 0.0091, turn: 0.0091, member: 0.0182})
  const final = await next.state(token)
  assert.deepEqual(roomOf(final, child.id).turns, roomOf(before, child.id).turns)
  assert.deepEqual(roomOf(final, earlier.id).turns, roomOf(before, earlier.id).turns)
})

test('only authenticated members can fork completed turns from the selected thread', async t => {
  const provider = fakeProvider()
  const api = await fixture(t)({paired: true, provider})
  const maya = await api.join('maya')
  const alex = await api.join('alex')
  const fork = forkAt('cycle', 'sample')
  await api.act('invalid', fork, 401)
  await api.act(maya, {...fork, actor: 'alex'}, 400)
  await api.act(maya, {...fork, refs: ['proposal']}, 400)
  await api.act(maya, {...fork, room: 'absent'}, 404)
  for (const point of [undefined, null, 'unknown', 'proposal', 'odd-sample']) {
    await api.act(maya, {...fork, point}, 400)
  }
  const running = action('ask', 'hold')
  await api.act(maya, running)
  const invalid = {...fork, point: running.id}
  await api.act(alex, invalid, 400)
  await api.stop(maya, running.id)
  assert.equal((await api.finished(alex, running)).turn.status, 'stopped')
  await api.act(alex, invalid, 400)
  const done = action('ask', 'Completed after cancellation')
  await api.act(alex, done)
  await api.finished(maya, done)
  assert.equal(roomOf(await api.state(maya), fork.id), undefined)
  assert.equal((await api.act(maya, {...fork, point: done.id})).replay, false)
  const branch = roomOf(await api.state(alex), fork.id)
  assert.deepEqual(branch.turns.map(m => m.id), ['sample', done.id])
  assert.equal(provider.calls.length, 2)
})

test('fork history preserves the full prefix beyond the rolling context window', async t => {
  const provider = fakeProvider()
  provider.validateForkHistory = prefix => {
    if (prefix.length > 13) throw new Error('Test provider capacity')
  }
  const api = await fixture(t)({paired: true, provider})
  const maya = await api.join('maya')
  const {id} = await api.act(maya, action('create', 'Long study'))
  const questions = []
  for (let i = 0; i < 14; i++) {
    const ask = action('ask', 'Step ' + i, id)
    await api.act(maya, ask)
    await api.finished(maya, ask)
    questions.push(ask)
  }
  const fork = forkAt(id, questions[12].id)
  await api.act(maya, {...fork, point: questions[13].id}, 413)
  assert.equal(roomOf(await api.state(maya), fork.id), undefined)
  await api.act(maya, fork)
  const next = action('ask', 'Continue from step 12', fork.id)
  await api.act(maya, next)
  await api.finished(maya, next)
  const request = provider.calls.at(-1)
  assert.deepEqual(request.forkHistory.map(m => m.body), questions.slice(0, 13).map(q => q.body))
  assert.deepEqual(request.history, request.forkHistory.slice(-12))
})

test('a project threshold serializes runs and blocks later calls while discussion stays open', async t => {
  const provider = fakeProvider()
  const api = await fixture(t)({paired: true, provider, limitUsd: 0.003})
  const maya = await api.join('maya')
  const alex = await api.join('alex')
  const topic = action('create','Other')
  await api.act(maya, topic)
  const first = action('ask', 'hold')
  await api.act(maya, first)
  await api.act(alex, action('ask', 'Other', topic.id), 409)
  await api.stop(maya, first.id)
  await api.finished(alex, first)
  const next = action('ask', 'Other', topic.id)
  await api.act(alex, next)
  await api.finished(alex, next)
  const after = await api.state(maya)
  assert.equal(after.policy.reached, true)
  assert.equal(roomOf(after).costs.group, 0.0054)
  assert.equal((await api.act(alex, next)).replay, true)
  await api.act(maya, action('ask', 'No more requests'), 409)
  await api.act(alex, action('post', 'Time to check usage'))
  assert.equal(provider.calls.length, 2)
})

test('a lab of 40 peers can observe the same turn and start independent threads', async t => {
  const api = await fixture(t)()
  const peers = await Promise.all(Array.from({length: 40}, (_, i) =>
    api.request('join', {body: {name: 'Guest ' + (i + 1)}})))
  const live = await Promise.all(peers.map(m =>
    api.request('state?room=cycle&view=' + randomUUID(), {token: m.token})))
  assert.equal(live.at(-1).rooms.find(r => r.id === 'cycle').title,'Shortest paths on a cycle')
  const initial = await api.state(peers[0].token)
  assert.equal(initial.watching.cycle.length, 40)
  const first = action('ask', '10-node cycle')
  const updates = peers.map(m => api.state(m.token, initial.revision))
  await api.act(peers[0].token, first)
  for(const view of await Promise.all(updates)){
    assert.equal(roomOf(view).turns.at(-1).actor, peers[0].actor)
  }
  const runs = await Promise.all(peers.slice(1, 13).map(async (m,i) => {
    const {id} = await api.act(m.token, action('create', 'Study ' + i))
    const ask = action('ask', (i + 12) + '-node cycle', id)
    await api.act(m.token, ask)
    return {member: m, ask}
  }))
  const settled = await api.finished(peers[0].token, first)
  assert.equal(settled.turn.status, 'done')
  for(const {member,ask} of runs) {
    const {turn,room} = await api.finished(member.token, ask)
    assert.equal(turn.actor, member.actor)
    assert.equal(turn.status, 'done')
    assert.equal(room.costs.member, 0.0091)
  }
  const observer = roomOf(await api.state(peers.at(-1).token))
  assert.equal(observer.costs.member, 0)
  assert.equal(observer.costs.group, 0.1183)
})
