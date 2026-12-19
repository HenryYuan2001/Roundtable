// Estimate token and hosted search spend from trusted provider counters.
// Keep one meter per project and accounting period.
'use strict'
class ProjectMeter {
  #previous = new Map()
  #entries = []
  #searchUsd

  constructor({searchUsd = 0.01} = {}) {
    this.#searchUsd = ProjectMeter.searchRate(searchUsd)
  }

  get searchUsd() { return this.#searchUsd }

  static searchRate(rate) {
    const units = Number.isFinite(rate) ? Math.round(rate * 1e6) : NaN
    if (!Number.isSafeInteger(units) || units <= 0 || units / 1e6 !== rate) {
      throw new RangeError('Invalid search rate')
    }
    return rate
  }

  static counts(usage) {
    const {inputTokens, cachedInputTokens, outputTokens, searchCalls = 0} = usage ?? {}
    const counts = [inputTokens - cachedInputTokens, cachedInputTokens, outputTokens]
    if (![inputTokens, ...counts, searchCalls].every(n => Number.isSafeInteger(n) && n >= 0)) {
      throw new RangeError('Missing or inconsistent cumulative usage')
    }
    return counts
  }

  // A new provider thread may start at zero. A resumed thread needs its
  // last accounted snapshot so previously paid usage is never counted again.
  register(threadId, baseline) {
    if (!threadId || this.#previous.has(threadId)) throw new Error('Invalid or duplicate thread')
    this.#previous.set(threadId, {tokens: ProjectMeter.counts(baseline)})
  }

  record(params, actor, rates) {
    const {threadId, turnId, tokenUsage} = params
    const prior = this.#previous.get(threadId)
    if (!prior) throw new Error('Register an explicit usage baseline first')
    if (!turnId || !actor) throw new Error('Missing turn or actor')
    const next = ProjectMeter.counts(tokenUsage?.total)
    const delta = next.map((n,i) => n - prior.tokens[i])
    // Search counts are cumulative within one reply, even if it is interrupted.
    // Only the token counters carry across turns on a resumed thread.
    const searchCalls = tokenUsage.total.searchCalls ?? 0
    const searches = searchCalls - (prior.turnId === turnId ? prior.searchCalls : 0)
    if (!searches && delta.every(n => n === 0)) return null
    if (searches < 0 || delta.some(n => n < 0)) throw new Error('Stale counters or reset. Reconcile before continuing.')
    const {model, input, cached, output} = rates ?? {}
    // Rates are USD per million tokens. Store the charge as integer trillionths
    // of a dollar. Reasoning tokens are already included in the output count.
    const units = [input, cached, output].map(n => {
      const u = Math.round(n * 1e6)
      if (!model || !Number.isSafeInteger(u) || u < 0 || u / 1e6 !== n) {
        throw new Error('Supply a model and a validated rate card')
      }
      return BigInt(u)
    })
    let charge = delta.reduce((sum,n,i) => sum + BigInt(n)*units[i], 0n)
    if (searches) {
      const rate = rates.searchUsd === undefined ? this.#searchUsd : ProjectMeter.searchRate(rates.searchUsd)
      charge += BigInt(searches) * BigInt(Math.round(rate * 1e6)) * 1000000n
    }
    const entry = Object.freeze({threadId, turnId, actor, model, charge,
      uncachedInput:delta[0], cachedInput:delta[1], output:delta[2],
      ...(searches ? {searchCalls: searches} : {})})
    this.#previous.set(threadId, {tokens: next, turnId, searchCalls})
    this.#entries.push(entry)
    return entry
  }

  estimate({threadId, turnId, actor} = {}) {
    let charge=0n
    for (const entry of this.#entries) {
      if (threadId !== undefined && threadId !== entry.threadId) continue
      if (turnId !== undefined && turnId !== entry.turnId) continue
      if (actor !== undefined && actor !== entry.actor) continue
      charge+=entry.charge
    }
    return Number(charge)/1e12
  }
}
if (typeof module !== 'undefined') module.exports = ProjectMeter
