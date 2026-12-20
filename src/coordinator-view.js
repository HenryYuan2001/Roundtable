'use strict'
// Project progress is shared. A member's coordinator history stays separate
// until they explicitly send a reviewed task to a new research thread.
window.setupProjectCoordinator=function({
  q,esc,ico,focus,tag,polish,markup,setText,name,time,modelName,handle,action,download,
  current,open,refreshControls
}){
  const page=q('.coordinator'),reader=q('.coordReading'),field=q('.coordQuestion')
  const who=q('.activityWho'),dialog=q('.taskDialog'),source=q('#task-source')
  const task=q('#task-body'),title=q('#task-title'),send=q('[data-do=dispatch]')
  const drafts=new Map(),pending=new Set()
  let project,taskProject,sources=[],ready=false,scrollToReply=false
  const data=()=>current().coordinator
  const threads=()=>current().rooms.filter(t=>t.project===data().project)
  const draft=()=>{
    const id=data().project
    if(!drafts.has(id))drafts.set(id,{body:'',room:null})
    return drafts.get(id)
  }
  const costs=()=>current().mode==='demo-only'?'Local demo · No API charges':
    modelName(current().mode)+' · Uses the lab API budget'
  const running=e=>e?.status==='running'
  const fee=e=>Number.isFinite(e.attemptUsd)?' · $'+e.attemptUsd.toFixed(4)+' est.':''
  const stamp=e=>new Date(e.stamp).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})
  const idsFor=e=>(e?.sources||[]).filter(s=>current().rooms.some(r=>r.id===s.room&&r.project===data().project))
  const refLabel=s=>s.title+' · Exchange '+s.number

  function cite(entry){
    const node=document.createElement('div')
    node.className='coordText markdown'
    node.innerHTML=window.renderResearchReply(entry.reply)
    const walk=document.createTreeWalker(node,NodeFilter.SHOW_TEXT),nodes=[]
    const allowed=new Set(idsFor(entry))
    while(walk.nextNode()){
      const n=walk.currentNode
      if(!n.parentElement.closest('pre,code,math')&&n.data.includes('['))nodes.push(n)
    }
    for(const n of nodes){
      const parts=[]
      let from=0
      for(const match of n.data.matchAll(/\[([1-9]\d{0,4})\]/g)){
        const s=entry.sources[Number(match[1])-1]
        if(!allowed.has(s))continue
        const b=document.createElement('button')
        b.dataset.origin=s.room
        b.dataset.point=s.point
        b.textContent=match[1]
        b.title=refLabel(s)
        b.setAttribute('aria-label','Open '+b.title)
        parts.push(n.data.slice(from,match.index),b)
        from=match.index+match[0].length
      }
      if(parts.length)n.replaceWith(...parts,n.data.slice(from))
    }
    return node.outerHTML+(entry.partial?'<p class="quiet coordPartial">Uses selected excerpts. Check the original exchanges for details.</p>':'')
  }
  function feedback(entry,label){
    if(running(entry)){
      const stop=entry.actor===current().actor?'<button class="link" data-stop="'+entry.id+'">Stop</button>':''
      return '<div class="running"><div class="recent">'+label+'…'+fee(entry)+stop+'</div></div>'
    }
    const reason={failed:'The request failed.',interrupted:'Interrupted by a server restart.',stopped:'Request stopped.'}[entry?.status]
    return reason?'<p class="quiet coordPartial">'+reason+fee(entry)+'</p>':''
  }
  function showBrief(c){
    const section=q('.coordBrief')
    const key=JSON.stringify([c.project,c.completed,c.brief,c.previousBrief])
    if(section.key===key)return
    section.key=key
    const latest=c.brief,saved=latest?.status==='done'?latest:c.previousBrief
    const subject='<h3 class="grow">Shared brief</h3>'
    const generate=c.completed&&!running(latest)&&(!saved||saved.stale||latest?.status!=='done')
    const button=generate?'<button class="coordMake" data-do="brief">'+(saved?'Update brief':'Generate brief')+'</button>':''
    let html='<div class="bar">'+subject+button+'</div>'+feedback(latest,'Preparing the project brief')
    if(saved){
      const line=esc(name(saved.actor))+' · '+stamp(saved)+fee(saved)
      html+='<p class="quiet">'+line+'</p>'
      if(saved.stale&&!running(latest)){
        const update=c.newResults?c.newResults+' new result'+(c.newResults===1?'':'s')+' since this brief. See Project activity.':
          'Shared notes have changed since this brief.'
        html+='<p class="coordPartial quiet">'+update+'</p>'
      }
      html+=cite(saved)
    }else if(!c.completed){
      html+='<p>Open your first research thread. After the first answer, everyone in this project can review progress here.</p>'+
        '<button class="link" data-room="'+c.project+'">Open first thread '+ico('open')+'</button>'
    }else if(!running(latest)){
      html+='<p>See what the team asked, what Codex found and what is still open. Everyone can read the saved brief.</p>'
    }
    if(generate)html+='<div class="quiet briefCost">'+esc(costs())+'</div>'
    section.innerHTML=html
  }
  function showMessages(c){
    const list=q('.coordMessages')
    if(!c.chat.length){
      markup(list,c.completed?'<button class="coordSuggest" data-do="suggest">Which results should I look at first? '+ico('up')+'</button>':'')
      return
    }
    const closeToEnd=reader.scrollHeight-reader.scrollTop-reader.clientHeight<70
    // Leave rendered answers and text selections intact on progress updates.
    if(list.rendered!==null){list.replaceChildren();list.rendered=null}
    const keep=new Set()
    for(const entry of c.chat){
      const key=JSON.stringify(entry)
      let row=list.children[keep.size]
      if(row?.dataset.entry!==entry.id){
        row=document.createElement('article')
        row.dataset.entry=entry.id
        list.insertBefore(row,list.children[keep.size]||null)
      }
      keep.add(row)
      if(row.key===key)continue
      row.key=key
      let html='<div class="userRow"><div class="userStack"><div class="prompt">'+esc(entry.question)+'</div></div></div>'
      html+='<div class="reply"><div class="reply-title">'+ico('model')+'Coordinator · '+stamp(entry)+
        (running(entry)?'':fee(entry))+'</div>'+feedback(entry,'Checking project records')
      if(entry.status==='done'){
        html+=cite(entry)
        html+='<button class="coordPlan link" data-do="plan">'+ico('new')+
          (entry.task?'Start research':'Delegate from here')+'</button>'
      }else if(!running(entry))html+='<button class="link" data-do="retryCoord">Edit question</button>'
      row.innerHTML=html+'</div>'
    }
    for(const row of [...list.children])if(!keep.has(row))row.remove()
    if(scrollToReply||closeToEnd)reader.scrollTop=reader.scrollHeight
    scrollToReply=false
  }
  function activity(){
    const c=data()
    const rooms=threads()
    const lookup=new Map(rooms.map(r=>[r.id,r]))
    const authors=[...new Set(rooms.flatMap(r=>r.contributors).concat(c.activity.map(a=>a.actor)))].filter(Boolean)
    const previous=who.value
    const choices=[['','All members'],[current().actor,'My work'],
      ...authors.filter(id=>id!==current().actor).sort((a,b)=>name(a).localeCompare(name(b))).map(id=>[id,name(id)])]
    const key=JSON.stringify(choices)
    if(who.key!==key){
      who.key=key
      who.replaceChildren(...choices.map(([id,label])=>new Option(label,id,false,id===previous)))
    }
    const rows=c.activity.filter(a=>lookup.has(a.room)&&(!who.value||a.actor===who.value))
    const jobs=rows.filter(running).length
    setText(q('.activityStatus'),jobs?jobs+' running':rows.length+' recent')
    const html=rows.map(e=>{
      const t=lookup.get(e.room)
      const point=e.point?' data-point="'+e.point+'"':''
      const label=({running:'Running',stopped:'Stopped',failed:'Failed',interrupted:'Interrupted'})[e.status]
      const caption=e.source?'Imported by '+name(e.actor):name(e.actor)
      const status=label?'<span class="'+(running(e)?'watchers':'')+'">'+label+'</span>':esc(time(e.stamp))
      return '<button class="activityItem" data-origin="'+e.room+'"'+point+'>'+
        '<span class="bar">'+tag(e.actor)+'<strong class="grow">'+esc(caption)+'</strong><small>'+status+'</small></span>'+
        '<span class="activityThread">'+(e.sinceBrief?'<strong>New since brief</strong> · ':'')+esc(t.title)+(e.number?' · #'+e.number:'')+'</span>'+
        (e.question?'<span class="activityText">'+esc(e.question)+'</span>':'')+
        (e.reply?'<span class="activityText quiet">'+esc(e.reply)+'</span>':'')+'</button>'
    }).join('')
    markup(q('.activityRows'),html||'<p class="quiet">No recent questions'+(who.value?' from this member':' in this project')+'.</p>')
    polish()
  }

  // Shared notes use their own revision. Keep unsaved edits in this tab
  // while new results arrive, even if the member follows a source link.
  const memory=q('.memoryDialog'),filter=q('.memoryIndex input'),status=q('.memoryStatus')
  const sections={overview:'Overview',decisions:'Decisions',questions:'Open questions'}
  const keys=Object.keys(sections)
  const input=k=>q('#memory-'+k)
  const memoryTitle=()=>current().projects.find(p=>p.id===project).title
  const owner=t=>(t.source?'Imported by ':'')+name(t.author)
  const count=(n,noun)=>n+' '+noun+(n===1?'':'s')
  const metadata=t=>owner(t)+' · '+stamp(t)+' · Exchange '+t.number
  function memoryRows(m){
    const list=q('.memoryRows'),needle=filter.value.trim().toLowerCase()
    const key=JSON.stringify([needle,m.threads])
    if(list.key===key)return
    list.key=key
    filter.hidden=m.threads.length<=5&&!m.threads.some(t=>t.recent?.length)
    const expanded=new Set([...list.querySelectorAll('details[open]')].map(d=>d.dataset.group))
    const focused=list.contains(document.activeElement)?document.activeElement.dataset.point:null
    const matches=t=>[metadata(t),t.question,t.reply].join(' ').toLowerCase().includes(needle)
    // Use immutable source IDs. Live results can reorder the threads and
    // move the item under review from the latest slot to the earlier list.
    const result=(t,heading='')=>'<button data-point="'+t.point+'">'+
      (heading?'<span class="bar"><strong class="grow">'+esc(heading)+'</strong>'+ico('open')+'</span>':'')+
      '<span class="quiet">'+esc(metadata(t))+(heading&&t.number!==t.count?' · '+count(t.count,'result')+' in this fork':'')+'</span>'+
      '<span class="excerpt">'+esc(t.question)+'</span><span class="excerpt quiet">'+esc(t.reply)+'</span></button>'
    const rows=m.threads.map(t=>{
      const recent=t.recent||[]
      const hit=needle&&recent.some(matches)
      if(needle&&!hit&&!matches(t)&&![t.title,t.goal].join(' ').toLowerCase().includes(needle))return ''
      if(hit||recent.some(r=>r.point===focused))expanded.add(t.room)
      return '<div class="memoryThread">'+result(t,t.title)+(recent.length?
        '<details data-group="'+t.room+'"><summary>Earlier results ('+recent.length+')</summary>'+
        recent.map(r=>result(r)).join('')+'</details>':'')+'</div>'
    }).join('')
    markup(q('.memoryRows'),rows||'<span class="quiet">'+(needle?'No matching threads.':'No completed exchanges yet.')+'</span>')
    for(const d of list.querySelectorAll('details'))if(expanded.has(d.dataset.group))d.open=true
    if(focused&&!list.contains(document.activeElement)){
      const target=[...list.querySelectorAll('button')].find(b=>b.dataset.point===focused)
      if(target)focus(target)
    }
    polish()
  }
  function memoryControls(){
    if(!memory.open)return
    const edit=draft().notes,m=data().memory
    const busy=pending.has('memory'+project)
    const conflict=!!edit&&edit.revision!==m.revision&&!busy
    q('.memoryConflict').hidden=q('[data-do=reviewMemory]').hidden=!conflict
    q('.memorySaved').hidden=!!edit&&!conflict
    q('[data-do=editMemory]').hidden=!!edit
    q('.memoryEdit').hidden=!edit
    q('[data-do=copyMemory]').disabled=q('[data-do=downloadMemory]').disabled=!!edit
    q('[data-do=cancelMemory]').disabled=busy
    const save=q('[data-do=saveMemory]')
    save.hidden=conflict
    save.disabled=busy||!ready||conflict||!edit||keys.every(k=>edit[k]===m[k])
    setText(save,busy?'Saving…':'Save notes')
    for(const k of keys)input(k).readOnly=busy
  }
  function showMemory(c){
    const m=c.memory
    q('.coordMemory').hidden=!m
    if(!m)return
    const total=count(c.completed,'exchange')+' indexed'
    setText(q('.memoryCount'),total)
    if(!memory.open)return
    setText(q('.memoryProject'),memoryTitle()+' · '+total)
    const notes=keys.filter(k=>m[k]).map(k=>'<h4>'+sections[k]+'</h4><p>'+esc(m[k])+'</p>').join('')
    markup(q('.memorySaved'),notes||'<div class="quiet">Add an overview, decisions and open questions for the team.</div>')
    memoryRows(m)
    memoryControls()
  }
  function startEdit(){
    const m=data().memory,d=draft()
    if(!d.notes){
      d.original=Object.fromEntries(keys.map(k=>[k,m[k]]))
      d.notes={revision:m.revision,...d.original}
    }
    for(const k of keys)input(k).value=d.notes[k]
    setText(status,'')
    memoryControls()
  }
  async function saveMemory(){
    const d=draft(),notes=d.notes,lock='memory'+project
    if(!notes||!ready||pending.has(lock)||notes.revision!==data().memory.revision)return
    pending.add(lock)
    memoryControls()
    try{
      await action({kind:'memory',project,...notes})
      delete d.notes
      delete d.original
      if(d===draft())setText(status,'Shared notes saved.')
    }finally{
      pending.delete(lock)
      memoryControls()
    }
  }
  function markdown(){
    // Indent untrusted text as literal Markdown blocks, including every
    // new line. A transcript cannot insert active HTML, images or links.
    const block=value=>String(value).replace(/\r\n?/g,'\n').replace(/^/gm,'    ')
    const m=data().memory
    const lines=['# Project memory',block(memoryTitle())]
    for(const k of keys)if(m[k])lines.push('## '+sections[k],block(m[k]))
    lines.push('## Thread index','Automatic excerpts from up to four recent results per thread.')
    for(const t of m.threads){
      const entries=[t,...(t.recent||[])]
      const goal=t.goal&&!entries.some(e=>e.question===t.goal)?['Opening question',t.goal]:[]
      lines.push(block([t.title,...goal,...entries.flatMap(e=>['',metadata(e),
        e===t?'Latest question':'Earlier question',e.question,'Reply excerpt',e.reply])].join('\n')))
    }
    return lines.join('\n\n')+'\n'
  }
  async function memoryClick(event){
    const button=event.target.closest('button')
    if(!button||button.disabled)return
    const cmd=button.dataset.do
    if(button.dataset.point){
      const t=data().memory.threads.find(t=>t.point===button.dataset.point||t.recent?.some(r=>r.point===button.dataset.point))
      if(t){
        memory.close()
        open(t.room,button.dataset.point)
      }
    }
    if(cmd==='editMemory'){startEdit();focus(input('overview'))}
    if(cmd==='cancelMemory'){
      delete draft().notes
      delete draft().original
      memoryControls()
      focus(q('[data-do=editMemory]'))
    }
    if(cmd==='reviewMemory'){
      const d=draft(),m=data().memory
      for(const k of keys){
        if(d.notes[k]===d.original[k])d.notes[k]=m[k]
        d.original[k]=m[k]
      }
      d.notes.revision=m.revision
      startEdit()
      setText(status,'Review the merged draft. Saving will replace the shared notes.')
      input('overview').focus()
    }
    if(cmd==='saveMemory')await saveMemory()
    if(cmd==='copyMemory'){
      try{await navigator.clipboard.writeText(markdown());setText(status,'Memory copied.')}
      catch{setText(status,'Clipboard unavailable. Download MEMORY.md instead.')}
    }
    if(cmd==='downloadMemory')download(new Blob([markdown()],{type:'text/markdown;charset=utf-8'}),'MEMORY.md')
  }
  memory.addEventListener('click',e=>memoryClick(e).catch(handle))
  filter.addEventListener('input',()=>memoryRows(data().memory))
  for(const k of keys)input(k).addEventListener('input',()=>{
    draft().notes[k]=input(k).value
    memoryControls()
  })
  function render(reset){
    const c=data()
    const opening=project!==c.project||reset
    if(opening){
      project=c.project
      field.value=draft().body
      who.value=''
      page.classList.remove('showActivity')
      q('.activityRows').scrollTop=0
    }
    const thread=threads().find(t=>t.id===draft().room)
    const priority=q('.coordFocus')
    priority.hidden=!thread
    if(thread)setText(q('.coordFocus span'),thread.title)
    showMemory(c)
    showBrief(c)
    showMessages(c)
    if(opening)reader.scrollTop=0
    activity()
    setText(q('.coordCost'),costs())
    polish()
  }
  function controls(value=ready){
    ready=value
    q('.coordMemory').disabled=!ready
    memoryControls()
    const c=data(),p=current().policy
    const runningCount=current().rooms.filter(r=>r.busy).length+c.running
    const busy=p.maxParallel>0&&runningCount>=p.maxParallel
    const blocked=p.paused||p.reached||p.reserveBlocked||busy
    const active=c.chat.some(running)
    field.disabled=!ready
    const hint=q('.coordWait')
    const reason=p.reserveBlocked?'Insufficient lab budget for another run.':
      busy&&!active&&!running(c.brief)?'Waiting for a lab run to finish.':
      !c.completed&&field.value.trim()?'The coordinator needs one completed exchange. Delegate a task to start research.':''
    hint.hidden=!reason
    setText(hint,reason)
    q('[data-do="coordinate"]').disabled=!ready||blocked||!c.completed||active||pending.has('ask'+project)||!field.value.trim()
    const brief=q('[data-do="brief"]')
    if(brief)brief.disabled=!ready||blocked||pending.has('brief'+project)
    const wait=q('.taskWait')
    wait.hidden=ready&&!blocked
    if(!wait.hidden)setText(wait,!ready?'Waiting for connection.':p.paused?'New runs are paused.':
      p.reached||p.reserveBlocked?'The lab budget cannot cover a new run.':'Waiting for a lab run to finish.')
    send.disabled=!ready||blocked||pending.has('dispatch'+project)||!task.value.trim()||project!==taskProject
  }
  async function request(isBrief){
    const d=draft(),question=d.body
    const lock=(isBrief?'brief':'ask')+project
    if(pending.has(lock))return
    const cmd=isBrief?{kind:'brief',project}:{kind:'coordinate',project,body:question,...(d.room?{room:d.room}:{})}
    pending.add(lock)
    controls()
    if(!isBrief)scrollToReply=true
    try{
      await action(cmd)
      if(!isBrief&&d.body===question){
        d.body=''
        if(cmd.project===project)field.value=''
      }
    }finally{
      pending.delete(lock)
      refreshControls()
    }
  }
  function explainTask(){
    setText(q('.taskScope'),(source.value?'Includes the thread and any saved files through that exchange. ':'Starts with an empty thread. ')+
      'Review the task above before sharing. '+costs()+'.')
  }
  function firstCitation(entry){
    for(const match of (entry?.reply||'').matchAll(/\[(\d+)\]/g)){
      const source=entry.sources[Number(match[1])-1]
      if(source)return source
    }
  }
  function delegate(entry){
    taskProject=project
    const p=current().projects.find(item=>item.id===project)
    setText(q('.taskTarget'),'Start a separate thread in '+p.title+'. Everyone in the lab can read the task and its results.')
    title.value=''
    task.value=entry?entry.task||'':field.value
    const c=data()
    const earlier=entry?c.chat.slice(0,c.chat.indexOf(entry)):c.chat
    const prior=earlier.findLast(e=>e.status==='done')||(c.brief?.status==='done'?c.brief:c.previousBrief)
    sources=idsFor(entry||prior)
    const previous=firstCitation(prior)
    if(previous&&!sources.some(s=>s.point===previous.point))sources.push(previous)
    for(const row of data().activity){
      if(row.status!=='done'||sources.some(s=>s.point===row.point))continue
      const room=threads().find(t=>t.id===row.room)
      if(room)sources.push({room:row.room,title:room.title,point:row.point,number:row.number})
    }
    source.replaceChildren(new Option('Fresh thread',''),...sources.map((s,i)=>new Option(refLabel(s),String(i+1))))
    // An explicit reference beats the focused thread. Follow-up experiments
    // can also pick up the preceding answer's citation, never the private chat.
    const ref=entry?.task?.match(/\[(\d+)\]/)
    const preferred=firstCitation(entry)||(ref&&prior?.sources[Number(ref[1])-1])||
      sources.find(s=>s.room===draft().room)||(entry?.task&&previous)
    const index=preferred?sources.findIndex(s=>s.point===preferred.point&&s.room===preferred.room):-1
    if(index>=0)source.value=String(index+1)
    explainTask()
    controls()
    q('.taskDialog .problem').hidden=true
    dialog.showModal()
    task.focus()
  }
  async function dispatch(){
    if(send.disabled)return
    const base=sources[Number(source.value)-1]
    const body=task.value.trim()
    const cmd={kind:'delegate',project:taskProject,body,...(title.value.trim()?{title:title.value.trim()}:{}),
      ...(base?{room:base.room,point:base.point}:{})}
    const lock='dispatch'+taskProject
    pending.add(lock)
    controls()
    try{
      const id=await action(cmd)
      if(dialog.open&&taskProject===cmd.project){
        dialog.close()
        if(draft().body.trim()===body)draft().body=''
        open(id)
      }
    }finally{
      pending.delete(lock)
      refreshControls()
    }
  }
  async function click(event){
    const button=event.target.closest('button')
    if(!button||button.disabled)return
    const cmd=button.dataset.do
    if(button.dataset.origin){
      const sourceId=button.dataset.origin
      if(threads().some(t=>t.id===sourceId))open(sourceId,button.dataset.point)
    }
    if(cmd==='activity')page.classList.toggle('showActivity')
    if(cmd==='memory'){
      filter.value=''
      setText(status,'')
      q('.memoryDialog .problem').hidden=true
      memory.showModal()
      if(draft().notes)startEdit()
      showMemory(data())
      q('.memoryScroll').scrollTop=0
    }
    if(cmd==='brief')await request(true)
    if(cmd==='coordinate')await request(false)
    if(cmd==='delegate')delegate()
    if(cmd==='clearFocus'){draft().room=null;render(false);focus(field)}
    const entry=data().chat.find(e=>e.id===button.closest('[data-entry]')?.dataset.entry)
    if(cmd==='plan'&&entry)delegate(entry)
    if(cmd==='retryCoord'||cmd==='suggest'){
      if(!field.value)field.value=draft().body=entry?.question||'Which results should I look at first?'
      controls()
      focus(field)
    }
  }
  page.addEventListener('click',e=>click(e).catch(handle))
  who.addEventListener('change',()=>{activity();q('.activityRows').scrollTop=0})
  field.addEventListener('input',()=>{draft().body=field.value;controls()})
  field.addEventListener('keydown',e=>{
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){
      e.preventDefault()
      if(!e.repeat)q('[data-do="coordinate"]').click()
    }
  })
  task.addEventListener('input',()=>controls())
  source.addEventListener('change',explainTask)
  send.addEventListener('click',()=>dispatch().catch(handle))
  return {render,controls,prioritize(id){draft().room=id}}
}
