'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { demoReply } = require('../src/demo-provider.js')

const first = 'On a 12-node cycle, which single edge minimizes the mean shortest path?'
const quote = { author: 'B', body: 'Try 10 nodes. Is the longest shortcut still optimal?' }
const history = [{ body: first, ...demoReply({ question: first }) }]

test('the twelve-node notebook example is reproducible and includes the baseline', () => {
  const { reply, file } = demoReply({ question: first })
  assert.match(reply, /longest shortcut \(0, 6\).*216\/66 \(3\.2727\).*181\/66 \(2\.7424\).*diameter stays at 6/)
  assert.doesNotMatch(reply, /local demo/i)
  assert.equal(file.name, 'cycle-12.csv')
  assert.deepEqual(file.content.trim().split('\r\n').slice(1).map(row => row.split(',')[2]),
    ['216', '201', '196', '186', '186', '181'])
  assert.deepEqual(demoReply({ question: '', quotes: [{ author: 'A', body: first }] }), { reply, file })
})

test('the seeded quote and subsequent questions continue the same study', () => {
  const ten = demoReply({ question: quote.body, history })
  assert.match(ten.reply, /\(0, 4\).*125\/45.*107\/45.*longest shortcut \(0, 5\).*109\/45.*diameter stays at 5/)
  assert.equal(ten.file.name, 'cycle-10.csv')
  assert.deepEqual(demoReply({ question: '', quotes: [quote], history }), ten)
  assert.deepEqual(demoReply({ question: 'Run it.', quotes: [quote], history }), ten)
  const prior = [...history, { body: '', quotes: [quote], reply: ten.reply }]
  const fourteen = demoReply({ question: 'What about 14 nodes?', history: prior })
  assert.match(fourteen.reply, /286\/91.*289\/91/)
  prior.push({ body: 'What about 14 nodes?', reply: fourteen.reply })
  const sixteen = demoReply({ question: 'Try 16 nodes.', history: prior })
  assert.match(sixteen.reply, /longest shortcut \(0, 8\).*421\/120/)
  assert.equal(sixteen.file.name, 'cycle-16.csv')
})

test('the current request overrides a quoted size, and author metadata never becomes input', () => {
  const quotes = [{ author: '17-node ring', body: first }]
  const answer = demoReply({ question: 'How about n=13?', quotes })
  assert.equal(answer.file.name, 'cycle-13.csv')
  assert.match(answer.reply, /13-node cycle/)
  assert.doesNotMatch(answer.file.content, /ring/)
  assert.equal(demoReply({ question: '', quotes: [{ author: first, body: 'Thanks!' }] }).file, undefined)
})

test('unrelated questions, stale context and invalid or excessive sizes never run', () => {
  const offTopic = demoReply({ question: 'Edit my email', history })
  for (const request of [
    {}, { question: 'Try 10 nodes.' }, { question: 'What about 9 nodes?', history: [{ body: first }] },
    { question: 'Try 10 nodes.', history: [...history, { body: 'Edit my email', ...offTopic }] },
    { question: 'Describe a 10-node tree', history }, { question: 'Thanks!', history },
    { question: 'Edit my email', quotes: [{ body: first }], history },
    { question: 'directed cycle of 12 nodes' }, { question: '12-node weighted cycle' },
    { question: 'Add two edges to a 10-node ring' },
    { question: 'status of the 10-node cluster', history }, { question: '5-node cycle' },
    { question: 'cycle with n=41' }, { question: '6-40 nodes in a ring' },
    { question: 'cycle of 6.5 nodes' }, { question: '-10-node cycle' },
    { question: '12-node ring or 14-node ring?' }, { question: '9'.repeat(5000) + '-node cycle' },
    { question: 'What about 50 nodes?', quotes: [{ body: first }] }
  ]) {
    const result = demoReply(request)
    assert.equal(result.file, undefined)
    assert.match(result.reply, /No model is connected/)
  }
})

// An independent breadth-first traversal checks the provider's distance formula.
function bfs(n, k) {
  const neighbors = Array.from({ length: n }, (_, i) => [(i + 1) % n, (i + n - 1) % n])
  if (k) {
    neighbors[0].push(k)
    neighbors[k].push(0)
  }
  let sum = 0, diameter = 0
  for (let i = 0; i < n; i++) {
    const queue = [i], dist = Array(n).fill(-1)
    dist[i] = 0
    for (const u of queue) {
      for (const v of neighbors[u]) {
        if (dist[v] !== -1) continue
        dist[v] = dist[u] + 1
        queue.push(v)
        if (i < v) sum += dist[v]
        diameter = Math.max(diameter, dist[v])
      }
    }
  }
  return { sum, diameter }
}

test('every CSV row for all supported odd and even cycles matches BFS', () => {
  for (let n = 6; n <= 40; n++) {
    const { file } = demoReply({ question: `Which shortcut is best in a ${n}-node ring?` })
    const [header, ...rows] = file.content.trim().split('\r\n')
    assert.equal(header, 'nodes,shortcut_length,distance_sum,pairs,mean_distance,diameter')
    assert.equal(rows.length, Math.floor(n / 2))
    const pairs = n * (n - 1) / 2
    rows.forEach((row, index) => {
      const k = index === 0 ? null : index + 1
      const { sum, diameter } = bfs(n, k)
      assert.equal(row, [n, k, sum, pairs, sum / pairs, diameter].join(','))
    })
  }
})
