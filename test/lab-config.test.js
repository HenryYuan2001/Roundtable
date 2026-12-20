'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const childProcess = require('node:child_process')
const { createLiveProvider } = require('../src/lab-config')

function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-config-fixture-'))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  // A file header only. Configuration must not execute anything.
  const win = process.platform === 'win32'
  const binary = path.join(tmp, win ? 'codex.exe' : 'codex')
  const magic = win ? '4d5a7800' : process.platform === 'darwin' ? 'cffaedfe' : '7f454c46'
  fs.writeFileSync(binary, Buffer.from(magic, 'hex'), { mode: 0o700 })
  return {
    TEAM_CODEX_BINARY: binary,
    TEAM_CODEX_ROOT: path.join(tmp, 'runtime'),
    TEAM_CODEX_API_KEY: 'dedicated-test-credential',
    TEAM_CODEX_MODEL: 'test-model-1.2',
    TEAM_CODEX_INPUT_USD_PER_MILLION: '1.25',
    TEAM_CODEX_CACHED_USD_PER_MILLION: '0.000001',
    TEAM_CODEX_OUTPUT_USD_PER_MILLION: '4',
    TEAM_CODEX_LIMIT_USD: '0.05'
  }
}

test('explicit live configuration does not start a process, call a model or publish credentials', t => {
  const env = fixture(t)
  const launch = t.mock.method(childProcess, 'spawn', () => assert.fail('Unexpected process'))
  const provider = createLiveProvider(env)
  t.after(() => provider.close())
  assert.equal(provider.limitUsd, 0.05)
  assert.equal(provider.model, env.TEAM_CODEX_MODEL)
  assert.equal(provider.reasoningEffort, 'max')
  assert.equal(provider.requiresBudget, true)
  assert.deepEqual(provider.rates, { input: 1.25, cached: 0.000001, output: 4 })
  assert.equal(provider.binary, fs.realpathSync.native(env.TEAM_CODEX_BINARY))
  assert.ok(!JSON.stringify(provider).includes(env.TEAM_CODEX_API_KEY))
  assert.ok(Object.isFrozen(provider) && Object.isFrozen(provider.rates))
  assert.deepEqual(fs.readdirSync(provider.root), [])
  if (process.platform !== 'win32') assert.equal(fs.statSync(provider.root).mode & 0o077, 0)
  assert.equal(launch.mock.callCount(), 0)
})

test('persistent mode reopens the private studies root without accepting a foreign workspace',t=>{
  const env={...fixture(t),TEAM_CODEX_SESSION_MODE:'persistent'}
  const first=createLiveProvider(env)
  assert.equal(first.persistent,true)
  assert.equal(first.maxConcurrent,1)
  first.close()
  const studies=path.join(env.TEAM_CODEX_ROOT,'studies')
  fs.mkdirSync(studies,{mode:0o700})
  fs.mkdirSync(path.join(env.TEAM_CODEX_ROOT,'coordinators'),{mode:0o700})
  const again=createLiveProvider({...env,TEAM_CODEX_MAX_CONCURRENT:'2',TEAM_CODEX_RESERVE_USD:'0.01'})
  assert.equal(again.reserveUsd,0.01)
  assert.equal(again.maxConcurrent,2)
  again.close()
  for(const change of [{TEAM_CODEX_MAX_CONCURRENT:'2'},{TEAM_CODEX_MAX_CONCURRENT:'17'},
    {TEAM_CODEX_MAX_CONCURRENT:'2',TEAM_CODEX_RESERVE_USD:'0.06'},{TEAM_CODEX_SESSION_MODE:'unknown'},
    {TEAM_CODEX_SESSION_MODE:'ephemeral'}])assert.throws(()=>createLiveProvider({...env,...change}))
  fs.writeFileSync(path.join(env.TEAM_CODEX_ROOT,'foreign'),'')
  assert.throws(()=>createLiveProvider(env),/TEAM_CODEX_ROOT/)
})

test('fixed single-agent effort is explicit and never falls back for an unsupported setting', t => {
  const env = fixture(t)
  for (const effort of ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']) {
    const provider = createLiveProvider({ ...env, TEAM_CODEX_REASONING_EFFORT: effort })
    assert.equal(provider.reasoningEffort, effort)
    provider.close()
  }
  for (const effort of ['', 'auto', 'MAX', ' high', 'ultra', 'persistent', null, 42]) {
    assert.throws(() => createLiveProvider({ ...env, TEAM_CODEX_REASONING_EFFORT: effort }), /TEAM_CODEX_REASONING_EFFORT/)
  }
})

