'use strict'

const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {setImmediate:tick}=require('node:timers/promises')
const {randomUUID}=require('node:crypto')
const {Updates,openUpdates,newer,passed,native}=require('../src/codex-updates')
const registry=require('../src/codex-download')
const {Workspace}=require('../src/workspace')

function fixture(t) {
  const data=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'roundtable-version-')))
  const root=path.join(data,'codex-updates')
  const updates=new Updates(root,true)
  const events=[]
  const state={version:'0.180.0'}
  t.after(()=>{updates.stop();fs.rmSync(data,{recursive:true,force:true})})
  t.mock.method(console,'error',msg=>events.push(msg))
  t.mock.method(console,'info',msg=>events.push(msg))
  t.mock.method(registry,'latest',async()=>state.version)
  t.mock.method(registry,'download',async(version,dir)=>{
    events.push('download')
    for(const file of registry.files){
      const name=path.join(dir,file)
      fs.mkdirSync(path.dirname(name),{recursive:true})
      fs.writeFileSync(name,version,{mode:0o755})
    }
    if(state.fail==='download')throw new Error('private details')
  })
  t.mock.method(native,'versionOf',async binary=>binary==='seed'?'0.179.0':fs.readFileSync(binary,'utf8'))
  t.mock.method(native,'exercise',async(old,binary)=>{
    events.push('native')
    assert.equal(old,ws.provider)
    assert.notEqual(binary,old.binary)
    if(state.fail==='native')throw new Error('private details')
    if(state.fail==='mutation')fs.appendFileSync(binary,' changed')
    await state.exercising?.()
  })
  const provider=binary=>({
    binary,research:true,persistent:true,withBinary:provider,
    async verifyCatalog(){events.push('catalog');return state.fail!=='catalog'},
    async verifyCoordinator(){events.push('permissions');return state.fail!=='permissions'},
    async flushCoordinators(){
      assert.equal(ws.updating,true)
      assert.equal(ws.running.size,0)
      events.push('flush')
      if(state.fail==='flush')throw new Error('private details')
      await state.flushing?.()
    },
    async close(){this.closed=true}
  })
  const seed=provider('seed')
  const ws={provider:seed,running:new Map(),changed:()=>events.push('changed')}
  return {data,root,ws,updates,state,events,seed}
}

test('managed updates are opt-in and stable versions advance numerically',async t=>{
  const {data,root,ws}=fixture(t)
  assert.equal(await openUpdates(data),undefined)
  await assert.rejects(openUpdates(data,'nightly'),/off or stable/)
  assert.equal(await new Updates(root,false).check(ws),'disabled')
  assert.equal(fs.existsSync(root),false)
  assert.equal(newer('0.100.0','0.99.9'),true)
  assert.equal(newer('0.99.12','0.99.9'),true)
  assert.equal(newer('1.0.0','0.999.0'),true)
  for(const v of ['1.1.0-beta','latest','2.3','0.03.1','../0.4.0',null])assert.throws(()=>newer(v,'0.1.0'))
})

test('the Linux smoke test must really run, including the final checkpoint',()=>{
  const output='TAP version 13\nROUNDTABLE_NATIVE_USABLE\n# pass 1\n# fail 0\n# skipped 0'
  assert.ok(passed(output))
  for(const bad of ['','ROUNDTABLE_NATIVE_USABLE',output.replace('pass 1','pass 0'),
    output.replace('fail 0','fail 1'),output.replace('skipped 0','skipped 1'),
    output.replace('ROUNDTABLE_NATIVE_USABLE','ok 1 # SKIP')])assert.equal(passed(bad),false)
})

test('an idle switch persists across restarts, holds when disabled and retains one previous bundle',async t=>{
  const {root,ws,updates,state,events,seed}=fixture(t)
  assert.equal(await updates.check(ws),'updated')
  assert.deepEqual(events.slice(0,5),['download','native','catalog','permissions','flush'])
  assert.equal(events.at(-1),'changed')
  assert.equal(seed.closed,true)
  const first=ws.provider
  const restart=new Updates(root,false)
  await restart.load()
  assert.equal(restart.binary,first.binary)
  assert.equal(await restart.check(ws),'disabled')
  assert.equal(await updates.check(ws),'current')
  state.version='0.179.0'
  assert.equal(await updates.check(ws),'current')
  assert.equal(ws.provider,first)
  state.version='0.181.0'
  assert.equal(await updates.check(ws),'updated')
  assert.ok(fs.existsSync(first.binary))
  state.version='0.182.0'
  assert.equal(await updates.check(ws),'updated')
  assert.equal(fs.existsSync(first.binary),false)
  await restart.load()
  assert.equal(restart.state.previous.version,'0.181.0')
  assert.equal(restart.binary,ws.provider.binary)
  assert.equal(fs.readdirSync(root).length,3)
})

for(const fail of ['download','native','mutation','catalog','permissions','flush']){
  test('a failed '+fail+' keeps the last accepted provider and persisted bundle',async t=>{
    const {root,ws,updates,state,events}=fixture(t)
    assert.equal(await updates.check(ws),'updated')
    const old=ws.provider
    const before=fs.readFileSync(updates.pointer)
    state.version='0.181.0'
    state.fail=fail
    events.length=0
    assert.equal(await updates.check(ws),'rejected')
    assert.equal(ws.provider,old)
    assert.equal(old.closed,undefined)
    assert.equal(ws.updating,false)
    assert.deepEqual(fs.readFileSync(updates.pointer),before)
    assert.equal(fs.readdirSync(root).length,2)
    assert.doesNotMatch(JSON.stringify(events),/private details/)
    assert.equal(events.includes('flush'),fail==='flush')
    const resume=new Updates(root,true)
    await resume.load()
    assert.equal(resume.binary,old.binary)
  })
}

