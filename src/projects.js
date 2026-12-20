'use strict'

// A project uses its first thread's id as a stable address. Other threads
// belong to exactly one project, independent of their native Codex session.
const { buildContext, intent } = require('./coordinator-context')
const memory = require('./project-memory')

// Both kinds of turn advance the same conversation and metering baseline.
// Research thread IDs cannot contain colons.
const channel = project => 'coordinator:' + project
const record = `SELECT m.id,m.kind,m.actor,m.body AS question,m.reply,m.status,m.stamp,c.*,
  coalesce(v.revision,0) AS revision,s.discussions,d.number FROM messages m
  JOIN coordinator_records c ON c.message=m.id LEFT JOIN brief_revisions v ON v.message=m.id
  LEFT JOIN coordinator_snapshots s ON s.message=m.id LEFT JOIN memory_discussions d ON d.message=m.id
  WHERE m.room=? AND `
const preview = (s, n) => s.length <= n ? s : s.slice(0, n - 1).toWellFormed() + '…'

class Projects {
  constructor(ws, refuse) {
    this.ws = ws
    this.refuse = refuse
    ws.transaction(() => {
      ws.db.exec(`
        CREATE TABLE IF NOT EXISTS research_projects (
          id TEXT PRIMARY KEY REFERENCES threads(id), title TEXT NOT NULL, author TEXT
        );
        CREATE TABLE IF NOT EXISTS project_rooms (
          room TEXT PRIMARY KEY REFERENCES threads(id), project TEXT NOT NULL REFERENCES research_projects(id)
        );
        CREATE INDEX IF NOT EXISTS by_project ON project_rooms(project);
        CREATE TABLE IF NOT EXISTS coordinator_records (
          message TEXT PRIMARY KEY REFERENCES messages(id), completed INTEGER NOT NULL,
          sources TEXT NOT NULL, partial INTEGER NOT NULL, task TEXT
        );
        CREATE INDEX IF NOT EXISTS by_reader ON messages(room,kind,actor);
        CREATE TABLE IF NOT EXISTS project_speakers (
          project TEXT NOT NULL, actor TEXT NOT NULL, number INTEGER NOT NULL,
          PRIMARY KEY(project,actor), UNIQUE(project,number)
        );
        CREATE TABLE IF NOT EXISTS coordinator_snapshots (
          message TEXT PRIMARY KEY REFERENCES messages(id), discussions INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS coordinator_sessions (
          project TEXT PRIMARY KEY, session TEXT NOT NULL UNIQUE, base TEXT NOT NULL
        );
        -- Keep the completion order independent of the submission order.
        -- The source message remains the only copy of its contents.
        CREATE TABLE IF NOT EXISTS research_updates (
          message TEXT PRIMARY KEY REFERENCES messages(id), stamp INTEGER NOT NULL
        );
        CREATE TRIGGER IF NOT EXISTS new_research AFTER INSERT ON messages WHEN NEW.kind='ask'
        BEGIN
          INSERT INTO research_updates VALUES(NEW.id, NEW.stamp);
        END;
        CREATE TRIGGER IF NOT EXISTS research_progress AFTER UPDATE OF status ON messages WHEN NEW.kind='ask'
        BEGIN
          INSERT OR REPLACE INTO research_updates VALUES(NEW.id,CAST(unixepoch('subsec')*1000 AS INTEGER));
        END;
        INSERT OR IGNORE INTO research_updates SELECT id,stamp FROM messages WHERE kind='ask' ORDER BY stamp,rowid;
      `)
      // Older releases created parents before children. Preserve all thread
      // addresses, imports, native checkpoints and file snapshots as-is.
      const rows = ws.all(`SELECT t.* FROM threads t LEFT JOIN project_rooms p ON p.room=t.id
        WHERE p.room IS NULL ORDER BY t.rowid`)
      for (const t of rows) {
        const example = ws.withExamples && ['cycle','odd','diameter'].includes(t.id)
        const parent = t.parent ? this.projectOf(t.parent) : undefined
        this.attach(t.id, example ? 'Cycle networks' : t.title, t.author,
          parent ?? (example && t.id !== 'cycle' ? 'cycle' : undefined))
      }
      memory.install(ws)
    })
  }

  projectOf(room) {
    return this.ws.get('SELECT project FROM project_rooms WHERE room=?', room)?.project
  }

  requireProject(id, room) {
    const project = typeof id === 'string' && this.ws.get('SELECT * FROM research_projects WHERE id=?', id)
    if (!project) this.refuse('Research project not found.', 404)
    if (room !== undefined && (typeof room !== 'string' || this.projectOf(room) !== id)) {
      this.refuse('Choose a thread from this project.')
    }
    return project
  }

  attach(room, title, author, project) {
    if (project === undefined) {
      this.ws.run('INSERT INTO research_projects VALUES(?,?,?)', room, title, author)
      project = room
    } else this.requireProject(project)
    this.ws.run('INSERT INTO project_rooms VALUES(?,?)', room, project)
  }

  count(project) {
    return this.ws.get('SELECT coalesce(max(ordinal),0) AS n FROM memory_turns WHERE project=?',project).n
  }

