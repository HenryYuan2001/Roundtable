'use strict'
const {randomUUID,createHash}=require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { setTimeout: delay } = require('node:timers/promises')
const { mkdtempSync,rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join,resolve } = require('node:path')
const UsageLedger = require('./usage-ledger')
const ProjectMeter = require('./cost-meter')
const { demoReply } = require('./demo-provider')
const { summaryPrompt, demoSummary } = require('./study-summary')
const { ProjectFiles } = require('./project-files')
const { Projects, channel } = require('./projects')

const members = Object.freeze({maya:'Maya Chen',alex:'Alex Rivera',jordan:'Jordan Lee'})
const rates = Object.freeze({input:2, cached:0.25, output:8})
const demo = {
  model:'demo-only', rates,
  async reply({question, quotes, history, onUsage, onProgress, signal}) {
    onProgress?.({progress:'Checking the cycle locally…'})
    onUsage({inputTokens:1600,cachedInputTokens:800,outputTokens:300})
    const answer = demoReply({question,quotes,history})
    // Exercise the shared preview without contacting a model.
    const words = answer.reply.split(' ')
    for(let part=1;part<=3;part++){
      await delay(200, null, {signal})
      if(part<3)onProgress?.({progress:'Writing',preview:words.slice(0,Math.ceil(words.length*part/3)).join(' ')})
    }
    onUsage({inputTokens:2400,cachedInputTokens:1200,outputTokens:800})
    return answer
  }
}
class RequestError extends Error {
  constructor(status, message) { super(message); this.status=status }
}
const refuse = (message, status=400) => { throw new RequestError(status,message) }

// A checkpoint is meaningful only at a completed native turn. Forks can
// inherit native counters that have never been billed to the new room.
function checkpoint(base,sessionId,previous){
  const {turnId,inputTokens,cachedInputTokens,outputTokens,family}=base
  const id=value=>typeof value==='string'&&/^[a-zA-Z0-9_.:-]{1,256}$/.test(value)
  if(!id(turnId)||!id(sessionId)||
    (family!==undefined&&(typeof family!=='string'||!/^[a-f0-9]{64}$/.test(family)))){
    throw new Error('Invalid native checkpoint')
  }
  const counts=ProjectMeter.counts(base)
  if(previous&&(previous.family!==family||ProjectMeter.counts(previous).some((n,i)=>counts[i]<n))){
    throw new Error('Native checkpoint regressed')
  }
  return {turnId,inputTokens,cachedInputTokens,outputTokens,...(family?{family}:{})}
}

// Resolve each question independently, including in an existing native session.
// Capture the server's price card now so every usage update for this request
// uses the same model and prices, even if the catalog changes mid-turn.
function selection(provider,cmd,explicit){
  if(provider.catalog==null){
    if(explicit)refuse('Model selection is unavailable for this workspace.')
    return {model:provider.model,rates:provider.rates}
  }
  const model=explicit?cmd.model:provider.model
  const entries=Array.isArray(provider.catalog)?provider.catalog.filter(e=>e?.model===model):[]
  if(entries.length!==1)refuse('Choose an available lab model.')
  const entry=entries[0]
  const reasoningEffort=explicit?cmd.reasoningEffort:provider.reasoningEffort??entry.defaultEffort
  if(typeof reasoningEffort!=='string'||!reasoningEffort.trim()||
      !Array.isArray(entry.efforts)||!entry.efforts.includes(reasoningEffort)){
    refuse('Choose an available reasoning effort for this model.')
  }
  const {input,cached,output}=entry.rates??{}
  for(const rate of [input,cached,output]){
    const units=Number.isFinite(rate)?Math.round(rate*1e6):NaN
    if(!Number.isSafeInteger(units)||units<0||units/1e6!==rate)refuse('The selected model has no valid lab price card.',503)
  }
  return {model,reasoningEffort,rates:{input,cached,output}}
}

// Accept only the visible text that the member explicitly chose. A raw chat
// export, tool log, foreign author or claimed model session cannot be stored.
function importRequest(cmd){
  const {body,source,turns}=cmd
  if(Object.keys(cmd).some(k=>!['id','kind','body','source','turns','project'].includes(k)))refuse('Unexpected import field.')
  if(!['Codex','ChatGPT','Roundtable','Team Codex','Text'].includes(source))refuse('Choose a supported source.')
  if(typeof body!=='string'||!body.trim()||!body.isWellFormed()||Array.from(body).length>88||/[\x00-\x1f\x7f]/.test(body)){
    refuse('Enter a single-line title of up to 88 characters.')
  }
  if(!Array.isArray(turns)||!turns.length||turns.length>100)refuse('Select 1 to 100 completed turns.')
  let length=0
  const valid=value=>typeof value==='string'&&value.trim()&&value.isWellFormed()&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)
  for(const turn of turns){
    if(!turn||typeof turn!=='object'||Array.isArray(turn)||Object.keys(turn).some(k=>k!=='body'&&k!=='reply')||
       !valid(turn.body)||!valid(turn.reply))refuse('Each turn must contain only a question and a reply.')
    length+=turn.body.length+turn.reply.length
    if(length>100000)refuse('Select up to 100,000 characters of conversation.',413)
  }
  // Store only a stable receipt for retries, not a second copy of the text.
  const data=JSON.stringify([body,source,turns.map(t=>[t.body,t.reply]),...(cmd.project===undefined?[]:[cmd.project])])
  return 'import:'+createHash('sha256').update(data).digest('hex')
}

