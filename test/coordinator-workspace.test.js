'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {randomUUID,createHash}=require('node:crypto')
const {mkdtempSync,rmSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
const {setImmediate:tick}=require('node:timers/promises')
const {Workspace}=require('../src/workspace')
const {review}=require('../deploy/usage')

const cmd=(kind,options)=>({id:randomUUID(),kind,...options})
const ask=(room,body)=>cmd('ask',{room,body})
const question=(project,body)=>cmd('projectAsk',{project,body})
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

function success(args,id,recovered=false){
  const old=recovered?null:args.nativeBase
  args.onUsage(usage)
  return {sessionId:recovered?'recovered-'+id:args.sessionId||'session-'+id,recovered,reply:'Shared answer '+id,
    nativeBase:{family:createHash('sha256').update(args.threadId).digest('hex'),turnId:'turn-'+id,
      inputTokens:(old?.inputTokens||0)+1000,cachedInputTokens:0,outputTokens:(old?.outputTokens||0)+100}}
}

test('a native project session follows the project across speakers, briefs and cold starts',async t=>{
  const requests=[]
  const {ws,open}=fixture(t,{persistent:true,projectTurn:async args=>{
    requests.push(args)
    args.onProgress({progress:'Checking sources'})
    return success(args,requests.length)
  }})
  const other=ws.command('maya',cmd('project',{body:'Second project'})).id
  ws.command('maya',question('cycle','Orchid idea'))
  ws.command('maya',question(other,'Bluebell idea'))
  assert.equal(current(ws,'alex').chat[0].progress,'Checking sources')
  await tick()
  ws.command('alex',question('cycle','Which idea did Maya propose?'))
  await tick()
  ws.command('jordan',cmd('brief',{project:'cycle'}))
  await tick()
  assert.deepEqual(requests.map(r=>r.sessionId),[null,null,'session-1','session-1'])
  assert.equal(requests[3].nativeBase.inputTokens,2000)
  assert.equal(current(ws).brief.coveredDiscussions,2)
  assert.equal(current(ws).brief.stale,false)
  assert.doesNotMatch(JSON.stringify(ws.state('maya','cycle')),/session-1|turn-3|Bluebell/)
  assert.doesNotMatch(requests[3].prompt,/Bluebell/)
  const next=open()
  next.command('alex',question('cycle','Go back to our first idea.'))
  const r=requests[4]
  assert.equal(r.nativeBase.inputTokens,3000)
  assert.equal(r.sessionId,'session-1')
  assert.equal(r.searchProject({query:'Orchid'}).discussion[0].author,'Maya Chen')
  assert.equal('recoveryHistory' in r,false)
  assert.deepEqual(parsed(r).project.history.map(e=>[e.author,e.number,e.question]),[
    ['Maya Chen',1,'Orchid idea'],['Alex Rivera',2,'Which idea did Maya propose?']])
  await tick()
  assert.equal(current(next).brief.stale,true)
  assert.equal(current(next).newDiscussions,1)
  next.command('maya',question('cycle','Tell me more.'))
  await tick()
  assert.equal(requests[5].sessionId,'session-1')
  assert.equal(requests[5].nativeBase.inputTokens,4000)
  assert.equal(current(next,'jordan').chat.at(-1).attemptUsd,0.0012)
  assert.equal(current(next,'jordan',other).chat[0].reply,'Shared answer 2')
})

test('native follow-ups fetch relevant discussion without replaying the recent window',async t=>{
  const requests=[]
  const {ws}=fixture(t,{persistent:true,projectTurn:async args=>{
    requests.push(args)
    return success(args,requests.length)
  }})
  for(const body of ['Orchid','Unrelated trial','Last experiment','Orchid details']){
    ws.command('maya',question('cycle',body))
    await tick()
  }
  const context=parsed(requests[3]).project
  assert.deepEqual(context.history.map(h=>h.number),[1,3])
  assert.equal(context.discussionCount,3)
  assert.doesNotMatch(requests[3].prompt,/Unrelated trial/)
  assert.equal(requests[3].searchProject({query:'unrelated'}).discussion[0].number,2)
  ws.command('alex',cmd('brief',{project:'cycle'}))
  await tick()
  assert.equal(parsed(requests[4]).project.history.length,4)
})

test('a malformed checkpoint never starts a replacement thread',t=>{
  const {ws,calls}=fixture(t,{persistent:true})
  ws.run('INSERT INTO coordinator_sessions VALUES(?,?,?)','cycle','damaged','{')
  assert.throws(()=>ws.command('alex',question('cycle','Try again')),{status:503})
  assert.equal(current(ws).blocked,true)
  assert.equal(calls.length,0)
  assert.equal(ws.policy().paused,false)
})

test('a failed native checkpoint never enters project memory and evicts the worker',async t=>{
  const discarded=[]
  const {ws}=fixture(t,{discardProject:key=>discarded.push(key),projectTurn:async args=>{
    const reply=success(args,1)
    reply.nativeBase.family='0'.repeat(64)
    return reply
  }})
  ws.command('maya',question('cycle','Unconfirmed proposal'))
  await tick()
  assert.deepEqual(discarded,['coordinator:cycle'])
  assert.equal(current(ws).chat[0].status,'failed')
  assert.equal(current(ws).chat[0].reply,'')
  assert.equal(ws.projects.native('cycle').sessionId,null)
  assert.equal(ws.projects.discussions('cycle'),0)
})

test('old private discussions remain available only in their owner’s archive',async t=>{
  const {ws,open,calls}=fixture(t)
  for(const actor of ['maya','alex']){
    ws.run("INSERT INTO messages VALUES(?,?,?,'coordinate',?,'[]',1,'done',?)",
      'old-'+actor,'cycle',actor,'Private question '+actor,'Confidential answer '+actor)
    ws.run("INSERT INTO coordinator_records VALUES(?,0,'[]',0,NULL)",'old-'+actor)
  }
  const next=open()
  assert.equal(current(next).archiveCount,1)
  assert.equal(current(next,'jordan').archiveCount,0)
  assert.equal(next.projects.page('alex','cycle',null,true).entries[0].reply,'Confidential answer alex')
  assert.throws(()=>next.projects.page('maya','cycle','old-alex',true),{status:404})
  assert.throws(()=>next.projects.page('maya','cycle','old-maya'),{status:404})
  assert.throws(()=>next.command('maya',cmd('coordinate',{project:'cycle',body:'Old tab'})),{status:409})
  for(const actor of ['maya','alex','jordan'])
    assert.doesNotMatch(JSON.stringify(next.state(actor,'cycle')),/Private question|Confidential answer/)
  next.command('maya',question('cycle','Catch me up'))
  assert.doesNotMatch(calls[0].prompt,/Private question|Confidential answer/)
  assert.deepEqual(calls[0].searchProject({query:'Confidential'}).discussion,[])
  calls[0].resolve({reply:'Team discussion'})
  await tick()
  next.command('alex',cmd('brief',{project:'cycle'}))
  assert.doesNotMatch(calls[1].prompt,/Private question|Confidential answer/)
  assert.deepEqual(parsed(calls[1]).project.history.map(x=>x.question),['Catch me up'])
  calls[1].resolve({reply:'Shared overview'})
  await tick()
})

test('1.4 upgrade retires only ephemeral IDs and preserves attribution, search and usage',async t=>{
  const requests=[]
  const {ws,open}=fixture(t,{persistent:true,projectTurn:async args=>{
    requests.push(args)
    return success(args,requests.length)
  }})
  ws.command('maya',question('cycle','Remember the cardinal sample.'))
  await tick()
  const old=ws.projects.native('cycle')
  ws.run('UPDATE coordinator_sessions SET base=?',JSON.stringify(old.nativeBase))
  const migrated=open()
  migrated.command('alex',question('cycle','What did Maya suggest?'))
  await tick()
  const second=requests[1]
  assert.equal(second.sessionId,null)
  assert.equal(second.nativeBase,null)
  assert.equal(second.searchProject({query:'cardinal'}).discussion[0].author,'Maya Chen')
  assert.equal(current(migrated).chat.length,2)
  assert.equal(room(migrated,'cycle').costs.group,0.0024)
  const restarted=open()
  restarted.command('jordan',question('cycle','Which sample?'))
  assert.equal(requests[2].sessionId,'session-2')
  assert.equal(requests[2].nativeBase.inputTokens,1000)
  await tick()
  assert.equal(current(restarted).chat.at(-1).status,'done')
})

test('a persistent session cannot silently fall back to a fresh thread',async t=>{
  let attempts=0
  const {ws}=fixture(t,{persistent:true,projectTurn:async args=>success(args,++attempts,attempts>1)})
  ws.command('maya',question('cycle','Original discussion'))
  await tick()
  ws.command('alex',question('cycle','Unexpected reset'))
  await tick()
  assert.equal(current(ws).chat.at(-1).status,'failed')
  assert.equal(ws.projects.native('cycle').sessionId,'session-1')
  assert.equal(ws.projects.discussions('cycle'),1)
  assert.equal(ws.policy().paused,true)
})

test('a failed upgrade check disables coordinator inference without pausing unrelated work',async t=>{
  const {ws,work}=fixture(t,{persistent:true,projectTurn:async ()=>{
    throw Object.assign(new Error('Private inspection details'),{code:'COORDINATOR_UNVERIFIED'})
  }})
  ws.command('maya',question('cycle','What is changing?'))
  await tick()
  assert.equal(current(ws).blocked,true)
  assert.equal(current(ws).chat[0].status,'failed')
  assert.doesNotMatch(JSON.stringify(current(ws)),/Private inspection details/)
  assert.throws(()=>ws.command('alex',question('cycle','Checking again')),{status:503})
  assert.equal(ws.policy().paused,false)
  await seed(ws,work)
  assert.equal(current(ws).completed,1)
})

test('a failed native resume blocks only the affected project before any charge',async t=>{
  const {ws}=fixture(t,{persistent:true,projectTurn:async args=>{
    if(args.threadId==='coordinator:cycle')
      throw Object.assign(new Error('Private session details'),{code:'COORDINATOR_SESSION_UNAVAILABLE'})
    return success(args,1)
  }})
  const other=ws.command('alex',cmd('project',{body:'Other'})).id
  ws.command('maya',question('cycle','What happened?'))
  await tick()
  assert.equal(current(ws).blocked,true)
  assert.doesNotMatch(JSON.stringify(current(ws)),/Private session details/)
  assert.equal(ws.policy().paused,false)
  assert.equal(current(ws,'alex',other).blocked,false)
  assert.throws(()=>ws.command('alex',question('cycle','Try again')),{status:503})
  ws.command('alex',question(other,'What should we test?'))
  await tick()
  assert.equal(current(ws,'alex',other).chat.at(-1).status,'done')
})

test('one shared project conversation keeps speakers, costs and newcomer briefs across restart',async t=>{
  const {ws,open,calls,work}=fixture(t)
  const first=await seed(ws,work)
  const other=ws.command('alex',cmd('project',{body:'Unrelated'})).id
  ws.command('alex',ask(other,'Other material'))
  work[1].resolve({reply:'Outside evidence'})
  await tick()
  ws.command('maya',cmd('post',{room:'cycle',body:'Not quoted'}))
  ws.uploadFile('maya','cycle','private.csv',Buffer.from('Unrelated upload'))
  const before=room(ws,'cycle')
  const mine=question('cycle','Test a different assumption?')
  ws.command('maya',mine)
  assert.equal(current(ws).running,1)
  assert.equal(current(ws,'jordan').chat[0].question,mine.body)
  assert.equal(current(ws,'alex').chat[0].actor,'maya')
  assert.equal(ws.command('maya',mine).replay,true)
  const nextQuestion=question('cycle','What did Maya suggest?')
  assert.throws(()=>ws.command('alex',cmd('brief',{project:'cycle'})),{status:409})
  assert.throws(()=>ws.command('alex',nextQuestion),{status:409})
  assert.throws(()=>ws.stop('jordan',mine.id),{status:403})
  assert.equal(calls.length,1)
  assert.equal(parsed(calls[0]).project.member,'Maya Chen')
  calls[0].onUsage(usage)
  calls[0].onUsage(usage)
  calls[0].resolve({reply:'Try a new hypothesis [1]'})
  await tick()
  ws.command('alex',nextQuestion)
  assert.match(calls[1].prompt,/different assumption/)
  assert.match(calls[1].prompt,/Try a new hypothesis/)
  assert.equal(parsed(calls[1]).project.member,'Alex Rivera')
  assert.notEqual(parsed(calls[1]).project.speaker,parsed(calls[0]).project.speaker)
  calls[1].onUsage(usage)
  calls[1].resolve({reply:'Maya proposed a change [1]'})
  await tick()
  ws.command('jordan',cmd('brief',{project:'cycle'}))
  assert.equal(current(ws,'alex').brief.status,'running')
  for(const call of calls){
    assert.doesNotMatch(call.prompt,/Other material|Outside evidence|Not quoted|Unrelated upload|private\.csv/)
    assert.match(call.prompt,/Original assumptions/)
    assert.ok(!call.prompt.includes(first.id))
  }
  assert.match(calls[2].prompt,/different assumption/)
  assert.match(calls[2].prompt,/Alex Rivera/)
  calls[2].onUsage(usage)
  calls[2].resolve({reply:'Shared finding [1]'})
  await tick()
  assert.deepEqual(current(ws,'alex').chat,current(ws).chat)
  assert.match(current(ws).brief.reply,/Shared finding/)
  assert.equal(current(ws).chat[0].sources[0].point,first.id)
  assert.equal(current(ws).chat[0].attemptUsd,0.0012)
  assert.deepEqual(room(ws,'cycle').costs,{member:0.0012,group:0.0036,turn:0,thread:0})
  for(const k of ['turns','posts','busy','activity','revisionFiles','updated'])assert.deepEqual(room(ws,'cycle')[k],before[k])
  assert.equal(ws.command('alex',cmd('brief',{project:'cycle'})).replay,true)
  const next=open()
  assert.equal(current(next,'alex').chat[0].reply,'Try a new hypothesis [1]')
  assert.equal(current(next,'alex',other).chat.length,0)
  assert.equal(current(next,'maya',other).brief,null)
  next.command('alex',question('cycle','Explain point 1'))
  assert.match(calls[3].prompt,/Maya proposed a change/)
  calls[3].onUsage(usage)
  calls[3].resolve({reply:'More details [1]'})
  await tick()
  assert.equal(current(next,'jordan').chat.length,3)
  assert.equal(current(next).brief.stale,true)
  assert.equal(current(next).newDiscussions,1)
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

test('shared status answers track work in flight and follow a citation from a stale brief',async t=>{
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
  assert.deepEqual(header.running,[{member:'Alex Rivera',speaker:ws.projects.speaker(project,'alex').speaker,thread:'Check',question:'Alternate assumption'}])
  assert.doesNotMatch(calls[1].prompt,/Unverified model text/)
  assert.equal(header.newResults,1)
  assert.equal(header.overview,undefined)
  assert.equal(evidence.filter(e=>e.sinceBrief)[0].reply,'Later finding')
  assert.equal(current(ws,'jordan').chat[0].sources[0].point,first.id)
  calls[1].resolve({reply:'One run in progress.'})
  await tick()
  ws.command('maya',cmd('brief',{project}))
  assert.doesNotMatch(calls[2].prompt,/Unverified model text/)
  assert.match(calls[2].prompt,/Who is working now/)
  calls[2].resolve({reply:'Both results [1] [2]'})
  work[1].resolve({reply:'Reviewed'})
  await tick()
  assert.equal(current(ws).newResults,1)
})

test('stopping shared requests and failed refreshes preserve the brief and exclude unfinished answers',async t=>{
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
  ws.command('alex',question(project,'Test my proposed idea'))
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
  assert.doesNotMatch(JSON.stringify(work[1].history),/proposed idea/)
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
    question('cycle','x'.repeat(4001)),cmd('brief',{project}),
    cmd('projectAsk',{project,body:'Where?',room:'cycle'}),
    cmd('delegate',{project,room:'cycle',point:first.id,body:'Invalid'}),
    cmd('delegate',{project,point:first.id,body:'Invalid'}),
    cmd('delegate',{project,title:'bad\nname',body:'Task'}),
    cmd('delegate',{project:'cycle',room:'cycle',point:'unknown',body:'Invalid'}),
    cmd('projectAsk',{project:'cycle',body:'Test',history:[]}),
    cmd('projectAsk',{project:'cycle',body:'Test',speaker:'Member 1'}),
    cmd('projectAsk',{project:'cycle',body:'Test',actor:'alex'}),
    cmd('brief',{project:'cycle',body:'Custom prompt'}),
    cmd('brief',{project:'cycle',actor:'maya'}),
    cmd('projectAsk',{project:'cycle',body:'Test',model:'arbitrary'})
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
  ws.db.exec(`DROP TRIGGER import_memory; DROP TRIGGER complete_memory; DROP TABLE memory_heads; DROP TABLE memory_turns;
    DROP TABLE memory_search; DROP TABLE project_notes; DROP TABLE brief_revisions;
    DROP TRIGGER new_research; DROP TRIGGER research_progress; DROP TABLE research_updates;
    DROP TABLE project_rooms; DROP TABLE research_projects; DROP TABLE coordinator_records;`)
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

test('team notes use optimistic revisions and invalidate a brief in progress without charging for edits',async t=>{
  const {ws,work,calls,open}=fixture(t)
  const project='cycle'
  await seed(ws,work)
  const save=cmd('memory',{project,revision:0,overview:'Compare baselines',decisions:'Hold the seed fixed',questions:'Which metric?'})
  ws.command('alex',save)
  assert.equal(ws.command('alex',save).replay,true)
  assert.equal(current(ws).memory.revision,1)
  assert.equal(calls.length,0)
  assert.throws(()=>ws.command('maya',{...save,id:randomUUID()}),{status:409})
  assert.throws(()=>ws.command('maya',{...save,id:randomUUID(),questions:'x'.repeat(2001)}),{status:400})
  assert.throws(()=>ws.command('alex',{...save,id:randomUUID(),room:'cycle'}),{status:400})
  assert.throws(()=>ws.command('visitor',save),{status:403})
  ws.command('maya',cmd('brief',{project}))
  assert.equal(parsed(calls[0]).project.sharedNotes.decisions,save.decisions)
  ws.command('jordan',{...save,id:randomUUID(),revision:1,decisions:'Vary the seed'})
  calls[0].resolve({reply:'First answer [1]'})
  await tick()
  assert.equal(current(ws).brief.stale,true)
  assert.equal(current(ws).newResults,0)
  ws.command('alex',question(project,'What did we decide?'))
  assert.equal(parsed(calls[1]).project.sharedNotes.decisions,'Vary the seed')
  assert.doesNotMatch(calls[1].prompt,/First answer|Hold the seed/)
  calls[1].resolve({reply:'Notes changed.'})
  await tick()
  ws.command('alex',cmd('brief',{project}))
  calls[2].resolve({reply:'Updated answer [1]'})
  await tick()
  const next=open()
  assert.equal(current(next).memory.revision,2)
  assert.equal(current(next,'alex').brief.stale,false)
  assert.equal(next.command('maya',cmd('brief',{project})).replay,true)
  assert.equal(calls.length,3)
  assert.equal(current(next).activity.length,1)
  const other=next.command('alex',cmd('project',{body:'Unrelated'})).id
  assert.equal(current(next,'alex',other).memory.decisions,'')
})

test('the index is append-only across imports, rollback, forks, failed work and restarts',async t=>{
  const {ws,work,calls,open}=fixture(t)
  const project='cycle'
  const turns=Array.from({length:12},(_,i)=>({body:'Condition '+i,reply:'Outcome '+i}))
  const imported=ws.command('alex',cmd('import',{project,body:'Conditions',source:'Codex',turns})).id
  const snapshot=w=>w.all('SELECT seq,point,ordinal,number FROM memory_turns ORDER BY seq')
  const original=snapshot(ws)
  assert.equal(original.length,12)
  const {memory}=current(ws)
  assert.equal(memory.threads[0].goal,'Condition 0')
  assert.equal(memory.threads[0].source,'Codex')
  assert.deepEqual(memory.threads[0].recent.map(r=>r.number),[11,10,9])
  const fork=ws.command('maya',cmd('fork',{room:imported,point:original[7].point})).id
  assert.equal(current(ws).completed,12)
  assert.throws(()=>ws.transaction(()=>{
    ws.run("INSERT INTO messages VALUES('rollback',?,'maya','ask','x','[]',100,'done','invalid')",fork)
    throw new Error('Fail transaction')
  }),/Fail transaction/)
  ws.command('alex',ask(fork,'One more'))
  assert.deepEqual(snapshot(ws),original)
  work[0].resolve({reply:'Additional result'})
  await tick()
  assert.equal(current(ws).completed,13)
  const entry=current(ws).memory.threads[0]
  assert.equal(entry.count,1)
  assert.equal(entry.number,9)
  assert.equal(entry.room,fork)
  ws.command('jordan',ask(fork,'Unfinished'))
  work[1].reject(new Error('Unavailable'))
  await tick()
  assert.equal(calls.length,0)
  const after=snapshot(ws)
  assert.deepEqual(after.slice(0,12),original)
  assert.equal(after.length,13)
  assert.deepEqual(snapshot(open()),after)
})

test('a late match is found through the index and native reads can only page selected original exchanges',async t=>{
  const {ws,work,calls}=fixture(t)
  const project='cycle'
  const hidden='Not in the public record'
  const other=ws.command('alex',cmd('project',{body:'Other'})).id
  const turns=Array.from({length:40},(_,i)=>({body:'Plot series '+i,reply:'Ordinary result '+i}))
  turns[2].reply='a '.repeat(2500)+'auroral-spectrum evidence '+'b '.repeat(5000)
  ws.command('alex',cmd('import',{project,body:'Series',source:'Text',turns}))
  ws.command('maya',cmd('import',{project:other,body:'Unrelated',source:'Text',
    turns:[{body:'auroral-spectrum',reply:hidden}]}))
  ws.command('jordan',cmd('post',{room:project,body:hidden}))
  const all=ws.all.bind(ws)
  ws.transcript=()=>assert.fail('Retrieval should not walk thread transcripts')
  ws.all=(sql,...args)=>{
    const rows=all(sql,...args)
    if(rows.some(r=>r.reply))assert.ok(rows.length<=100)
    return rows
  }
  ws.command('maya',question(project,'Find the auroral spectrum.'))
  const {readExchange,prompt}=calls[0]
  const data=parsed(calls[0])
  assert.equal(data.project.completed,40)
  assert.equal(data.evidence[0].exchange,3)
  assert.equal(data.evidence[0].importer,'Alex Rivera')
  assert.match(data.evidence[0].reply,/auroral-spectrum/)
  assert.ok(!prompt.includes(hidden))
  assert.throws(()=>readExchange({index:0}))
  assert.throws(()=>readExchange({index:1,offset:-1}))
  assert.throws(()=>readExchange({index:1,offset:999999}))
  assert.throws(()=>readExchange({index:data.evidence.length+1}))
  const first=readExchange({index:1})
  assert.equal(first.text.length,3000)
  assert.match(readExchange({index:1,offset:first.nextOffset}).text,/auroral-spectrum evidence/)
  assert.equal(work.length,0)
  calls[0].resolve({reply:'Evidence [1]'})
  await tick()
  ws.command('maya',question(project,'Explain [1].'))
  assert.equal(parsed(calls[1]).evidence[0].exchange,3)
  calls[1].resolve({reply:'Still here [1]'})
  await tick()
})

test('a small update to a cited brief reuses just the cited sources and new results with rebound numbers',async t=>{
  const {ws,calls}=fixture(t)
  const project='cycle'
  const share=(body,turns)=>ws.command('alex',cmd('import',{project,body,source:'Text',turns}))
  share('Baseline',Array.from({length:50},(_,i)=>({body:'Condition '+i,reply:'Observation '+i})))
  ws.command('alex',cmd('brief',{project}))
  const first=parsed(calls[0]).evidence[0]
  calls[0].resolve({reply:'Baseline [1]'})
  await tick()
  share('Correction',[{body:'Retry',reply:'Corrected calculation'}])
  ws.command('maya',cmd('brief',{project}))
  const updated=parsed(calls[1])
  assert.equal(updated.project.completed,51)
  assert.equal(updated.project.previousBrief,'Baseline [2]')
  assert.equal(updated.evidence.length,2)
  assert.equal(updated.evidence[1].reply,first.reply)
  assert.equal(updated.evidence[0].reply,'Corrected calculation')
  assert.equal(updated.evidence[0].sinceBrief,true)
  calls[1].resolve({reply:'Revised [1] compared with [2]'})
  await tick()
  assert.equal(current(ws).brief.stale,false)
})