  // Display names can collide. Use a stable project-local label alongside
  // the name instead of sending account identifiers to the model.
  speaker(project,actor) {
    const ws=this.ws
    let row=ws.get('SELECT number FROM project_speakers WHERE project=? AND actor=?',project,actor)
    if (!row) {
      row=ws.get(`INSERT INTO project_speakers SELECT ?,?,1+coalesce(max(number),0)
        FROM project_speakers WHERE project=? RETURNING number`,project,actor,project)
    }
    return {author:ws.names[actor]||'Former member',speaker:'Member '+row.number}
  }

  discussions(project) {
    return memory.discussionCount(this.ws,project)
  }

  blocked(project) {
    return !!this.ws.coordinatorBlocked||this.ws.unavailableCoordinators.has(project)
  }

  native(project) {
    const row=this.ws.get('SELECT session,base FROM coordinator_sessions WHERE project=?',project)
    const empty={sessionId:null,nativeBase:null}
    if(!row)return empty
    let saved
    try { saved=JSON.parse(row.base) } catch { return null }
    if(!saved?.turnId||!row.session)return null
    const {storage,...nativeBase}=saved
    // Before 1.5 the ID named an ephemeral process that cannot be resumed.
    // Project notes, discussion search and citations already span the upgrade.
    if(storage===undefined||storage==='ephemeral'&&this.ws.provider.persistent)return empty
    if(storage!==(this.ws.provider.persistent?'native':'ephemeral'))return null
    return {sessionId:row.session,nativeBase}
  }

  latestBrief(project) {
    return this.ws.get(`SELECT c.completed,c.sources,m.reply,coalesce(v.revision,0) AS revision,
      coalesce(s.discussions,0) AS discussions FROM messages m
      JOIN coordinator_records c ON c.message=m.id LEFT JOIN brief_revisions v ON v.message=m.id
      LEFT JOIN coordinator_snapshots s ON s.message=m.id
      WHERE m.room=? AND m.kind='brief' AND m.status='done' ORDER BY m.rowid DESC LIMIT 1`, project)
  }

  notes(project) {
    return memory.notes(this.ws,project)
  }

  saveNotes(cmd, receipt) {
    this.requireProject(cmd.project)
    const {project,revision,overview,decisions,questions}=cmd
    if (!Number.isSafeInteger(revision) || revision<0 || ![overview,decisions,questions].every(s=>
      typeof s==='string' && s.length<=2000 && s.isWellFormed() && !/[\x00-\x08\x0b-\x1f\x7f]/.test(s))) {
      this.refuse('Use up to 2,000 characters per memory field.')
    }
    this.ws.transaction(()=>{
      if (this.notes(project).revision!==revision) this.refuse('Another member updated these notes. Review the new version before saving.',409)
      receipt()
      this.ws.run('INSERT OR REPLACE INTO project_notes VALUES(?,?,?,?,?)',project,revision+1,overview,decisions,questions)
    })
    this.ws.changed()
  }

  // Shared questions and newcomer briefs have the same project boundaries.
  // Nothing from the pre-1.4 personal assistant is eligible for this path.
  context(project, actor, question='', focusRoom, continuing=false) {
    const ws=this.ws, id=project.id
    const completed=this.count(id)
    const {revision,...notes}=this.notes(id)
    const {author:member,speaker}=this.speaker(id,actor)
    const discussions=this.discussions(id)
    const history=memory.sharedHistory(ws,id,{question,member,speaker,continuing})
    const lastSeen=ws.get(`SELECT c.completed FROM messages m JOIN coordinator_records c ON c.message=m.id
      JOIN coordinator_snapshots s ON s.message=m.id
      WHERE m.room=? AND m.kind IN ('brief','projectAsk') AND m.status='done' ORDER BY m.rowid DESC LIMIT 1`,id)?.completed
    const latest=this.latestBrief(id)
    const brief=latest ? {reply:latest.reply, sources:JSON.parse(latest.sources),
      outdated:latest.revision!==revision, newResults:completed-latest.completed,
      newDiscussions:discussions-latest.discussions} : undefined
    const input={title:project.title,history,question,brief,focusRoom,member,speaker,completed,notes,lastSeen,discussions}
    const threads=memory.candidates(ws,id,intent(input),focusRoom,history.at(-1),brief,!!question,completed)
    // Never include streamed previews, raw tool output or unquoted posts.
    const running=[]
    for (const [room,run] of ws.running) {
      if (run.coordinator || run.summary || this.projectOf(room)!==id) continue
      const m=ws.get(`SELECT t.title,m.body,m.refs FROM threads t JOIN messages m ON t.id=m.room
        WHERE m.id=? AND m.kind='ask' AND m.status='running'`,run.id)
      if (m) running.push({member:ws.names[run.actor],speaker:this.speaker(id,run.actor).speaker,
        thread:m.title,question:preview(m.body||JSON.parse(m.refs)[0]?.body||'',180)})
    }
    const result=buildContext({...input,threads,running})
    const readExchange=memory.reader(ws,id,result.sources)
    const searchProject=memory.searcher(ws,id,result.sources)
    return {...result,completed,revision,discussions,project:id,readExchange,searchProject}
  }

