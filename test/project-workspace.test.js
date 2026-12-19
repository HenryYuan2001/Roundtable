'use strict'

const test=require('node:test')
const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')
const {once}=require('node:events')
const {mkdtempSync,rmSync,existsSync}=require('node:fs')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const {setImmediate}=require('node:timers/promises')
const {createPilot}=require('../server')
const {Workspace}=require('../src/workspace')
const {MAX_FILES,MAX_FILE_BYTES,MAX_PROJECT_BYTES}=require('../src/project-files')
const {parseMembers}=require('../src/google-login')

const research={model:'test',research:true,search:'cached',rates:{input:1,cached:0,output:1}}
const ask=(room='cycle')=>({id:randomUUID(),kind:'ask',room,body:'Run the analysis.'})
const room=(state,id='cycle')=>state.rooms.find(r=>r.id===id)
function database(t,close) {
  const root=mkdtempSync(join(tmpdir(),'team-files-test-'))
  t.after(()=>{close();rmSync(root,{recursive:true,force:true})})
  return join(root,'workspace.sqlite')
}
async function server(t,options={}){
  const pilot=createPilot(options)
  t.after(()=>pilot.close())
  const origin=await pilot.listen()
  async function request(path,{auth,body,status=200,headers={},rawResponse=false}={}){
    const raw=Buffer.isBuffer(body)||body instanceof ReadableStream
    const response=await fetch(origin+path,{
      method:body===undefined?'GET':'POST',redirect:'manual',
      headers:{Origin:origin,...auth,'Content-Type':raw?'application/octet-stream':'application/json',...headers},
      body:raw?body:JSON.stringify(body),duplex:'half',signal:AbortSignal.timeout(5000)
    })
    assert.equal(response.status,status,path)
    if(!rawResponse&&response.headers.get('Content-Type')?.startsWith('application/json'))return response.json()
    return response
  }
  async function joinMember(actor){
    const invite=[...pilot.invites??[]].find(([,id])=>id===actor)?.[0]
    const {token}=await request('/api/join',{body:invite?{invite}:{actor}})
    return {Authorization:'Bearer '+token}
  }
  return {request,joinMember,server:pilot.server}
}

test('demo members share only committed uploads, with safe binary downloads and no private storage IDs',async t=>{
  const key='synthetic-credential-for-testing'
  const {request,joinMember}=await server(t,{fileSecrets:[key]})
  const auth=await joinMember('maya'),peer=await joinMember('alex')
  const list='/api/project/files?room=cycle'
  const name=encodeURIComponent('data/mass (μg).csv')
  const upload='/api/project/upload?room=cycle&name='+name
  const download='/api/project/download?room=cycle&path='+name
  const body=Buffer.from([0,1,2,255])
  await request(list,{status:401})
  await request(download,{status:401})
  await request(upload,{body,status:401})
  await request(upload,{auth,body,headers:{Origin:'https://other.invalid'},status:403})
  await request(upload,{auth,body:{data:1},status:415})
  await request(upload,{auth,body:Buffer.from(key),status:400})
  await request('/api/project/upload?room=cycle&name=../unsafe',{auth,body,status:400})
  await request('/api/project/files?room=unknown',{auth,status:404})
  const before=await request('/api/state',{auth})
  assert.equal(room(before).environment,'demo')
  assert.equal(room(before).revisionFiles,0)
  assert.deepEqual(await request(upload,{auth,body}),{ok:true})
  await request(upload,{auth,body,status:409})
  const state=await request('/api/state?after='+before.revision,{auth:peer})
  assert.equal(room(state).revisionFiles,1)
  assert.doesNotMatch(JSON.stringify(state),/\.projects|fileSnapshot|[a-f0-9]{64}|synthetic-credential/)
  assert.deepEqual(await request(list,{auth:peer}),{files:[{path:decodeURIComponent(name),size:body.length}],
    maxFiles:MAX_FILES,maxFileBytes:MAX_FILE_BYTES,maxProjectBytes:MAX_PROJECT_BYTES})
  await request(download.replace('cycle','odd'),{auth,status:404})
  const res=await request(download,{auth:peer})
  assert.equal(res.headers.get('content-type'),'application/octet-stream')
  assert.match(res.headers.get('content-disposition'),/^attachment;.*filename\*=UTF-8''mass%20%28%CE%BCg%29\.csv$/)
  assert.match(res.headers.get('content-security-policy'),/img-src 'self' blob:/)
  assert.deepEqual(Buffer.from(await res.arrayBuffer()),body)
})

test('legacy providers do not advertise or accept project files',async t=>{
  const {request,joinMember}=await server(t,{paired:true,provider:{...research,research:false}})
  const auth=await joinMember('maya')
  assert.deepEqual(await request('/api/mode'),{paired:true,mode:'test'})
  assert.equal(room(await request('/api/state',{auth})).environment,undefined)
  await request('/api/project/files?room=cycle',{auth,status:404})
  await request('/api/project/upload?room=cycle&name=data.csv',{auth,body:Buffer.from('data'),status:404})
})

