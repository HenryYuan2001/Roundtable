(()=>{
const root=document.getElementById('tc-room')
const q=s=>root.querySelector(s), all=s=>Array.from(root.querySelectorAll(s))
const shell=q('.shell'), qa=q('.question'), say=q('.say')
const paths={
lock:'M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM8 10V7a4 4 0 0 1 8 0v3m-4 5v2',
plus:'M12 5v14M5 12h14',
bring:'M12 16V3m-5 8 5 5 5-5M3 12v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7',
link:'M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 4a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
copy:'M9 7h9a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3ZM3 16V6a3 3 0 0 1 3-3h9',
download:'M12 15V3m-5 5 5-5 5 5M4 13v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6',
settings:'M4 6h5m4 0h7M4 12h10m4 0h2M4 18h2m4 0h10M13 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM18 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM10 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
right:'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm10 0v16',
meter:'M3 17a10 10 0 1 1 18 0M12 15l5-7m-3 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
moon:'M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z',
sun:'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5m-2 7a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z',
screen:'M3 4h18v13H3ZM7 21h10m-5-4v4',
model:'M10 4a1 1 0 0 1 2 0c.8 5 2 6 7 7a1 1 0 0 1 0 2c-5 1-6 2-7 7a1 1 0 0 1-2 0c-1-5-2-6-7-7a1 1 0 0 1 0-2c5-1 6-2 7-7Zm9-2v5m-2.5-2.5h5',
search:'M10 17a7 7 0 1 1 0-14 7 7 0 0 1 0 14Zm5-2 6 6',
fork:'M6 8a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5Zm0 13a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5ZM6 8v8m12-8a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5Zm0 0q0 5-6 5t-6 3',
open:'M7 17 18 6m-10 0h10v10',
panel:'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM9 4v16',
new:'M13 4H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-7M17.5 3.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z',
folder:'M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
chat:'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-3a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2ZM8 9h8m-8 4h5',
users:'M2 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1M9 11a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7ZM16 4a3.6 3.6 0 0 1 0 7M18 14a5 5 0 0 1 4 5v1',
terminal:'M4 5l7 7-7 7m9 0h7',up:'M12 20V4M5 11l7-7 7 7',
reply:'M9 5l-6 6 6 6M3 11h10a7 7 0 0 1 7 7v1',close:'M6 6l12 12M18 6 6 18',ok:'M4 12l5 5L20 6',
book:'M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM8 3v18m3-13h6m-6 4h4',
page:'M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm7 0v6h6M9 13h6m-6 4h4',
picture:'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM3 17l6-6 5 5 3-3 4 4M17 9a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0Z',
down:'M6 9l6 6 6-6',laptop:'M4 17V6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v11M2 19h20'
}
const ico=i=>'<span class="ic" data-i="'+i+'"></span>'
function polish(){
  all('.ic:empty').forEach(e=>e.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[e.dataset.i]+'"/></svg>')
}
function setText(e,value){
  if(e.textContent!==value)e.textContent=value
}
function markup(e,html){
  if(e.rendered===html)return
  e.innerHTML=html
  e.rendered=html
}
function esc(t){let e=document.createElement('span');e.textContent=String(t);return e.innerHTML}
const name=id=>state.names[id]||'Lab'
const initials=id=>name(id).trim().split(/\s+/).slice(0,2).map(n=>Array.from(n)[0]).join('').toUpperCase()
const tone=id=>Array.from(id||'').reduce((n,ch)=>n+ch.codePointAt(0),0)%6
const tag=u=>'<span class="av c'+tone(u)+'">'+esc(initials(u))+'</span>'
const time=ms=>new Date(ms).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'})
let state,token,paired,google,online=false,creating=false
let cur,target=new URLSearchParams(location.search).get('room')||'cycle'
let coordinating=false,wantCoordinator=new URLSearchParams(location.search).get('coordinator')==='1'
let createProject=false
let jump,filter='all',poll,forkPoint
const view=crypto.randomUUID()
const people=q('.people'),start=q('.start'),search=q('.find input')
let narrow=root.clientWidth<768,discussion=!narrow,vanish=false
const drafts=new Map(),files=new Map(),pending=new Set()
const room=()=>state?.rooms.find(r=>r.id===cur)
const study=()=>state?.projects?.find(p=>p.id===room()?.project)
function draft(){
  if(!drafts.has(cur))drafts.set(cur,{q:'',s:'',refs:[]})
  return drafts.get(cur)
}
const focus=e=>e.focus({preventScroll:true})
function warn(message=''){
  const box=q('dialog[open] .problem')||q(q('.signin').hidden?'.error':'.loginError')
  box.textContent=message
  box.hidden=!message
}
function signIn(){
  shell.hidden=true
  q('.signin img').src='src/google-sign-in.png'
  q('.signin').hidden=false
  if(new URLSearchParams(location.search).has('login')){
    warn('Sign-in failed. Use the Google account on the lab member list.')
    history.replaceState(null,'','/')
  }
  connected(false,'Sign in to continue')
}
// A shared link needs just the room and view after Google returns to "/".
// Never store the original URL, invitation fragment or a redirect target.
const signInView='roundtable-return-v1'
const validRoom=id=>typeof id==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(id)
function rememberView(){
  try{
    const room=new URLSearchParams(location.search).get('room')
    sessionStorage.removeItem(signInView)
    if(validRoom(room))sessionStorage.setItem(signInView,JSON.stringify({room,coordinator:wantCoordinator,stamp:Date.now()}))
  }catch{} // Storage may be disabled.
}
function restoreView(signedIn){
  try{
    const saved=sessionStorage.getItem(signInView)
    sessionStorage.removeItem(signInView)
    if(!signedIn||location.search||location.hash||!saved)return
    const item=JSON.parse(saved),age=Date.now()-item.stamp
    if(validRoom(item.room)&&age>=0&&age<600000){
      target=item.room
      wantCoordinator=item.coordinator===true
    }
  }catch{}
}
function connected(value,label){
  online=value
  all('.status').forEach(e=>{setText(e,label);e.classList.toggle('live',online)})
  controls()
}
function memberHeaders(){
  const headers={}
  if(token)headers.Authorization='Bearer '+token
  if(google&&state)headers['X-Team-Member']=state.actor
  return headers
}
async function api(route,payload,signal){
  const headers=memberHeaders()
  if(payload)headers['Content-Type']='application/json'
  const response=await fetch('/api/'+route,{headers,method:payload?'POST':'GET',
    body:payload?JSON.stringify(payload):undefined,signal:signal||AbortSignal.timeout(payload?10000:25000)})
  const result=await response.json()
  if(!response.ok)throw Object.assign(new Error(result.error),{status:response.status})
  return result
}
function layout(){
  shell.classList.toggle('noroom',!discussion)
  q('.discuss').setAttribute('aria-pressed',discussion)
  q('.toggleLabel').textContent=narrow&&discussion?'Research':'Discussion'
  q('.discuss').setAttribute('aria-label',discussion?'Hide discussion':'Show discussion')
  shell.classList.toggle('norail',vanish)
}
const menu=q('#model-menu')
const effortName=key=>({none:'None',minimal:'Minimal',low:'Low',medium:'Medium',high:'High',xhigh:'Extra high',max:'Max'})[key]||key
function modelName(id){
  if(id==='demo-only')return 'Local demo'
  return id.replace(/^gpt-([\d.]+)-([a-z])([a-z]+)$/i,(_,v,first,rest)=>'GPT-'+v+' '+first.toUpperCase()+rest)
}
function answerLabel(a){
  if(a.source)return 'Imported answer · '+a.source
  if(state.mode==='demo-only'){
    if(!a.model||a.model==='demo-only')return 'Local calculator'
    return 'Local calculator · Preview of '+modelName(a.model)+' / '+effortName(a.reasoningEffort)
  }
  return a.model?modelName(a.model)+' · '+effortName(a.reasoningEffort):'Codex'
}
let options,openMenu
function choice(){
  if(!options?.models.length||!cur)return null
  const d=draft()
  if(!d.choice)d.choice={model:options.model,reasoningEffort:options.reasoningEffort}
  return d.choice
}
function describeRates(rates){
  return 'Per 1M tokens · $'+rates.input+' input · $'+rates.cached+' cached · $'+rates.output+' output'
}
function updateChoice(){
  const c=choice()
  const enabled=online&&!!c&&cur===target&&!pending.has('ask'+cur)
  q('.selectModel').disabled=q('.selectEffort').disabled=!enabled
  q('.selectModel .chevron').hidden=!c
  q('.selectEffort').hidden=!c||c.model==='demo-only'
  q('.priceLine').hidden=true
  if(!c)return
  const current=options.models.find(p=>p.model===c.model)
  q('.model').textContent=(options.preview&&c.model!=='demo-only'?'Preview · ':'')+modelName(c.model)
  q('.effort').textContent=effortName(c.reasoningEffort)
  if(current?.rates){
    q('.priceLine').textContent='Next turn · '+describeRates(current.rates)
    q('.priceLine').hidden=false
  }
}
function hideOptions(returnFocus=false){
  const b=openMenu
  openMenu=null
  menu.hidden=true
  menu.replaceChildren()
  if(b)b.setAttribute('aria-expanded','false')
  if(b&&returnFocus)focus(b)
}
function showOptions(trigger){
  if(openMenu===trigger)return hideOptions(true)
  hideOptions()
  const c=choice()
  if(!c||trigger.disabled)return
  openMenu=trigger
  const models=trigger.dataset.choice==='model'
  const current=options.models.find(p=>p.model===c.model)
  const heading=models?'Model':'Reasoning effort'
  trigger.setAttribute('aria-expanded','true')
  menu.setAttribute('aria-label',heading)
  menu.innerHTML='<span class="menuTitle">'+heading+'</span>'
  const descriptions={
    none:'No reasoning effort',minimal:'Minimal reasoning',low:'Quick questions',
    medium:'Everyday research',high:'Deeper analysis',xhigh:'Demanding problems',max:'Highest fixed reasoning effort'
  }
  const rows=models?options.models:current.efforts
  for(const row of rows){
    const b=document.createElement('button')
    const value=models?row.model:row
    const active=value===c[trigger.dataset.choice]
    b.setAttribute('aria-pressed',active)
    b.dataset.value=value
    const subtitle=models?(row.rates?describeRates(row.rates):value==='demo-only'?'Offline cycle calculator':'Preview only'):descriptions[value]
    b.innerHTML='<span class="pickText">'+esc(models?modelName(value):effortName(value))+
      (subtitle?'<small>'+esc(subtitle)+'</small>':'')+'</span>'+(active?ico('ok'):'')
    b.onclick=e=>{
      e.stopPropagation()
      if(!active){
        const next=models?{model:value,reasoningEffort:row.efforts.includes(c.reasoningEffort)&&c.model!=='demo-only'?c.reasoningEffort:row.defaultEffort}:
          {model:c.model,reasoningEffort:value}
        draft().choice=next
        if(models&&c.model!=='demo-only'&&next.model!=='demo-only'&&next.reasoningEffort!==c.reasoningEffort){
          toast('Reasoning set to '+effortName(next.reasoningEffort)+' for '+modelName(next.model))
        }
      }
      hideOptions()
      updateChoice()
      focus(qa)
    }
    menu.append(b)
  }
  const hint=document.createElement('span')
  hint.className='menuHint'
  hint.textContent=options.preview?'Local preview. Every option uses the offline calculator. No API charges.':
    'Your next question in this thread. Higher effort can take longer and cost more.'
  menu.append(hint)
  menu.hidden=false
  polish()
  focus(menu.querySelector('[aria-pressed=true]')||menu.querySelector('button'))
}
menu.addEventListener('keydown',ev=>{
  const rows=all('#model-menu button')
  const index=rows.indexOf(document.activeElement)
  if(ev.key==='Escape'){hideOptions(true);ev.preventDefault()}
  if(['ArrowDown','ArrowUp','Home','End'].includes(ev.key)){
    ev.preventDefault()
    const n=ev.key==='Home'?0:ev.key==='End'?rows.length-1:(index+(ev.key==='ArrowDown'?1:-1)+rows.length)%rows.length
    rows[n].focus()
  }
})
for(const type of ['pointerdown','focusin'])document.addEventListener(type,e=>{
  if(openMenu&&!menu.contains(e.target)&&!e.target.closest('[data-choice]'))hideOptions()
})
function waitReason(r){
  if(!r||state.policy.paused||state.policy.reached)return ''
  if(r.summary?.status==='running')return 'Summarizing this thread. You can send your draft when the summary is ready.'
  const active=r.turns.at(-1)
  if(active?.status==='running'){
    const who=active.actor===state.actor?'you':name(active.actor)
    return 'Replying to '+who+'. You can send your draft after this turn.'
  }
  if(state.policy.reserveBlocked)return 'The lab cannot reserve funds for another run. You can still draft or discuss.'
  if(state.policy.maxParallel>0&&state.rooms.filter(t=>t.busy).length+state.coordinator.running>=state.policy.maxParallel)
    return 'The lab is busy. You can draft now and send when a run finishes.'
  return ''
}
function controls(){
  updateChoice()
  const ready=online&&!!room()&&target===cur
  const reason=waitReason(room()),hint=q('#draft-hint')
  hint.hidden=!reason
  setText(hint,reason)
  const blocked=state?.policy.paused||state?.policy.reached
  qa.disabled=say.disabled=!room()||target!==cur
  q('.roster').disabled=!state
  q('.upload').disabled=!ready||!project?.data||!!room()?.busy||!!project?.uploading
  all('[data-do="newProject"],[data-do="new"],[data-do="import"],[data-do="transferOut"]').forEach(b=>b.disabled=!ready||creating)
  q('[data-do="post"]').disabled=!ready||pending.has('post'+cur)||!say.value.trim()
  const unavailable=!ready||blocked||!!reason||!!room()?.busy||pending.has('summary'+cur)||pending.has('ask'+cur)
  q('[data-do="ask"]').disabled=unavailable||(!qa.value.trim()&&!draft().refs.length)
  q('[data-do="summary"]').disabled=unavailable
  if(coordinating)coordinator.controls(ready)
  polish()
}
function reference(){
  const refs=draft().refs
  markup(q('.quotes'),refs.map(id=>{
    const p=room().posts.find(m=>m.id===id)
    if(!p)return ''
    return '<div class="quote"><div class="grow"><div class="attr">'+esc(name(p.actor))+' · Lab discussion</div>'+esc(p.body)+'</div><button class="iconButton" data-remove="'+id+'" aria-label="Remove quote">'+ico('close')+'</button></div>'
  }).join(''))
  qa.placeholder=refs.length?'Add a question or send the quote…':'Ask a research question…'
  all('.take').forEach(b=>{
    const yes=refs.includes(b.dataset.take)
    b.setAttribute('aria-pressed',yes)
    markup(b,ico(yes?'ok':'reply')+(yes?'Added to draft':'Quote in thread'))
  })
  controls()
}
function resultPreview(file){
  if(!file?.content)return ''
  const data=file.content.trim().split(/\r?\n/).slice(1).map(row=>row.split(',').map(Number))
  if(data.length<2)return ''
  const [n,k,,,best]=data.slice(1).reduce((a,b)=>a[4]<=b[4]?a:b)
  if(!Number.isInteger(n)||n<6||n>40||!Number.isInteger(k)||!Number.isFinite(best))return ''
  const point=i=>[35+27*Math.cos(i*2*Math.PI/n-.92),35+27*Math.sin(i*2*Math.PI/n-.92)]
  const [x,y]=point(0),[u,v]=point(k)
  const dots=Array.from({length:n},(_,i)=>{
    const [a,b]=point(i)
    return '<circle cx="'+a+'" cy="'+b+'" r="'+(i===0||i===k?3.8:n>22?1.7:2.5)+'" fill="currentColor"/>'
  }).join('')
  return '<svg class="cycle" viewBox="0 0 70 70" role="img" aria-label="Cycle with a shortest-mean shortcut between vertices 0 and '+k+'"><circle cx="35" cy="35" r="27" fill="none" stroke="currentColor" stroke-width="1.2" opacity=".58"/><path d="M'+x+' '+y+'L'+u+' '+v+'" stroke="currentColor" stroke-width="2.1"/>'+dots+'</svg>'
}
const previews=new Set()
function preview(){
  const item=room()?.turns.findLast(a=>a.file)
  if(!item||previews.has(item.id)||files.has(item.id))return
  previews.add(item.id)
  api('files/'+item.id).then(file=>{
    if(!files.has(item.id))files.set(item.id,file)
    if(room()?.turns.some(t=>t.id===item.id)){showTurns(false);secondary()}
  }).catch(()=>previews.delete(item.id))
}
function attachment(a){
  if(!a.file)return ''
  const file=files.get(a.id)
  let html='<button class="attachment" data-file="'+a.id+'" aria-expanded="'+!!file?.open+'">'+(resultPreview(file)||'<span class="book">'+ico('book')+'</span>')+'<span class="file">'+esc(a.file)+'<small>Experiment results · '+(file?.open?'Close table':'Preview table')+'</small></span>'+ico('down')+'</button>'
  if(!file?.open)return html
  // The local calculator only writes numeric rows, always with this schema.
  const rows=file.content.trim().split(/\r?\n/).slice(1).map(row=>{
    const [,edge,,,mean,diameter]=row.split(',')
    return '<tr><td>'+(edge?'0 – '+esc(edge):'None')+'</td><td>'+Number(mean).toFixed(4)+'</td><td>'+esc(diameter)+'</td></tr>'
  }).join('')
  const notebook=a.id==='sample'?'<button class="link" data-do="notebook">Download notebook</button>':''
  return html+'<table class="miniTable"><thead><tr><th>Edge</th><th>Mean distance</th><th>Diameter</th></tr></thead><tbody>'+rows+'</tbody></table><button class="link" data-save="'+a.id+'">Download CSV</button>'+notebook
}
function turn(a,forks){
  const refs=a.quotes.map(p=>'<div class="cited">'+esc(p.author)+' · '+esc(p.body)+'</div>').join('')
  const status={failed:'This request could not be completed. Check the service and usage.',stopped:'Stopped',interrupted:'Interrupted by a server restart.'}
  const stop=a.status==='running'&&a.actor===state.actor?'<button class="link" data-stop="'+a.id+'">Stop</button>':''
  const branch='<div class="branch"><button data-copy="'+a.id+'" title="Copy answer" aria-label="Copy answer">'+ico('copy')+'</button><button data-fork="'+a.id+'">'+ico('fork')+'Fork here</button>'+
    forks.map(r=>'<button data-room="'+r.id+'">'+esc(r.title)+ico('open')+'</button>').join('')+'</div>'
  const heading='<div class="reply-title">'+ico('model')+esc(answerLabel(a))+'</div>'
  let reply
  if(a.status==='running'){
    reply='<div class="reply running">'+heading+'<div class="streamText" aria-live="off"></div><div class="recent"><span role="status"></span>'+stop+'</div></div>'
  }else if(a.status==='done'&&a.reply){
    const answer=window.renderResearchReply?window.renderResearchReply(a.reply):esc(a.reply)
    reply='<div class="reply">'+heading+'<div class="text markdown">'+answer+'</div>'+attachment(a)+branch+'</div>'
  }else reply='<div class="quiet recent">'+(status[a.status]||'Answer unavailable.')+'</div>'
  const divider=a.id===room().point?'<div class="inheritedHistoryRow"><div class="inheritedHistoryLine"></div><span class="inheritedHistoryCaption">'+ico('fork')+'Fork starts here</span><div class="inheritedHistoryLine"></div></div>':''
  return '<article class="turn" data-turn="'+a.id+'"><div class="userRow"><div class="userStack"><div class="prompt">'+refs+(a.body?'<div>'+esc(a.body)+'</div>':'')+'</div><div class="by">'+(a.source?'Shared by ':'')+esc(name(a.actor))+'<time>'+time(a.stamp)+'</time><button data-prompt="'+a.id+'" title="Copy question" aria-label="Copy question">'+ico('copy')+'</button></div></div></div>'+reply+divider+'</article>'
}
function post(p){
  return '<div class="post">'+tag(p.actor)+'<div class="grow"><div class="label">'+esc(name(p.actor))+'<time>'+time(p.stamp)+'</time></div><div class="text">'+esc(p.body)+'</div><button class="take" data-take="'+p.id+'"></button></div></div>'
}
function fill(selector,html,goEnd=false){
  const e=q(selector)
  if(e.rendered===html&&!goEnd)return
  const bottom=e.scrollHeight-e.clientHeight-e.scrollTop<65
  e.innerHTML=html
  e.rendered=html
  if(goEnd||bottom)e.scrollTop=e.scrollHeight
}
let tab='chat',toastTimer
function toast(text){
  const t=q('#toast')
  t.textContent=text
  t.hidden=false
  clearTimeout(toastTimer)
  toastTimer=setTimeout(()=>t.hidden=true,2400)
}
let project,webSearch,openPreview
const upload=q('#project-upload')
const environments={
  demo:['Demo','Files are shared with the lab. The demo calculator cannot read them or run Python.'],
  ready:['Ready','Codex starts automatically when you ask a question.'],
  sleeping:['Sleeping','Your files are saved. Ask Codex a question to wake this project.'],
  starting:['Starting…','Codex is preparing this project.'],
  active:['Active','Codex can read and write files in this project.']
}
function bytes(n){
  if(n<1024)return n+' B'
  const unit=n<1048576?1024:1048576
  return Number((n/unit).toFixed(1))+(unit===1024?' KiB':' MiB')
}
function previewType(file){
  if(file.size<=8*1024*1024&&/\.(png|jpe?g)$/i.test(file.path))return 'image'
  if(file.size<=256*1024&&/\.(txt|md|rst|py|r|jl|m|tex|bib|csv|tsv|log|jsonl?|ipynb|ya?ml|toml|sql|js|ts|sh|cpp|c|h|java|html|xml|css)$/i.test(file.path))return 'text'
}
function closePreview(){
  if(!openPreview)return
  const {box,button,url}=openPreview
  if(url)URL.revokeObjectURL(url)
  box.remove()
  button.setAttribute('aria-expanded',false)
  openPreview=null
}
function fileMessage(error){
  return error.status?error.message:'Check your connection and try again.'
}
function projectRow(file,i){
  const kind=previewType(file)
  const path=esc(file.path).replaceAll('"','&quot;')
  const label=ico(kind==='image'?'picture':'page')+'<bdi class="grow" title="'+path+'">'+esc(file.path)+'</bdi><small>'+bytes(file.size)+'</small>'
  const item=kind?'<button class="fileLabel" data-preview="'+i+'" aria-expanded="false" title="Preview file">'+label+ico('down')+'</button>':'<div class="fileLabel">'+label+'</div>'
  return '<div class="projectFile"><div class="bar">'+item+'<button class="iconButton" data-download="'+i+'" aria-label="Download '+path+'" title="Download">'+ico('bring')+'</button></div></div>'
}
async function loadProject(p){
  const request=p.request=new AbortController()
  if(!p.data)markup(q('.projectList'),'<div class="empty">Loading files…</div>')
  try{
    const data=await api('project/files?'+new URLSearchParams({room:p.id}),undefined,AbortSignal.any([request.signal,AbortSignal.timeout(20000)]))
    if(p!==project||request.signal.aborted)return
    closePreview()
    p.data=data
    const total=data.files.reduce((sum,f)=>sum+f.size,0)
    const empty='<div class="empty">'+ico('folder')+'<span>No project files yet</span></div>'
    markup(q('.projectList'),data.files.map(projectRow).join('')||empty)
    setText(q('.fileUsage'),bytes(total)+' of '+bytes(data.maxProjectBytes)+' used · '+bytes(data.maxFileBytes)+' per file · '+data.maxFiles+' files max')
  }catch(error){
    if(p!==project||request.signal.aborted)return
    closePreview()
    p.data=null
    setText(q('.fileUsage'),'')
    markup(q('.projectList'),'<div class="quiet">Could not load files. '+esc(fileMessage(error))+' <button class="link" data-do="retryFiles">Retry</button></div>')
  }
  secondary()
  controls()
}
function projectView(r){
  const status=q('.environment'),info=environments[r.environment]
  const visible=!!info&&tab==='files'
  status.hidden=!info
  q('.projectPane').hidden=!visible
  if(!visible)closePreview()
  if(project&&(project.id!==cur||!info)){
    project.request?.abort()
    project=null
    markup(q('.projectList'),'')
    setText(q('.fileUsage'),'')
    setText(q('.fileNotice'),'')
  }
  if(!info)return
  setText(status,info[0])
  status.dataset.state=r.environment
  status.title=info[1]+(webSearch&&r.environment!=='demo'?' Web search: '+webSearch+'.':'')
  if(visible){
    const hint=r.environment==='demo'?info[1]:'Shared with everyone in your lab. '+info[1]
    setText(q('.projectHint'),hint+(r.busy?' Wait for this turn to finish before uploading.':''))
  }
  // Keep the Files count current when a teammate or Codex saves a new snapshot.
  if(!visible&&!project&&!r.revisionFiles)return
  if(!project||project.revision!==r.revisionFiles){
    if(!project)project={id:cur}
    project.revision=r.revisionFiles
    project.request?.abort()
    loadProject(project)
  }
}
async function fileRequest(route,params,file){
  const headers=memberHeaders()
  if(file)headers['Content-Type']='application/octet-stream'
  const response=await fetch('/api/project/'+route+'?'+new URLSearchParams(params),{
    method:file?'POST':'GET',headers,body:file,signal:AbortSignal.timeout(120000)
  })
  if(!response.ok){
    const result=await response.json().catch(()=>({}))
    throw Object.assign(new Error(result.error||'File request failed.'),{status:response.status})
  }
  return response
}
async function projectFile(button,index,preview){
  const file=project?.data?.files[index]
  if(!file||cur!==target||cur!==project.id)return
  const params={room:cur,path:file.path}
  if(!preview){
    const response=await fileRequest('download',params)
    return download(await response.blob(),file.path.split('/').pop())
  }
  const same=openPreview?.button===button
  closePreview()
  if(same)return
  const box=document.createElement('div')
  const current=openPreview={button,box}
  button.setAttribute('aria-expanded',true)
  box.className='filePreview quiet'
  box.textContent='Loading preview…'
  const row=button.closest('.projectFile')
  row.append(box)
  const reveal=()=>{if(openPreview===current)row.scrollIntoView({block:'nearest'})}
  try{
    const response=await fileRequest('download',params)
    const blob=await response.blob()
    if(openPreview!==current)return
    const kind=previewType({...file,size:blob.size})
    const unavailable=()=>box.textContent='Preview unavailable. Download to view this file.'
    if(kind==='text'){
      const text=await blob.text()
      if(text.includes('\0'))return unavailable()
      const pre=document.createElement('pre')
      pre.textContent=text||'Empty file'
      box.replaceChildren(pre)
      reveal()
    }else if(kind==='image'){
      const header=new Uint8Array(await blob.slice(0,8).arrayBuffer())
      if(openPreview!==current)return
      const type=header[0]===255&&header[1]===216&&header[2]===255?'image/jpeg':
        header.join()==='137,80,78,71,13,10,26,10'?'image/png':null
      if(!type)return unavailable()
      const image=new Image()
      image.alt=file.path
      image.onload=reveal
      image.onerror=unavailable
      image.src=current.url=URL.createObjectURL(blob.slice(0,blob.size,type))
      box.replaceChildren(image)
    }else unavailable()
  }catch(error){box.textContent=fileMessage(error)}
}
upload.addEventListener('change',async()=>{
  const p=project,batch=Array.from(upload.files)
  upload.value=''
  if(!batch.length||!p?.data||upload.dataset.room!==cur||q('.upload').disabled)return
  p.uploading=true
  controls()
  const notice=q('.fileNotice'),limit=p.data.maxFileBytes
  notice.classList.remove('failed')
  let done=0
  try{
    for(const file of batch){
      if(p!==project||target!==p.id){
        toast('Project changed. '+done+' of '+batch.length+' files uploaded.')
        return
      }
      setText(notice,'Uploading '+(done+1)+' of '+batch.length+' · '+file.name)
      if(file.size>limit)throw Object.assign(new Error('File exceeds '+bytes(limit)+'.'),{status:413})
      await fileRequest('upload',{room:p.id,name:file.name},file)
      done++
    }
    if(p===project)setText(notice,done===1?'Uploaded '+batch[0].name:done+' files uploaded.')
  }catch(error){
    const count=batch.length>1?done+' of '+batch.length+' uploaded. ':''
    if(p===project){
      notice.classList.add('failed')
      setText(notice,count+'Could not upload '+batch[done].name+'. '+fileMessage(error))
    }else toast('Upload failed. '+count)
  }finally{
    p.uploading=false
    if(p===project&&done){
      p.request?.abort()
      loadProject(p)
    }
    controls()
  }
})
// Link citations only in rendered prose. Source IDs come from completed turns
// in display order, never from model output, a URL or an unfinished run.
function linkSummarySources(body,turns){
  const walk=document.createTreeWalker(body,NodeFilter.SHOW_TEXT)
  const nodes=[]
  while(walk.nextNode()){
    const n=walk.currentNode
    if(n.data.includes('[')&&!n.parentElement.closest('pre,code,math'))nodes.push(n)
  }
  for(const n of nodes){
    const parts=[]
    let start=0
    for(const m of n.data.matchAll(/\[([1-9]\d{0,6})\]/g)){
      const source=turns[Number(m[1])-1]
      if(!source)continue
      const b=document.createElement('button')
      b.dataset.jump=source.id
      b.textContent=m[1]
      b.title='See exchange '+m[1]+' · '+name(source.actor)
      b.setAttribute('aria-label',b.title)
      parts.push(n.data.slice(start,m.index),b)
      start=m.index+m[0].length
    }
    if(parts.length)n.replaceWith(...parts,n.data.slice(start))
  }
}
function summaryView(r){
  const s=r.summary
  const running=s?.status==='running',stale=s?.status==='stale'
  const button=q('[data-tab="summary"]')
  button.title=running?'Summary in progress':stale?'New replies since the last summary':'Thread summary'
  q('.summaryDot').hidden=!stale&&!running
  q('#thread-summary').hidden=tab!=='summary'
  if(tab!=='summary')return
  const done=r.turns.filter(t=>t.status==='done')
  const saved=!!s?.text,demo=state.mode==='demo-only'
  const count=saved?s.count:done.length
  const exchanges=n=>n+(n===1?' exchange':' exchanges')
  const info=[exchanges(count)]
  if(saved){
    info.push(modelName(s.model||state.mode))
    if(s.by)info.push('Requested by '+name(s.by))
    if(s.stamp)info.push(new Date(s.stamp).toLocaleString('en-US',{dateStyle:'medium',timeStyle:'short'}))
  }
  setText(q('.summaryInfo'),info.join(' · '))
  q('[data-do="copySummary"]').hidden=!saved
  q('.summaryPartial').hidden=!s?.partial
  const failure={failed:'The summary could not be completed.',stopped:'Summary stopped.',interrupted:'Summary interrupted by a server restart.'}[s?.status]
  const meter=q('.summaryEstimate')
  meter.hidden=!Number.isFinite(s?.attemptUsd)
  if(!meter.hidden){
    const label=running?'Current run':failure?'Last attempt':'Summary'
    setText(meter,label+' estimate · $'+s.attemptUsd.toFixed(4))
  }
  const generate=done.length>0&&!running&&(!saved||stale||failure)
  q('.summaryAction').hidden=!generate
  setText(q('.summaryLabel'),failure?'Try again':saved?'Update summary':'Generate summary')
  setText(q('#summary-cost'),demo?'Local demo · No API charges':
    modelName(state.mode)+' · Uses the lab API budget')
  let message=''
  if(running){
    const stop=s.actor===state.actor?'<button class="link" data-stop="'+s.id+'">Stop</button>':''
    message='<div class="running"><div class="recent">Summarizing for '+esc(name(s.actor))+'…'+stop+'</div></div>'
  }else if(!done.length){
    message='You can generate a summary after the first reply. <button class="link" data-do="openChat">Open chat</button>'
  }else if(generate){
    const extra=done.length-count
    if(failure)message=failure+(saved?' The previous version is shown below.':'')
    else if(saved)message=exchanges(extra)+' since the last summary.'
    else message='Catch up on what lab members asked and how '+(demo?'the demo':'Codex')+' responded. Everyone in the lab can read the result. Only completed exchanges and their quotes are included.'
    if(!state.policy.paused&&!state.policy.reached&&waitReason(r)){
      message+='<div class="quiet">'+(r.busy?'Wait for the current reply to finish.':'Wait for a lab run or budget to become available.')+'</div>'
    }
  }
  markup(q('.summaryStatus'),message)
  const body=q('.summaryBody'),sources=q('.summarySources')
  // Repeated presence and meter updates must not disrupt reading or selection.
  const key=[cur,count,s?.stamp].join('/')
  if(body.summaryKey===key)return
  body.summaryKey=key
  body.innerHTML=saved?(window.renderResearchReply?window.renderResearchReply(s.text):esc(s.text)):''
  const covered=done.slice(0,count)
  if(saved)linkSummarySources(body,covered)
  sources.hidden=!count
  sources.open=!saved
  setText(sources.querySelector('summary'),'Source exchanges ('+count+')')
  sources.querySelector('div').innerHTML=covered.map((t,i)=>{
    const excerpt=(t.body||t.quotes[0]?.body||'').slice(0,160).toWellFormed()
    return '<button data-jump="'+t.id+'"><span>'+(i+1)+'</span><span class="grow"><strong>'+
      (t.source?'Shared by ':'')+esc(name(t.actor))+'</strong> '+esc(excerpt)+'</span>'+ico('open')+'</button>'
  }).join('')
}
function secondary(){
  if(!room())return
  const r=room(),assets=r.turns.filter(m=>m.file)
  const related=state.rooms.filter(t=>t.parent===cur||t.id===r.parent)
  projectView(r)
  const fileCount=project?.data?.files.length??0
  q('.numFiles').textContent=fileCount+assets.length+(assets.some(a=>a.id==='sample')?1:0)||''
  q('.numForks').textContent=related.length||''
  all('[data-tab]').forEach(e=>e.setAttribute('aria-pressed',e.dataset.tab===tab))
  const other=q('.secondary')
  other.hidden=tab==='chat'
  q('.main').classList.toggle('browsing',!other.hidden)
  summaryView(r)
  q('.sideItems').hidden=tab==='summary'
  if(other.hidden||tab==='summary')return polish()
  const isFile=tab==='files'
  const items=isFile?assets.map(a=>'<section class="asset">'+attachment(a)+'<small>'+esc(name(a.actor))+' · '+time(a.stamp)+' · <button data-jump="'+a.id+'">Go to turn</button></small></section>').join(''):
    related.map(t=>'<button class="relative" data-room="'+t.id+'">'+ico('fork')+'<span>'+esc(t.title)+'<small>'+(t.id===r.parent?'Original':'Fork')+' · '+esc(name(t.author))+'</small></span>'+ico('open')+'</button>').join('')
  const notebook=isFile&&assets.some(a=>a.id==='sample')?'<button class="relative notebook" data-do="notebook">'+ico('book')+'<span>Cycle-Study.ipynb<small>Reproducible notebook · Python 3</small></span>'+ico('bring')+'</button>':''
  const empty=isFile?'Shared results will appear here.':'Use “Fork here” below an answer to create a branch.'
  const projectPane=isFile&&!!r.environment
  const heading=projectPane?'Conversation attachments':isFile?'Shared files':'Related research'
  markup(q('.sideItems'),projectPane&&!items&&!notebook?'':'<h2>'+heading+'</h2>'+(items+notebook||'<p class="quiet">'+empty+'</p>'))
  polish()
}
function showTab(to){
  if(tab!==to)q('.secondary').scrollTop=0
  tab=to
  secondary()
  if(tab==='chat')showTurns(false)
}
const picker=window.personalPicker
function labSubmission(group=room()?.project){
  const currentActor=state?.actor
  return async cmd=>{
    if(!currentActor||currentActor!==state?.actor)throw Error('Check the current lab account.')
    const result=await api('actions',{...cmd,project:group})
    search.value=''
    filter='all'
    select(result.id)
  }
}
let importTarget
const transfer=window.setupTransfer({
  download,toast,polish,
  submit:cmd=>picker.popup?picker.publish(cmd):importTarget(cmd)
})
const log=q('.log')
const nearBottom=()=>log.scrollHeight-log.clientHeight-log.scrollTop<60
let pinned=true
function latest(){
  if(!log.clientHeight)return
  pinned=nearBottom()
  q('.latest').hidden=pinned
}
function selectingReply(){
  const selection=window.getSelection()
  return selection&&!selection.isCollapsed&&log.contains(selection.anchorNode)
}
log.addEventListener('scroll',latest,{passive:true})
new ResizeObserver(()=>{
  if(pinned&&!selectingReply())log.scrollTop=log.scrollHeight
  latest()
}).observe(log)
function showTurns(reset){
  if(reset)pinned=true
  const follow=pinned&&!selectingReply()
  const turns=room().turns
  if(reset)log.replaceChildren()
  if(!turns.length){
    const hint=state.mode==='demo-only'?'Try “Which edge is best on a 14-node cycle?”':'Questions and replies will be visible to everyone in this lab.'
    if(!log.firstChild)log.innerHTML='<div class="empty">Start a shared investigation<small>'+hint+'</small></div>'
    q('.latest').hidden=true
    return
  }
  if(log.firstElementChild?.classList.contains('empty'))log.replaceChildren()
  const branches=new Map()
  for(const r of state.rooms){
    if(r.parent!==cur)continue
    if(!branches.has(r.point))branches.set(r.point,[])
    branches.get(r.point).push(r)
  }
  // Questions and completed answers are immutable. Keep earlier DOM nodes
  // and selections intact when live progress, costs or presence changes.
  turns.forEach((a,index)=>{
    const forks=branches.get(a.id)||[]
    const key=[a.id,a.status,forks.length,files.has(a.id),!!files.get(a.id)?.open].join('/')
    let node=log.children[index]
    if(node?.turnKey!==key){
      if(node)node.outerHTML=turn(a,forks)
      else log.insertAdjacentHTML('beforeend',turn(a,forks))
      node=log.children[index]
      node.turnKey=key
    }
    if(a.status!=='running')return
    const preview=node.querySelector('.streamText')
    const value=typeof a.preview==='string'?a.preview:''
    // Never parse provisional model text as markup or save it in the draft.
    const text=preview.firstChild
    if(text&&value.startsWith(text.data)){
      if(value.length>text.length)text.appendData(value.slice(text.length))
    }else setText(preview,value)
    setText(node.querySelector('.recent span'),a.progress||'Working…')
  })
  polish()
  if(follow)log.scrollTop=log.scrollHeight
  latest()
}
function list(){
  const query=search.value.toLowerCase().trim()
  const mine=filter==='mine'
  all('[data-filter]').forEach(e=>e.setAttribute('aria-pressed',e.dataset.filter===filter))
  const custom=filter!=='all'&&!mine
  q('.filterTag').hidden=!custom
  if(custom)q('.filterTag').innerHTML=esc(name(filter))+ico('close')
  const groups=new Map(state.projects.map(p=>[p.id,{...p,rooms:[]}]))
  const who=mine?state.actor:filter
  for(const r of state.rooms){
    const group=groups.get(r.project)
    const members=r.contributors||[r.author]
    if(!group||filter!=='all'&&!members.includes(who))continue
    if([group.title,r.title,...members.map(name)].join(' ').toLowerCase().includes(query))group.rooms.push(r)
  }
  const threadRow=r=>{
    const count=state.watching[r.id]?.length||0
    const viewers=count?'<span class="watchers">'+count+' viewing</span>':''
    return '<button class="row thread" data-room="'+r.id+'" aria-current="'+(!coordinating&&r.id===cur)+'"><span>'+
      (r.parent?ico('fork'):'')+esc(r.title)+'</span><small>'+esc(name(r.author))+(r.busy?'<span class="watchers">Running</span>':viewers)+'</small></button>'
  }
  markup(q('.threads'),[...groups.values()].filter(p=>p.rooms.length).map(p=>{
    const label=esc(p.title).replaceAll('"','&quot;')
    return '<section class="projectGroup"><div class="bar">'+
      '<button class="projectHeading" data-coordinator="'+p.id+'" title="Open coordinator for '+label+
      '" aria-current="'+(coordinating&&p.id===room().project)+'">'+ico('folder')+'<span>'+esc(p.title)+'</span></button>'+
      '<button class="iconButton" data-do="new" data-group="'+p.id+'" aria-label="New thread in '+label+'" title="New thread">'+ico('plus')+'</button>'+
      '</div>'+p.rooms.map(threadRow).join('')+'</section>'
  }).join('')||'<div class="empty">No matching research</div>')
  polish()
}
function roster(){
  const watching=state.watching[coordinating?'project:'+study().id:cur]||[]
  const users=Object.keys(state.members)
  q('.memberTotal').textContent=users.length
  const sorted=[...new Set([...watching,state.actor,...users])]
  const present=watching.length?watching:[state.actor]
  markup(q('.roster'),present.slice(0,3).map(tag).join('')+'<span class="viewing">'+present.length+' viewing</span>'+ico('users'))
  q('.roster').title='Lab members · '+users.length+' total'
  if(!people.open)return
  q('#people-title').textContent='Lab members ('+users.length+')'
  markup(q('.memberList'),sorted.map(id=>{
    const here=watching.includes(id)
    const active=Object.keys(state.watching).find(k=>state.watching[k].includes(id))
    const project=state.projects.find(p=>'project:'+p.id===active)
    const where=project?project.title+' · Coordinator':state.rooms.find(r=>r.id===active)?.title
    const status=here?(coordinating?'Viewing this coordinator':'Viewing this thread'):where?'Viewing '+where:'Browse research'
    const link=coordinating?study().id+'&amp;coordinator=1':cur
    const launch=!google&&!paired&&id!==state.actor?'<a class="openAs" href="/?room='+link+'#'+id+'" target="_blank" rel="noopener" aria-label="Open demo tab as '+esc(initials(id)).replaceAll('"','&quot;')+'">'+ico('open')+'</a>':''
    return '<div class="peer"><button data-person="'+id+'">'+tag(id)+'<span>'+esc(name(id))+(id===state.actor?' (you)':'')+'<small class="'+(here?'live':'')+'">'+esc(status)+'</small></span></button>'+launch+'</div>'
  }).join(''))
  polish()
}
const coordinator=window.setupProjectCoordinator({
  q,esc,ico,focus,tag,polish,markup,setText,name,time,modelName,handle,action,download,
  current:()=>state,
  open:(id,point)=>select(id,point),
  refreshControls:()=>controls()
})
function render(reset=false){
  const who=state.actor
  const {paused,reached,limitUsd}=state.policy
  q('.hold').hidden=!paused&&!reached
  setText(q('.hold'),(reached?'Lab estimate reached the threshold.':'New runs are paused.')+' You can still discuss research.')
  q('.limit').hidden=limitUsd===null
  q('.limit').textContent='New runs pause at $'+limitUsd+'. A run in progress may exceed this threshold.'
  const group=study()
  setText(q('.people [data-do=share]'),coordinating?'Copy project link':'Copy thread link')
  shell.classList.toggle('atCoordinator',coordinating)
  q('.coordinator').hidden=!coordinating
  q('.coordNew').hidden=!coordinating
  q('.coordOpen').hidden=coordinating
  q('.discuss').hidden=coordinating
  q('.shareHead').title=coordinating?'Copy project link':'Copy thread link'
  q('.shareHead').setAttribute('aria-label',q('.shareHead').title)
  setText(q('.topic'),coordinating?group.title:room().title)
  const author=room().source?'Imported by '+name(room().author)+' · '+room().source:room().author?'Started by '+name(room().author):'Shared research'
  const groupSize=state.rooms.filter(r=>r.project===group.id).length
  setText(q('.byline'),coordinating?groupSize+(groupSize===1?' thread':' threads')+' · Shared with lab':group.title+' · '+author)
  const parent=state.rooms.find(r=>r.id===room().parent)
  q('.lineage').hidden=!parent
  if(parent)markup(q('.lineage'),ico('fork')+'Forked from <button data-source="'+parent.id+'">'+esc(parent.title)+'</button>')
  all('.currentName').forEach(e=>e.textContent=name(who))
  all('.owner').forEach(e=>{e.textContent=initials(who);e.className='av owner c'+tone(who)})
  if(reset){
    hideOptions()
    qa.value=draft().q
    say.value=draft().s
    history.replaceState(null,'','/?room='+(coordinating?group.id+'&coordinator=1':cur)+(paired||google?'':'#'+who))
  }
  layout()
  for(const key of ['turn','thread','member','group']){
    setText(q('#cost-'+(key==='member'?'user':key)),'$'+room().costs[key].toFixed(4))
  }
  list()
  roster()
  if(reset)tab='chat'
  showTurns(reset)
  secondary()
  if(coordinating)coordinator.render(reset)
  preview()
  fill('.notes',room().posts.map(post).join('')||'<div class="empty">Start the discussion</div>',reset)
  reference()
  if(jump){
    const el=q('[data-turn="'+jump+'"]')
    if(el){el.tabIndex=-1;focus(el);el.scrollIntoView({block:'center'});latest()}
    jump=null
  }
}
function select(id,point,toCoordinator=false){
  shell.classList.remove('railShown')
  if(narrow)discussion=false
  layout()
  jump=point
  wantCoordinator=toCoordinator
  target=id
  if(id===cur){
    coordinating=toCoordinator
    render(true)
    controls()
  }
  controls()
  poll?.abort()
}
async function sync(){
  if(location.protocol==='file:'){
    shell.hidden=false
    warn('Run node server.js in the project directory and open the local address in the terminal.')
    return connected(false,'Local server required')
  }
  const initial=location.hash.slice(1)
  const actor=/^[a-z0-9-]+$/.test(initial)?initial:'maya'
  let invite=initial.startsWith('join=')?initial.slice(5):null
  if(invite)history.replaceState(null,'',location.pathname)
  const key='team-codex-member'
  for(;;){
    try{
      if(!token&&!google){
        const mode=await api('mode')
        webSearch=mode.search
        paired=mode.paired
        google=!!mode.google
        if(google)restoreView(mode.signedIn)
        if(google&&!mode.signedIn)return signIn()
        if(!google&&!paired){
          setText(q('.coordPersonal p'),'Anyone using this demo profile can see its questions. They stay out of the shared brief and research threads.')
          setText(q('.coordPrivacy'),'Demo profile')
        }
        q('.addMember').hidden=paired||google
        q('[data-do=logout]').hidden=!google
        if(mode.mode!=='demo-only'){
          q('.costLabel').textContent='Lab API estimate'
          q('.explanation').textContent='Estimates use standard token rates. Cache writes, long context and service tiers can change the actual charge. Check lab billing for the final amount.'
          q('.model').textContent=modelName(mode.mode)
          if(mode.persistent)q('.explanation').textContent+=' Codex runs on the lab server. Completed conversations can resume after a restart.'
          else if(mode.tools===false)q('.explanation').textContent+=' Text-only session. No web search, shell, local files or parallel agents.'
        }
        if(paired&&!invite)token=sessionStorage.getItem(key)
        if(!token&&!google){
          if(paired&&!invite)throw Object.assign(new Error('A member invitation is required.'),{status:403})
          token=(await api('join',paired?{invite}:{actor})).token
          if(paired)sessionStorage.setItem(key,token)
          invite=null
        }
      }
      if(!options)options=await api('models')
      const query=new URLSearchParams({room:target,view})
      if(wantCoordinator)query.set('coordinator','1')
      if(cur===target&&state&&!jump)query.set('after',state.revision)
      poll=new AbortController()
      const signal=AbortSignal.any([poll.signal,AbortSignal.timeout(25000)])
      const next=await api('state?'+query,undefined,signal)
      if(signal.aborted)continue
      if(!online)warn()
      shell.hidden=false
      if(next.rooms){
        if(wantCoordinator&&next.current!==target){
          wantCoordinator=false
          warn('This project link is unavailable. Showing a lab thread instead.')
        }
        const reset=cur!==next.current||coordinating!==wantCoordinator
        coordinating=wantCoordinator
        cur=target=next.current
        state=next
        render(reset)
      }
      connected(true,google?'Connected · Google':paired?'Connected · Invited':'Connected · Local demo')
    }catch(error){
      if(error.name==='AbortError')continue
      shell.hidden=false
      if(error.status===401||error.status===403){
        token=null
        if(google){
          if(state){location.replace('/');return}
          return signIn()
        }
        if(paired||error.status===403){
          sessionStorage.removeItem(key)
          if(state){location.replace('/');return}
          warn(paired?'Open your single-use link from the server terminal.':'This demo member is unavailable. Open the main demo link.')
          return connected(false,'Sign-in required')
        }
      }
      if(!(error instanceof TypeError||error.name==='TimeoutError'||error.status)){
        console.error(error)
        warn('The workspace could not load. Refresh this page.')
        return connected(false,'Sync failed')
      }
      warn('Connection lost. Retrying…')
      connected(false,'Reconnecting…')
      await new Promise(resolve=>setTimeout(resolve,1400))
    }
  }
}
const retry=new Map()
async function action(command){
  // Keep the same ID across an uncertain delivery and a manual retry.
  const key=JSON.stringify(command)
  const id=retry.get(key)||crypto.randomUUID()
  retry.set(key,id)
  const result=await api('actions',{...command,id})
  retry.delete(key)
  return result.id
}
async function send(kind){
  if(q('[data-do="'+kind+'"]').disabled)return
  const d=draft(),id=cur,ask=kind==='ask',field=ask?'q':'s'
  const body=d[field],refs=ask?d.refs:[]
  const lock=kind+id
  pending.add(lock)
  controls()
  try{
    const chosen=ask?choice():null
    await action({kind,room:id,body,refs,...chosen})
    if(body===d[field]&&(!ask||refs===d.refs)){
      d[field]=''
      if(ask)d.refs=[]
      if(id===cur){
        const box=ask?qa:say
        box.value=''
        reference()
        focus(box)
      }
    }
  }finally{pending.delete(lock);controls()}
}
function begin(point,newProject=false,group=room()?.project){
  if(!online||creating)return
  forkPoint=point
  createProject=newProject
  q('#start-title').textContent=point?'Fork research':newProject?'New project':'New thread'
  q('.startProject').hidden=!!point||newProject
  q('#start-project').replaceChildren(...state.projects.map(p=>new Option(p.title,p.id,false,p.id===group)))
  setText(q('label[for="new-title"]'),newProject?'Project name':'Thread title')
  const box=q('#new-title')
  box.placeholder=newProject?'Name your project':'Name your research'
  box.value=point?('Fork of '+room().title).slice(0,88):''
  const n=point?room().turns.filter(m=>m.status==='done').findIndex(m=>m.id===point)+1:0
  q('.subtitle').textContent=point?'Keep answers and files through turn '+n+'. Later turns and lab discussion stay in the original. The fork is visible to everyone in the lab.':newProject?'Start a shared project with its own coordinator and first research thread.':'Everyone in the lab can follow, contribute to, or fork this thread.'
  q('[data-do=create]').textContent=point?'Create fork':newProject?'Create project':'Create thread'
  q('.bringInline').hidden=!!point||newProject
  start.showModal()
  warn()
  box.focus()
  box.select()
}
async function createRoom(){
  if(creating)return
  const b=q('[data-do=create]')
  creating=b.disabled=true
  controls()
  try{
    const body=q('#new-title').value.trim()
    const id=await action(forkPoint?{kind:'fork',point:forkPoint,room:cur,body}:createProject?{kind:'project',body}:{kind:'create',body,project:q('#start-project').value})
    start.close()
    search.value=''
    filter=filter==='mine'?'mine':'all'
    select(id,null,createProject)
  }finally{creating=b.disabled=false;controls()}
}
async function fileToggle(id){
  if(!files.has(id))files.set(id,await api('files/'+id))
  const file=files.get(id)
  file.open=!file.open
  showTurns(false)
  secondary()
  const el=q((tab==='chat'?'.log ':'.secondary ')+'[data-file="'+id+'"]')
  if(el&&file.open)el.scrollIntoView({block:'start'})
}
function download(blob,name){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(blob)
  a.download=name
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
function handle(error){warn(error.status?error.message:'Unable to confirm that action. Check your connection and try again.')}
for(const e of [qa,say]){
  e.addEventListener('input',()=>{draft()[e===qa?'q':'s']=e.value;controls()})
  e.addEventListener('keydown',ev=>{
    if(ev.key==='Enter'&&!ev.shiftKey&&!ev.isComposing&&ev.keyCode!==229){
      ev.preventDefault()
      if(ev.repeat)return
      if(online)warn()
      send(e===qa?'ask':'post').catch(handle)
    }
  })
}
search.addEventListener('input',()=>{if(state)list()})
async function addMember(){
  const input=q('#new-name')
  if(!input.value.trim())return warn('Enter a display name.')
  const b=q('[data-do=add]')
  if(b.disabled)return
  b.disabled=true
  try{
    await api('join',{name:input.value.trim()})
    input.value=''
    warn()
    q('.memberList').scrollTop=q('.memberList').scrollHeight
  }finally{b.disabled=false}
}
async function click(ev){
  const b=ev.target.closest('button'),a=b?.dataset||{}
  if(!ev.target.closest('.rail')&&a.do!=='showNav')shell.classList.remove('railShown')
  if(!b)return
  if(a.choice){showOptions(b);return}
  if(a.do==='login'){
    b.disabled=true
    try{
      const {url}=await api('google/start',{})
      rememberView()
      location.assign(url)
    }finally{b.disabled=false}
    return
  }
  if(a.do==='logout'){
    await api('logout',{})
    location.replace('/')
    return
  }
  if(online)warn()
  if(a.do==='dismiss')b.closest('dialog').close()
  if(a.do==='members'&&state){
    people.showModal()
    warn()
    roster()
  }
  if(a.do==='share'&&room()){
    const link=new URL('/',location.origin)
    link.searchParams.set('room',coordinating?room().project:cur)
    if(coordinating)link.searchParams.set('coordinator','1')
    try{
      await navigator.clipboard.writeText(link.href)
      if(people.open){b.textContent='Copied';setTimeout(()=>{b.textContent=coordinating?'Copy project link':'Copy thread link'},1800)}
      else toast(coordinating?'Project link copied':'Thread link copied')
    }catch{window.prompt('Copy the link for members of this lab',link.href)}
  }
  if(room()&&(a.coordinator||a.do==='projectHome'||a.do==='askAboutThread')){
    const about=a.do==='askAboutThread'
    if(about)coordinator.prioritize(cur)
    select(a.coordinator&&a.coordinator!==room().project?a.coordinator:cur,null,true)
    if(about)focus(q('.coordQuestion'))
  }
  if(a.tab&&state)showTab(a.tab)
  if(a.do==='openChat')showTab('chat')
  if(a.do==='summary'&&!b.disabled){
    const lock='summary'+cur
    pending.add(lock)
    controls()
    try{await action({kind:'summary',room:cur})}
    finally{pending.delete(lock);controls()}
  }
  if(a.do==='copySummary'&&room()?.summary?.text){
    await navigator.clipboard.writeText(room().summary.text)
    toast('Summary copied')
  }
  if(a.do==='latest')log.scrollTop=log.scrollHeight
  if(a.do==='import'&&room()){
    importTarget=labSubmission(start.open?q('#start-project').value:room().project)
    if(start.open)start.close()
    if(!picker.requestRemote(importTarget))transfer.open(null,name(state.actor),state.mode)
  }
  if(a.do==='transferOut'&&room())transfer.open(room(),name(state.actor),state.mode,name)
  if(a.jump){
    showTab('chat')
    const targetTurn=q('[data-turn="'+a.jump+'"]')
    if(targetTurn){
      targetTurn.tabIndex=-1
      focus(targetTurn)
      targetTurn.scrollIntoView({block:'start'})
      latest()
    }
  }
  if(a.copy||a.prompt){
    const m=room().turns.find(t=>t.id===(a.copy||a.prompt))
    const text=a.copy?m.reply:[...m.quotes.map(p=>p.author+' — '+p.body),m.body].filter(Boolean).join('\n')
    await navigator.clipboard.writeText(text)
    toast('Copied')
  }
  if(a.do==='add')await addMember()
  if(a.person||a.filter||a.do==='all'){
    filter=a.person||a.filter||'all'
    search.value=''
    if(people.open)people.close()
    vanish=false
    shell.classList.add('railShown')
    list()
  }
  if(a.do==='showNav'){vanish=false;shell.classList.add('railShown')}
  if(a.do==='hideNav'){vanish=true;shell.classList.remove('railShown')}
  if(a.do==='new'||a.do==='newProject'||a.fork)begin(a.fork,a.do==='newProject',a.group)
  if(a.do==='create')await createRoom()
  if(a.room){if(a.room===cur)showTab('chat');select(a.room)}
  if(a.source){filter='all';search.value='';select(a.source,room().point)}
  if(a.do==='toggle')discussion=!discussion
  if(a.do==='upload'){
    upload.dataset.room=cur
    upload.click()
  }
  if(a.do==='retryFiles'&&project)await loadProject(project)
  if(a.preview!==undefined)await projectFile(b,a.preview,true)
  if(a.download!==undefined)await projectFile(b,a.download,false)
  if(a.file)await fileToggle(a.file)
  if(a.save){
    const {content,name}=files.get(a.save)
    download(new Blob([content],{type:'text/csv;charset=utf-8'}),name)
  }
  if(a.do==='notebook'){
    const result=await fetch('/api/notebook',{headers:memberHeaders()})
    if(!result.ok)throw new Error('Download failed')
    download(await result.blob(),'Cycle-Study.ipynb')
  }
  if(a.stop)await api('stop',{id:a.stop})
  if(a.take||a.remove){
    const id=a.take||a.remove,d=draft()
    const add=a.take&&!d.refs.includes(id)
    if(add&&d.refs.length>=10)return warn('Quote up to 10 messages per question.')
    d.refs=add?[...d.refs,id]:d.refs.filter(i=>i!==id)
    if(add)showTab("chat")
    if(narrow&&add)discussion=false
    layout();reference()
    if(add)focus(qa)
  }
  if(a.do==='ask'||a.do==='post')await send(a.do)
  layout()
}
root.addEventListener('click',ev=>click(ev).catch(handle))
root.addEventListener('keydown',ev=>{if(ev.key==='Escape')shell.classList.remove('railShown')
  if(ev.key==='Enter'&&!ev.isComposing&&ev.target.id==='new-title')createRoom().catch(handle)
  if(ev.key==='Enter'&&!ev.isComposing&&ev.target.id==='new-name')addMember().catch(handle)})
window.addEventListener('hashchange',()=>location.reload())
new ResizeObserver(()=>{
  const next=root.clientWidth<768
  if(next!==narrow){narrow=next;discussion=!narrow;layout()}
}).observe(root)
layout()
controls()
if(picker.popup){
  const status=document.createElement('p')
  status.className='pickerStatus'
  status.textContent='Connecting to your paired lab…'
  root.append(status)
  const timer=setTimeout(()=>status.textContent='Open Import chat in your paired lab. If needed, restart Connect-Lab.cmd.',7000)
  picker.openPopup(destination=>{
    clearTimeout(timer)
    status.textContent='Personal Codex · '+destination
    transfer.open(null,destination,'lab')
    q('.transfer').addEventListener('close',()=>window.close(),{once:true})
  }).catch(e=>{clearTimeout(timer);status.textContent=e.message})
}else sync().catch(handle)
})()
