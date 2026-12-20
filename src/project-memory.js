'use strict'

const { intent, terms, excerpt, memberTag } = require('./coordinator-context')

// Discussion numbers belong to a single project. Only the new, explicitly
// shared message type may enter this index. Legacy 'coordinate' rows can
// live in the same messages table indefinitely without becoming searchable.
const indexDiscussion = `
  INSERT INTO memory_discussions(project,message,number)
    SELECT NEW.room,NEW.id,1+coalesce(max(number),0)
    FROM memory_discussions WHERE project=NEW.room;
`

// Append a small extract and a contentless SQLite index entry in the same
// transaction as the result. Only the original message holds the full text.
// The per-project ordinal is the watermark captured by a shared brief.
function indexTurn(row) {
  const source=row==='m' ? 'JOIN messages m ON p.room=m.room WHERE m.id=?' : 'WHERE p.room=NEW.room'
  return `
    INSERT INTO memory_turns(project,room,point,ordinal,position,number,question,reply)
    SELECT p.project,p.room,${row}.id,
      1+COALESCE((SELECT max(ordinal) FROM memory_turns WHERE project=p.project),0),
      1+COALESCE((SELECT max(position) FROM memory_turns WHERE room=p.room),0),
      1+COALESCE((SELECT max(number) FROM memory_turns WHERE room=p.room),
                 (SELECT count(*) FROM inherited WHERE thread=p.room)),
      substr(coalesce(nullif(${row}.body,''),json_extract(${row}.refs,'$[0].body'),''),1,200),
      CASE WHEN length(${row}.reply)>360 THEN substr(${row}.reply,1,180)||' … '||substr(${row}.reply,-177)
           ELSE coalesce(${row}.reply,'') END
    FROM project_rooms p ${source};
  `
}

function install(ws) {
  ws.db.exec(`
    CREATE TABLE IF NOT EXISTS project_notes (
      project TEXT PRIMARY KEY, revision INTEGER NOT NULL, overview TEXT NOT NULL,
      decisions TEXT NOT NULL, questions TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS brief_revisions (
      message TEXT PRIMARY KEY REFERENCES messages(id), revision INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS memory_discussions (
      seq INTEGER PRIMARY KEY, project TEXT NOT NULL,
      message TEXT NOT NULL UNIQUE REFERENCES messages(id), number INTEGER NOT NULL,
      UNIQUE(project,number)
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS discussion_search USING fts5(
      scope, author, question, answer, content='', tokenize='porter unicode61'
    );
    CREATE TRIGGER IF NOT EXISTS index_discussion AFTER INSERT ON memory_discussions
    BEGIN
      INSERT INTO discussion_search(rowid,scope,author,question,answer)
        SELECT NEW.seq,hex(NEW.project),d.name,m.body,m.reply FROM messages m
        JOIN directory d ON d.actor=m.actor WHERE m.id=NEW.message AND m.room=NEW.project
          AND m.kind='projectAsk' AND m.status='done';
    END;
    CREATE TRIGGER IF NOT EXISTS import_discussion AFTER INSERT ON messages
      WHEN NEW.kind='projectAsk' AND NEW.status='done' BEGIN ${indexDiscussion} END;
    CREATE TRIGGER IF NOT EXISTS complete_discussion AFTER UPDATE OF status ON messages
      WHEN NEW.kind='projectAsk' AND NEW.status='done' AND OLD.status!='done'
      BEGIN ${indexDiscussion} END;
    INSERT INTO memory_discussions(project,message,number)
      SELECT m.room,m.id,coalesce((SELECT max(i.number) FROM memory_discussions i WHERE i.project=m.room),0)
        + row_number() OVER (PARTITION BY m.room ORDER BY m.rowid)
      FROM messages m LEFT JOIN memory_discussions k ON k.message=m.id
      WHERE m.kind='projectAsk' AND m.status='done' AND k.message IS NULL;
    CREATE TABLE IF NOT EXISTS memory_turns (
      seq INTEGER PRIMARY KEY, project TEXT NOT NULL, room TEXT NOT NULL REFERENCES threads(id),
      point TEXT NOT NULL UNIQUE REFERENCES messages(id), ordinal INTEGER NOT NULL,
      position INTEGER NOT NULL, number INTEGER NOT NULL, question TEXT NOT NULL, reply TEXT NOT NULL,
      UNIQUE(project,ordinal), UNIQUE(room,position), UNIQUE(room,number)
    );
    CREATE TABLE IF NOT EXISTS memory_heads (
      room TEXT PRIMARY KEY, project TEXT NOT NULL, seq INTEGER NOT NULL REFERENCES memory_turns(seq)
    );
    CREATE INDEX IF NOT EXISTS memory_by_project ON memory_heads(project,seq);
    CREATE VIRTUAL TABLE IF NOT EXISTS memory_search USING fts5(
      scope, author, title, question, answer, tags, content='', tokenize='porter unicode61'
    );
    CREATE TRIGGER IF NOT EXISTS index_memory AFTER INSERT ON memory_turns
    BEGIN
      INSERT INTO memory_search(rowid,scope,author,title,question,answer,tags)
        SELECT NEW.seq,hex(NEW.project),d.name,t.title,m.body,m.reply,
          coalesce(f.name,'') || ' ' || coalesce((
            SELECT group_concat(json_extract(value,'$.author')||' '||json_extract(value,'$.body'),' ')
            FROM json_each(m.refs)), '')
        FROM messages m JOIN threads t ON t.id=m.room LEFT JOIN directory d ON d.actor=m.actor
        LEFT JOIN files f ON f.id=m.id WHERE m.id=NEW.point;
      INSERT INTO memory_heads VALUES(NEW.room,NEW.project,NEW.seq)
        ON CONFLICT(room) DO UPDATE SET seq=excluded.seq;
    END;
    CREATE TRIGGER IF NOT EXISTS import_memory AFTER INSERT ON messages
      WHEN NEW.kind='ask' AND NEW.status='done' BEGIN ${indexTurn('NEW')} END;
    CREATE TRIGGER IF NOT EXISTS complete_memory AFTER UPDATE OF status ON messages
      WHEN NEW.kind='ask' AND NEW.status='done' AND OLD.status!='done' BEGIN ${indexTurn('NEW')} END;
  `)
  // Initial seed and migrations use the same append logic as new turns.
  // Enumerate missing IDs only. A restart never re-tokenizes indexed answers.
  const missing=ws.all(`SELECT u.message FROM research_updates u JOIN messages m ON m.id=u.message
    LEFT JOIN memory_turns k ON k.point=m.id
    WHERE m.kind='ask' AND m.status='done' AND k.seq IS NULL ORDER BY u.rowid`)
  if (!missing.length) return
  const insert=ws.db.prepare(indexTurn('m'))
  for (const {message} of missing) insert.run(message)
}

