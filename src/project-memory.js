'use strict'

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
function matches(ws,project,query) {
  const words=query.filter(term=>term.length<=80).slice(0,16)
  if (!words.length) return []
  const literal=word=>'"'+word.replaceAll('"','""')+'"'
  const phrases=words.slice(1).flatMap((term,i)=>/^\d+$/.test(term)?[literal(words[i]+' '+term)]:[])
  const scope=Buffer.from(project).toString('hex')
  const search='scope:"'+scope+'" AND {author title question answer tags}: ('+
    [...words.map(literal),...phrases].join(' OR ')+')'
  return ws.all(`SELECT k.point FROM memory_search JOIN memory_turns k ON k.seq=memory_search.rowid
    WHERE memory_search MATCH ? AND k.project=?
    ORDER BY bm25(memory_search,0,10,3,5,1,3),k.seq DESC LIMIT 16`,search,project)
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

function candidates(ws,project,{query,anchor,updates},focusRoom,previous,brief,asking,completed) {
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
  else if (completed<=(asking?8:48)) add(recent(completed))
  else {
    if (asking) {
      if (anchor) points.add(anchor.point)
      if (focusRoom) add(ws.all('SELECT point FROM memory_turns WHERE room=? AND project=? ORDER BY position DESC LIMIT 3',focusRoom,project))
      for (const id of cited(previous,4)) points.add(id)
      add(matches(ws,project,query))
    } else {
      for (const id of cited(brief,12)) points.add(id)
    }
    if (updates || !asking) add(recent(Math.min(brief?.newResults || 0,16)))
    // A broad question or first briefing should cover distinct threads.
    if (!asking || !query.length || !points.size) add(ws.all(`SELECT k.point FROM memory_heads h
      JOIN memory_turns k ON k.seq=h.seq WHERE h.project=? ORDER BY h.seq DESC LIMIT ?`,project,asking?12:48))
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
    threads.get(r.room).turns.push({id:r.id,number:r.number,stamp:r.stamp,author:ws.names[r.actor]||'Former member',
      body:r.body,reply:r.reply,quotes:JSON.parse(r.refs),file:r.file,source:r.source,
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
    const row=ws.get(`SELECT m.body,m.reply,m.refs FROM memory_turns k JOIN messages m ON m.id=k.point
      WHERE k.project=? AND k.room=? AND k.point=? AND m.kind='ask' AND m.status='done'`,project,ref.room,ref.point)
    if (!row) throw new Error('Exchange unavailable.')
    const quotes=JSON.parse(row.refs).map(q=>'Quote from '+q.author+'\n'+q.body).join('\n')
    const text='Question\n'+row.body+'\n'+quotes+'\nReply\n'+row.reply
    if (offset>=text.length) throw new Error('Offset outside exchange.')
    let end=Math.min(text.length,offset+3000)
    if (JSON.stringify(text.slice(offset,end)).length>11900) end=Math.min(end,offset+1900)
    while (end<text.length && /[\uD800-\uDBFF]/.test(text[end-1])) end--
    const result={index,offset,text:text.slice(offset,end).toWellFormed()}
    if (end<text.length) result.nextOffset=end
    return result
  }
}

module.exports={install,notes,directory,candidates,reader}