test('each setting is mandatory even with ambient keys, a model and an existing Codex home', t => {
  const env = fixture(t)
  for (const name of Object.keys(env)) {
    const copy = { ...env, CODEX_HOME: env.TEAM_CODEX_ROOT, OPENAI_MODEL: 'ambient',
      OPENAI_API_KEY: 'ambient-key', CODEX_API_KEY: 'ambient-key' }
    delete copy[name]
    assert.throws(() => createLiveProvider(copy), err =>
      err.message.includes(name) && !err.message.includes(env.TEAM_CODEX_API_KEY))
  }
  assert.equal(fs.existsSync(env.TEAM_CODEX_ROOT), false)
})

test('rejects placeholders, credentials with whitespace, and automatic model choices', t => {
  const env = fixture(t)
  for (const value of ['', ' ', 'foo bar', 'bad\nvalue', '<replace-me>', 'your-api-key']) {
    assert.throws(() => createLiveProvider({ ...env, TEAM_CODEX_API_KEY: value }), /TEAM_CODEX_API_KEY/)
  }
  for (const value of ['auto', 'default', 'latest', 'demo-only', 'model name', '--model']) {
    assert.throws(() => createLiveProvider({ ...env, TEAM_CODEX_MODEL: value }), /TEAM_CODEX_MODEL/)
  }
})

test('rejects nonpositive, imprecise or malformed USD prices and thresholds', t => {
  const env = fixture(t)
  for (const name of Object.keys(env).filter(key => key.includes('USD'))) {
    for (const value of ['0', '-1', '1e-6', '0.0000001', '0x10', '1,000', 'NaN', 'Infinity', '1e300']) {
      assert.throws(() => createLiveProvider({ ...env, [name]: value }), new RegExp(name))
    }
  }
})

test('a missing binary, relative path or shell wrapper cannot launch as native Codex', t => {
  const env = fixture(t)
  for (const file of ['codex', env.TEAM_CODEX_BINARY + '.missing', path.dirname(env.TEAM_CODEX_BINARY)]) {
    assert.throws(() => createLiveProvider({ ...env, TEAM_CODEX_BINARY: file }), /TEAM_CODEX_BINARY/)
  }
  fs.writeFileSync(env.TEAM_CODEX_BINARY, '#!/bin/sh\nexit 1\n')
  assert.throws(() => createLiveProvider(env), /TEAM_CODEX_BINARY/)
})

test('refuses a reused, shared or overlapping directory and preserves its contents', t => {
  const env = fixture(t)
  const root = env.TEAM_CODEX_ROOT
  assert.throws(() => createLiveProvider({ ...env, TEAM_CODEX_ROOT: 'runtime' }), /TEAM_CODEX_ROOT/)
  for (const data of [root, path.dirname(root), path.join(root, 'data')]) {
    assert.throws(() => createLiveProvider({ ...env, TEAM_CODEX_DATA_DIR: data }), /TEAM_CODEX_ROOT/)
  }
  fs.mkdirSync(root, { mode: 0o700 })
  if (process.platform !== 'win32') {
    fs.chmodSync(root, 0o755)
    assert.throws(() => createLiveProvider(env), /TEAM_CODEX_ROOT/)
    fs.chmodSync(root, 0o700)
  }
  const sentinel = path.join(root, 'unrelated-file')
  fs.writeFileSync(sentinel, 'leave it alone')
  assert.throws(() => createLiveProvider(env), /TEAM_CODEX_ROOT/)
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'leave it alone')
})