function notes(ws,project) {
  return ws.get('SELECT revision,overview,decisions,questions FROM project_notes WHERE project=?', project) ||
    {revision:0,overview:'',decisions:'',questions:''}
}

function directory(ws,project) {
  const heads=ws.all(`SELECT k.room,t.title,k.position AS count,m.actor AS author,k.point,k.number,
    first.question AS goal,k.question,k.reply,m.stamp,x.source FROM memory_heads h
    JOIN memory_turns k ON h.seq=k.seq JOIN threads t ON t.id=k.room
    JOIN memory_turns first ON first.room=k.room AND first.position=1
    JOIN messages m ON m.id=k.point LEFT JOIN imported x ON x.message=k.point
    WHERE h.project=? ORDER BY h.seq DESC`, project)
  // The rolling digest is a projection of indexed excerpts. There is no
  // second copy to rewrite or summarize again when a single result arrives.
  const earlier=ws.db.prepare(`SELECT k.room,m.actor AS author,k.point,k.number,k.question,k.reply,m.stamp,x.source
    FROM memory_turns k JOIN messages m ON m.id=k.point LEFT JOIN imported x ON x.message=k.point
    WHERE k.room=? AND k.position<? ORDER BY k.position DESC LIMIT 3`)
  for (const head of heads) head.recent=head.count>1?earlier.all(head.room,head.count):[]
  return heads
}

// The FTS expression uses quoted word tokens only. Filter by project inside
// the index and again on the canonical rows. Raw query syntax is never run.
function expression(project,query,fields) {
  const words=query.filter(term=>term.length<=80).slice(0,24)
  if (!words.length) return null
  const literal=word=>'"'+word.replaceAll('"','""')+'"'
  const phrases=words.slice(1).flatMap((term,i)=>/^\d+$/.test(term)?[literal(words[i]+' '+term)]:[])
  const scope=Buffer.from(project).toString('hex')
  return 'scope:"'+scope+'" AND {'+fields+'}: ('+
    [...words.map(literal),...phrases].join(' OR ')+')'
}

