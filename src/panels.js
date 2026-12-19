// Layout solver adapted from ui-layout/src/client/columns.ts. MIT, see THIRD_PARTY.md.
(()=>{
  'use strict'
  const root=document.querySelector('#tc-room'), shell=root.querySelector('.shell')
  const pref=root.querySelector('.appearance')
  const font=pref.querySelector('#fontSize'), width=pref.querySelector('#readingWidth')
  const media=matchMedia('(prefers-color-scheme: dark)')
  const key='team-codex-appearance-v1'
  const defaults={theme:'system',font:15,width:'standard',left:280,right:338}
  const clamp=(n,min,max)=>Math.min(max,Math.max(min,Math.round(n)))
  let settings={...defaults}
  try{Object.assign(settings,JSON.parse(localStorage.getItem(key)||'{}'))}catch{}
  function save(){try{localStorage.setItem(key,JSON.stringify(settings))}catch{}}
  const grips=[...root.querySelectorAll('.grip')]
  function measure(){
    const size=root.clientWidth
    const left=clamp(Number(settings.left)||280,264,420)
    const rail=size<768?0:(size<1024||shell.classList.contains('norail')?56:left)
    const available=size-rail-400
    const right=Math.min(Math.max(300,available),clamp(Number(settings.right)||338,300,size*.7))
    root.style.setProperty('--rail-width',left+'px')
    root.style.setProperty('--room-width',right+'px')
    for(const [index,grip] of grips.entries()){
      grip.setAttribute('aria-valuemin',index?300:264)
      grip.setAttribute('aria-valuemax',index?Math.max(300,Math.floor(available)):420)
      grip.setAttribute('aria-valuenow',index?right:left)
    }
  }
  function apply(){
    const dark=settings.theme==='dark'||(settings.theme==='system'&&media.matches)
    document.documentElement.toggleAttribute('data-dark',dark)
    for(const btn of pref.querySelectorAll('[data-theme]'))btn.setAttribute('aria-pressed',btn.dataset.theme===settings.theme)
    font.value=clamp(+settings.font||15,12,22)
    pref.querySelector('output').textContent=font.value+' px'
    root.style.setProperty('--dsh-content-font-size',font.value+'px')
    root.style.setProperty('--dsh-content-font-delta',(+font.value-14)+'px')
    root.toggleAttribute('data-wide',settings.width==='wide')
    width.value=root.hasAttribute('data-wide')?'wide':'standard'
    measure()
  }
  for(const [index,grip] of grips.entries()){
    const side=index?'right':'left',min=index?300:264
    function change(n){
      const max=index?Math.max(300,root.clientWidth-400-(root.querySelector('.rail').offsetWidth||56)):420
      settings[side]=clamp(n,min,max)
      measure()
    }
    grip.addEventListener('pointerdown',e=>{
      e.preventDefault()
      grip.setPointerCapture(e.pointerId)
      document.body.classList.add('resizing')
    })
    grip.addEventListener('pointermove',e=>{
      if(!grip.hasPointerCapture(e.pointerId))return
      const box=root.getBoundingClientRect()
      change(index?box.right-e.clientX:e.clientX-box.left)
    })
    grip.addEventListener('lostpointercapture',()=>{document.body.classList.remove('resizing');save()})
    grip.addEventListener('dblclick',()=>{change(defaults[side]);save()})
    grip.addEventListener('keydown',e=>{
      if(!['ArrowRight','ArrowLeft'].includes(e.key))return
      e.preventDefault()
      change(+grip.getAttribute('aria-valuenow')+(e.key==='ArrowLeft'?-1:1)*(index?-12:12))
      save()
    })
  }
  root.addEventListener('click',e=>{
    const btn=e.target.closest('button')
    if(!btn)return
    if(btn.dataset.do==='appearance')pref.showModal()
    if(btn.dataset.do==='resetAppearance')settings={...defaults}
    else if(btn.dataset.theme)settings.theme=btn.dataset.theme
    else return
    apply();save()
  })
  font.addEventListener('input',()=>{settings.font=+font.value;apply();save()})
  width.addEventListener('change',()=>{settings.width=width.value;apply();save()})
  media.addEventListener('change',apply)
  new ResizeObserver(measure).observe(root)
  new MutationObserver(measure).observe(shell,{attributes:true,attributeFilter:['class','hidden']})
  apply()
})()