test('a reviewed catalog replaces global rates and accepts a default for a particular model', t => {
  const env=fixture(t)
  const file=path.join(path.dirname(env.TEAM_CODEX_ROOT),'models.json')
  const cards=[
    {model:'first',efforts:['high','max'],defaultEffort:'high',rates:{input:1,cached:0.1,output:2}},
    {model:'other',efforts:['low','medium'],defaultEffort:'medium',rates:{input:2,cached:0.1,output:4}}
  ]
  fs.writeFileSync(file,JSON.stringify(cards))
  const provider=createLiveProvider({...env,TEAM_CODEX_CATALOG_FILE:file,TEAM_CODEX_MODEL:'other',TEAM_CODEX_REASONING_EFFORT:'low'})
  assert.equal(provider.model,'other')
  assert.equal(provider.reasoningEffort,'low')
  assert.deepEqual(provider.rates,cards[1].rates)
  assert.equal(provider.catalog[1].defaultEffort,'low')
  assert.ok(Object.isFrozen(provider.catalog[0].rates))
  provider.close()
  const minimal={TEAM_CODEX_BINARY:env.TEAM_CODEX_BINARY, TEAM_CODEX_ROOT:env.TEAM_CODEX_ROOT,
    TEAM_CODEX_LIMIT_USD:'2',TEAM_CODEX_API_KEY:env.TEAM_CODEX_API_KEY,TEAM_CODEX_CATALOG_FILE:file}
  const first=createLiveProvider(minimal)
  assert.deepEqual(first.catalog,cards)
  assert.equal(first.model,'first')
  assert.equal(first.reasoningEffort,'high')
  first.close()
  assert.throws(()=>createLiveProvider({...minimal,TEAM_CODEX_REASONING_EFFORT:'low'}),/unavailable/)
  assert.throws(()=>createLiveProvider({...minimal,TEAM_CODEX_MODEL:'unlisted'}),/listed/)
})

test('malformed, ambiguous and unpriced catalogs do not fall back to other settings', t => {
  const env=fixture(t)
  const file=path.join(path.dirname(env.TEAM_CODEX_ROOT),'models.json')
  const entry={model:env.TEAM_CODEX_MODEL,efforts:['high'],defaultEffort:'high',rates:{input:1,cached:0.1,output:2}}
  for (const invalid of [null,[],[entry,entry],[{...entry,efforts:['low']}],[{...entry,efforts:['high','high']}],
    [{...entry,defaultEffort:'ultra',efforts:['ultra']}],[{...entry,rates:{...entry.rates,input:'1'}}],
    [{...entry,rates:{...entry.rates,cached:-1}}],[{...entry,rates:{...entry.rates,output:0}}],
    [{...entry,rates:undefined}],[{...entry,apiKey:'should-never-appear'}]]) {
    fs.writeFileSync(file,JSON.stringify(invalid))
    assert.throws(()=>createLiveProvider({...env,TEAM_CODEX_CATALOG_FILE:file}), e=>
      e.message.includes('TEAM_CODEX_CATALOG_FILE')&&!e.message.includes('should-never-appear'))
  }
  assert.throws(()=>createLiveProvider({...env,TEAM_CODEX_CATALOG_FILE:'relative.json'}),/absolute/)
  assert.ok(!fs.existsSync(env.TEAM_CODEX_ROOT))
})

test('research mode rejects invalid search settings and an incomplete native installation',t=>{
  const base=fixture(t)
  const env={...base,TEAM_CODEX_SESSION_MODE:'research',TEAM_CODEX_WEB_SEARCH:'live'}
  assert.throws(()=>createLiveProvider({...base,TEAM_CODEX_WEB_SEARCH:'live'}),/TEAM_CODEX_WEB_SEARCH/)
  assert.throws(()=>createLiveProvider({...env,TEAM_CODEX_WEB_SEARCH:'yes'}),/TEAM_CODEX_WEB_SEARCH/)
  for(const price of [undefined,'0','0.0000001','NaN','-1']) {
    assert.throws(()=>createLiveProvider({...env,TEAM_CODEX_SEARCH_USD_PER_CALL:price}),/SEARCH_USD_PER_CALL/)
  }
  assert.throws(()=>createLiveProvider({...env,TEAM_CODEX_SEARCH_USD_PER_CALL:'0.01'}),/Linux/)
})

test('the workspace must be the only native execution environment selected',()=>{
  const {selected}=require('../src/research-environment')
  const target={environmentId:'research',cwd:'/workspace',runtimeWorkspaceRoots:['/workspace']}
  assert.equal(selected([target]),true)
  for(const invalid of [
    undefined,[],[target,{environmentId:'local'}],[{...target,cwd:'/'}],
    [{...target,environmentId:'local'}],[{...target,runtimeWorkspaceRoots:['/workspace','/tmp']}]
  ]) assert.equal(selected(invalid),false)
})
