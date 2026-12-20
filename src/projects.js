'use strict'

// A project uses its first thread's id as a stable address. Other threads
// belong to exactly one project, independent of their native Codex session.
const { buildContext, intent } = require('./coordinator-context')
const memory = require('./project-memory')

function channel(project, actor, brief) {
  // Real thread ids cannot contain colons. Concurrent readers therefore have
  // distinct locks and metering baselines, even within the same project.
  return brief ? 'brief:' + project : 'guide:' + project + ':' + actor
}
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

  latestBrief(project) {
    return this.ws.get(`SELECT c.completed,c.sources,m.reply,coalesce(v.revision,0) AS revision FROM messages m
      JOIN coordinator_records c ON c.message=m.id LEFT JOIN brief_revisions v ON v.message=m.id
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

  // Select evidence from the index before opening any conversations. No
  // private history is available to a shared brief or another member.
  context(project, actor, question='', focusRoom) {
    const ws=this.ws, id=project.id
    const completed=this.count(id)
    const {revision,...notes}=this.notes(id)
    const history = question ? ws.all(`SELECT m.body AS question,m.reply,c.sources FROM messages m
      JOIN coordinator_records c ON m.id=c.message
      WHERE m.room=? AND m.actor=? AND m.kind='coordinate' AND m.status='done'
      ORDER BY m.rowid DESC LIMIT 8`, id, actor).reverse()
      .map(t => ({...t, sources:JSON.parse(t.sources)})) : []
    const latest=this.latestBrief(id)
    const brief=latest ? {reply:latest.reply, sources:JSON.parse(latest.sources),
      outdated:latest.revision!==revision, newResults:completed-latest.completed} : undefined
    const member=question ? ws.names[actor] : undefined
    const input={title:project.title,history,question,brief,focusRoom,member,completed,notes}
    const threads=memory.candidates(ws,id,intent(input),focusRoom,history.at(-1),brief,!!question,completed)
    // A private status query may see submitted tasks. Never include streamed
    // previews, tool output, another member's follow-ups or unquoted posts.
    const running=[]
    if (question) for (const [room,run] of ws.running) {
      if (run.coordinator || run.summary || this.projectOf(room)!==id) continue
      const m=ws.get(`SELECT t.title,m.body,m.refs FROM threads t JOIN messages m ON t.id=m.room
        WHERE m.id=? AND m.kind='ask' AND m.status='running'`,run.id)
      if (m) running.push({member:ws.names[run.actor],thread:m.title,question:preview(m.body||JSON.parse(m.refs)[0]?.body||'',180)})
    }
    const result=buildContext({...input,threads,running})
    const readExchange=result.partial && result.sources.length ? memory.reader(ws,id,result.sources) : undefined
    return {...result,completed,revision,readExchange}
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

  state(project, actor) {
    const ws = this.ws
    const completed = this.count(project)
    const book = {...this.notes(project),threads:memory.directory(ws,project)}
    const query = `SELECT m.id,m.actor,m.body AS question,m.reply,m.status,m.stamp,c.*,coalesce(v.revision,0) AS revision FROM messages m
      JOIN coordinator_records c ON c.message=m.id LEFT JOIN brief_revisions v ON v.message=m.id WHERE m.room=? AND `
    const entry = (row, brief=false) => {
      if (!row) return null
      const {id,actor,question,reply,status,stamp,sources,partial,task} = row
      const cost = ws.provider.requiresBudget ? {
        attemptUsd:ws.ledger.summary({threadId:channel(project,actor,brief),turnId:id}).turn
      } : {}
      return {id,actor,question,reply:reply || '',status,stamp,partial:!!partial,
        stale:completed !== row.completed || (brief && row.revision!==book.revision), ...(brief?{covered:row.completed}:{}),
        sources:JSON.parse(sources), ...(task ? {task} : {}), ...cost}
    }
    const chat = ws.all(query + "m.kind='coordinate' AND m.actor=? ORDER BY m.rowid DESC LIMIT 40",
      project, actor).reverse().map(r => entry(r))
    const brief = entry(ws.get(query + "m.kind='brief' ORDER BY m.rowid DESC LIMIT 1", project), true)
    const previousBrief = brief && brief.status !== 'done' ? entry(ws.get(query +
      "m.kind='brief' AND m.status='done' ORDER BY m.rowid DESC LIMIT 1",project), true) : null
    const saved=brief?.status==='done'?brief:previousBrief
    const newResults=saved?completed-saved.covered:0
    return {project, completed, memory:book, brief, previousBrief, chat, newResults, activity:this.activity(project,newResults),
      running:[...ws.running.values()].filter(r => r.coordinator).length}
  }
}

module.exports = { Projects, channel }
