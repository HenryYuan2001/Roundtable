'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const cp = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const policy = require('../src/coordinator-policy')

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'roundtable-policy-test-'))
  const binary = path.join(dir,'codex')
  fs.writeFileSync(binary,'first')
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const entry = {slug:'test-model', supported_in_api:true, supported_reasoning_levels:[{effort:'high'},{effort:'max'}],
    tool_mode:'code_mode_only', shell_type:'shell_command', apply_patch_tool_type:'freeform',
    supports_search_tool:true, experimental_supported_tools:['clock'], context_window:100000,
    auto_compact_token_limit:72123, base_instructions:'Native'}
  const state = {calls:[], release:'codex-cli 0.179.0', rows:[entry,{...entry,slug:'other'}]}
  t.mock.method(cp,'execFile',(file,args,opts,cb) => {
    assert.equal(file,binary)
    state.calls.push({args,...opts})
    cb(null,args[0]==='--version'?state.release:JSON.stringify({models:state.rows}))
  })
  return {dir,binary,entry,state,verify:(probe,effort='high')=>policy.verify(binary,entry.slug,effort,probe)}
}

test('a private bundled CLI catalog retains native model context but removes execution tools',async t=>{
  const {verify,state,dir,entry} = fixture(t)
  const json = await verify(async()=>true)
  assert.deepEqual(JSON.parse(json),{models:[{...entry,tool_mode:'direct',shell_type:'disabled',
    apply_patch_tool_type:null,experimental_supported_tools:[],supports_search_tool:false}]})
  assert.deepEqual(state.calls.map(c=>c.args),[['--version'],['debug','models','--bundled']])
  for (const {env,cwd} of state.calls) {
    assert.equal(env.CODEX_HOME,cwd)
    assert.equal(env.HOME,cwd)
    assert.equal(env.OPENAI_API_KEY,undefined)
    assert.equal(env.TEAM_CODEX_API_KEY,undefined)
    assert.equal(fs.existsSync(cwd),false)
  }
  const args=[], env={}
  policy.configure(args,env,dir,json)
  assert.equal(env.CODEX_EXEC_SERVER_URL,'none')
  const config = args.find(a=>a.startsWith('model_catalog_json='))
  const file = JSON.parse(config.slice('model_catalog_json='.length))
  assert.equal(path.dirname(file),dir)
  assert.equal(fs.readFileSync(file,'utf8'),json)
  assert.throws(()=>policy.configure(args,env,dir,json),{code:'EEXIST'})
  for (const flag of ['features.goals=false','agents.enabled=false','code_mode_host','code_mode_only']) {
    assert.ok(args.includes(flag),flag)
  }
})

test('a new binary or reasoning profile must pass a fresh read-only check before reuse',async t=>{
  const {verify,state,binary} = fixture(t)
  let count=0
  const probe=async()=>{ count++; return true }
  const [one,two]=await Promise.all([verify(probe),verify(probe)])
  assert.equal(one,two)
  await verify(probe)
  assert.equal(count,1)
  await verify(probe,'max')
  assert.equal(count,2)
  fs.appendFileSync(binary,' update')
  await verify(probe)
  assert.equal(count,3)
  fs.appendFileSync(binary,' newer')
  state.release='codex-cli 0.180.0'
  let drift=0
  await assert.rejects(verify(async()=>{drift++;return false}),/read-only check failed/)
  assert.equal(drift,1)
  await verify(probe)
  assert.equal(count,4)
  fs.appendFileSync(binary,' unknown')
  state.release='unknown'
  await assert.rejects(verify(probe),/Unverified Codex release/)
  assert.equal(count,4)
})

test('an unverified model, failed probe or binary replacement during verification fails closed',async t=>{
  const {verify,state,binary,entry} = fixture(t)
  await assert.rejects(verify(async()=>true,'low'),/model and effort/)
  state.rows.push(entry)
  await assert.rejects(verify(async()=>true),/model and effort/)
  state.rows.pop()
  await assert.rejects(verify(async()=>{}),/read-only check failed/)
  await assert.rejects(verify(async()=>{throw new Error('drift')}),/drift/)
  await assert.rejects(verify(async()=>{
    fs.appendFileSync(binary,' update during probe')
    return true
  }),/changed during/)
  assert.equal(typeof await verify(async()=>true),'string')
})

test('a stale verification cannot replace the check for a newly installed CLI',async t=>{
  const {binary,verify} = fixture(t)
  const waiting = Promise.withResolvers()
  const ready = Promise.withResolvers()
  const old = verify(()=>{ready.resolve();return waiting.promise})
  await ready.promise
  fs.appendFileSync(binary,'replacement')
  const checked = await verify(async()=>true)
  waiting.resolve(true)
  await assert.rejects(old,/changed during/)
  assert.equal(await verify(()=>assert.fail('fresh check was lost')),checked)
})

test('only the two direct Coordinator queries are allowed in the actual model payload',()=>{
  const tools = ['search_project','read_exchange'].map(name=>({type:'function',name}))
  const ns = {type:'namespace',name:'functions',tools}
  const block = {type:'additional_tools',role:'developer',tools:[ns]}
  const valid = {input:[block,{type:'message'}]}
  assert.equal(policy.checkTools(valid),true)
  for (const bad of [
    {}, {input:[]}, {...valid,tools:[{type:'web_search'}]}, {input:[block,block]},
    {input:[{...block,role:'user'}]}, {input:[{...block,tools:[ns,ns]}]},
    ...[
      {...ns,name:'collaboration'}, {...ns,tools:[...tools,{type:'function',name:'exec_command'}]},
      {...ns,tools:[tools[0],tools[0]]}, {...ns,tools:[tools[0],{...tools[1],type:'custom'}]},
      {...ns,tools:[tools[0],{type:'function',name:'exec'}]}, {...ns,tools:[]}
    ].map(group=>({input:[{...block,tools:[group]}]}))
  ]) assert.throws(()=>policy.checkTools(bad),/Unexpected Coordinator tool catalog/)
})
