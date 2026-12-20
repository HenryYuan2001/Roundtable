'use strict'

// Offline prompts only. See docs/benchmark.md for setup and measurement scope.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { runInNewContext } = require('node:vm')
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')

// Compare the two published versions even on a newer checkout. The shared
// Coordinator has a different prompt and cannot reproduce the 1.3 results.
const version = '01306a9671c759831ec11ad26da9613fb9a3db35:src'
const directory = mkdtempSync(join(tmpdir(), 'roundtable-memory-'))
process.on('exit', () => rmSync(directory, {recursive:true, force:true}))
const git = (...args) => execFileSync('git', ['--no-replace-objects', ...args], {cwd:__dirname, encoding:'utf8'})
for (const name of git('ls-tree', '--full-tree', '--name-only', version).split('\n')) {
  if (/^[a-z0-9-]+\.js$/.test(name)) writeFileSync(join(directory, name), git('show', version + '/' + name))
}
const { Workspace } = require(join(directory, 'workspace.js'))
const { coordinatorReadTool, coordinatorReadGuidance } = require(join(directory, 'codex-provider.js'))

function baseline() {
  const commit = '91303b94e47d4e3ae0a1283cbfcc08d620291973'
  const source = execFileSync('git', ['--no-replace-objects', 'show', commit + ':src/coordinator-context.js'], {
    cwd: __dirname, encoding: 'utf8'
  })
  assert.equal(createHash('sha256').update(source).digest('hex'),
    '0f897aa2ec7b9aa7dc058bb8fe699e808cbc2a98daf5c353420619d68ae3b9d1', 'Unexpected 1.2 source')
  return runInNewContext(source + '\nmodule.exports.buildContext', { module: {} })
}

function tokens(texts) {
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
  const program = [
    'import sys, json, tiktoken',
    'enc = tiktoken.get_encoding("o200k_base")',
    'print(json.dumps([len(enc.encode_ordinary(s)) for s in json.load(sys.stdin.buffer)]))'
  ].join('\n')
  return JSON.parse(execFileSync(python, ['-B', '-c', program], {
    input: JSON.stringify(texts), encoding: 'utf8'
  }))
}

const paragraph = 'The shortest path depends on the placement of the new edge. We enumerated each span, recorded the mean distance and compared it with the baseline. The table contains distances for every pair of nodes. '
const project = { id: 'cycle', title: 'Graph studies' }
const members = { maya: 'Maya', alex: 'Alex' }
const brief = { reply: 'Forty networks were studied. ' + paragraph.repeat(5), newResults: 0, sources: [] }
const threads = Array.from({ length: 40 }, (_, i) => ({
  id: 'thread' + i, title: 'Network experiment ' + i, turns: []
}))

function add(ws, i, j, stamp = i * 100 + j) {
  const actor = i === 13 ? 'alex' : 'maya'
  const t = threads[i]
  const turn = {
    id: i + '-' + j, number: j + 1, stamp, author: members[actor],
    body: 'What was the result for condition ' + j + ' in network ' + i + '?',
    reply: ('For experiment ' + i + ' run ' + j + ' we found that ' + paragraph.repeat(14)).slice(0, 2200),
    sinceBrief: j >= 100
  }
  t.turns.push(turn)
  const args = [turn.id, i ? t.id : project.id, actor, turn.body, turn.stamp]
  if (turn.sinceBrief) {
    ws.run("INSERT INTO messages VALUES(?,?,?,'ask',?,'[]',?,'running',NULL)", ...args)
    ws.run("UPDATE messages SET status='done',reply=? WHERE id=?", turn.reply, turn.id)
  } else ws.run("INSERT INTO messages VALUES(?,?,?,'ask',?,'[]',?,'done',?)", ...args, turn.reply)
}

function seed(ws) {
  // Reuse the empty first thread so the project has exactly 40 windows.
  ws.run('UPDATE research_projects SET title=? WHERE id=?', project.title, project.id)
  ws.run("UPDATE threads SET title=?, author='maya' WHERE id=?", threads[0].title, project.id)
  for (const [i,t] of threads.entries()) {
    if (i) ws.addThread(t.id, t.title, i === 13 ? 'alex' : 'maya', null, null, project.id)
    for (let j = 0; j < 100; j++) add(ws, i, j)
  }
  assert.equal(ws.projects.count(project.id), 4000)
  ws.run("INSERT INTO messages VALUES('cached',?,'maya','brief','','[]',4000,'done',?)", project.id, brief.reply)
  ws.run("INSERT INTO coordinator_records(message,completed,sources,partial) VALUES('cached',4000,'[]',0)")
}

