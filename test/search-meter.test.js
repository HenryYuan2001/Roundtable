'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const ProjectMeter = require('../src/cost-meter')
const UsageLedger = require('../src/usage-ledger')

const rates = {input:2, cached:0.25, output:8}
function event(inputTokens, searchCalls, overrides = {}) {
  const total = {inputTokens, cachedInputTokens:0, outputTokens:0}
  if (searchCalls !== undefined) total.searchCalls = searchCalls
  return {threadId:'x', turnId:'a', actor:'alice', model:'mock', rates, total, ...overrides}
}

test('a search-only update changes the cost immediately, even with no more token updates', () => {
  const ledger = new UsageLedger()
  const first = event(1000)
  const search = event(1000, 1)
  assert.equal(ledger.record(first), true)
  assert.equal(ledger.record(search), true)
  assert.equal(ledger.record(search), false)
  assert.equal(ledger.record(event(1000, 2)), true)
  assert.equal(ledger.summary(first).turn, 0.022)
  assert.equal(ledger.record(event(1500, 2)), true)
  assert.equal(ledger.summary(first).turn, 0.023)
  assert.deepEqual(ledger.events()[0], first)
  assert.deepEqual(ledger.events()[1], {...search, rates:{...rates, searchUsd:0.01}})
})

test('concurrent threads and an interrupted turn retain independent charges across restart', () => {
  const interrupted = event(0, 2)
  const other = event(1000, 1, {threadId:'y', actor:'bob'})
  const ledger = new UsageLedger([], {searchUsd:0.012345})
  assert.equal(ledger.searchUsd, 0.012345)
  ledger.record(interrupted)
  ledger.record(other)
  ledger.record(event(0, 3))
  const persisted = JSON.parse(JSON.stringify(ledger.events()))
  const resumed = new UsageLedger(persisted, {searchUsd:0.02})
  assert.equal(resumed.record(persisted[0]), false)
  assert.equal(resumed.record(event(0, 1, {turnId:'b', actor:'bob'})), true)
  assert.equal(resumed.record(event(500, 0, {turnId:'c'})), true)
  assert.deepEqual(resumed.summary(interrupted), {
    group:0.07238, thread:0.058035, turn:0.037035, member:0.038035
  })
  assert.equal(resumed.summary(other).member, 0.034345)
  assert.deepEqual(resumed.events().at(-1), event(500, undefined, {turnId:'c'}))
  assert.throws(() => resumed.record(event(500, 4)), /Stale turn/)
})

test('invalid search counts, price conflicts and regressions do not advance either counter', () => {
  for (const searchUsd of [0, -1, 0.0000001, null, '1', Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => new UsageLedger([], {searchUsd}), /search rate/)
    assert.throws(() => new UsageLedger([event(1, 1, {rates:{...rates, searchUsd}})]), /search rate/)
  }
  const ledger = new UsageLedger([event(1000, 2)])
  for (const count of [-1, null, '1', 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER+1]) {
    assert.throws(() => ledger.record(event(2000, count)), /usage/)
  }
  assert.throws(() => ledger.record(event(2000, 1)), /Stale/)
  assert.throws(() => ledger.record(event(1000, 2, {actor:'bob'})), /actor/)
  assert.throws(() => ledger.record(event(1000, 2, {rates:{...rates, searchUsd:0.03}})), /pricing/)
  ledger.record(event(1500, 3))
  assert.equal(ledger.summary().group, 0.033)
})

test('a resumed thread inherits only token counters and reports exact search deltas', () => {
  const meter = new ProjectMeter({searchUsd:0.000001})
  meter.register('x', event(700, 5).total)
  const record = (n, calls) => meter.record({
    threadId:'x', turnId:'b', tokenUsage:{total:event(n, calls).total}
  }, 'alice', {model:'mock', ...rates})
  assert.equal(record(700, 2).charge, 2000000n)
  assert.equal(record(700, 2), null)
  assert.equal(record(701, 3).searchCalls, 1)
  assert.equal(meter.estimate(), 0.000005)
})
