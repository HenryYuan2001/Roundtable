'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')
const {mkdtempSync,rmSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
const {setImmediate:tick}=require('node:timers/promises')
const {Workspace}=require('../src/workspace')
const {review}=require('../deploy/usage')

const cmd=(kind,options)=>({id:randomUUID(),kind,...options})
const ask=(room,body)=>cmd('ask',{room,body})
const question=(project,body)=>cmd('coordinate',{project,body})
const room=(ws,id)=>ws.state('maya',id).rooms.find(r=>r.id===id)
const current=(ws,actor='maya',thread='cycle')=>ws.state(actor,thread).coordinator
const usage={inputTokens:1000,cachedInputTokens:0,outputTokens:100}
const parsed=request=>JSON.parse(request.prompt.split('\n').at(-1))

function fixture(t,opts={}){
  const dir=mkdtempSync(join(tmpdir(),'roundtable-coordinator-'))
  let db
  const calls=[],work=[]
  function run(queue,args){
    const result=Promise.withResolvers()
    queue.push({...args,...result})
    return result.promise
  }
  const provider={
    requiresBudget:true,research:true,model:'fixture',rates:{input:1,cached:0.5,output:2},
    coordinate:args=>run(calls,args),reply:args=>run(work,args),
    maxConcurrent:6,reserveUsd:0.01,...opts
  }
  function close(){db?.close();db=null}
  function open(){
    close()
    return db=new Workspace(join(dir,'lab-live.sqlite'),()=>{},provider,1)
  }
  t.after(()=>{close();rmSync(dir,{recursive:true,force:true})})
  return {ws:open(),open,close,dir,calls,work,provider}
}

async function seed(ws,work){
  const first=ask('cycle','Original assumptions')
  ws.command('maya',first)
  work[0].resolve({reply:'Reported finding'})
  await tick()
  return first
}

test('each member asks independently, with personal follow-ups and one shared project brief',async t=>{
  const {ws,open,calls,work}=fixture(t)
  const first=await seed(ws,work)
  const other=ws.command('alex',cmd('project',{body:'Unrelated'})).id
  ws.command('alex',ask(other,'Other material'))
  work[1].resolve({reply:'Outside evidence'})
  await tick()
  ws.command('maya',cmd('post',{room:'cycle',body:'Not quoted'}))
  ws.uploadFile('maya','cycle','private.csv',Buffer.from('Unrelated upload'))
  const before=room(ws,'cycle')
  const mine=question('cycle','Personal question M')
  ws.command('maya',mine)
  ws.command('alex',question('cycle','Personal question A'))
  const brief=cmd('brief',{project:'cycle'})
  ws.command('jordan',brief)
  assert.equal(current(ws).running,3)
  assert.equal(current(ws).chat.length,1)
  assert.equal(current(ws,'jordan').chat.length,0)
  assert.equal(current(ws,'alex').brief.status,'running')
  assert.equal(ws.command('maya',mine).replay,true)
  assert.throws(()=>ws.command('alex',cmd('brief',{project:'cycle'})),{status:409})
  assert.throws(()=>ws.command('alex',question('cycle','Again')),{status:409})
  assert.throws(()=>ws.stop('jordan',mine.id),{status:403})
  assert.equal(calls.length,3)
  for(const call of calls){
    assert.doesNotMatch(call.prompt,/Other material|Outside evidence|Not quoted|Unrelated upload|private\.csv/)
    assert.match(call.prompt,/Original assumptions/)
    assert.ok(!call.prompt.includes(first.id))
    call.onUsage(usage)
    call.onUsage(usage)
  }
  assert.doesNotMatch(calls[2].prompt,/Personal question/)
  calls[1].resolve({reply:'Only for Alex [1]'})
  calls[2].resolve({reply:'Shared finding [1]'})
  calls[0].resolve({reply:'Only for Maya [1]'})
  await tick()
  const fromAlex=ws.state('alex','cycle')
  assert.doesNotMatch(JSON.stringify(fromAlex),/Personal question M|Only for Maya/)
  assert.match(current(ws).brief.reply,/Shared finding/)
  assert.equal(current(ws).chat[0].sources[0].point,first.id)
  assert.deepEqual(current(ws).chat[0].attemptUsd,0.0012)
  assert.deepEqual(room(ws,'cycle').costs,{member:0.0012,group:0.0036,turn:0,thread:0})
  for(const k of ['turns','posts','busy','activity','revisionFiles','updated'])assert.deepEqual(room(ws,'cycle')[k],before[k])
  assert.equal(ws.command('alex',cmd('brief',{project:'cycle'})).replay,true)
  const next=open()
  assert.equal(current(next,'alex').chat[0].reply,'Only for Alex [1]')
  assert.equal(current(next,'alex',other).chat.length,0)
  assert.equal(current(next,'maya',other).brief,null)
  next.command('alex',question('cycle','Explain point 1'))
  assert.match(calls[3].prompt,/Only for Alex/)
  assert.doesNotMatch(calls[3].prompt,/Only for Maya/)
  calls[3].onUsage(usage)
  calls[3].resolve({reply:'More details [1]'})
  await tick()
  assert.equal(current(next,'alex').chat.length,2)
  assert.equal(room(next,'cycle').costs.group,0.0048)
})

test('concurrent updates in two threads stay visible while a brief runs and no results overwrite one another',async t=>{
  const {ws,work,calls}=fixture(t)
  await seed(ws,work)
  const project='cycle'
  const b=ws.command('alex',cmd('create',{body:'Check',project})).id
  ws.command('maya',cmd('brief',{project}))
  ws.command('alex',ask('cycle','Alternate assumption'))
  ws.command('jordan',ask(b,'Check first model'))
  assert.equal(current(ws).activity.filter(r=>r.status==='running').length,2)
  assert.equal(current(ws).completed,1)
  work[2].resolve({reply:'Third member result'})
  await tick()
  assert.equal(current(ws).completed,2)
  work[1].resolve({reply:'Second result'})
  calls[0].resolve({reply:'Earlier snapshot [1]'})
  await tick()
  const view=current(ws,'alex',b)
  assert.equal(view.project,project)
  assert.equal(view.completed,3)
  assert.equal(view.brief.stale,true)
  assert.equal(view.newResults,2)
  assert.deepEqual(view.activity.filter(e=>e.sinceBrief).map(e=>e.reply),['Second result','Third member result'])
  assert.equal(view.activity.length,3)
  assert.deepEqual(new Set(view.activity.map(e=>e.reply)),new Set(['Reported finding','Third member result','Second result']))
  assert.ok(room(ws,b).contributors.includes('jordan'))
  assert.ok(room(ws,'cycle').contributors.includes('alex'))
  ws.command('alex',cmd('brief',{project}))
  assert.equal(current(ws).previousBrief.reply,'Earlier snapshot [1]')
  assert.equal(parsed(calls[1]).evidence.length,3)
  calls[1].resolve({reply:'Both findings, with limitations [1] [2]'})
  await tick()
  assert.equal(current(ws).brief.stale,false)
  assert.equal(current(ws).previousBrief,null)
  ws.command('alex',cmd('post',{room:b,body:'Thanks'}))
  assert.equal(current(ws).brief.stale,false)
  assert.equal(current(ws).newResults,0)
  assert.equal(current(ws).activity.some(e=>e.sinceBrief),false)
})

test('personal status answers can track work in flight and follow a citation from a stale brief',async t=>{
  const {ws,work,calls}=fixture(t)
  const first=await seed(ws,work)
  const project='cycle'
  ws.command('maya',cmd('brief',{project}))
  calls[0].resolve({reply:'First finding [1]'})
  await tick()
  const b=ws.command('alex',cmd('create',{body:'Check',project})).id
  ws.command('alex',ask(b,'Alternate assumption'))
  work[1].onProgress({preview:'Unverified model text'})
  ws.command('maya',ask(project,'New result'))
  work[2].resolve({reply:'Later finding'})
  await tick()
  ws.command('jordan',question(project,'Explain [1] in the brief. Who is working now?'))
  const {project:header,evidence}=parsed(calls[1])
  assert.deepEqual(header.running,[{member:'Alex Rivera',thread:'Check',question:'Alternate assumption'}])
  assert.doesNotMatch(calls[1].prompt,/Unverified model text/)
  assert.equal(header.newResults,1)
  assert.equal(header.overview,undefined)
  assert.equal(evidence.filter(e=>e.sinceBrief)[0].reply,'Later finding')
  assert.equal(current(ws,'jordan').chat[0].sources[0].point,first.id)
  ws.command('maya',cmd('brief',{project}))
  assert.doesNotMatch(calls[2].prompt,/Alternate assumption|Unverified model text|Who is working now/)
  calls[2].resolve({reply:'Both results [1] [2]'})
  calls[1].resolve({reply:'One run in progress.'})
  work[1].resolve({reply:'Reviewed'})
  await tick()
  assert.equal(current(ws).newResults,1)
})

test('stopping private requests and failed refreshes preserve the shared brief and exclude unfinished answers',async t=>{
  const {ws,work,calls}=fixture(t)
  await seed(ws,work)
  const project='cycle'
  ws.command('maya',cmd('brief',{project}))
  calls[0].resolve({reply:'Saved brief [1]'})
  await tick()
  const mine=question(project,'Abandoned question')
  ws.command('alex',mine)
  ws.stop('alex',mine.id)
  calls[1].resolve({reply:'Too late'})
  await tick()
  assert.equal(current(ws,'alex').chat[0].status,'stopped')
  assert.equal(ws.policy().paused,true)
  ws.pause(false)
  ws.command('alex',question(project,'New question'))
  assert.doesNotMatch(calls[2].prompt,/Too late|Abandoned question/)
  calls[2].resolve({reply:'Saved personal reply'})
  ws.command('alex',ask(project,'Follow up'))
  work[1].resolve({reply:'Another result'})
  await tick()
  ws.command('maya',cmd('brief',{project}))
  calls[3].reject(new Error('Temporary failure'))
  await tick()
  assert.equal(current(ws).brief.status,'failed')
  assert.equal(current(ws).previousBrief.reply,'Saved brief [1]')
  assert.equal(current(ws).newResults,1)
  assert.equal(current(ws).activity.length,2)
})

test('only a reviewed task can run, in a fresh thread or from an exact source snapshot',async t=>{
  const {ws,calls,work}=fixture(t)
  const project='cycle'
  ws.uploadFile('maya','cycle','original.txt',Buffer.from('At exchange one'))
  const first=await seed(ws,work)
  ws.uploadFile('maya','cycle','later.txt',Buffer.from('Later'))
  const before=room(ws,'cycle')
  ws.command('alex',question(project,'Test my private idea'))
  calls[0].resolve({reply:'Review this proposal before starting research.'})
  await tick()
  assert.equal(work.length,1)
  const task=cmd('delegate',{project,body:'Test corrected assumptions',title:'Reproduction',room:'cycle',point:first.id})
  const {id}=ws.command('alex',task)
  assert.equal(ws.command('alex',task).replay,true)
  assert.equal(work.length,2)
  assert.equal(work[1].threadId,id)
  assert.equal(work[1].question,task.body)
  assert.equal(work[1].actor,'Alex Rivera')
  assert.deepEqual(work[1].forkHistory.map(e=>e.reply),['Reported finding'])
  assert.doesNotMatch(JSON.stringify(work[1].history),/private idea/)
  assert.deepEqual(ws.projectFiles.list(work[1].fileSnapshot).map(f=>f.path),['original.txt'])
  work[1].resolve({reply:'Second experiment'})
  await tick()
  assert.deepEqual(room(ws,'cycle'),before)
  const branch=room(ws,id)
  assert.equal(branch.project,project)
  assert.equal(branch.author,'alex')
  assert.equal(branch.parent,'cycle')
  assert.equal(branch.turns.length,2)
  assert.equal(current(ws,'maya',id).completed,2)
  assert.equal(current(ws).activity.find(e=>e.room===id).number,2)
  ws.command('alex',question(project,'Find the second experiment'))
  assert.equal(parsed(calls[1]).evidence.length,2)
  calls[1].resolve({reply:'Result [1]'})
  await tick()
  ws.command('alex',cmd('delegate',{project,body:'Try an independent experiment'}))
  assert.equal(work[2].fileSnapshot,null)
  assert.deepEqual(work[2].history,[])
  assert.deepEqual(work[2].forkHistory,[])
  work[2].resolve({reply:'Independent'})
  await tick()
  assert.equal(current(ws).completed,3)
})

test('rejects cross-project sources, foreign identity, malformed operations and injected prompt history',async t=>{
  const {ws,work,calls}=fixture(t)
  const first=await seed(ws,work)
  const project=ws.command('alex',cmd('project',{body:'Separate'})).id
  const bad=[
    cmd('project',{body:'x\ny'}),cmd('project',{body:' '}),
    question('cycle','x'.repeat(4001)),question(project,'No research yet'),
    cmd('coordinate',{project,body:'Where?',room:'cycle'}),
    cmd('delegate',{project,room:'cycle',point:first.id,body:'Invalid'}),
    cmd('delegate',{project,point:first.id,body:'Invalid'}),
    cmd('delegate',{project,title:'bad\nname',body:'Task'}),
    cmd('delegate',{project:'cycle',room:'cycle',point:'unknown',body:'Invalid'}),
    cmd('coordinate',{project:'cycle',body:'Test',history:[]}),
    cmd('brief',{project:'cycle',body:'Custom prompt'}),
    cmd('brief',{project:'cycle',actor:'maya'}),
    cmd('coordinate',{project:'cycle',body:'Test',model:'arbitrary'})
  ]
  for(const action of bad)assert.throws(()=>ws.command('alex',action),{status:400})
  assert.throws(()=>ws.command('visitor',question('cycle','Other')),{status:403})
  assert.throws(()=>ws.command('alex',cmd('create',{project:'missing'})),{status:404})
  assert.equal(ws.state('alex').rooms.length,2)
  assert.equal(calls.length,0)
  assert.equal(work.length,1)
})

test('coordinator runs respect reservations, shutdown and operator review',async t=>{
  const {ws,open,close,dir,calls,work}=fixture(t,{maxConcurrent:1})
  await seed(ws,work)
  const brief=cmd('brief',{project:'cycle'})
  ws.command('alex',brief)
  calls[0].onUsage(usage)
  assert.throws(()=>ws.command('maya',ask('cycle','Not now')),{status:409})
  assert.throws(()=>ws.command('maya',question('cycle','Not now')),{status:409})
  assert.throws(()=>ws.command('maya',cmd('delegate',{project:'cycle',body:'Not now'})),{status:409})
  assert.equal(ws.state('alex').rooms.length,1)
  close()
  assert.throws(()=>review(dir,'resume-after-review'),/Unfinished/)
  const next=open()
  calls[0].resolve({reply:'Late'})
  await tick()
  assert.equal(current(next).brief.status,'interrupted')
  assert.equal(next.policy().paused,true)
  assert.equal(next.command('maya',cmd('post',{room:'cycle',body:'Still available'})).replay,false)
  close()
  assert.equal(review(dir).incompleteTurns,1)
  assert.equal(review(dir).recordedUsd,0.0012)
})

test('upgrading a pre-project database keeps independent roots separate and preserves nested forks',async t=>{
  const {ws,open,work}=fixture(t)
  const first=await seed(ws,work)
  const fork=room=>ws.command('maya',cmd('fork',{room,point:first.id})).id
  const a=fork('cycle'),b=fork(a)
  const imported=ws.command('alex',cmd('import',{body:'Prior notebook',source:'Text',turns:[{body:'Prior Q',reply:'Prior A'}]})).id
  ws.db.exec('DROP TRIGGER new_research; DROP TRIGGER research_progress; DROP TABLE research_updates; DROP TABLE project_rooms; DROP TABLE research_projects; DROP TABLE coordinator_records;')
  const next=open()
  assert.equal(room(next,a).project,'cycle')
  assert.equal(room(next,b).project,'cycle')
  assert.equal(current(next,'alex',b).completed,1)
  assert.equal(room(next,imported).project,imported)
  assert.equal(current(next,'alex',imported).activity[0].reply,'Prior A')
  const added=next.command('maya',cmd('import',{project:'cycle',body:'May notes',source:'Codex',turns:[{body:'Imported Q',reply:'Another result'}]})).id
  assert.equal(room(next,added).project,'cycle')
  assert.equal(current(next).completed,2)
  assert.equal(current(next).activity.find(a=>a.room===added).source,'Codex')
  assert.equal(current(open()).completed,2)
})