function compare(ws) {
  const oldContext = baseline()
  const rows = []
  const size = () => ws.get('SELECT count(*) AS n, max(seq) AS last FROM memory_turns WHERE project=?', project.id)
  const initial = size()
  assert.equal(initial.n, 4000)
  function measure(question, match, refresh = false) {
    // In 1.2 the sinceBrief field applied to questions only.
    const input = refresh ? threads.map(t => ({ ...t, turns: t.turns.map(v => ({...v,sinceBrief:false})) })) : threads
    const old = oldContext({ title: project.title, threads:input, brief, member: members.maya, question })
    const current = ws.projects.context(project, 'maya', question)
    assert.equal(old.prompt.length, 89976)
    const result = { label: refresh ? 'Update a cited brief' : question || 'Shared brief', canRead: !!current.readExchange }
    for (const [key,value] of [['v1.2', old], ['v1.3', current]]) {
      const coverage = new Set(value.sources.map(s => s.room)).size
      const rank = match ? value.sources.findIndex(s => match(s.point)) + 1 : undefined
      result[key] = { prompt: value.prompt, references: value.sources.length, coverage, rank }
      if (match) assert.ok(rank > 0, key + ' missed the requested source for ' + question)
      else if (!refresh) assert.equal(coverage, 40, 'Project brief should sample every thread in this fixture')
    }
    if (match) assert.equal(result['v1.3'].rank, 1, 'Expected source should rank first for ' + question)
    if (question.includes('condition 37')) {
      const index = result['v1.3'].rank
      const read = current.readExchange({ index, offset: 0 })
      assert.ok(read.text.includes(threads[13].turns[37].reply))
      result.read = JSON.stringify(read)
    }
    if (brief.newResults) {
      const added = threads[13].turns.slice(-brief.newResults).map(t => t.id)
      if (refresh) added.push(...brief.sources.map(s=>s.point))
      assert.deepEqual(current.sources.map(s => s.point).sort(), added.sort())
    }
    rows.push(result)
  }
  measure('Which network did Alex test?', id => id.startsWith('13-'))
  measure('Where did Alex test network 13?', id => id.startsWith('13-'))
  measure('What was the result for condition 37 in network 13?', id => id === '13-37')
  measure('')
  assert.deepEqual(size(), initial)
  ws.transaction(() => {
    for (let j = 100; j < 110; j++) add(ws, 13, j, 4001 + j - 100)
  })
  brief.newResults = 10
  assert.equal(ws.projects.count(project.id), 4010)
  measure('What changed since the last brief?', id => id === '13-109')
  // A separate refresh scenario uses three explicit references in the
  // earlier brief. The same ten additions are still the only new results.
  brief.reply += ' [1] [2] [3]'
  brief.sources = [13,24,36].map(i => ({
    room:threads[i].id, point:threads[i].turns[99].id, title:threads[i].title, number:100
  }))
  ws.run("UPDATE messages SET reply=? WHERE id='cached'",brief.reply)
  ws.run("UPDATE coordinator_records SET sources=? WHERE message='cached'",JSON.stringify(brief.sources))
  measure('',undefined,true)
  const after = size()
  assert.equal(after.n - initial.n, 10)
  assert.equal(after.last - initial.last, 10)
  console.log('Indexed 4,000 exchanges. Ten more completions appended ten records. No model calls.')
  return rows
}

function report(rows) {
  // Additional Codex 0.179.0 request item recorded with a loopback model,
  // omitting the varying protocol ID. Tokenized as JSON for a size estimate.
  const { type, name, description, inputSchema } = coordinatorReadTool
  const tools = { type: 'additional_tools', role: 'developer', tools: [
    { type: 'namespace', name: 'functions', description: '', tools: [
      { type, name, description, strict: false, parameters: inputSchema }
    ] }
  ] }
  const [descriptor, guidance, replaced, read, ...counts] = tokens([
    JSON.stringify(tools), coordinatorReadGuidance, 'Never run tools,', rows.find(row => row.read).read,
    ...rows.flatMap(row => [row['v1.2'].prompt, row['v1.3'].prompt])
  ])
  const overhead = descriptor + guidance - replaced
  const delta = (before, after) => (100*(1-after/before)).toFixed(1) + '%'
  const table = rows.map((row,i) => {
    const before = counts[2*i], after = counts[2*i+1]
    const withTool = after + (row.canRead ? overhead : 0)
    return { question: row.label, before, after, reduction: delta(before, after), withTool,
      sources: row['v1.3'].references, threads: row['v1.3'].coverage,
      oldRank: row['v1.2'].rank || '-', newRank: row['v1.3'].rank || '-' }
  })
  console.log('Coordinator prompt tokens, o200k_base. Compare 1.2 and 1.3.')
  console.table(table)
  console.log('Optional tool estimate in withTool', { descriptor, instructionDelta: guidance - replaced, overhead })
  console.log('One read of condition 37 in network 13 adds', read, 'tokens of JSON result alone.')
  console.log('No API call or model output measured. A tool call can require a further model request.')
}

const ws = new Workspace(':memory:', () => {}, undefined, null, 'local', members)
try {
  ws.transaction(() => seed(ws))
  report(compare(ws))
} finally {
  ws.close()
}
