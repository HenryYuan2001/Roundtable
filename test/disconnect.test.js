'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { createPilot } = require('../server')

test('an accepted reply survives requester disconnect and charges the submitting member once', { timeout: 10000 }, async t => {
  const release = Promise.withResolvers()
  let runSignal, calls = 0
  const provider = {
    model: 'mock', requiresBudget: true, rates: { input: 1, cached: 0.5, output: 2 },
    async reply({ signal, onUsage }) {
      calls++
      runSignal = signal
      await release.promise
      signal.throwIfAborted()
      const total = { inputTokens: 1000, cachedInputTokens: 0, outputTokens: 500 }
      onUsage(total)
      onUsage(total)
      return { sessionId: 'mock-session', reply: 'Completed on the server' }
    }
  }
  const pilot = createPilot({ paired: true, provider, limitUsd: 1 })
  t.after(async () => { release.resolve(); await pilot.close() })
  const origin = await pilot.listen(0)
  const request = async (path, token, body, signal) => {
    const headers = { Origin: origin, Connection: 'close', 'Content-Type': 'application/json' }
    if (token) headers.Authorization = 'Bearer ' + token
    const response = await fetch(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body),
      signal: AbortSignal.any([t.signal, AbortSignal.timeout(4000), ...(signal ? [signal] : [])])
    })
    assert.equal(response.status, 200)
    return response.json()
  }
  const join = async name => {
    const [invite] = [...pilot.invites].find(([, member]) => member === name)
    return (await request('join', null, { invite })).token
  }
  const maya = await join('maya')
  const alex = await join('alex')
  const cmd = { id: randomUUID(), kind: 'ask', room: 'cycle', body: 'Check this result' }
  const state = token => request('state?room=cycle', token)
  const room = snapshot => snapshot.rooms.find(r => r.id === cmd.room)

  // Observe the actual server sockets. Hold the provider until both the
  // acknowledged POST and the client's outstanding long poll are gone.
  const posted = new Promise(resolve => pilot.server.once('request', req => req.socket.once('close', resolve)))
  assert.deepEqual(await request('actions', maya, cmd), { id: cmd.id, replay: false })
  await posted
  const running = await state(alex)
  assert.equal(room(running).turns.at(-1).status, 'running')
  const tab = new AbortController()
  const disconnected = new Promise(resolve => pilot.server.once('request', req => {
    req.socket.once('close', resolve)
    tab.abort()
  }))
  await assert.rejects(request('state?room=cycle&after=' + running.revision, maya, undefined, tab.signal), { name: 'AbortError' })
  await disconnected
  assert.equal(runSignal.aborted, false)
  assert.equal(room(await state(alex)).busy, true)

  release.resolve()
  const completed = room(await state(alex))
  const [turn] = completed.turns.filter(m => m.id === cmd.id)
  assert.equal(turn.status, 'done')
  assert.equal(turn.actor, 'maya')
  assert.equal(turn.reply, 'Completed on the server')
  assert.equal(completed.busy, false)
  assert.deepEqual(completed.costs, { turn: 0.002, member: 0, thread: 0.002, group: 0.002 })
  assert.equal((await request('actions', maya, cmd)).replay, true)
  const returned = room(await state(maya))
  assert.deepEqual(returned.costs, { ...completed.costs, member: 0.002 })
  assert.equal(returned.turns.filter(m => m.id === cmd.id).length, 1)
  assert.equal(calls, 1)
})