  activity(project, newResults=0) {
    // A status transition reinserts its row, giving it a unique sequence
    // even when several replies complete within the same millisecond.
    return this.ws.all(`SELECT m.room,m.id AS point,m.actor,u.stamp,m.status,m.body,m.refs,m.reply,x.source,
      k.number
      FROM project_rooms p JOIN messages m ON m.room=p.room
      LEFT JOIN memory_turns k ON k.point=m.id
      JOIN research_updates u ON u.message=m.id LEFT JOIN imported x ON x.message=m.id
      WHERE p.project=? AND m.kind='ask'
      ORDER BY (m.status='running') DESC,u.rowid DESC LIMIT 30`, project)
      .map(({body,refs,reply,...m}) => ({
        ...(m.status==='done' && newResults-- > 0 ? {sinceBrief:true} : {}),
        ...m, question:preview(body || JSON.parse(refs)[0]?.body || '',180),
        reply:m.status==='done' ? preview(reply || '',280) : ''
      }))
  }

  entry(row,project) {
    if (!row) return null
    const ws=this.ws
    const {id,actor,question,reply,status,stamp,sources,partial,task,number,kind}=row
    const legacy=kind==='coordinate'
    const key=legacy?'guide:'+project+':'+actor:
      kind==='brief'&&row.discussions==null?'brief:'+project:channel(project)
    const cost=ws.provider.requiresBudget
      ? {attemptUsd:ws.ledger.summary({threadId:key,turnId:id}).turn} : {}
    const run=ws.running.get(key)
    return {id,actor,question,reply:reply||'',status,stamp,partial:!!partial,number,
      ...(row.discussions!=null?{throughDiscussion:row.discussions}:{}),
      ...(!legacy?this.speaker(project,actor):{}),
      ...(run?.id===id&&run.progress?{progress:run.progress}:{}),
      sources:JSON.parse(sources),...(task?{task}:{}),...cost}
  }

  // Resolve a citation directly, even when it predates the current page.
  discussion(actor,project,number) {
    if (!Object.hasOwn(this.ws.members,actor)) this.refuse('Unknown member.',403)
    this.requireProject(project)
    if (!Number.isSafeInteger(number)||number<=0) this.refuse('Invalid discussion number.')
    const row=this.ws.get(record+"m.kind='projectAsk' AND m.status='done' AND d.project=m.room AND d.number=?",project,number)
    if (!row) this.refuse('Discussion unavailable.',404)
    return this.entry(row,project)
  }

  // Use an immutable cursor scoped to the same project and visibility.
  // An archive query is always bound to the authenticated member.
  page(actor,project,before=null,archive=false) {
    if (!Object.hasOwn(this.ws.members,actor)) this.refuse('Unknown member.',403)
    this.requireProject(project)
    const scope=archive?"m.kind='coordinate' AND m.actor=?":"m.kind='projectAsk'"
    const args=archive?[project,actor]:[project]
    let range=''
    if (before!=null) {
      const cursor=this.ws.get('SELECT m.rowid AS pos FROM messages m WHERE m.room=? AND '+scope+' AND m.id=?',...args,before)
      if (!cursor) this.refuse('History position unavailable.',404)
      args.push(cursor.pos)
      range=' AND m.rowid<?'
    }
    const rows=this.ws.all(record+scope+range+' ORDER BY m.rowid DESC LIMIT 41',...args)
    return {entries:rows.slice(0,40).reverse().map(r=>this.entry(r,project)),hasEarlier:rows.length>40}
  }

  state(project,actor) {
    const ws=this.ws
    const completed=this.count(project),discussions=this.discussions(project)
    const book={...this.notes(project),threads:memory.directory(ws,project)}
    const {entries:chat,hasEarlier}=this.page(actor,project)
    const archiveCount=ws.get("SELECT count(*) AS n FROM messages WHERE room=? AND actor=? AND kind='coordinate'",project,actor).n
    const fetchBrief=onlyDone=>{
      const row=ws.get(record+"m.kind='brief'"+(onlyDone?" AND m.status='done'":"")+" ORDER BY m.rowid DESC LIMIT 1",project)
      if (!row) return null
      const stale=completed!==row.completed||row.revision!==book.revision||discussions!==(row.discussions??0)
      return {...this.entry(row,project),covered:row.completed,coveredDiscussions:row.discussions??0,stale}
    }
    const brief=fetchBrief(false)
    const previousBrief=brief&&brief.status!=='done'?fetchBrief(true):null
    const saved=brief?.status==='done'?brief:previousBrief
    const newResults=saved?completed-saved.covered:0
    const newDiscussions=saved?discussions-saved.coveredDiscussions:0
    return {project,shared:true,blocked:this.blocked(project),completed,memory:book,brief,previousBrief,chat,hasEarlier,archiveCount,
      discussions,newDiscussions,newResults,activity:this.activity(project,newResults),
      running:[...ws.running.values()].filter(r=>r.coordinator).length}
  }
}

module.exports = { Projects, channel }
