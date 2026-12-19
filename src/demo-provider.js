'use strict'

// A deliberately narrow, offline calculator for examples/Cycle-Study.ipynb.
// Treat the text as data. Only an integer cycle size reaches the calculation.
const cycle = /\b(?:ring|cycle)\b/i
const followUp = /^(?:(?:what about|how about|try|now|repeat for) )?(?:n\s*=\s*)?(\d+)(?: (?:nodes?|vertices))?[?!.]*$/i
const studyReply = /^On the \d+-node cycle, /

function sizeIn(text) {
  const short = followUp.exec(text)
  if (short) return Number(short[1])
  // Reject ranges, decimals and conflicting requests rather than silently
  // using one endpoint or a quoted size in place of a bad new size.
  if (/\d\s*[-–—~,.]\s*\d/.test(text)) return NaN
  const sizes = new Set()
  const counts = /(?:\bn\s*=\s*|\b(?:cycle|ring) of )(-?\d+)|(?<![\w.])(-?\d+)\s*-?\s*(?:nodes?|vertices|cycle|ring)\b/gi
  for (const match of text.matchAll(counts)) sizes.add(Number(match[1] ?? match[2]))
  return sizes.size > 1 ? NaN : [...sizes][0]
}

function measure(n, k) {
  function ring(i, j) {
    const d = Math.abs(i - j)
    return Math.min(d, n - d)
  }
  let sum = 0, diameter = 0
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      // A shortest path skips the new edge or traverses it once, in either direction.
      const d = k === null ? ring(i, j) : Math.min(ring(i, j),
        ring(i, 0) + 1 + ring(k, j), ring(i, k) + 1 + ring(0, j))
      sum += d
      diameter = Math.max(diameter, d)
    }
  }
  return { k, sum, diameter }
}

function study(n) {
  const pairs = n * (n - 1) / 2
  const base = measure(n, null)
  const rows = []
  // By rotation and reflection, (0,k) represents every chord of span k.
  for (let k = 2; k <= Math.floor(n / 2); k++) rows.push(measure(n, k))
  const longest = rows.at(-1)
  const best = Math.min(...rows.map(r => r.sum))
  const winners = rows.filter(r => r.sum === best)
  const edges = winners.map(r => `(0, ${r.k})`).join(' or ')
  const mean = row => `${row.sum}/${pairs} (${(row.sum / pairs).toFixed(4)})`
  const optimal = longest.sum === best
  const shortcut = optimal ? `the longest shortcut ${edges}` : `the shortcut ${edges}`
  const reply = `On the ${n}-node cycle, ${shortcut} is optimal. ` +
    `It reduces the mean distance from ${mean(base)} to ${mean(winners[0])}. ` +
    (optimal ? '' : `The longest shortcut (0, ${longest.k}) gives a higher mean of ${mean(longest)}. `) +
    `The diameter stays at ${winners[0].diameter}.`

  const csv = ['nodes,shortcut_length,distance_sum,pairs,mean_distance,diameter']
  for (const row of [base, ...rows]) {
    csv.push([n, row.k, row.sum, pairs, row.sum / pairs, row.diameter].join(','))
  }
  return { reply, file: { name: `cycle-${n}.csv`, content: csv.join('\r\n') + '\r\n' } }
}

function demoReply({ question = '', quotes = [], history = [] } = {}) {
  const unavailable = { reply: 'No model is connected. This demo finds the best single shortcut on an unweighted, undirected cycle with 6 to 40 nodes. Try “Which edge is best on a 12-node cycle?”' }
  if (typeof question !== 'string' || question.length > 4096 || !Array.isArray(history) ||
      !Array.isArray(quotes) || quotes.length > 12 ||
      quotes.some(q => typeof q?.body !== 'string' || q.body.length > 4096)) return unavailable

  const ask = question.trim().replace(/\s+/g, ' ')
  const cited = quotes.map(q => q.body).join('\n').trim().replace(/\s+/g, ' ')
  const useQuote = !ask || /^(?:run it|try this|calculate)[.!]?$/i.test(ask)
  const text = useQuote ? cited : ask
  if (/\b(?:weighted|directed|(?:two|2) edges)\b/i.test(text)) return unavailable
  const n = sizeIn(text)
  if (!Number.isInteger(n) || n < 6 || n > 40) return unavailable
  const follow = followUp.test(text) || /\blongest shortcut\b/i.test(text)
  const context = cycle.test(cited) || studyReply.test(history.at(-1)?.reply)
  if (!cycle.test(text) && !(follow && context)) return unavailable
  return study(n)
}

module.exports = { demoReply }
