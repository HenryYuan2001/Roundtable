'use strict'

// Only the launcher page holds the personal capability. The hosted site cannot
// call the local API, see the project tree or ask for a particular thread.
window.personalPicker=(()=>{
  const here=location.origin
  const onDevice=location.hostname==='127.0.0.1'&&location.protocol==='http:'
  const popup=onDevice&&location.pathname==='/picker'
  const bridge='http://127.0.0.1:4623'
  const storageKey='team-codex-desktop-v1'
  let key='',destination,peer,nonce,receiver,waiting
  const launch=onDevice&&/^#local=[a-f0-9]{64}$/.test(location.hash)
  const linked=!onDevice&&location.hash==='#personal-codex'
  if(launch||linked){
    if(launch)key=location.hash.slice(7)
    history.replaceState(null,'',location.pathname)
  }
  try{
    // Demo access is confined to the launched tab. The paired picker is an
    // isolated origin which must also work in a new window on each import.
    const storage=popup?localStorage:sessionStorage
    if(launch)storage.setItem(storageKey,key)
    if(onDevice)key=storage.getItem(storageKey)||key
    if(linked)localStorage.setItem('team-codex-paired','true')
  }catch{}
  function connected(){
    if(onDevice)return !!key
    try{return linked||localStorage.getItem('team-codex-paired')==='true'}catch{return linked}
  }
  async function local(route,data={}){
    if(!onDevice||!key)throw Error('Use the launcher on this computer to connect to Codex.')
    const r=await fetch('/private/'+route,{method:'POST',redirect:'error',credentials:'omit',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
      body:JSON.stringify(data),signal:AbortSignal.timeout(35000)})
    if(r.status===403||r.status===401){
      try{(popup?localStorage:sessionStorage).removeItem(storageKey)}catch{}
      key=''
      throw Error('Reconnect using the desktop launcher on this computer.')
    }
    const result=await r.json()
    if(!r.ok)throw Error(result.error||'Could not open the local library.')
    return result
  }
  function requestRemote(onApproved){
    if(onDevice||location.protocol!=='https:'||!connected())return false
    if(peer&&!peer.closed){peer.focus();return true}
    receiver=onApproved
    nonce=crypto.randomUUID()
    peer=window.open(bridge+'/picker#request='+nonce,'_blank','popup,width=740,height=870')
    return !!peer
  }
  function receive(event){
    if(!receiver||event.origin!==bridge||event.source!==peer||event.data?.nonce!==nonce)return
    if(event.data.type==='picker-ready'){
      peer.postMessage({type:'picker-start',nonce},bridge)
    }else if(event.data.type==='picker-approved'){
      const cmd=event.data.cmd
      if(cmd?.kind!=='import'||cmd.source!=='Codex'||!Array.isArray(cmd.turns))return
      const result={id:cmd.id,kind:'import',source:'Codex',body:cmd.body,turns:cmd.turns.map(t=>({body:t.body,reply:t.reply}))}
      receiver(result).then(()=>peer?.postMessage({type:'saved',nonce,id:cmd.id},bridge))
        .catch(e=>peer?.postMessage({type:'failed',nonce,id:cmd.id,reason:e.status?e.message:''},bridge))
    }
  }
  if(!onDevice)window.addEventListener('message',receive)
  async function openPopup(onReady){
    const details=await local('check')
    destination=details.destination
    if(!destination)throw Error('Use Connect-Lab.cmd to pair an HTTPS workspace.')
    if(launch){location.replace(destination+'/#personal-codex');return}
    const token=location.hash.match(/^#request=([a-f0-9-]{36})$/)?.[1]
    if(!window.opener||!token)throw Error('Open Import chat in the paired lab workspace.')
    history.replaceState(null,'',location.pathname)
    let started=false
    window.addEventListener('message',e=>{
      if(e.origin!==destination||e.source!==window.opener||e.data?.nonce!==token)return
      if(!started&&e.data.type==='picker-start'){
        started=true
        nonce=token
        onReady(destination)
      }else if(waiting&&e.data.id===waiting.id&&['saved','failed'].includes(e.data.type)){
        clearTimeout(waiting.timer)
        if(e.data.type==='saved')waiting.resolve()
        else waiting.reject(Error(e.data.reason||'Check the lab connection before retrying.'))
        waiting=null
      }
    })
    window.opener.postMessage({type:'picker-ready',nonce:token},destination)
  }
  function publish(cmd){
    return new Promise((resolve,reject)=>{
      if(!nonce||!destination||!window.opener||window.opener.closed)return reject(Error('Return to the lab and open Import chat again.'))
      const timer=setTimeout(()=>{waiting=null;reject(Error('Check the lab connection.'))},16000)
      waiting={resolve,reject,timer,id:cmd.id}
      window.opener.postMessage({type:'picker-approved',nonce,cmd},destination)
    })
  }
  return {local,onDevice,popup,connected,requestRemote,openPopup,publish}
})()
