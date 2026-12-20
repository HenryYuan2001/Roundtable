'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const cp = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {latest,download,files} = require('../src/codex-download')

const release = '0.179.0'
const version = release+'-linux-x64'
const name = '@openai/codex'
const tarball = 'https://registry.npmjs.org/'+name+'/-/codex-'+version+'.tgz'
const integrity = 'sha512-'+'A'.repeat(86)+'=='

function fixture(t) {
  const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'roundtable-download-test-')))
  t.after(()=>fs.rmSync(parent,{recursive:true,force:true}))
  const dest = path.join(parent,'destination')
  fs.mkdirSync(dest)
  // Test the platform guard without requiring Linux or a real npm install.
  for(const [key,value] of Object.entries({platform:'linux',arch:'x64',getuid:()=>1000})){
    const original = Object.getOwnPropertyDescriptor(process,key)
    Object.defineProperty(process,key,{value,configurable:true})
    t.after(()=>original ? Object.defineProperty(process,key,original) : delete process[key])
  }
  const state = {dest,parent,calls:[],tag:release,report:'1 package has a verified registry signature',
    dist:{tarball,integrity,unpackedSize:1500,signatures:[{sig:'test',keyid:'test'}]},audited:integrity}
  t.mock.method(cp,'execFile',(file,args,opts,done)=>{
    const {env,cwd}=opts
    state.calls.push({cwd,args,signal:opts.signal})
    assert.equal(file,path.join(path.dirname(process.execPath),'npm'))
    assert.equal(env.HOME,cwd)
    assert.equal(env.npm_config_registry,'https://registry.npmjs.org/')
    assert.equal(env.npm_config_ignore_scripts,'true')
    assert.equal(env.npm_config_cache,path.join(cwd,'cache'))
    for (const secret of ['NPM_TOKEN','NODE_OPTIONS','TEAM_CODEX_API_KEY','OPENAI_API_KEY','HTTPS_PROXY']) {
      assert.ok(!(secret in env))
    }
    assert.ok(opts.timeout>0&&opts.timeout<=120000)
    assert.deepEqual(args.slice(-2),['--prefix',cwd])
    if (state.cancel) {
      state.cancel.abort()
      assert.ok(opts.signal.aborted)
      return done(opts.signal.reason)
    }
    if (args[0]===state.fail) return done(new Error('secret npm error'))
    if (args[0]==='ci') {
      assert.equal(path.dirname(cwd),parent)
      assert.ok(args.includes('--ignore-scripts')&&args.includes('--no-bin-links'))
      const lock=JSON.parse(fs.readFileSync(path.join(cwd,'package-lock.json')))
      assert.deepEqual(lock.packages['node_modules/'+name],{version,resolved:tarball,integrity})
      assert.deepEqual(lock.packages[''].dependencies,{[name]:version})
      const bundle=path.join(cwd,'node_modules',name,'vendor','x86_64-unknown-linux-musl')
      for (const file of [...files,'unexpected']) {
        fs.mkdirSync(path.dirname(path.join(bundle,file)),{recursive:true})
        fs.writeFileSync(path.join(bundle,file),file)
      }
      if (state.link) fs.linkSync(path.join(bundle,files[0]),path.join(bundle,'linked'))
      return done(null,'')
    }
    if (args[0]==='audit') {
      assert.equal(args[1],'signatures')
      assert.deepEqual(fs.readdirSync(dest),[])
      return done(null,state.report)
    }
    assert.equal(args[0],'view')
    if (args[1]===name+'@latest') return done(null,JSON.stringify(state.tag))
    assert.equal(args[1],name+'@'+version)
    if (args[2]==='dist') return done(null,JSON.stringify(state.dist))
    assert.ok(args.includes('--offline'))
    return done(null,JSON.stringify(state.audited))
  })
  return state
}

test('the installer pins one signed platform package and stages only the expected files',async t=>{
  const s=fixture(t)
  assert.equal(await latest(),release)
  await download(release,s.dest)
  assert.deepEqual(s.calls.map(c=>c.args[0]),['view','view','ci','audit','view'])
  assert.ok(s.calls.every(c=>!fs.existsSync(c.cwd)))
  for(const file of files) assert.equal(fs.readFileSync(path.join(s.dest,file),'utf8'),file)
  assert.equal(fs.existsSync(path.join(s.dest,'unexpected')),false)
  await assert.rejects(download(release,s.dest),/empty Codex/)
})

test('untrusted versions, package URLs, unsigned releases and shutdown never start npm ci',async t=>{
  const s=fixture(t)
  s.tag='0.180.0-alpha.1'
  await assert.rejects(latest(),/stable Codex/)
  await assert.rejects(download('latest',s.dest),/stable Codex/)
  await assert.rejects(download(release,s.dest,AbortSignal.abort()),{name:'AbortError'})
  const valid=s.dist
  for (const bad of [{signatures:[]},{tarball:'https://example.org/file.tgz'},{integrity:'sha1-abc'},{unpackedSize:2**32}]) {
    s.dist={...valid,...bad}
    await assert.rejects(download(release,s.dest),/unsigned/)
  }
  assert.ok(s.calls.every(c=>c.args[0]==='view'&&!fs.existsSync(c.cwd)))
})

test('missing or invalid signatures, integrity drift and linked files leave no executable',async t=>{
  const s=fixture(t)
  s.fail='audit'
  await assert.rejects(download(release,s.dest),/failed during npm audit$/)
  s.fail=undefined
  const ok=s.report
  s.report='1 package has a verified attestation'
  await assert.rejects(download(release,s.dest),/signature or integrity/)
  s.report=ok
  s.audited='sha512-'+'B'.repeat(86)+'=='
  await assert.rejects(download(release,s.dest),/signature or integrity/)
  s.audited=integrity
  s.link=true
  await assert.rejects(download(release,s.dest),/layout/)
  assert.deepEqual(fs.readdirSync(s.dest),[])
  assert.ok(s.calls.every(c=>!fs.existsSync(c.cwd)))
})

test('shutdown cancels active registry calls and cleans up both temporary roots',async t=>{
  const s=fixture(t)
  s.cancel=new AbortController()
  await assert.rejects(latest(s.cancel.signal),/failed during npm view/)
  s.cancel=new AbortController()
  await assert.rejects(download(release,s.dest,s.cancel.signal),/failed during npm view/)
  assert.equal(s.calls.length,2)
  assert.ok(s.calls.every(c=>c.signal.aborted&&!fs.existsSync(c.cwd)))
  assert.deepEqual(fs.readdirSync(s.dest),[])
})