function speakerActor(ws,project,speaker) {
  return speaker && ws.get('SELECT actor FROM project_speakers WHERE project=? AND number=?',
    project,Number(speaker.slice(7)))?.actor
}

function matches(ws,project,query,limit,max,speaker) {
  const search=expression(project,query,'author title question answer tags')
  const actor=speakerActor(ws,project,speaker)??null
  if (speaker && !actor) return []
  const hits=search?ws.all(`SELECT k.point FROM memory_search JOIN memory_turns k ON k.seq=memory_search.rowid
    JOIN messages m ON m.id=k.point
    WHERE memory_search MATCH ? AND k.project=? AND k.ordinal<=? AND (? IS NULL OR m.actor=?)
    ORDER BY bm25(memory_search,0,10,3,5,1,3),k.seq DESC LIMIT ?`,search,project,max,actor,actor,limit):[]
  if (!actor || hits.length===limit) return hits
  const recent=ws.all(`SELECT k.point FROM memory_turns k JOIN messages m ON m.id=k.point
    WHERE k.project=? AND k.ordinal<=? AND m.actor=? ORDER BY k.ordinal DESC LIMIT ?`,project,max,actor,limit)
  return [...new Set([...hits,...recent].map(r=>r.point))].slice(0,limit).map(point=>({point}))
}

function discussionCount(ws,project) {
  return ws.get('SELECT coalesce(max(number),0) AS n FROM memory_discussions WHERE project=?',project).n
}

function discussionMatches(ws,project,text,query,limit,max,speaker) {
  const ids=new Set()
  const explicit=/\bdiscussion\s*#?(\d+)\b/i.exec(text)
  const number=Number(explicit?.[1])
  if (Number.isSafeInteger(number) && number>0 && number<=max) ids.add(number)
  const search=expression(project,query,'author question answer')
  const actor=speakerActor(ws,project,speaker)??null
  if (speaker && !actor) return []
  if (search) for (const {number} of ws.all(`SELECT k.number FROM discussion_search
    JOIN memory_discussions k ON k.seq=discussion_search.rowid JOIN messages m ON m.id=k.message
    WHERE discussion_search MATCH ? AND k.project=? AND k.number<=? AND (? IS NULL OR m.actor=?)
    ORDER BY bm25(discussion_search,0,8,5,1),k.seq DESC LIMIT ?`,search,project,max,actor,actor,limit)) ids.add(number)
  if (actor && ids.size<limit) {
    for (const {number} of ws.all(`SELECT k.number FROM memory_discussions k JOIN messages m ON m.id=k.message
      WHERE k.project=? AND k.number<=? AND m.actor=? ORDER BY k.number DESC LIMIT ?`,project,max,actor,limit)) ids.add(number)
  }
  return [...ids].slice(0,limit)
}

function discussions(ws,project,numbers) {
  if (!numbers.length) return []
  return ws.all(`SELECT k.number,m.actor,m.body AS question,m.reply,m.stamp,c.sources
    FROM memory_discussions k JOIN messages m ON m.id=k.message AND m.room=k.project
    JOIN coordinator_records c ON c.message=m.id JOIN directory d ON d.actor=m.actor
    WHERE k.project=? AND k.number IN (SELECT value FROM json_each(?))
      AND m.kind='projectAsk' AND m.status='done' ORDER BY k.number`,project,JSON.stringify(numbers))
    .map(({actor,sources,...r})=>({...r,...ws.projects.speaker(project,actor),sources:JSON.parse(sources)}))
}

// Native session continuity is primary. The supplement gives the model
// current speaker labels, project-local reference numbers and older matches
// even after compaction or a process restart.
function sharedHistory(ws,project,{question='',member,speaker,continuing=false}={}) {
  const n=discussionCount(ws,project)
  if (!n) return []
  const {query,requestedSpeaker,overview}=intent({question,member,speaker})
  const hits=discussionMatches(ws,project,question,query,16,n,requestedSpeaker)
  const numbers=new Set(hits)
  if (continuing && question && !overview) {
    // Codex already has the conversation. Supplement follow-ups with
    // relevant matches and the last exchange for rebinding citation numbers.
    numbers.add(n)
    return discussions(ws,project,[...numbers])
  }
  for (let i=n;i>Math.max(0,n-32);i--) numbers.add(i)
  if (n>32 && (overview || !query.length)) {
    // A newcomer should also see the opening discussion and milestones.
    for (let i=0;i<12;i++) numbers.add(1+Math.floor(i*(n-32)/12))
  }
  return discussions(ws,project,[...numbers])
}

