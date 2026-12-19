'use strict'

const ProjectMeter = require('./cost-meter.js')
const zero = {inputTokens: 0, cachedInputTokens: 0, outputTokens: 0}

// Only persist the fields needed to replay charges, never whole provider payloads.
function snapshot(event, defaultSearchUsd) {
  const {threadId, turnId, actor, model, rates, total} = event ?? {}
  for (const [key, value] of Object.entries({threadId, turnId, actor, model})) {
    if (typeof value !== 'string' || !value.trim()) throw new TypeError('Invalid ' + key)
  }
  const {input, cached, output} = rates ?? {}
  // ProjectMeter skips pricing on zero deltas. Require the same rate precision
  // for every event, even one that cannot add to the charge.
  for (const rate of [input, cached, output]) {
    const units = Number.isFinite(rate) ? Math.round(rate * 1e6) : NaN
    if (!Number.isSafeInteger(units) || units < 0 || units / 1e6 !== rate) {
      throw new RangeError('Invalid rate card')
    }
  }
  const {inputTokens, cachedInputTokens, outputTokens, searchCalls = 0} = total ?? {}
  const entry = {
    threadId, turnId, actor, model,
    rates: {input, cached, output},
    total: {inputTokens, cachedInputTokens, outputTokens}
  }
  // Persist the historical per-call rate only on replies that used search.
  if (searchCalls !== 0) {
    const {searchUsd = defaultSearchUsd} = rates
    entry.rates.searchUsd = ProjectMeter.searchRate(searchUsd)
    entry.total.searchCalls = searchCalls
  }
  return entry
}

// One per project. Replay the full ordered log from each provider thread's
// creation. The server must authenticate the actor and resolve the rates.
class UsageLedger {
  #meter
  #threads = new Map()
  #records = new Map()

  constructor(events = [], options) {
    if (!Array.isArray(events)) throw new TypeError('Expected an array of usage events')
    this.#meter = new ProjectMeter(options)
    for (const event of events) this.record(event)
  }

  get searchUsd() { return this.#meter.searchUsd }

  record(event) {
    const entry = snapshot(event, this.searchUsd)
    const {threadId, turnId, actor, model, rates, total} = entry
    const key = JSON.stringify([threadId, turnId, ...ProjectMeter.counts(total), total.searchCalls ?? 0])
    let thread = this.#threads.get(threadId)
    if (!thread) {
      this.#meter.register(threadId, zero)
      thread = {actors: new Map(), active: null}
      this.#threads.set(threadId, thread)
    }

    const owner = thread.actors.get(turnId)
    if (owner !== undefined && owner !== actor) throw new Error('Conflicting turn actor')
    const prior = this.#records.get(key)
    if (prior) {
      if (prior.model !== model || Object.keys(rates).some(k => prior.rates[k] !== rates[k])) {
        throw new Error('Conflicting pricing for an existing snapshot')
      }
      return false
    }
    // A delayed exact replay is harmless. A new charge on a past turn would
    // assign another turn's tokens to its owner, so require reconciliation.
    if (owner !== undefined && thread.active !== turnId) throw new Error('Stale turn')

    const update = {threadId, turnId, tokenUsage: {total}}
    if (!this.#meter.record(update, actor, {model, ...rates})) return false
    thread.actors.set(turnId, actor)
    thread.active = turnId
    this.#records.set(key, entry)
    return true
  }

  summary({actor, threadId, turnId} = {}) {
    return {
      group: this.#meter.estimate(),
      thread: threadId ? this.#meter.estimate({threadId}) : 0,
      turn: threadId && turnId ? this.#meter.estimate({threadId, turnId}) : 0,
      member: actor ? this.#meter.estimate({actor}) : 0
    }
  }

  events() {
    return structuredClone([...this.#records.values()])
  }
}

module.exports = UsageLedger
