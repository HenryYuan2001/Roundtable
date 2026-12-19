'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {PassThrough} = require('node:stream')
const {EventEmitter} = require('node:events')
const cp = require('node:child_process')
const path = require('node:path')
const fs = require('node:fs')
const {CodexProvider} = require('../src/codex-provider')
const {createPilot} = require('../server')

const counters = n => ({inputTokens:n*10,cachedInputTokens:n,outputTokens:n*2})
const secret = 'fake-credential-value'
const model = 'local-test'
const profile = {model,modelProvider:'team_codex',reasoningEffort:'high'}

function setup(t,scenario='') {
  // Under WSL, mounted Windows source trees may not honor POSIX mode bits.
  const base = require('node:os').tmpdir()
  const root = fs.mkdtempSync(path.join(base,'persistent-'))
  const requests=[], folders=[], charges=[], changes=[]
  const opts={persistent:true,root,binary:path.join(root,'fake-codex'),apiKey:secret,
    model,reasoningEffort:'high',rates:{input:1,cached:0.5,output:2}}
  t.mock.method(cp,'spawn',(_bin,_args,options)=>{
    folders.push(options)
    const child = new EventEmitter()
    child.stdin = new PassThrough()
    child.stdout = new PassThrough()
    child.kill = () => child.emit('close',null,'SIGTERM')
    child.stdin.on('finish',()=>child.emit('close',scenario==='exit'?1:0,null))
    const send=msg=>child.stdout.write(JSON.stringify(msg)+'\n')
    let id, prior, tid
    child.stdin.on('data',data=>{
      const q=JSON.parse(data)
      requests.push(q)
      const reply=result=>send({id:q.id,result})
      const emit=(method,more={},threadId=id,turnId=tid)=>send({method,params:{threadId,turnId,...more}})
      const item=(method,object)=>emit(method,{item:object})
      const usage=n=>emit('thread/tokenUsage/updated',{tokenUsage:{total:counters(n),last:counters(1)}})
      switch(q.method) {
        case 'initialize': return reply({})
        case 'initialized': return
        case 'model/list': return reply({data:[{model,supportedReasoningEfforts:[{reasoningEffort:'high'}]}]})
        case 'thread/start':
        case 'thread/fork':
        case 'thread/resume': {
          prior=q.method==='thread/start'?0:1
          id=q.method==='thread/fork'?'branch':'first'
          tid='turn-'+(prior+1)
          const cwd=scenario==='cwd'?root:options.cwd
          reply({...profile,thread:{...profile,ephemeral:false,id,cwd},cwd,approvalPolicy:'never',sandbox:{type:'readOnly',networkAccess:false}})
          if(q.method==='thread/resume')emit('thread/tokenUsage/updated',{tokenUsage:{total:counters(scenario==='badReplay'?7:1)}},id,'turn-1')
          return
        }
        case 'thread/turns/list':return reply({data:[{id:scenario==='unexpected'?'different':'turn-1',status:'completed'}]})
        case 'turn/start':{
          reply({turn:{id:tid}})
          emit('turn/started',{turn:{id:tid}})
          const childTurn = !prior && ['child','wrongChild','missing'].includes(scenario)
          if(childTurn){
            item('item/started',{type:'subAgentActivity',kind:'started',agentThreadId:'reviewer',
              model:scenario==='wrongChild'?'other':model,reasoningEffort:'high'})
            emit('turn/started',{turn:{id:'review',rootTurnId:tid}},'reviewer','review')
          }
          item('item/started',{type:'agentMessage',phase:'commentary',id:'comment'})
          emit('item/agentMessage/delta',{itemId:'comment',delta:'non-final'})
          item('item/started',{type:'agentMessage',phase:'final_answer',id:'out'})
          emit('item/agentMessage/delta',{itemId:'out',delta:'Reading '+secret.slice(0,10)})
          if(scenario==='secret')emit('item/agentMessage/delta',{itemId:'out',delta:secret.slice(10)})
          item('item/completed',{type:'agentMessage',phase:'final_answer',text:'Final'})
          usage(prior+1)
          usage(prior+1)
          emit('turn/completed',{turn:{id:tid,status:'completed'}})
          if(childTurn){
            if(scenario!=='missing')emit('thread/tokenUsage/updated',{tokenUsage:{total:counters(3),last:counters(3)}},'reviewer','review')
            emit('turn/completed',{turn:{id:'review',status:'completed'}},'reviewer','review')
          }
          return
        }
        default: throw new Error('Unexpected RPC')
      }
    })
    return child
  })
  const ask = async extra=>{
    const provider=new CodexProvider(opts)
    try{
      return await provider.reply({threadId:'alpha',sessionId:null,actor:'Maya',question:'First?',
        onUsage:value=>charges.push(value),onProgress:value=>changes.push(value),...extra})
    }finally{provider.close()}
  }
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  return {ask,requests,folders,charges,changes}
}