test('no concurrent checks, interrupted runs or promotions during shutdown',async t=>{
  const {updates,ws,seed,state,events}=fixture(t)
  ws.running.set('project',{})
  assert.equal(await updates.check(ws),'busy')
  assert.deepEqual(events,[])
  ws.running.clear()
  const started=Promise.withResolvers(),finish=Promise.withResolvers()
  state.exercising=()=>{started.resolve();return finish.promise}
  const result=updates.check(ws)
  await started.promise
  assert.equal(await updates.check(ws),'busy')
  assert.equal(ws.provider,seed)
  assert.ok(!ws.updating)
  ws.running.set('study',{})
  finish.resolve()
  updates.stop()
  assert.equal(await result,'rejected')
  assert.equal(ws.provider,seed)
  assert.equal(ws.running.size,1)
  assert.deepEqual(JSON.parse(fs.readFileSync(updates.pointer)),{seed:true})
  assert.equal(events.includes('flush'),false)
})

test('a failed pointer commit or shutdown during flush never publishes the candidate',async t=>{
  const {updates,ws,seed,state,root}=fixture(t)
  state.flushing=()=>{fs.unlinkSync(updates.pointer);fs.mkdirSync(updates.pointer)}
  assert.equal(await updates.check(ws),'rejected')
  assert.equal(ws.provider,seed)
  assert.deepEqual(fs.readdirSync(root),['active.json'])
  fs.rmdirSync(updates.pointer)
  state.flushing=()=>updates.stop()
  assert.equal(await updates.check(ws),'rejected')
  assert.equal(ws.provider,seed)
  assert.equal(seed.closed,undefined)
  assert.deepEqual(fs.readdirSync(root),['active.json'])
  assert.deepEqual(JSON.parse(fs.readFileSync(updates.pointer)),{seed:true})
})

test('a changed executable, invalid pointer or missing companion prevents an unsafe restart',async t=>{
  const {updates,root,ws}=fixture(t)
  await updates.check(ws)
  const restart=new Updates(root,true)
  fs.appendFileSync(ws.provider.binary,'changed')
  await assert.rejects(restart.load())
  fs.unlinkSync(path.join(path.dirname(ws.provider.binary),'codex-code-mode-host'))
  await assert.rejects(restart.load())
  for(const content of ['{','{}',JSON.stringify({current:{id:'../../elsewhere',version:'0.1.0'}})]){
    fs.writeFileSync(updates.pointer,content)
    await assert.rejects(restart.load())
  }
  fs.unlinkSync(updates.pointer)
  await assert.rejects(restart.load())
})

test('research arriving during verification finishes on the old version before activation',async t=>{
  const {ws,updates,state,seed}=fixture(t)
  const idle=Promise.withResolvers(),waiting=Promise.withResolvers()
  t.mock.method(require('node:timers/promises'),'setTimeout',()=>{waiting.resolve();return idle.promise})
  state.exercising=()=>ws.running.set('experiment',{})
  const result=updates.check(ws)
  await waiting.promise
  assert.equal(ws.provider,seed)
  assert.equal(seed.closed,undefined)
  assert.ok(!ws.updating)
  assert.equal(ws.running.size,1)
  ws.running.clear()
  idle.resolve()
  assert.equal(await result,'updated')
  assert.equal(seed.closed,true)
  assert.notEqual(ws.provider,seed)
})

test('the scheduler delays while busy, checks once a day and stops on shutdown',async t=>{
  const {updates,ws}=fixture(t)
  t.mock.timers.enable({apis:['setTimeout']})
  const calls=t.mock.method(updates,'check',async()=>'current')
  calls.mock.mockImplementationOnce(async()=>'busy')
  updates.start(ws)
  updates.start(ws)
  t.mock.timers.tick(59999)
  assert.equal(calls.mock.callCount(),0)
  t.mock.timers.tick(1)
  await tick()
  assert.equal(calls.mock.callCount(),1)
  t.mock.timers.tick(300000)
  await tick()
  assert.equal(calls.mock.callCount(),2)
  t.mock.timers.tick(86400000)
  await tick()
  assert.equal(calls.mock.callCount(),3)
  updates.stop()
  t.mock.timers.tick(86400000)
  assert.equal(calls.mock.callCount(),3)
})

test('a switch briefly gates all model work while human discussion stays available',t=>{
  const ws=new Workspace(':memory:',()=>{})
  t.after(()=>ws.close())
  ws.updating=true
  for(const kind of ['ask','summary','brief','projectAsk','delegate']){
    const cmd={kind,id:randomUUID(),...(['ask','summary'].includes(kind)?{room:'cycle'}:{project:'cycle'}),
      ...(['summary','brief'].includes(kind)?{}:{body:'test'})}
    assert.throws(()=>ws.command('maya',cmd),{status:409,message:/switching versions/})
  }
  ws.command('maya',{id:randomUUID(),kind:'post',room:'cycle',body:'A note for the group'})
  assert.equal(ws.running.size,0)
  assert.equal(ws.policy().paused,false)
})
