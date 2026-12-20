'use strict'
// One shared conversation per project. Earlier personal Q&A is fetched only
// on request and never enters the shared timeline, notes or task drafts.
window.setupProjectCoordinator=function({
  q,esc,ico,focus,tag,polish,markup,setText,name,time,modelName,handle,action,api,download,
  current,open,refreshControls
}){
  const page=q('.coordinator'),reader=q('.coordReading'),field=q('.coordQuestion')
  const who=q('.activityWho'),dialog=q('.taskDialog'),source=q('#task-source')
  const task=q('#task-body'),title=q('#task-title'),send=q('[data-do=dispatch]')
  const drafts=new Map(),pending=new Set()
  const archive=q('.archiveDialog'),archiveList=q('.archiveList'),older=q('[data-do=olderChat]')
  let project,taskProject,sources=[],ready=false,conversation=[],scrollToReply=false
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

  const reference=q('.discussionDialog')
  function cite(entry,linkDiscussions=true){
    const node=document.createElement('div')
    node.className='coordText markdown'
    node.innerHTML=window.renderResearchReply(entry.reply)
    const walk=document.createTreeWalker(node,NodeFilter.SHOW_TEXT),nodes=[]
    const allowed=new Set(idsFor(entry))
    while(walk.nextNode()){
      const n=walk.currentNode
      if(!n.parentElement.closest('pre,code,math,a,button')&&/\[|discussion/i.test(n.data))nodes.push(n)
    }
    for(const n of nodes){
      const parts=[]
      let from=0
      for(const match of n.data.matchAll(/\[([1-9]\d{0,4})\]|\bdiscussion\s*#?([1-9]\d*)\b/gi)){
        const b=document.createElement('button')
        if(match[2]){
          if(!linkDiscussions||!(Number(match[2])<=entry.throughDiscussion))continue
          b.dataset.reference=match[2]
          b.textContent=match[0]
          b.title='Discussion '+match[2]
          b.setAttribute('aria-haspopup','dialog')
        }else{
          const s=entry.sources[Number(match[1])-1]
          if(!allowed.has(s))continue
          b.dataset.origin=s.room
          b.dataset.point=s.point
          b.textContent=match[1]
          b.title=refLabel(s)
        }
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
      return '<div class="running"><div class="recent">'+esc(entry.progress||label)+'…'+fee(entry)+stop+'</div></div>'
    }
    const reason={failed:'The request failed.',interrupted:'Interrupted by a server restart.',stopped:'Request stopped.'}[entry?.status]
    return reason?'<p class="quiet coordPartial">'+reason+fee(entry)+'</p>':''
  }
  // A first visit never starts a billable run. Summarize the shared notes
  // and link to the latest results while the team has no current AI brief.
  function overview(c,saved){
    const m=c.memory,rooms=m.threads
    const clip=(text,max)=>{
      text=text.replace(/\s+/g,' ').trim()
      return esc(text.length>max?text.slice(0,max).trimEnd()+'…':text)
    }
    const notes=keys.filter(k=>m[k]?.trim()).map(k=>
      '<p><strong>'+sections[k]+'</strong> '+clip(m[k],250)+'</p>').join('')
    const changes=[]
    if(c.newResults)changes.push(count(c.newResults,'new result'))
    if(c.newDiscussions)changes.push(count(c.newDiscussions,'new discussion'))
    let html=saved?'<p class="coordPartial quiet">'+(changes.length?
      changes.join(' and ')+' since this brief.':'Shared notes have changed since this brief.')+'</p>':''
    if(!saved&&rooms.length)html+='<p class="quiet">'+count(c.completed,'result')+' in '+count(rooms.length,'research thread')+'</p>'
    if(notes)html+='<div class="coordNotes">'+notes+'</div>'
    const changed=new Set(c.activity.filter(a=>a.sinceBrief).map(a=>a.point))
    const recent=rooms.filter(t=>!saved||changed.has(t.point)).slice(0,saved?1:3)
    for(const t of recent){
      html+='<button class="coordResult" data-origin="'+t.room+'" data-point="'+t.point+'">'+
        '<span class="bar">'+tag(t.author)+'<strong class="grow">'+esc(t.title)+'</strong>'+ico('open')+'</span>'+
        '<span><b>'+esc(owner(t))+'</b> · '+clip(t.question,116)+'</span>'+
        '<span class="resultExcerpt">'+clip(t.reply,180)+'</span></button>'
    }
    if(rooms.length>recent.length&&!saved)html+='<button class="link" data-do="memory">See all '+rooms.length+' threads in project memory '+ico('open')+'</button>'
    if(!saved&&!rooms.length&&!notes&&!c.discussions)html+='<p>Ask the coordinator about your project, or start a research thread. The team’s results will appear here.</p>'+
      '<button class="link" data-room="'+c.project+'">Open first thread '+ico('open')+'</button>'
    if(c.newDiscussions||(!saved&&c.discussions)){
      const last=c.chat.findLast(e=>e.status==='done')
      if(last){
        const reply=document.createElement('div')
        reply.innerHTML=window.renderResearchReply(last.reply)
        // Keep heading and paragraph boundaries in the plain-text excerpt.
        for(const el of reply.querySelectorAll('p,li,h1,h2,h3,h4,br'))el.after(' ')
        html+='<button class="coordResult" data-discussion="'+last.number+'">'+
          '<span class="bar">'+tag(last.actor)+'<strong class="grow">Latest discussion · '+esc(author(last))+'</strong>'+ico('down')+'</span>'+
          '<span>'+clip(last.question,120)+'</span><span class="resultExcerpt">'+clip(reply.textContent,180)+'</span></button>'
      }
    }
    return html
  }
  function showBrief(c){
    const section=q('.coordBrief')
    const key=JSON.stringify([c.project,c.shared,c.completed,c.discussions,c.memory?.revision,c.brief,c.previousBrief])
    if(section.key===key)return
    section.key=key
    if(c.shared!==true){
      section.innerHTML='<p>Update the Roundtable server to 1.4 or later, then refresh to open the shared coordinator.</p>'
      return
    }
    const latest=c.brief,saved=latest?.status==='done'?latest:c.previousBrief
    const available=c.completed||c.discussions||keys.some(k=>c.memory[k]?.trim())
    const generate=available&&!running(latest)&&(!saved||saved.stale||latest?.status!=='done')
    const button=generate?'<button class="coordMake" data-do="brief">'+(saved?'Update brief':'Generate brief')+'</button>':''
    let html='<div class="bar"><h3 class="grow">'+(saved?'Shared brief':'Project overview')+'</h3>'+button+'</div>'+
      feedback(latest,'Preparing the project brief')
    if(!saved||saved.stale)html+=overview(c,saved)
    if(saved){
      html+='<p class="quiet">Requested by '+esc(author(saved))+' · '+stamp(saved)+fee(saved)+'</p>'+cite(saved)
    }else if(generate){
      html+='<p class="quiet briefCost">Generate a shared brief of findings, decisions and open questions. '+esc(costs())+'</p>'
    }
    section.innerHTML=html
  }
  function author(entry){
    const label=entry.author||name(entry.actor)
    const collision=!current().names[entry.actor]||Object.values(current().names).filter(n=>n===label).length>1
    return label+(collision&&entry.speaker?' · '+entry.speaker:'')+(entry.actor===current().actor?' (you)':'')
  }
  function renderRow(row,entry){
    const label=author(entry)
    const key=JSON.stringify([entry,label])
    if(row.key===key)return
    row.key=key
    const mine=entry.actor===current().actor
    const number=entry.number?'Discussion '+entry.number:''
    row.className=mine?'':'coordPeer'
    let html='<div class="userRow"><div class="userStack">'+
      '<div class="by">'+tag(entry.actor)+'<strong>'+esc(label)+'</strong><time>'+stamp(entry)+'</time></div>'+
      '<div class="prompt">'+esc(entry.question)+'</div></div></div>'+
      '<div class="reply"><div class="reply-title">'+ico('model')+'Coordinator'+
      '<span class="quiet">'+number+(running(entry)?'':fee(entry))+'</span></div>'+
      feedback(entry,'Checking project records')
    if(entry.status==='done'){
      html+=cite(entry)
      html+='<button class="coordPlan link" data-do="plan">'+ico('new')+(entry.task?'Start research':'Delegate from here')+'</button>'
    }else if(!running(entry)&&mine)html+='<button class="link" data-do="retryCoord">Edit question</button>'
    row.innerHTML=html+'</div>'
  }
  function showMessages(){
    const list=q('.coordMessages')
    if(!conversation.length){
      markup(list,data().shared===true?'<button class="coordSuggest" data-do="suggest">'+
        (data().completed?'Which results should I look at first?':'What should I know about this project?')+' '+ico('up')+'</button>':'')
      return
    }
    // Keep rendered answers and selections intact on progress and presence updates.
    if(list.rendered!=null){list.replaceChildren();list.rendered=null}
    const rows=new Map([...list.children].map(row=>[row.dataset.entry,row]))
    for(const [i,entry] of conversation.entries()){
      const row=rows.get(entry.id)||document.createElement('article')
      row.dataset.entry=entry.id
      if(list.children[i]!==row)list.insertBefore(row,list.children[i]||null)
      rows.delete(entry.id)
      renderRow(row,entry)
    }
    for(const row of rows.values())row.remove()
  }
  function syncMessages(c){
    // Keep already loaded pages as the newest window slides forward.
    const chat=c.shared===true?c.chat:[]
    const at=conversation.findIndex(e=>e.id===chat[0]?.id)
    if(at>0&&c.hasEarlier)conversation=conversation.slice(0,at).concat(chat)
    else{
      conversation=chat
      older.hidden=!chat.length||!c.hasEarlier
    }
    showMessages()
  }
  const atEnd=()=>reader.scrollHeight-reader.scrollTop-reader.clientHeight<50
  function updateJump(){
    const bar=q('.coordJump')
    bar.hidden=!conversation.length||reader.scrollHeight<=reader.clientHeight+bar.offsetHeight+55
    if(!bar.hidden){
      const b=bar.firstElementChild
      b.dataset.target=atEnd()?'top':'last'
      setText(b,atEnd()?'↑  Project overview':'↓  Latest message')
    }
  }
  reader.addEventListener('scroll',updateJump)
  new ResizeObserver(updateJump).observe(reader)

  let historyEpoch=0,archiveBefore
  async function historyPage(personal){
    const button=personal?q('[data-do=olderArchive]'):older
    const epoch=historyEpoch
    const query=new URLSearchParams({project})
    const before=personal?archiveBefore:conversation[0]?.id
    if(before)query.set('before',before)
    if(personal)query.set('archive','1')
    button.disabled=true
    if(personal)q('.archiveDialog .problem').hidden=true
    try{
      const {entries,hasEarlier}=await api('project-history?'+query)
      if(epoch!==historyEpoch||project!==data().project||data().shared!==true)return
      if(!personal&&before!==conversation[0]?.id)return
      button.hidden=!hasEarlier
      if(personal){
        // This detached archive has no reply, task or citation actions.
        if(!before)archiveList.replaceChildren()
        archiveBefore=entries[0]?.id
        archiveList.insertAdjacentHTML('afterbegin',entries.map(e=>
          '<article><div class="quiet">'+stamp(e)+'</div><p class="prompt">'+esc(e.question)+'</p>'+
          '<div class="markdown">'+(e.reply?window.renderResearchReply(e.reply):esc(e.status))+'</div></article>').join(''))
        if(!archiveList.childElementCount)setText(archiveList,'No archived questions.')
      }else{
        const first=q('.coordMessages article')
        const y=first?.getBoundingClientRect().top
        conversation=entries.concat(conversation)
        showMessages()
        polish()
        if(first)reader.scrollTop+=first.getBoundingClientRect().top-y
        updateJump()
      }
    }catch(error){
      if(epoch!==historyEpoch)return
      button.hidden=false
      if(personal&&!before)archiveList.replaceChildren()
      handle(error)
    }finally{button.disabled=false}
  }
  archive.addEventListener('close',()=>{
    historyEpoch++
    archiveBefore=null
    archiveList.replaceChildren()
  })
  q('[data-do=olderArchive]').addEventListener('click',()=>historyPage(true))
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
    const follow=!opening&&atEnd()&&reader.scrollTop>0
    const last=conversation.at(-1)?.id
    if(opening){
      historyEpoch++
      if(archive.open)archive.close()
      if(reference.open)reference.close()
      conversation=[]
      scrollToReply=false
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
    q('[data-do=archive]').hidden=c.shared!==true||!c.archiveCount
    if(c.shared!==true&&archive.open)archive.close()
    syncMessages(c)
    activity()
    setText(q('.coordCost'),costs())
    polish()
    if(opening)reader.scrollTop=0
    else if(follow||(scrollToReply&&last!==conversation.at(-1)?.id)){
      reader.scrollTop=reader.scrollHeight
      scrollToReply=false
    }
    updateJump()
  }
  function controls(value=ready){
    ready=value
    q('.coordMemory').disabled=!ready
    memoryControls()
    const c=data(),p=current().policy
    const runningCount=current().rooms.filter(r=>r.busy).length+c.running
    const busy=p.maxParallel>0&&runningCount>=p.maxParallel
    const blocked=p.paused||p.reached||p.reserveBlocked||busy
    const active=c.chat.find(running)
    const waiting=active||running(c.brief)||pending.has('coordinator'+project)
    field.disabled=c.shared!==true
    const hint=q('.coordWait')
    const reason=c.blocked?'Coordinator offline. Ask the lab operator to check permissions and saved session state.':
      p.reserveBlocked?'Insufficient lab budget for another run.':
      waiting?(active?'Replying to '+author(active):running(c.brief)?'Preparing the brief':'Sending')+'. You can keep drafting.':
      busy?'Waiting for a lab run to finish.':''
    hint.hidden=!reason
    setText(hint,reason)
    q('[data-do="coordinate"]').disabled=!ready||field.disabled||blocked||c.blocked||waiting||!field.value.trim()
    const brief=q('[data-do="brief"]')
    if(brief)brief.disabled=!ready||blocked||c.blocked||waiting
    const wait=q('.taskWait')
    wait.hidden=ready&&!blocked
    if(!wait.hidden)setText(wait,!ready?'Waiting for connection.':p.paused?'New runs are paused.':
      p.reached||p.reserveBlocked?'The lab budget cannot cover a new run.':'Waiting for a lab run to finish.')
    send.disabled=!ready||blocked||pending.has('dispatch'+project)||!task.value.trim()||project!==taskProject
  }
  async function request(isBrief){
    const d=draft(),question=d.body
    const lock='coordinator'+project
    if(data().shared!==true||data().blocked||pending.has(lock))return
    const cmd=isBrief?{kind:'brief',project}:{kind:'projectAsk',project,body:question,...(d.room?{room:d.room}:{})}
    pending.add(lock)
    controls()
    if(isBrief)reader.scrollTop=0
    else scrollToReply=true
    try{
      await action(cmd)
      if(!isBrief&&d.body===question){
        d.body=''
        if(cmd.project===project)field.value=''
      }
    }catch(error){
      if(cmd.project===project)scrollToReply=false
      throw error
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
    const earlier=entry?conversation.slice(0,conversation.indexOf(entry)):conversation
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
    // can also pick up the preceding shared answer's citation.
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
    if(button.dataset.reference){
      const number=Number(button.dataset.reference),epoch=historyEpoch
      const entry=conversation.find(e=>e.number===number)||
        await api('project-discussion?'+new URLSearchParams({project,number}))
      if(epoch!==historyEpoch||page.hidden||project!==data().project||entry.number!==number||reference.open)return
      setText(q('#discussion-heading'),'Discussion '+number)
      const body=q('.discussionSource')
      body.innerHTML='<div class="quiet">'+esc(author(entry))+' · '+stamp(entry)+'</div>'+
        '<div class="prompt">'+esc(entry.question)+'</div><strong>Coordinator</strong>'+cite(entry,false)
      reference.showModal()
      body.scrollTop=0
      polish()
    }
    if(button.dataset.origin){
      if(reference.open)reference.close()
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
    if(button.dataset.discussion){
      const i=conversation.findIndex(e=>e.number===Number(button.dataset.discussion))
      const row=q('.coordMessages').children[i]
      if(row){row.tabIndex=-1;focus(row);row.scrollIntoView({block:'start'})}
    }
    if(cmd==='jumpCoord')reader.scrollTop=button.dataset.target==='top'?0:reader.scrollHeight
    if(cmd==='olderChat')await historyPage(false)
    if(cmd==='archive'){
      q('[data-do=olderArchive]').hidden=true
      setText(archiveList,'Loading earlier questions…')
      archive.showModal()
      await historyPage(true)
    }
    if(cmd==='delegate')delegate()
    if(cmd==='clearFocus'){draft().room=null;render(false);focus(field)}
    const entry=conversation.find(e=>e.id===button.closest('[data-entry]')?.dataset.entry)
    if(cmd==='plan'&&entry)delegate(entry)
    if(cmd==='retryCoord'||cmd==='suggest'){
      if(!field.value)field.value=draft().body=entry?.question||button.textContent.trim()
      controls()
      focus(field)
    }
  }
  page.addEventListener('click',e=>click(e).catch(handle))
  reference.addEventListener('click',e=>click(e).catch(handle))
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