test('resuming and forking charge only new work, while server-only IDs select the exact native prefix', async t=>{
  const {ask,requests,folders,charges,changes}=setup(t)
  const {sessionId,nativeBase}=await ask()
  const original=await ask({sessionId,nativeBase,actor:'Alex',question:'Second?'})
  assert.equal(original.sessionId,sessionId)
  const branch=await ask({threadId:'branch',forkFrom:{...nativeBase,threadId:'alpha',sessionId},
    forkHistory:[{body:'do not replay this copy'}]})
  assert.notEqual(branch.sessionId,sessionId)
  assert.equal(branch.nativeBase.family,nativeBase.family)
  assert.deepEqual(charges,[counters(1),counters(1),counters(1)])
  assert.equal(new Set(folders.map(x=>x.env.CODEX_HOME)).size,1)
  assert.equal(new Set(folders.map(x=>x.cwd)).size,2)
  assert.equal(requests.find(q=>q.method==='thread/fork').params.lastTurnId,nativeBase.turnId)
  assert.equal(requests.filter(q=>q.method==='thread/resume').length,1)
  assert.ok(!JSON.stringify(requests).includes('do not replay'))
  assert.ok(!JSON.stringify(changes).includes('non-final'))
  assert.ok(changes.some(event=>event.preview==='Reading '))
  assert.ok(!JSON.stringify(changes).includes('fake-cred'))
})
test('a late child is metered exactly once, separate from the root restart checkpoint', async t=>{
  const {ask,charges}=setup(t,'child')
  const {sessionId,nativeBase}=await ask()
  assert.equal(nativeBase.inputTokens,10)
  assert.deepEqual(charges,[counters(1),counters(4)])
  await ask({sessionId,nativeBase})
  assert.deepEqual(charges.at(-1),counters(1))
})
for(const scenario of ['badReplay','unexpected']){
  test('unreconciled native history blocks the next prompt before execution: '+scenario,async t=>{
    const {ask,requests}=setup(t,scenario)
    const {sessionId,nativeBase}=await ask()
    await assert.rejects(ask({sessionId,nativeBase,question:'Must not send'}),/Verify charges/)
    assert.ok(!JSON.stringify(requests).includes('Must not send'))
  })
}
for(const scenario of ['wrongChild','missing','cwd','secret','exit']){
  test('rejects unsafe or incomplete native events: '+scenario,async t=>{
    const {ask,changes}=setup(t,scenario)
    await assert.rejects(ask(),/Verify charges/)
    assert.ok(!JSON.stringify(changes).includes('fake-cred'))
  })
}
test('the web app leaves the desktop plugin bridge off',async t=>{
  const app=createPilot()
  t.after(()=>app.close())
  const origin=await app.listen()
  const page=await (await fetch(origin)).text()
  assert.ok(page.includes('Import chat'))
  assert.ok(!page.includes('Connect Codex'))
  const response=await fetch(origin+'/api/native/code',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:'{}'})
  assert.equal(response.status,404)
})
