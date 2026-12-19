'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {randomUUID} = require('node:crypto')
const {spawn} = require('node:child_process')
const {once} = require('node:events')
const {createInterface} = require('node:readline')
const {join} = require('node:path')
const {mkdirSync, rmSync} = require('node:fs')
const {validOrigin} = require('../native/connection.cjs')
const {createPilot} = require('../server')

test('pairing only accepts bare lab HTTPS origins or the loopback pilot', () => {
  for (const s of ['https://research.example.edu','https://lab.example.edu:8443','http://127.0.0.1:4621']) assert.ok(validOrigin(s))
  for (const s of ['http://example.edu','http://localhost','https://user@example.edu','https://lab.example.edu/abc',
    'https://example.edu#fragment','http://127.0.0.1:99999','https://example.edu?x','file:///tmp']) assert.ok(!validOrigin(s))
})

test('two standalone MCP clients share notes, with separate permissions and no duplicate model turns', {timeout:20000}, async t => {
  const root = join(__dirname,'..')
  const pilot = createPilot({legacyPlugin:true})
  const origin = await pilot.listen()
  t.after(() => pilot.close())
  async function send(route, data, token) {
    const headers = {Origin:origin, 'Content-Type':'application/json'}
    if (token) headers.Authorization = 'Bearer ' + token
    const response = await fetch(origin + '/api/' + route, {
      headers, method:'POST', body:JSON.stringify(data), redirect:'error', signal:AbortSignal.timeout(3000)
    })
    assert.equal(response.status,200)
    return response.json()
  }
  async function client(actor, allowAsk) {
    // No inherited personal profile, API keys, network proxies or Codex login.
    const home = join(root,'data','plugin-test-'+randomUUID())
    mkdirSync(home,{recursive:true})
    const env = {HOME:home, USERPROFILE:home, SystemRoot:process.env.SystemRoot}
    const run = file => spawn(process.execPath,[join(root,file)],{cwd:home, env, windowsHide:true})
    const {token} = await send('join',{actor})
    let worker
    t.after(async () => {
      if (worker && worker.exitCode === null) {
        const exited = once(worker,'close')
        worker.stdin.end()
        await exited
      }
      rmSync(home,{recursive:true,force:true})
    })
    async function pair() {
      const {code} = await send('native/code',{room:'cycle', allowAsk},token)
      const p = run('native/pair.cjs')
      let output = ''
      for (const stream of [p.stdout,p.stderr]) stream.on('data',chunk => {output+=chunk})
      const done = once(p,'close')
      p.stdin.end('tc1|'+origin+'|'+code+'\n')
      assert.equal((await done)[0],0)
      assert.ok(!output.includes(code) && !output.includes(token))
    }
    await pair()
    worker = run('plugins/team-codex/bridge.cjs')
    const lines = createInterface({input:worker.stdout})[Symbol.asyncIterator]()
    const write = msg => worker.stdin.write(JSON.stringify({jsonrpc:'2.0', ...msg})+'\n')
    let sequence = 0
    async function request(method,params) {
      const id = ++sequence
      write({method,params,id})
      const line = await lines.next()
      assert.ok(!line.done,'MCP server exited early')
      const message = JSON.parse(line.value)
      assert.equal(message.id,id)
      assert.ok(!message.error)
      return message.result
    }
    await request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'lab-test',version:'1'}})
    write({method:'notifications/initialized'})
    const {tools} = await request('tools/list',{})
    assert.deepEqual(tools.map(x=>x.name).sort(),['ask_lab','post_update','read_project'])
    async function invoke(name,args={}) {
      const r = await request('tools/call',{name,arguments:args})
      const text = r.content[0].text
      if (r.isError) throw new Error(text)
      return JSON.parse(text)
    }
    return {invoke, pair, read:()=>invoke('read_project'), revoke:()=>send('native/revoke',{},token)}
  }
  const maya = await client('maya',false)
  const alex = await client('alex',true)
  const a = await maya.read(), b = await alex.read()
  const question = {room:a.room, target:a.target, id:randomUUID(),body:'What about 10 nodes?'}
  await assert.rejects(maya.invoke('ask_lab',question),/Permission denied/)
  const note = {...question,id:randomUUID(),body:'Compare the diameters.'}
  assert.equal((await maya.invoke('post_update',note)).replay,false)
  assert.equal((await maya.invoke('post_update',note)).replay,true)
  assert.equal((await alex.read()).posts.filter(p=>p.id===note.id && p.author==='Maya Chen').length,1)
  await assert.rejects(alex.invoke('post_update',note),/connection changed/i)
  const authorized = {...question,target:b.target}
  assert.equal((await alex.invoke('ask_lab',authorized)).replay,false)
  assert.equal((await alex.invoke('ask_lab',authorized)).replay,true)
  const turns = (await maya.read()).turns.filter(x=>x.id===question.id)
  assert.equal(turns.length,1)
  assert.equal(turns[0].author,'Alex Rivera')
  await maya.pair()
  await assert.rejects(maya.invoke('post_update',note),/connection changed/i)
  await maya.revoke()
  await assert.rejects(maya.read(),/pair this computer/i)
  assert.equal((await alex.read()).member,'Alex Rivera')
})
