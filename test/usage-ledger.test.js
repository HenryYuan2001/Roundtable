'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const UsageLedger = require('../src/usage-ledger.js')

function event(inputTokens, cachedInputTokens = 0, outputTokens = 0, overrides = {}) {
  return {
    threadId: 'x', turnId: 'one', actor: 'alice', model: 'mock',
    rates: {input: 2, cached: 0.25, output: 8},
    total: {inputTokens, cachedInputTokens, outputTokens},
    ...overrides
  }
}

const bob = {
  actor: 'bob', turnId: 'two', model: 'other',
  rates: {input: 1, cached: 0.125, output: 4}
}

test('one project, independent threads, scoped turn IDs and historical rates', () => {
  const ledger = new UsageLedger()
  assert.equal(ledger.record(event(0)), false)
  assert.equal(ledger.record(event(1000, 400, 500)), true)
  assert.equal(ledger.record(event(1500, 600, 600)), true)
  assert.equal(ledger.record(event(1600, 600, 620, bob)), true)
  ledger.record(event(1000, 0, 0, {threadId: 'y', turnId: 'two'}))

  assert.deepEqual(ledger.summary({threadId: 'x', turnId: 'two', actor: 'alice'}), {
    group: 0.00893, thread: 0.00693, turn: 0.00018, member: 0.00875
  })
  assert.deepEqual(ledger.summary({threadId: 'y', turnId: 'two', actor: 'bob'}), {
    group: 0.00893, thread: 0.002, turn: 0.002, member: 0.00018
  })
  assert.deepEqual(ledger.summary(), {group: 0.00893, thread: 0, turn: 0, member: 0})
})

test('restart accepts exact retries, including older snapshots, and continues from the last totals', () => {
  const first = event(1000, 400, 500)
  const second = event(1500, 600, 600)
  const third = event(1600, 600, 620, bob)
  const ledger = new UsageLedger([first, first, second, third, first])
  assert.deepEqual(ledger.events(), [first, second, third])
  const restored = new UsageLedger(JSON.parse(JSON.stringify(ledger.events())))
  assert.equal(restored.record(third), false)
  assert.equal(restored.record(first), false)
  assert.deepEqual(restored.summary(third), ledger.summary(third))
  assert.equal(restored.record(event(1700, 600, 620, bob)), true)
  assert.deepEqual(restored.summary(third), {
    group: 0.00703, thread: 0.00703, turn: 0.00028, member: 0.00028
  })
})

test('rejects conflicting attribution, repricing, counter regression and late new charges atomically', () => {
  const first = event(1000, 100)
  const ledger = new UsageLedger([first])
  assert.throws(() => ledger.record({...first, actor: 'bob'}), /actor/)
  assert.throws(() => ledger.record(event(1100, 100, 0, {actor: 'bob'})), /actor/)
  assert.throws(() => ledger.record({...first, model: 'different'}), /pricing/)
  assert.throws(() => ledger.record({...first, rates: bob.rates}), /pricing/)
  // Total input rose but uncached input fell. No transfer to Bob is valid.
  assert.throws(() => ledger.record(event(1100, 300, 0, bob)), /Stale/)
  assert.deepEqual(ledger.events(), [first])
  ledger.record(event(1100, 100))
  ledger.record(event(1200, 100, 0, bob))
  assert.throws(() => ledger.record(event(1300, 100)), /Stale turn/)
  ledger.record(event(1300, 100, 0, bob))
  assert.equal(ledger.summary(bob).member, 0.0002)
})

test('input and export mutations cannot alter historical data or persist unrelated fields', () => {
  const input = event(300, 100, 200)
  input.total.reasoningOutputTokens = 50
  input.rates.internal = 'omit'
  input.text = 'omit'
  const ledger = new UsageLedger([input])
  input.actor = 'bob'
  input.rates.input = 99
  input.total.inputTokens = 600
  const exported = ledger.events()
  exported[0].rates.output = 12
  exported[0].total.cachedInputTokens = 200
  exported.pop()
  assert.deepEqual(ledger.events(), [event(300, 100, 200)])
  assert.equal(ledger.summary({actor: 'alice'}).member, 0.002025)
})

test('invalid events never enter the log and free usage still advances the baseline', () => {
  const ledger = new UsageLedger()
  assert.throws(() => new UsageLedger(null))
  for (const invalid of [
    null, {}, event(-1), event(1, 2), event(1.1), event(Number.MAX_SAFE_INTEGER + 1),
    event(0, 0, 0, {rates: {...bob.rates, output: 0.0000001}}),
    ...[{threadId: ''}, {turnId: 1}, {actor: ' '}, {model: undefined}, {total: null},
      {rates: {}}, {rates: {...bob.rates, input: Infinity}},
      {rates: {...bob.rates, output: 0.0000001}}].map(fields => event(1, 0, 0, fields))
  ]) {
    assert.throws(() => ledger.record(invalid))
    assert.throws(() => new UsageLedger([invalid]))
  }
  assert.deepEqual(ledger.events(), [])
  assert.equal(ledger.record(event(100, 0, 0, {rates: {input: 0, cached: 0, output: 0}})), true)
  const restored = new UsageLedger(ledger.events())
  restored.record(event(110, 0, 0, bob))
  assert.equal(restored.summary().group, 0.00001)
})