test('Google login and room availability are rechecked at the end of streamed uploads',async t=>{
  let challenge
  const email='peer@example.edu'
  const google={members:parseMembers(email),client:{
    authorization(input){challenge=input;return 'https://identity.invalid/'},
    async verify(){return {nonce:challenge.nonce,sub:'fake-id',email,email_verified:true,hd:'example.edu'}}
  }}
  const pending=Promise.withResolvers()
  const provider={...research,reply:()=>pending.promise}
  const {request,server:listener}=await server(t,{google,provider})
  const mode=await request('/api/mode')
  assert.equal(mode.research,true)
  assert.equal(mode.search,'cached')
  const start=await request('/api/google/start',{body:{},rawResponse:true})
  await start.json()
  const cookies=res=>({Cookie:res.headers.getSetCookie().filter(s=>!s.includes('Max-Age=0')).map(s=>s.split(';')[0]).join('; ')})
  const auth=cookies(await request('/auth/google/callback?code=fake&state='+challenge.state,{auth:cookies(start),status:303}))
  const upload='/api/project/upload?room=cycle&name=input.csv'
  const body=Buffer.from('x')
  await request(upload,{auth,body,headers:{'X-Team-Member':'wrong-member'},status:401})
  assert.equal(room(await request('/api/state',{auth})).environment,'sleeping')
  for(const [route,action,status] of [['/api/actions',ask(),409],['/api/logout',{},401]]){
    let stream
    const incoming=once(listener,'request',{signal:AbortSignal.timeout(5000)})
    const write=request(upload,{auth,status,body:new ReadableStream({start(s){stream=s;s.enqueue(body)}})})
    await incoming
    await request(route,{auth,body:action})
    if(status===409)assert.equal(room(await request('/api/state',{auth})).environment,'active')
    stream.close()
    await write
  }
  pending.resolve({reply:'Done'})
})

test('fork files belong to the selected completed turn even after restarts, later uploads and nested forks',async t=>{
  const filename=database(t,()=>db.close())
  let run
  const provider={...research,reply(input){run={...input,...Promise.withResolvers()};return run.promise}}
  const open=()=>new Workspace(filename,()=>{},provider)
  let db=open()
  const upload=(id,name)=>db.uploadFile('maya',id,name,Buffer.from(name))
  const names=id=>db.projectFiles.list(db.projectHead(id)).map(f=>f.path)
  const fork=(id,point)=>db.command('alex',{kind:'fork',id:randomUUID(),room:id,point}).id
  const start=(id='cycle')=>{
    const cmd=ask(id)
    db.command('alex',cmd)
    assert.equal(run.projectFiles,db.projectFiles)
    assert.equal(run.fileSnapshot,db.projectHead(id))
    return cmd.id
  }
  assert.throws(()=>db.uploadFile('unknown','cycle','data.csv',Buffer.alloc(0)),{status:403})
  upload('cycle','input.csv')
  const point=start()
  const fileSnapshot=run.projectFiles.upload(run.fileSnapshot,'output.csv',Buffer.from('result'))
  assert.deepEqual(names('cycle'),['input.csv'])
  run.resolve({reply:'Done',fileSnapshot})
  await setImmediate()
  assert.deepEqual(names('cycle'),['input.csv','output.csv'])
  upload('cycle','later.csv')
  start()
  run.resolve({reply:'Unchanged'})
  await setImmediate()
  db.close()
  assert.ok(existsSync(filename+'.projects'))
  db=open()
  const branch=fork('cycle',point)
  upload(branch,'branch.csv')
  const nested=fork(branch,point)
  assert.deepEqual(names('cycle'),['input.csv','later.csv','output.csv'])
  assert.deepEqual(names(branch),['branch.csv','input.csv','output.csv'])
  assert.deepEqual(names(nested),['input.csv','output.csv'])
  const imported=db.command('maya',{kind:'import',id:randomUUID(),source:'Codex',body:'Imported',turns:[{body:'Q',reply:'A'}]}).id
  assert.deepEqual(names(imported),[])
  upload(imported,'new.csv')
  assert.deepEqual(names(fork(imported,db.transcript(imported)[0].id)),[])
  for(const mode of ['failed','stopped']){
    const id=start(branch)
    if(mode==='stopped')db.stop('alex',id)
    run.resolve({reply:'Discard',fileSnapshot,nativeBase:{turnId:'invalid'}})
    await setImmediate()
    assert.equal(db.transcript(branch).at(-1).status,mode)
    assert.equal(db.get('SELECT 1 FROM project_turns WHERE message=?',id),undefined)
    assert.deepEqual(names(branch),['branch.csv','input.csv','output.csv'])
  }
  assert.doesNotMatch(JSON.stringify(db.state('alex')),new RegExp(fileSnapshot))
})

test('search counters restart each turn and retain historical prices after a rate change',async t=>{
  const filename=database(t,()=>db.close())
  const open=searchUsd=>new Workspace(filename,()=>{},{...research,searchUsd,async reply({onUsage}){
    for(const searchCalls of [1,1,2])onUsage({inputTokens:10,cachedInputTokens:0,outputTokens:0,searchCalls})
    return {reply:'Sources checked'}
  }})
  let db=open(0.025)
  db.command('alex',ask())
  await setImmediate()
  assert.equal(room(db.state('alex')).costs.group,0.05001)
  db.close()
  db=open(0.015)
  db.command('maya',ask())
  await setImmediate()
  assert.deepEqual(room(db.state('maya')).costs,{group:0.08002,thread:0.08002,turn:0.03001,member:0.03001})
  db.run("CREATE TRIGGER fail_record BEFORE INSERT ON usage BEGIN SELECT RAISE(ABORT,'rollback'); END")
  db.command('alex',ask())
  await setImmediate()
  assert.equal(db.ledger.searchUsd,0.015)
  assert.equal(db.ledger.summary().group,0.08002)
})