function cited(prior,limit) {
  const points=new Set()
  for (const ref of prior?.reply?.matchAll(/\[(\d+)\]/g)||[]) {
    const source=prior.sources?.[Number(ref[1])-1]
    if (source) points.add(source.point)
    if (points.size===limit) break
  }
  return [...points]
}

function candidates(ws,project,{query,anchor,updates,overview,lastSeen,requestedSpeaker},focusRoom,previous,brief,asking,completed) {
  const last=brief?.newResults ? completed-brief.newResults : completed
  const previousEvidence=!asking && !brief?.outdated && brief?.newResults ? cited(brief,13) : []
  // A small refresh can carry every referenced prior finding and every
  // addition. Re-sample the whole project if that would drop any citations,
  // if notes changed or if the stored brief lacks traceable evidence.
  const refresh=previousEvidence.length>0 && previousEvidence.length<=12 && brief.newResults<=16
  const points=new Set()
  const add=rows=>rows.forEach(r=>points.add(r.point))
  const recent=limit=>ws.all('SELECT point FROM memory_turns WHERE project=? ORDER BY ordinal DESC LIMIT ?',project,limit)
  if (refresh) {
    add(recent(brief.newResults))
    for (const id of previousEvidence) points.add(id)
  }
  else if (completed<=(!asking||overview?64:24)) add(recent(completed))
  else {
    if (asking) {
      if (anchor) points.add(anchor.point)
      if (focusRoom) add(ws.all('SELECT point FROM memory_turns WHERE room=? AND project=? ORDER BY position DESC LIMIT 6',focusRoom,project))
      for (const id of cited(previous,8)) points.add(id)
      add(matches(ws,project,query,24,completed,requestedSpeaker))
    } else {
      for (const id of cited(brief,12)) points.add(id)
    }
    if (updates || !asking) add(recent(Math.min(brief?.newResults || 0,48)))
    if (asking && Number.isSafeInteger(lastSeen) && completed>lastSeen) add(recent(Math.min(completed-lastSeen,24)))
    // A broad question or first briefing should cover distinct threads.
    if (!asking || overview || !query.length || !points.size) add(ws.all(`SELECT k.point FROM memory_heads h
      JOIN memory_turns k ON k.seq=h.seq WHERE h.project=? ORDER BY h.seq DESC LIMIT ?`,project,!asking||overview?64:24))
    add(recent(asking?4:8))
  }
  const priority=new Map([...points].map((id,i)=>[id,points.size-i]))
  const ids=JSON.stringify([...points])
  const rows=ws.all(`SELECT k.room,k.number,k.ordinal,t.title,m.id,m.actor,m.body,m.refs,m.reply,m.stamp,
      x.source,f.name AS file,h.number AS extent,first.question AS goal
    FROM memory_turns k JOIN threads t ON t.id=k.room JOIN messages m ON m.id=k.point
    JOIN memory_heads head ON head.room=k.room JOIN memory_turns h ON h.seq=head.seq
    JOIN memory_turns first ON first.room=k.room AND first.position=1
    LEFT JOIN files f ON f.id=m.id LEFT JOIN imported x ON x.message=m.id
    WHERE k.point IN (SELECT value FROM json_each(?)) AND k.project=? AND m.kind='ask' AND m.status='done'`,ids,project)
  const threads=new Map()
  for (const r of rows) {
    if (!threads.has(r.room)) {
      const summary=ws.get('SELECT text FROM study_summaries WHERE room=? AND exchanges=?', r.room,r.extent)
      threads.set(r.room,{id:r.room,title:r.title,summary:summary?.text,goal:r.goal,turns:[]})
    }
    const quotes=JSON.parse(r.refs).map(q=>({body:q.body,...(q.actor?ws.projects.speaker(project,q.actor):{author:q.author})}))
    threads.get(r.room).turns.push({id:r.id,number:r.number,stamp:r.stamp,...ws.projects.speaker(project,r.actor),
      body:r.body,reply:r.reply,quotes,file:r.file,source:r.source,
      sinceLastSeen:asking && Number.isSafeInteger(lastSeen) && r.ordinal>lastSeen,
      sinceBrief:r.ordinal>last,priority:priority.get(r.id)})
  }
  return [...threads.values()]
}