// One trusted process owns this pilot database. Neither credentials nor drafts
// are stored here. The server never sends the discussion log to the provider.
class Workspace {
  #projects
  unavailableCoordinators=new Set()
  constructor(filename, changed, provider=demo, limitUsd=null, realm='local',roster=members,fileSecrets=[]) {
    if(limitUsd!==null&&(!Number.isFinite(limitUsd)||limitUsd<=0))throw new Error('Invalid project limit')
    if(provider.requiresBudget&&limitUsd===null)throw new Error('A project limit is required')
    const {maxConcurrent=1,reserveUsd}=provider
    if(!Number.isInteger(maxConcurrent)||maxConcurrent<1||maxConcurrent>16||
       (maxConcurrent>1&&(limitUsd===null||!Number.isFinite(reserveUsd)||reserveUsd<=0||reserveUsd>limitUsd))){
      throw new Error('Parallel runs require a valid project limit, concurrency and per-run reservation')
    }
    this.maxParallel=limitUsd===null?null:maxConcurrent
    this.reserveUsd=maxConcurrent>1?reserveUsd:0
    this.members={...roster}
    this.withExamples=realm==='local'&&!provider.requiresBudget&&roster===members
    this.limitUsd=limitUsd
    this.provider=provider
    if(provider.research===true||provider.reply===demo.reply)this.#projects={filename,secrets:fileSecrets}
    this.changed=changed
    this.running=new Map()
    this.db=new DatabaseSync(filename)
    const schema=this.all("SELECT name FROM sqlite_master WHERE type='table'").map(t=>t.name)
    if(schema.length&&schema.includes('google_slots')!==(realm==='google')){
      this.db.close()
      throw new Error('Google sign-in and offline modes require separate databases')
    }
    if(realm==='google')this.db.exec('CREATE TABLE IF NOT EXISTS google_slots(actor TEXT PRIMARY KEY, subject TEXT UNIQUE, revoked INTEGER DEFAULT 0)')
    this.db.exec(`
      PRAGMA locking_mode=EXCLUSIVE;
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, session TEXT, author TEXT, parent TEXT, point TEXT, created INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY, room TEXT NOT NULL REFERENCES threads(id), actor TEXT NOT NULL,
        kind TEXT NOT NULL, body TEXT NOT NULL, refs TEXT NOT NULL, stamp INTEGER NOT NULL,
        status TEXT NOT NULL, reply TEXT
      );
      CREATE TABLE IF NOT EXISTS inherited (
        thread TEXT REFERENCES threads(id), pos INTEGER NOT NULL, message TEXT REFERENCES messages(id), PRIMARY KEY(thread,pos)
      );
      CREATE TABLE IF NOT EXISTS imported (
        message TEXT PRIMARY KEY REFERENCES messages(id), source TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS model_choices (
        message TEXT PRIMARY KEY REFERENCES messages(id), model TEXT NOT NULL, effort TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS native_turns (
        message TEXT PRIMARY KEY REFERENCES messages(id), sessionId TEXT NOT NULL, turnId TEXT NOT NULL,
        inputTokens INTEGER NOT NULL, cachedInputTokens INTEGER NOT NULL, outputTokens INTEGER NOT NULL,
        family TEXT, UNIQUE(sessionId,turnId)
      );
      CREATE TABLE IF NOT EXISTS directory (actor TEXT PRIMARY KEY,name TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS room_messages ON messages(room,kind);
      CREATE TABLE IF NOT EXISTS study_summaries (
        room TEXT PRIMARY KEY REFERENCES threads(id), message TEXT NOT NULL REFERENCES messages(id),
        text TEXT NOT NULL, exchanges INTEGER NOT NULL, partial INTEGER NOT NULL,
        model TEXT NOT NULL, saved INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS files (
        id TEXT PRIMARY KEY REFERENCES messages(id), name TEXT NOT NULL, content TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS project_heads (
        room TEXT PRIMARY KEY REFERENCES threads(id), snapshot TEXT, revision INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS project_turns (
        message TEXT PRIMARY KEY REFERENCES messages(id), snapshot TEXT
      );
      CREATE TABLE IF NOT EXISTS usage (event TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS receipts (
        id TEXT PRIMARY KEY, actor TEXT NOT NULL, request TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS policy (id INTEGER PRIMARY KEY, paused INTEGER NOT NULL);
      INSERT OR IGNORE INTO policy VALUES(1,0);
    `)
    if(!this.all('PRAGMA table_info(threads)').some(c=>c.name==='author')){
      this.db.close()
      throw new Error('Older pilot database detected. Use a fresh lab database.')
    }
    this.transaction(()=>{
      for(const [id,name] of Object.entries(roster))this.run('INSERT OR REPLACE INTO directory VALUES(?,?)',id,name)
      this.names=Object.fromEntries(this.all('SELECT actor,name FROM directory').map(r=>[r.actor,r.name]))
      if(realm==='local'&&roster===members)this.members={...this.names}
      if(provider.requiresBudget&&this.get("SELECT id FROM messages WHERE status='running' LIMIT 1")){
        this.run('UPDATE policy SET paused=1 WHERE id=1')
      }
      this.run("UPDATE messages SET status='interrupted' WHERE status='running'")
    })
    const events = this.all('SELECT event FROM usage ORDER BY rowid').map(row=>JSON.parse(row.event))
    this.ledger=new UsageLedger(events,{searchUsd:provider.searchUsd??0.01})
    this.baselines=new Map(events.map(e=>[e.threadId,e.total]))
    if(!this.get('SELECT id FROM threads LIMIT 1')) this.seed()
    this.projects=new Projects(this,refuse)
  }
  get(sql,...args){return this.db.prepare(sql).get(...args)}
  all(sql,...args){return this.db.prepare(sql).all(...args)}
  run(sql,...args){return this.db.prepare(sql).run(...args)}
  transaction(fn){
    this.db.exec('BEGIN IMMEDIATE')
    try {const result=fn();this.db.exec('COMMIT');return result}
    catch(error){this.db.exec('ROLLBACK');throw error}
  }
  seed(){
    this.transaction(()=>{
      const ids=Object.keys(this.members)
      const sample=this.withExamples
      const a=sample?ids[0]:null
      this.addThread('cycle',sample?'Shortest paths on a cycle':'Lab notebook',a)
      if(!sample)return
      const b=ids[1]||a
      const c=ids[2]||a
      const add=(id,actor,kind,body,minutes,room='cycle')=>{
        const answer=kind==='ask'?demoReply({question:body,quotes:[],history:[]}):null
        this.run('INSERT INTO messages VALUES(?,?,?,?,?,?,?,?,?)',id,room,actor,kind,body,'[]',
          Date.now()-minutes*60000,'done',answer?.reply??null)
        if(answer?.file)this.run('INSERT INTO files VALUES(?,?,?)',id,answer.file.name,answer.file.content)
      }
      add('sample',a,'ask','On a 12-node cycle, which single edge minimizes the mean shortest path?',6)
      add('proposal',b,'post','Try 10 nodes. Is the longest shortcut still optimal?',3)
      add('comment',c,'post','Let’s keep the same metric so we can compare both cases.',2)
      this.addThread('odd','Odd vs. even cycles',b)
      add('odd-sample',b,'ask','Which shortcut is optimal in a 15-node cycle?',65,'odd')
      this.addThread('diameter','Diameter and mean distance',c)
      add('diameter-sample',c,'ask','How does an extra edge change the mean distance in an 8-node cycle?',105,'diameter')
    })
  }
  addThread(id,title,author,parent=null,point=null,project,projectTitle=title){
    this.run('INSERT INTO threads(id,title,author,parent,point,created) VALUES(?,?,?,?,?,?)',
      id,title,author,parent,point,Date.now())
    // The initial seed is mapped together with any old threads on startup.
    this.projects?.attach(id,projectTitle,author,parent?this.projects.projectOf(parent):project)
  }
  addDemoMember(name){
    if(typeof name!=='string'||!name.trim()||name.length>48||/[\x00-\x1f]/.test(name))refuse('Enter a name of up to 48 characters.')
    name=name.trim()
    if(Object.values(this.members).some(v=>v.toLowerCase()===name.toLowerCase()))refuse('That name is already in the lab. Choose it from the member list.',409)
    const id='m-'+randomUUID()
    this.run('INSERT INTO directory VALUES(?,?)',id,name)
    this.members[id]=name
    this.names[id]=name
    this.changed()
    return id
  }
  policy(){
    const paused=!!this.get('SELECT paused FROM policy WHERE id=1').paused
    const result={paused,reached:false,limitUsd:this.limitUsd}
    if(this.limitUsd===null)return result
    const spent=this.ledger.summary().group
    result.reached=spent>=this.limitUsd
    result.maxParallel=this.maxParallel
    if(this.reserveUsd){
      // Include the candidate turn. Already recorded spend consumes that
      // turn's reservation. An in-flight run may still exceed its estimate.
      let projected=spent+this.reserveUsd
      for(const run of this.running.values())projected+=Math.max(0,this.reserveUsd-run.spent)
      result.reserveBlocked=projected>this.limitUsd*(1+Number.EPSILON*16)
    }
    return result
  }
  pause(value){
    this.run('UPDATE policy SET paused=? WHERE id=1',Number(value))
    this.changed()
  }
  // Never join these private IDs into the transcript or browser state. The
  // original message identifies the correct source even for a nested fork.
  nativeTurn(message){
    const row=this.get(`SELECT m.room AS threadId,n.* FROM native_turns n
      JOIN messages m ON m.id=n.message JOIN threads t ON t.id=m.room AND t.session=n.sessionId
      WHERE n.message=? AND m.kind='ask' AND m.status='done'`,message)
    if(!row)return null
    if(row.family===null)delete row.family
    const {threadId,sessionId}=row
    return {threadId,sessionId,...checkpoint(row,sessionId)}
  }
  nativeBase(room){
    const previous=this.get("SELECT id FROM messages WHERE room=? AND kind='ask' AND status='done' ORDER BY rowid DESC LIMIT 1",room)
    const turn=previous&&this.nativeTurn(previous.id)
    if(!turn)return null
    const {threadId,sessionId,...base}=turn
    return base
  }
  // A branch points to immutable completed turns in display order. No files,
  // charges, private drafts or discussion rows are cloned.
  transcript(id){
    const inherited=this.all(`SELECT m.*,f.name AS file,x.source,c.model,c.effort AS reasoningEffort,1 AS inherited FROM inherited i
      JOIN messages m ON m.id=i.message LEFT JOIN files f ON f.id=m.id
      LEFT JOIN imported x ON x.message=m.id LEFT JOIN model_choices c ON c.message=m.id
      WHERE i.thread=? ORDER BY i.pos`,id)
    const turns=inherited.concat(this.all(`SELECT m.*,f.name AS file,x.source,c.model,c.effort AS reasoningEffort,0 AS inherited FROM messages m
      LEFT JOIN files f ON f.id=m.id LEFT JOIN imported x ON x.message=m.id
      LEFT JOIN model_choices c ON c.message=m.id
      WHERE m.room=? AND m.kind='ask' ORDER BY m.rowid`,id))
    for(const turn of turns){
      if(turn.source==='Team Codex')turn.source='Roundtable'
      if(turn.model==null){delete turn.model;delete turn.reasoningEffort}
    }
    return turns
  }
  context(rows){
    return rows.filter(m=>m.status==='done').map(m=>({author:this.names[m.actor]||'Former member',
      body:m.body,quotes:JSON.parse(m.refs),reply:m.reply,...(m.source?{source:m.source}:{})}))
  }
  // A summary request is a metered run, never a conversation turn. Keep
  // the last successful handoff readable while its replacement is pending.
  summaryState(room,count){
    const latest=this.get("SELECT id,actor,status FROM messages WHERE room=? AND kind='summary' ORDER BY rowid DESC LIMIT 1",room)
    if(!latest)return
    const saved=this.get(`SELECT s.text,s.exchanges AS count,s.saved AS stamp,s.partial,s.model,m.actor AS "by"
      FROM study_summaries s JOIN messages m ON s.message=m.id WHERE s.room=?`,room)
    if(saved)saved.partial=!!saved.partial
    const cost=this.provider.requiresBudget
      ?{attemptUsd:this.ledger.summary({threadId:room,turnId:latest.id}).turn}:{}
    if(latest.status==='running')return {...saved,...cost,...latest}
    const status=latest.status==='done'?(saved?.count===count?'ready':'stale'):latest.status
    return {...saved,...cost,status}
  }
  state(actor,selected){
    const rooms=this.all(`SELECT t.id,t.title,t.author,t.parent,t.point,t.created,p.project,
      GROUP_CONCAT(DISTINCT CASE WHEN m.kind='ask' THEN m.actor END) AS askers,
      COALESCE(h.revision,0) AS revisionFiles,
      COALESCE(MAX(m.stamp),t.created) AS updated,COUNT(m.id) AS activity,MAX(x.source) AS source
      FROM threads t JOIN project_rooms p ON t.id=p.room
      LEFT JOIN messages m ON t.id=m.room AND m.kind IN ('ask','post') LEFT JOIN imported x ON x.message=m.id
      LEFT JOIN project_heads h ON h.room=t.id
      GROUP BY t.id ORDER BY updated DESC,t.rowid DESC`)
    const current=rooms.some(r=>r.id===selected)?selected:(rooms.find(r=>r.id==='cycle')||rooms[0]).id
    const populate=msg=>{
      msg.quotes=JSON.parse(msg.refs)
      delete msg.refs
      return msg
    }
    for(const r of rooms){
      r.contributors=[...new Set([r.author,...(r.askers?.split(',')||[])].filter(Boolean))]
      delete r.askers
      if(r.source==='Team Codex')r.source='Roundtable'
      const run=this.running.get(r.id)
      r.busy=!!run
      if(this.#projects)r.environment=this.provider.research===true?(run&&!run.summary?'active':'sleeping'):'demo'
      else delete r.revisionFiles
      if(selected!==undefined&&r.id!==current)continue
      r.turns=this.transcript(r.id).map(populate)
      const summary=this.summaryState(r.id,r.turns.filter(t=>t.status==='done').length)
      if(summary)r.summary=summary
      r.posts=this.all("SELECT * FROM messages WHERE room=? AND kind='post' ORDER BY rowid",r.id).map(populate)
      const last=r.turns.at(-1)
      if(run&&!run.control.signal.aborted&&last?.id===run.id&&last.status==='running'){
        if(run.preview)last.preview=run.preview
        if(run.progress)last.progress=run.progress
      }
      r.costs=this.ledger.summary({actor,threadId:r.id,turnId:last?.inherited?undefined:last?.id})
    }
    const projects=this.all('SELECT id,title,author FROM research_projects ORDER BY rowid DESC')
    const coordinator=this.projects.state(rooms.find(r=>r.id===current).project,actor)
    return {rooms,current,actor,projects,coordinator,members:this.members,names:this.names,mode:this.provider.model,policy:this.policy()}
  }
  file(id){return this.get('SELECT name,content FROM files WHERE id=?',id)}
  // Store objects separately from the native session and only publish a
  // reference to immutable bytes once the matching transaction succeeds.
  get projectFiles(){
    const p=this.#projects
    if(!p)return null
    if(!p.store){
      const root=p.filename===':memory:'?(p.temp??=mkdtempSync(join(tmpdir(),'team-projects-'))):resolve(p.filename+'.projects')
      p.store=new ProjectFiles(root,{secrets:p.secrets})
    }
    return p.store
  }
  projectView(actor,room){
    if(!Object.hasOwn(this.members,actor))refuse('Unknown member.',403)
    if(!this.#projects)refuse('Project files are unavailable in this workspace.',404)
    if(!this.get('SELECT id FROM threads WHERE id=?',room))refuse('Research thread not found.',404)
    return {files:this.projectFiles,snapshot:this.projectHead(room)}
  }
  projectHead(room){
    return this.get('SELECT snapshot FROM project_heads WHERE room=?',room)?.snapshot??null
  }
  setProjectHead(room,snapshot){
    this.run(`INSERT INTO project_heads VALUES(?,?,1) ON CONFLICT(room) DO UPDATE
      SET snapshot=excluded.snapshot, revision=revision+1`,room,snapshot)
  }
  uploadFile(actor,room,name,data){
    const {files,snapshot}=this.projectView(actor,room)
    if(this.running.has(room))refuse('Wait for the current reply to finish before uploading files.',409)
    this.setProjectHead(room,files.upload(snapshot,name,data))
    this.changed()
  }
  checkReceipt(actor,id,request){
    const prior=this.get('SELECT actor,request FROM receipts WHERE id=?',id)
    if(prior&&(prior.actor!==actor||prior.request!==request))refuse('Request ID conflict.',409)
    return !!prior
  }
  importThread(actor,cmd){
    const request=importRequest(cmd)
    const {id,body,source,turns}=cmd
    if(this.checkReceipt(actor,id,request))return {id,replay:true}
    this.transaction(()=>{
      this.run('INSERT INTO receipts VALUES(?,?,?)',id,actor,request)
      this.addThread(id,body.trim(),actor,null,null,cmd.project)
      const stamp=Date.now()
      for(const turn of turns){
        const message=randomUUID()
        this.run('INSERT INTO messages VALUES(?,?,?,?,?,?,?,?,?)',message,id,actor,'ask',
          turn.body,'[]',stamp,'done',turn.reply)
        this.run('INSERT INTO imported VALUES(?,?)',message,source)
      }
      // Check the actual serialized reference before publishing any part of
      // the selection. The first follow-up must be able to use all of it.
      if(this.provider.validateForkHistory){
        const context=this.context(this.transcript(id))
        try{this.provider.validateForkHistory(context)}
        catch{refuse('This selection exceeds the model context limit. Choose fewer turns.',413)}
      }
    })
    this.changed()
    return {id,replay:false}
  }
  checkRun(key){
    if(this.updating)refuse('Codex is switching versions. Your draft is saved in this tab. Try again in a moment.',409)
    const {paused,reached,reserveBlocked,maxParallel}=this.policy()
    if(paused||reached)refuse('New requests are paused. Lab discussion is still available.',409)
    if(this.running.has(key))refuse('A reply is in progress. Your draft is saved in this tab.',409)
    if(maxParallel&&this.running.size>=maxParallel)refuse('Wait for an active lab run to finish. Your draft is saved in this tab.',409)
    if(reserveBlocked)refuse('The remaining lab budget cannot cover another reservation. Discussion is still available.',409)
  }
  forkPrefix(room,point){
    const rows=this.transcript(room).filter(m=>m.status==='done')
    const end=rows.findIndex(m=>m.id===point)
    if(end<0)refuse('Select a completed turn in this thread.')
    const prefix=rows.slice(0,end+1)
    const source=this.nativeTurn(point)
    if(this.provider.validateForkHistory&&!(source&&this.provider.canFork?.(source))){
      try{this.provider.validateForkHistory(this.context(prefix))}
      catch{refuse('That fork is too long for the connected provider. Choose an earlier turn.',413)}
    }
    return prefix
  }
  inherit(id,point,prefix){
    prefix.forEach((msg,i)=>this.run('INSERT INTO inherited VALUES(?,?,?)',id,i,msg.id))
    if(this.#projects){
      const turn=this.get('SELECT snapshot FROM project_turns WHERE message=?',point)
      if(turn?.snapshot)this.setProjectHead(id,turn.snapshot)
    }
  }
  projectCommand(actor,cmd){
    const {kind,id,project,room,point,body='',title=''}=cmd
    const fields={
      memory:['project','revision','overview','decisions','questions'],
      project:['body'], brief:['project'], projectAsk:['project','body','room'],
      delegate:['project','body','title','room','point']
    }[kind]
    if(Object.keys(cmd).some(k=>k!=='id'&&k!=='kind'&&!fields.includes(k)))refuse('Unexpected project field.')
    const brief=kind==='brief', delegate=kind==='delegate'
    const validTitle=t=>typeof t==='string'&&t.isWellFormed()&&Array.from(t).length<=88&&!/[\x00-\x1f\x7f]/.test(t)
    if(!validTitle(title)||typeof body!=='string'||!body.isWellFormed()||(!brief&&kind!=='memory'&&!body.trim())||
        /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(body)||body.length>(delegate?20000:4000)||
        (kind==='project'&&!validTitle(body)))refuse('Enter a valid project name or question.')
    if(delegate&&((room===undefined)!==(point===undefined)||point!==undefined&&typeof point!=='string')){
      refuse('Select a source thread and a completed exchange together.')
    }
    // Do not duplicate questions in receipts. A retry has exactly
    // the same effect even after another researcher has updated the project.
    const request=kind+':'+createHash('sha256').update(JSON.stringify(fields.map(k=>cmd[k]))).digest('hex')
    if(this.checkReceipt(actor,id,request))return {id,replay:true}
    const receipt=()=>this.run('INSERT INTO receipts VALUES(?,?,?)',id,actor,request)
    if(kind==='memory'){
      this.projects.saveNotes(cmd,receipt)
      return {id,replay:false}
    }
    if(kind==='project'){
      this.transaction(()=>{
        receipt()
        this.addThread(id,'New research',actor,null,null,undefined,body.trim())
      })
      this.changed()
      return {id,replay:false}
    }
    const group=this.projects.requireProject(project,room)
    const cached=brief&&this.projects.latestBrief(project)
    if(cached&&cached.completed===this.projects.count(project)&&cached.revision===this.projects.notes(project).revision&&
       cached.discussions===this.projects.discussions(project)){
      receipt()
      return {id,replay:true}
    }
    const key=delegate?id:channel(project)
    const saved=delegate?null:this.projects.native(project)
    if(!delegate&&(!saved||this.projects.blocked(project))){
      if(!saved){this.unavailableCoordinators.add(project);this.changed()}
      refuse('Coordinator offline. Ask the lab operator to check permissions and saved session state.',503)
    }
    this.checkRun(key)
    const choice=selection(this.provider,cmd,false)
    const question=body.trim()
    const control=new AbortController()
    let thread,coordinator
    if(delegate){
      // An explicit dispatch is the only path from the coordinator into
      // execution. Atomically publish the new thread and reviewed task.
      const prefix=room===undefined?null:this.forkPrefix(room,point)
      const label=title.trim()||Array.from(question.replace(/\s+/g,' ')).slice(0,64).join('')
      this.transaction(()=>{
        receipt()
        this.addThread(id,label,actor,room,point,project)
        if(prefix)this.inherit(id,point,prefix)
        thread=this.get('SELECT * FROM threads WHERE id=?',id)
        this.run("INSERT INTO messages VALUES(?,?,?,'ask',?,'[]',?,'running',NULL)",id,id,actor,question,Date.now())
        if(choice.reasoningEffort)this.run('INSERT INTO model_choices VALUES(?,?,?)',id,choice.model,choice.reasoningEffort)
      })
    }else{
      if(this.provider.reply!==demo.reply&&typeof this.provider.projectTurn!=='function'&&typeof this.provider.coordinate!=='function')
        refuse('Coordinator unavailable for this model provider.',503)
      if(brief&&!this.projects.count(project)&&!this.projects.discussions(project)){
        const {overview,decisions,questions}=this.projects.notes(project)
        if(!(overview||decisions||questions))refuse('Add project notes, discussion or a research result first.')
      }
      coordinator=this.projects.context(group,actor,question,room,!!(this.provider.persistent&&saved.sessionId))
      coordinator.saved=saved
      const {sources,completed,partial,task}=coordinator
      this.transaction(()=>{
        receipt()
        this.run("INSERT INTO messages VALUES(?,?,?,?,?,'[]',?,'running',NULL)",id,project,actor,kind,question,Date.now())
        this.run('INSERT INTO coordinator_records VALUES(?,?,?,?,?)',id,completed,JSON.stringify(sources),Number(partial),task??null)
        this.run('INSERT INTO coordinator_snapshots VALUES(?,?)',id,coordinator.discussions)
        if(brief)this.run('INSERT INTO brief_revisions VALUES(?,?)',id,coordinator.revision)
      })
      thread={id:key}
    }
    this.running.set(key,{id,actor,control,spent:0,coordinator})
    void this.answer(thread,id,actor,question,[],control.signal,choice,null)
    this.changed()
    return {id,replay:false}
  }
  command(actor,cmd){
    if(!Object.hasOwn(this.members,actor))refuse('Unknown member.',403)
    if(!cmd||typeof cmd!=='object'||Array.isArray(cmd))refuse('Invalid request.')
    const {id,kind,room,body='',refs=[],point}=cmd
    if(typeof id!=='string'||!/^[a-zA-Z0-9-]{12,80}$/.test(id))refuse('Invalid request ID.')
    if(kind==='import')return this.importThread(actor,cmd)
    // An older browser promised privacy for this action. Never reinterpret
    // an old tab or retried pre-upgrade request as a public message.
    if(kind==='coordinate')refuse('This tab uses the retired private coordinator. Reload to open the shared project conversation.',409)
    if(['project','brief','projectAsk','delegate','memory'].includes(kind))return this.projectCommand(actor,cmd)
    if(Object.keys(cmd).some(k=>!(kind==='create'&&k==='project')&&!['id','kind','room','body','refs','point','model','reasoningEffort'].includes(k)))refuse('Unexpected field.')
    const summary=kind==='summary'
    if(summary&&Object.keys(cmd).some(k=>!['id','kind','room'].includes(k)))refuse('Summaries use the shared conversation only.')
    if(!['create','post','ask','fork','summary'].includes(kind)||typeof body!=='string'||body.length>(kind==='ask'?20000:2000))refuse('Invalid message.')
    if((kind==='fork')!==(point!==undefined))refuse('Select a completed turn to fork.')
    if(!Array.isArray(refs)||refs.length>10||refs.some(i=>typeof i!=='string')||new Set(refs).size!==refs.length)refuse('Invalid quotes.')
    if(kind!=='ask'&&refs.length)refuse('Only questions can include quotes.')
    const explicit=Object.hasOwn(cmd,'model')||Object.hasOwn(cmd,'reasoningEffort')
    const fields=[kind,room,body,refs,point]
    if(kind==='create'&&cmd.project!==undefined)fields.push(cmd.project)
    if(explicit){
      if(kind!=='ask'||!Object.hasOwn(cmd,'model')||!Object.hasOwn(cmd,'reasoningEffort')||
          typeof cmd.model!=='string'||!cmd.model.trim()||typeof cmd.reasoningEffort!=='string'||!cmd.reasoningEffort.trim()){
        refuse('Only questions may specify a model and reasoning effort together.')
      }
      fields.push(cmd.model,cmd.reasoningEffort)
    }
    // Omitted selections preserve existing receipts and remain replayable
    // after the lab changes its default model or retires a price card.
    const request=JSON.stringify(fields)
    if(this.checkReceipt(actor,id,request))return {id,replay:true}
    const choice=kind==='ask'||summary?selection(this.provider,cmd,explicit):null
    const text=body.trim()
    let thread,quotes,prefix,nativeBase=null
    if(kind!=='create'){
      thread=typeof room==='string'&&this.get('SELECT * FROM threads WHERE id=?',room)
      if(!thread)refuse('Research thread not found.',404)
      if(kind==='fork'){
        prefix=this.forkPrefix(room,point)
      }else if(summary){
        // Completed exchanges are immutable and append-only, including a
        // branch's inherited prefix. A second reader never pays for a cache hit.
        const {count}=this.get(`SELECT (SELECT COUNT(*) FROM inherited WHERE thread=?) +
          (SELECT COUNT(*) FROM messages WHERE room=? AND kind='ask' AND status='done') AS count`,room,room)
        if(!count)refuse('Complete a question and answer before generating a summary.')
        if(this.summaryState(room,count)?.status==='ready'){
          this.run('INSERT INTO receipts VALUES(?,?,?)',id,actor,request)
          return {id,replay:true}
        }
        if(this.provider.reply!==demo.reply&&typeof this.provider.summarize!=='function')refuse('This model provider cannot generate summaries.',503)
      }else if(!text&&!refs.length)refuse('Enter a message first.')
      if(kind==='ask'||summary){
        this.checkRun(room)
        if(!summary&&thread.session)nativeBase=this.nativeBase(room)
        if(!summary&&thread.session&&this.provider.canContinue&&!this.provider.canContinue(room,thread.session,nativeBase)){
          refuse('The native thread is unavailable. Fork a completed turn to continue.',409)
        }
      }
      quotes=refs.map(ref=>{
        const post=this.get("SELECT id,actor,body FROM messages WHERE room=? AND id=? AND kind='post'",room,ref)
        if(!post)refuse('Only messages from this discussion can be quoted.')
        return {...post,author:this.names[post.actor]}
      })
    }
    this.transaction(()=>{
      this.run('INSERT INTO receipts VALUES(?,?,?)',id,actor,request)
      if(kind==='create'||kind==='fork'){
        const title=text||(prefix?'Fork of '+thread.title:'New research')
        this.addThread(id,Array.from(title).slice(0,88).join(''),actor,prefix?room:null,point??null,cmd.project)
        if(prefix)this.inherit(id,point,prefix)
        return
      }
      this.run('INSERT INTO messages VALUES(?,?,?,?,?,?,?,?,NULL)',id,room,actor,kind,
        text,JSON.stringify(quotes),Date.now(),kind==='post'?'done':'running')
      if(choice?.reasoningEffort)this.run('INSERT INTO model_choices VALUES(?,?,?)',id,choice.model,choice.reasoningEffort)
      if(kind==='ask'&&thread.title==='New research'&&
         !this.get('SELECT 1 FROM messages m JOIN imported x ON x.message=m.id WHERE m.room=? LIMIT 1',room)){
        const title=Array.from(text||quotes[0].body).slice(0,64).join('')
        this.run('UPDATE threads SET title=? WHERE id=?',title,room)
      }
    })
    if(kind==='ask'||summary){
      const control=new AbortController()
      this.running.set(room,{id,actor,control,spent:0,summary})
      void this.answer(thread,id,actor,text,quotes,control.signal,choice,nativeBase)
    }
    this.changed()
    return {id,replay:false}
  }
  stop(actor,id){
    const run=[...this.running.values()].find(r=>r.id===id)
    if(!run)refuse('This run has already finished.',409)
    if(run.actor!==actor)refuse('Only the member who submitted this request can stop it.',403)
    clearTimeout(run.timer)
    run.control.abort()
    this.changed()
  }
  async summarize(rows,onUsage,signal,model){
    const completed=rows.filter(m=>m.status==='done')
    const turns=this.context(completed).map((t,i)=>({...t,
      file:completed[i].file,inherited:!!completed[i].inherited}))
    let text,partial
    if(this.provider.reply===demo.reply){
      const result=demoSummary(turns)
      text=result.reply
      partial=result.partial
    }else{
      const input=summaryPrompt(turns)
      partial=input.partial
      const answer=await this.provider.summarize({prompt:input.prompt,onUsage,signal})
      text=answer?.reply
    }
    signal.throwIfAborted()
    if(typeof text!=='string'||!text.trim()||text.length>32000)throw new Error('Invalid study summary')
    return {text:text.trim(),count:completed.length,partial:partial?1:0,model}
  }
  async answer(thread,id,actor,question,quotes,signal,choice,nativeBase){
    const room=thread.id
    const from=this.baselines.get(room)
    const run=this.running.get(room)
    const active=()=>this.running.get(room)===run
    // Coalesce streamed text into transient snapshots. Only the provider's
    // completed answer enters the transcript, the model context or a fork.
    const onProgress=update=>{
      if(!active()||signal.aborted)return
      let changed=false
      for(const [key,limit] of [['preview',65536],['progress',160]]){
        if(typeof update?.[key]!=='string')continue
        const text=update[key].slice(0,limit).toWellFormed()
        if(text===run[key])continue
        run[key]=text
        changed=true
      }
      if(changed&&!run.timer)run.timer=setTimeout(()=>{
        run.timer=null
        if(active()&&!signal.aborted)this.changed(run.coordinator?undefined:room)
      },125).unref()
    }
    const onUsage=update=>{
      if(!active()||signal.aborted)return
      const total={}
      for(const key of ['inputTokens','cachedInputTokens','outputTokens']){
        if(!Number.isSafeInteger(update[key])||update[key]<0)throw new Error('Invalid usage')
        total[key]=(from?.[key]??0)+update[key]
      }
      if(update.searchCalls!==undefined)total.searchCalls=update.searchCalls
      const rates=total.searchCalls?{...choice.rates,searchUsd:this.ledger.searchUsd}:choice.rates
      const event={threadId:room,turnId:id,actor,model:choice.model,rates,total}
      if(this.ledger.record(event)){
        try {this.run('INSERT INTO usage VALUES(?)',JSON.stringify(event))}
        catch(error){
          this.ledger=new UsageLedger(this.all('SELECT event FROM usage ORDER BY rowid').map(r=>JSON.parse(r.event)),
            {searchUsd:this.provider.searchUsd??0.01})
          throw error
        }
        this.baselines.set(room,total)
        if(this.reserveUsd)run.spent=this.ledger.summary({threadId:room,turnId:id}).turn
        this.changed()
      }
    }
    try{
      if(run.coordinator){
        const {prompt,demoReply,project,readExchange,searchProject,sources,saved}=run.coordinator
        const input={prompt,onUsage,onProgress,signal,readExchange,searchProject}
        const native=this.provider.reply!==demo.reply&&typeof this.provider.projectTurn==='function'
        const result=this.provider.reply===demo.reply?{reply:demoReply}:
          native ? await this.provider.projectTurn({...input,...saved,threadId:room}) : await this.provider.coordinate(input)
        if(!active())return
        signal.throwIfAborted()
        const reply=result?.reply
        if(typeof reply!=='string'||!reply.trim()||reply.length>32000)throw new Error('Invalid coordinator reply')
        this.transaction(()=>{
          if(native){
            const {sessionId,nativeBase,recovered}=result
            if((recovered&&this.provider.persistent)||saved.sessionId&&((saved.sessionId!==sessionId)!==(recovered===true)))
              throw new Error('Unexpected coordinator session change')
            const base=checkpoint(nativeBase,sessionId,recovered?null:saved.nativeBase)
            if(base.family!==createHash('sha256').update(room).digest('hex')||
               base.turnId===saved.nativeBase?.turnId)throw new Error('Invalid project checkpoint')
            this.run(`INSERT INTO coordinator_sessions VALUES(?,?,?)
              ON CONFLICT(project) DO UPDATE SET session=excluded.session,base=excluded.base`,
              project,sessionId,JSON.stringify({...base,storage:this.provider.persistent?'native':'ephemeral'}))
          }
          // A native search can append evidence. Freeze the source map with
          // its answer, even if other research finishes during the turn.
          this.run('UPDATE coordinator_records SET sources=? WHERE message=?',JSON.stringify(sources),id)
          this.run("UPDATE messages SET status='done',reply=? WHERE id=?",reply.trim(),id)
        })
        return
      }
      const rows=this.transcript(room)
      if(run.summary){
        const result=await this.summarize(rows,onUsage,signal,choice.model)
        if(!active())return
        signal.throwIfAborted()
        this.transaction(()=>{
          this.run(`INSERT OR REPLACE INTO study_summaries(room,message,text,exchanges,partial,model,saved)
            VALUES(?,?,?,?,?,?,?)`,room,id,result.text,result.count,result.partial,result.model,Date.now())
          this.run("UPDATE messages SET status='done' WHERE id=?",id)
        })
        return
      }
      const history=this.context(rows).slice(-12)
      // A new native session gets the complete selected reference once,
      // independent of the offline calculator's short rolling window.
      const forkHistory=thread.session?[]:this.context(rows.filter(m=>m.inherited||m.source))
      const forkFrom=!thread.session&&thread.point?this.nativeTurn(thread.point):null
      const fileSnapshot=this.#projects?this.projectHead(room):null
      const answer=await this.provider.reply({threadId:room,sessionId:thread.session,question,
        ...(this.provider.research===true?{projectFiles:this.projectFiles,fileSnapshot}:{}),
        ...(choice.reasoningEffort?{model:choice.model,reasoningEffort:choice.reasoningEffort}:{}),
        actor:this.members[actor],quotes,history,forkHistory,nativeBase,forkFrom,onUsage,onProgress,signal})
      if(!active())return
      signal.throwIfAborted()
      if(thread.session&&thread.session!==answer.sessionId)throw new Error('Unexpected provider thread')
      if(typeof answer.reply!=='string'||!answer.reply.trim())throw new Error('Empty answer')
      this.transaction(()=>{
        if(this.#projects){
          const next=answer.fileSnapshot===undefined?fileSnapshot:answer.fileSnapshot
          if(next!==fileSnapshot){
            this.projectFiles.list(next)
            this.setProjectHead(room,next)
          }
          this.run('INSERT INTO project_turns VALUES(?,?)',id,next)
        }
        if(answer.file){
          if(!/^[a-zA-Z0-9_-]+\.csv$/.test(answer.file.name))throw new Error('Invalid file')
          this.run('INSERT INTO files VALUES(?,?,?)',id,answer.file.name,answer.file.content)
        }
        if(answer.sessionId)this.run('UPDATE threads SET session=? WHERE id=?',answer.sessionId,room)
        if(answer.nativeBase!=null||nativeBase){
          const base=checkpoint(answer.nativeBase,answer.sessionId,nativeBase)
          this.run('INSERT INTO native_turns VALUES(?,?,?,?,?,?,?)',id,answer.sessionId,base.turnId,
            base.inputTokens,base.cachedInputTokens,base.outputTokens,base.family??null)
        }
        this.run("UPDATE messages SET status='done',reply=? WHERE id=?",answer.reply,id)
      })
    }catch(error){
      if(active()){
        // A successful native turn may still fail validation or commit.
        // Never reuse context that advanced beyond the public transcript.
        if(run.coordinator)this.provider.discardProject?.(room)
        this.run('UPDATE messages SET status=? WHERE id=?',signal.aborted?'stopped':'failed',id)
        // A rejected preflight never sends a model request. Other failures
        // still need a billing review before the lab can continue.
        const preflight=run.coordinator&&!signal.aborted&&this.baselines.get(room)===from
        if(preflight&&error?.code==='COORDINATOR_UNVERIFIED')this.coordinatorBlocked=true
        else if(preflight&&error?.code==='COORDINATOR_SESSION_UNAVAILABLE')
          this.unavailableCoordinators.add(run.coordinator.project)
        else if(this.provider.requiresBudget)this.pause(true)
      }
    }finally{
      clearTimeout(run.timer)
      if(active()){this.running.delete(room);this.changed()}
    }
  }
  close(){
    for(const run of this.running.values()){
      clearTimeout(run.timer)
      run.control.abort()
    }
    this.running.clear()
    this.db.close()
    if(this.#projects?.temp)rmSync(this.#projects.temp,{recursive:true,force:true})
  }
}
module.exports={Workspace,RequestError,members,demo}