// Codex may page through only exchanges actually cited in this request. The
// captured map is stable if another member finishes a turn during inference.
function reader(ws,project,sources) {
  return ({index,offset=0})=>{
    if (!Number.isSafeInteger(index) || index<1 || index>sources.length || !Number.isSafeInteger(offset) || offset<0)
      throw new Error('Invalid exchange selection.')
    const ref=sources[index-1]
    const row=ws.get(`SELECT m.body,m.reply,m.refs,m.actor,x.source FROM memory_turns k JOIN messages m ON m.id=k.point
      LEFT JOIN imported x ON x.message=k.point
      WHERE k.project=? AND k.room=? AND k.point=? AND m.kind='ask' AND m.status='done'`,project,ref.room,ref.point)
    if (!row) throw new Error('Exchange unavailable.')
    const quotes=JSON.parse(row.refs).map(q=>{
      const person=q.actor?ws.projects.speaker(project,q.actor):{author:q.author}
      return 'Quote from '+person.author+(person.speaker?' ('+person.speaker+')':'')+'\n'+q.body
    }).join('\n')
    const text='Question\n'+row.body+'\n'+quotes+'\nReply\n'+row.reply
    if (offset>=text.length) throw new Error('Offset outside exchange.')
    let end=Math.min(text.length,offset+3000)
    if (JSON.stringify(text.slice(offset,end)).length>11900) end=Math.min(end,offset+1900)
    while (end<text.length && /[\uD800-\uDBFF]/.test(text[end-1])) end--
    const {author,speaker}=ws.projects.speaker(project,row.actor)
    const result={index,offset,speaker,...(row.source?{importer:author,source:row.source}:{author}),
      text:text.slice(offset,end).toWellFormed()}
    if (end<text.length) result.nextOffset=end
    return result
  }
}

// Each run gets an immutable view of both append-only logs. New search
// citations extend the same answer's source map, so read_exchange and the
// UI always agree. Project IDs, credentials and native session IDs stay out.
function searcher(ws,project,sources) {
  const upper=ws.get('SELECT coalesce(max(ordinal),0) AS n FROM memory_turns WHERE project=?',project).n
  const last=discussionCount(ws,project)
  return ({query,limit=8})=>{
    if (typeof query!=='string' || !query.isWellFormed() || !query.trim() || query.length>512 ||
        !Number.isSafeInteger(limit) || limit<1 || limit>16) throw new Error('Invalid project search.')
    const speaker=memberTag(query)
    const words=terms(query.replace(/\bmember\s*#?\d+\b/ig,''))
    const numbers=discussionMatches(ws,project,query,words,limit,last,speaker)
    const conversations=discussions(ws,project,numbers)
    const hits=matches(ws,project,words,limit,upper,speaker)
    const result={research:[],discussion:[]}
    // Include a relevant passage rather than just the start of each hit.
    // An old [n] in archived text has no meaning in this turn.
    const size=Math.min(2400,Math.floor(19000/Math.max(1,hits.length+conversations.length)))
    const passage=(text,max)=>excerpt(text,max,words).replace(/\[(\d+)\]/g,'($1)')
    const content=row=>({question:passage(row.question,Math.floor(size/3)),reply:passage(row.reply,Math.floor(2*size/3))})
    const push=(field,item)=>{
      result[field].push(item)
      if (JSON.stringify(result).length<=31000) return true
      result[field].pop()
      result.partial=true
      return false
    }
    for (const n of numbers) {
      const row=conversations.find(r=>r.number===n)
      if (row) push('discussion',{number:n,author:row.author,speaker:row.speaker,...content(row)})
    }
    for (const {point} of hits) {
      const row=ws.get(`SELECT k.room,k.number,t.title,m.actor,m.body AS question,m.reply,x.source
        FROM memory_turns k JOIN threads t ON t.id=k.room JOIN messages m ON m.id=k.point
        LEFT JOIN imported x ON x.message=k.point WHERE k.point=? AND k.project=? AND k.ordinal<=?
          AND m.kind='ask' AND m.status='done'`,point,project,upper)
      if (!row) continue
      const {author,speaker}=ws.projects.speaker(project,row.actor)
      const known=sources.findIndex(s=>s.room===row.room&&s.point===point)
      const index=known===-1?sources.length+1:known+1
      const item={index,thread:row.title,exchange:row.number,speaker,
        ...(row.source?{importer:author,source:row.source}:{author}),...content(row)}
      if (push('research',item)&&known===-1) sources.push({room:row.room,point,title:row.title,number:row.number})
    }
    return result
  }
}

module.exports={install,notes,directory,candidates,reader,searcher,sharedHistory,discussionCount}
