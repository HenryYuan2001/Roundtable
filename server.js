'use strict'
const {createServer}=require('node:http')
const {readFileSync,mkdirSync}=require('node:fs')
const {join,isAbsolute}=require('node:path')
const {randomUUID,createHash}=require('node:crypto')
const {Workspace,RequestError,members:demoMembers,demo}=require('./src/workspace')
const {ProjectFileError,MAX_FILE_BYTES,MAX_PROJECT_BYTES,MAX_FILES}=require('./src/project-files')

const staticFiles=new Map([
  ['/', ['index.html','text/html']],
  ['/index.html', ['index.html','text/html']],
  ['/src/google-sign-in.png',['src/google-sign-in.png','image/png']],
  ['/src/harness.css',['src/harness.css','text/css']],
  ['/src/panels.js',['src/panels.js','text/javascript']],
  ['/src/lab-mark.svg',['src/lab-mark.svg','image/svg+xml']],
  ['/src/math.js',['src/math.js','text/javascript']],
  ['/src/vendor/markdown-it.umd.min.js',['src/vendor/markdown-it.umd.min.js','text/javascript']],
  ['/src/vendor/katex.min.js',['src/vendor/katex.min.js','text/javascript']],
  ['/src/library.js',['src/library.js','text/javascript']],
  ['/src/transfer.css',['src/transfer.css','text/css']],
  ['/src/transcript.js',['src/transcript.js','text/javascript']],
  ['/src/transfer.js',['src/transfer.js','text/javascript']],
  ['/src/demo.js',['src/demo.js','text/javascript']],
  ['/src/coordinator-view.js',['src/coordinator-view.js','text/javascript']],
  ['/src/coordinator.css',['src/coordinator.css','text/css']],
  ['/src/demo.css',['src/demo.css','text/css']]
])
function json(res,status,value) {
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
  res.end(JSON.stringify(value))
}
function invitationNames(value){
  if(!value)return demoMembers
  const result={}
  for(const entry of value.split(',')){
    const name=entry.trim()
    const id='i-'+createHash('sha256').update(name.toLowerCase()).digest('hex').slice(0,32)
    if(!name||name.length>48||Object.hasOwn(result,id))throw new Error('Use distinct, comma-separated names for TEAM_INVITE_NAMES')
    result[id]=name
  }
  return result
}
async function readBytes(req,limit){
  if(Number(req.headers['content-length'])>limit)throw new RequestError(413,'Payload too large.')
  let size=0
  const parts=[]
  for await(const data of req){
    size+=data.length
    if(size>limit)throw new RequestError(413,'Payload too large.')
    parts.push(data)
  }
  return Buffer.concat(parts,size)
}
async function readBody(req){
  if(req.headers['content-type']!=='application/json')throw new RequestError(415,'Expected JSON.')
  const bytes=await readBytes(req,131072)
  try{return JSON.parse(bytes.toString('utf8'))}
  catch{throw new RequestError(400,'Invalid request.')}
}

// An HTTPS origin is configuration, never a value discovered from proxy headers.
// Require a bare DNS hostname and optional numeric port before URL normalization
// can silently remove paths, credentials or other ambiguous URL components.
function publicSite(value){
  if(value===null)return null
  const invalid=()=>{throw new Error('TEAM_PUBLIC_ORIGIN must be an HTTPS origin like https://lab.example.edu or https://lab.example.edu:8443')}
  if(typeof value!=='string'||!/^https:\/\/[a-z0-9.-]+(?::[1-9][0-9]{0,4})?$/i.test(value))invalid()
  let site
  try{site=new URL(value)}catch{invalid()}
  const labels=site.hostname.split('.')
  if(site.hostname.length>253||labels.length<2||labels.at(-1)==='localhost'||
    !/^[a-z]/.test(labels.at(-1))||
    labels.some(label=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))invalid()
  return site
}
function requestUrl(req,site){
  const host=site?.host??'127.0.0.1:'+req.socket.localPort
  const origin=site?.origin??'http://'+host
  const forwarded=req.headers['x-forwarded-proto']
  if(req.headersDistinct.host?.length!==1||req.headers.host?.toLowerCase()!==host||
    (site?forwarded!=='https':forwarded!==undefined)||
    ((req.method==='POST'||req.headers.origin!==undefined)&&req.headers.origin!==origin)){
    throw new RequestError(403,'Same-origin requests only.')
  }
  if(!req.url.startsWith('/')||req.url.startsWith('//'))throw new RequestError(400,'Invalid request target.')
  const url=new URL(req.url,origin)
  if(url.origin!==origin)throw new RequestError(403,'Same-origin requests only.')
  return url
}

function createPilot({filename=':memory:',paired=false,provider,updates,limitUsd=null,google=null,roster=demoMembers,publicOrigin=null,privateLibrary=null,legacyPlugin=false,fileSecrets=[]}={}){
  const site=publicSite(publicOrigin)
  if(privateLibrary&&(site||google||paired||provider))throw new Error('Personal library requires a separate loopback-only launcher')
  if(privateLibrary&&(typeof privateLibrary.key!=='string'||!/^[0-9a-f]{64}$/.test(privateLibrary.key??'')||
    typeof privateLibrary.client?.list!=='function'||typeof privateLibrary.client?.read!=='function'||
    (privateLibrary.destination!==null&&(!privateLibrary.destination||publicSite(privateLibrary.destination)?.origin!==privateLibrary.destination)))){
    throw new Error('Invalid private library configuration')
  }
  if(site&&!google)throw new Error('TEAM_PUBLIC_ORIGIN requires Google sign-in (--google)')
  if(google&&paired)throw new Error('Use either Google login or invitations')
  if(provider&&!paired&&!google)throw new Error('External providers require paired invitations or Google sign-in')
  let revision=randomUUID()
  let allRevision=revision
  const previews=new Map()
  const revisionFor=room=>room==null?allRevision:previews.get(room)??revision
  const waiting=new Set()
  const sessions=new Map()
  const directory=google?Object.fromEntries(Object.entries(google.members).map(([id,m])=>[id,m.name])):roster
  // The local preview uses the offline cycle calculator for every selection.
  // Keep the illustrative catalog out of Google and native workspaces.
  if(!provider&&!google&&!paired&&!privateLibrary?.destination){
    const preview=['gpt-6.3-astra','gpt-6.2-sol','gpt-6.1-terra'].map((model,i)=>({
      model,efforts:['low','medium','high','xhigh','max'],
      defaultEffort:i===0?'high':'medium',rates:demo.rates
    }))
    provider={...demo,catalog:[{model:demo.model,efforts:['none'],defaultEffort:'none',rates:demo.rates},...preview]}
  }
  const workspace=new Workspace(filename,changed,provider,limitUsd,google?'google':'local',directory,
    [...fileSecrets,privateLibrary?.key])
  const members=workspace.members
  const invites=paired?new Map(Object.keys(members).map(m=>[randomUUID(),m])):null
  function changed(previewRoom){
    allRevision=randomUUID()
    if(previewRoom)previews.set(previewRoom,allRevision)
    else{revision=allRevision;previews.clear()}
    // Only the study being streamed needs a new transcript. Any durable
    // change (including billing and presence) still wakes the whole lab.
    for(const resolve of waiting){
      if(!previewRoom||!resolve.room||resolve.room===previewRoom)resolve()
    }
  }
  function waitForChange(res,room){
    return new Promise(resolve=>{
      const done=()=>{
        clearTimeout(timer)
        waiting.delete(done)
        res.off('close',done)
        resolve()
      }
      const timer=setTimeout(done,18000)
      done.room=room
      waiting.add(done)
      res.once('close',done)
    })
  }

  let login
  try{
    if(google)login=new (require('./src/google-login').GoogleLogin)(workspace,google,Boolean(site))
  }catch(error){workspace.close();throw error}
  // Compatibility only for the archived v0.8 plugin tests. Neither the
  // browser launcher nor the deployed service enables this bridge.
  const nativeLink=legacyPlugin&&require('./src/native-link').createNativeLink({
    workspace,origin:site?.origin,
    validSession:(id,user)=>(login?login.sessionActor(id):sessions.get(id))===user
  })
  // One presence lease per tab. The long poll renews it before it expires.
  const views=new Map()
  function watch(user,view,selected,coordinating){
    if(!view||!/^[0-9a-f-]{36}$/.test(view)||!selected)return
    const project=workspace.projects.projectOf(selected)
    if(!project)return
    const thread=coordinating?'project:'+project:selected
    const key=user+'/'+view
    const previous=views.get(key)
    if(previous?.thread===thread){previous.timer.refresh();return}
    if(previous)clearTimeout(previous.timer)
    const timer=setTimeout(()=>{views.delete(key);changed()},35000)
    timer.unref()
    views.set(key,{user,thread,timer})
    changed()
  }
  function observers(){
    const watching=Object.create(null)
    for(const {thread,user} of views.values()){
      const people=watching[thread]??=[]
      if(!people.includes(user))people.push(user)
    }
    return watching
  }
  const server=createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Content-Security-Policy',"default-src 'none'; img-src 'self' blob:; connect-src 'self'; script-src 'self'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
    try {
      const url=requestUrl(req,site)
      const route=url.pathname
      const get=req.method==='GET'
      if(privateLibrary){
        if(route==='/picker'&&get&&privateLibrary.destination){
          res.setHeader('Content-Type','text/html; charset=utf-8')
          return res.end(readFileSync(join(__dirname,'index.html')))
        }
        if(route.startsWith('/private/')){
          if(get||req.method!=='POST'||req.headers.origin!==url.origin||req.headers.authorization!=='Bearer '+privateLibrary.key){
            throw new RequestError(403,'Open the private link from the desktop launcher.')
          }
          const data=await readBody(req)
          if(route==='/private/check')return json(res,200,{destination:privateLibrary.destination})
          const list=route==='/private/list',read=route==='/private/read'
          if(!list&&!read)throw new RequestError(404,'Unknown local command.')
          const choice=list?data?.cursor:data?.id
          if(!data||typeof data!=='object'||Array.isArray(data)||
            Object.keys(data).some(k=>k!==(list?'cursor':'id'))||
            (!(list&&choice==null)&&(typeof choice!=='string'||!/^[a-z0-9-]{12,90}$/i.test(choice))))throw new RequestError(400,'Invalid local selection.')
          if(privateLibrary.busy)throw new RequestError(409,'A local read is already in progress. Please try again.')
          privateLibrary.busy=true
          try{
            return json(res,200,list?await privateLibrary.client.list(data.cursor??null):await privateLibrary.client.read(data.id))
          }catch{
            throw new RequestError(422,list?'Unable to list local projects. Check the Codex installation and open it once on this computer.':'No supported completed exchanges were available. Try another conversation or a text export.')
          }finally{privateLibrary.busy=false}
        }
        if(privateLibrary.destination&&!(get&&staticFiles.has(route)))throw new RequestError(404,'Local picker only.')
      }
      if(get&&route==='/healthz')return json(res,200,{ok:true})
      if(get&&route==='/favicon.ico'){res.writeHead(204);return res.end()}
      if(get&&staticFiles.has(route)){
        const [file,type]=staticFiles.get(route)
        res.setHeader('Content-Type',type.startsWith('text/')?type+'; charset=utf-8':type)
        return res.end(readFileSync(join(__dirname,file)))
      }
      if(get&&route==='/api/mode')return json(res,200,{paired,mode:workspace.provider.model,
        ...(workspace.provider.research===true?{research:true,search:workspace.provider.search??'disabled'}:{}),
        ...(workspace.provider.reasoningEffort?{reasoningEffort:workspace.provider.reasoningEffort,
          tools:!!workspace.provider.persistent,...(workspace.provider.persistent?{persistent:true}:{})}:{}),
        ...(login?{google:true,signedIn:!!login.actor(req)}:{})})
      if(login&&route==='/api/google/start'&&req.method==='POST'){
        await readBody(req)
        return json(res,200,login.start(req,res,site?.origin??url.origin))
      }
      if(login&&get&&route==='/auth/google/callback'){
        let accepted=false
        try{accepted=await login.finish(req,res,url.searchParams)}catch{/* Never echo OAuth errors or codes. */}
        res.writeHead(303,{Location:accepted?'/':'/?login=error'})
        return res.end()
      }
      if(req.method==='POST'&&route==='/api/join'){
        if(login)throw new RequestError(403,'Sign in with Google.')
        const input=await readBody(req)
        const actor=paired?invites.get(input?.invite):
          input?.name!==undefined?workspace.addDemoMember(input.name):input?.actor
        if(typeof actor!=='string'||!Object.hasOwn(members,actor))throw new RequestError(403,'Please use a valid member link.')
        if(paired)invites.delete(input.invite)
        const token=randomUUID()
        sessions.set(token,actor)
        return json(res,200,{actor,token})
      }
      const token=req.headers.authorization?.match(/^Bearer (.+)$/)?.[1]
      const current=()=>login?login.actor(req):sessions.get(token)
      const actor=current()
      const verify=()=>{
        if(!actor||current()!==actor||(login&&req.headers['x-team-member']&&req.headers['x-team-member']!==actor)){
          throw new RequestError(401,'Your session expired. Please sign in again.')
        }
      }
      const readAction=async()=>{
        const input=await readBody(req)
        verify()
        return input
      }
      if(route.startsWith('/api/native/')){
        if(!nativeLink)throw new RequestError(404,'Unknown route.')
        if(['/api/native/code','/api/native/revoke','/api/native/status'].includes(route))verify()
        return await nativeLink({req,res,route,readBody,json,actor,sessionId:login?login.sessionId(req):token})
      }
      verify()
      if(login&&req.method==='POST'&&route==='/api/logout'){
        await readAction()
        login.logout(req,res)
        for(const [key,value] of views)if(value.user===actor){clearTimeout(value.timer);views.delete(key)}
        changed()
        return json(res,200,{ok:true})
      }
      if(get&&route==='/api/models'){
        const p=workspace.provider
        const models=(p.catalog||[]).map(({model,efforts,defaultEffort,rates})=>({
          model,efforts,defaultEffort,...(p.model==='demo-only'?{}:
            {rates:{input:rates.input,cached:rates.cached,output:rates.output}})
        }))
        return json(res,200,{models,model:p.model,reasoningEffort:p.reasoningEffort??models[0]?.defaultEffort,
          preview:p.model==='demo-only',...(p.persistent?{persistent:true,tools:true}:{})})
      }
      if(get&&route==='/api/project-discussion'){
        const params=url.searchParams
        return json(res,200,workspace.projects.discussion(actor,params.get('project'),Number(params.get('number'))))
      }
      if(get&&route==='/api/project-history'){
        const params=url.searchParams
        return json(res,200,workspace.projects.page(actor,params.get('project'),params.get('before'),params.get('archive')==='1'))
      }
      if(get&&route==='/api/state'){
        const selected=url.searchParams.get('room')??undefined
        watch(actor,url.searchParams.get('view'),selected,url.searchParams.get('coordinator')==='1')
        if(url.searchParams.get('after')===revisionFor(selected))await waitForChange(res,selected)
        if(res.destroyed||!server.listening)return
        verify()
        const currentRevision=revisionFor(selected)
        if(url.searchParams.get('after')===currentRevision)return json(res,200,{revision:currentRevision})
        return json(res,200,{...workspace.state(actor,selected),revision:currentRevision,watching:observers()})
      }
      if(get&&route==='/api/notebook'){
        res.setHeader('Content-Disposition','attachment; filename="Cycle-Study.ipynb"')
        res.setHeader('Content-Type','application/octet-stream')
        return res.end(readFileSync(join(__dirname,'examples','Cycle-Study.ipynb')))
      }
      if(route==='/api/policy')throw new RequestError(403,'Lab settings are managed on the server.')
      if(req.method==='POST'&&route==='/api/project/upload'){
        if(req.headers['content-type']!=='application/octet-stream')throw new RequestError(415,'Expected a binary upload.')
        const data=await readBytes(req,MAX_FILE_BYTES)
        // Signing out or starting a run while an upload is in flight must
        // invalidate the write. Do not rely on the browser's earlier check.
        verify()
        workspace.uploadFile(actor,url.searchParams.get('room'),url.searchParams.get('name'),data)
        return json(res,200,{ok:true})
      }
      if(get&&(route==='/api/project/files'||route==='/api/project/download')){
        const {files,snapshot}=workspace.projectView(actor,url.searchParams.get('room'))
        if(route==='/api/project/files')return json(res,200,{files:files.list(snapshot),
          maxFileBytes:MAX_FILE_BYTES,maxProjectBytes:MAX_PROJECT_BYTES,maxFiles:MAX_FILES})
        const path=url.searchParams.get('path')
        const data=files.download(snapshot,path)
        const name=path.split('/').at(-1)
        const encoded=encodeURIComponent(name).replace(/[()]/g,ch=>'%'+ch.charCodeAt(0).toString(16))
        res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':data.length,
          'Content-Disposition':`attachment; filename="${name.replace(/[^\x20-\x7e]/g,'_')}"; filename*=UTF-8''${encoded}`})
        return res.end(data)
      }
      if(get&&route.startsWith('/api/files/')){
        const file=workspace.file(route.slice('/api/files/'.length))
        if(!file)throw new RequestError(404,'Result not found.')
        return json(res,200,file)
      }
      if(req.method==='POST'&&route==='/api/actions'){
        return json(res,200,workspace.command(actor,await readAction()))
      }
      if(req.method==='POST'&&route==='/api/stop'){
        workspace.stop(actor,(await readAction())?.id)
        return json(res,200,{ok:true})
      }
      throw new RequestError(404,'Page not found.')
    }catch(error){
      const known=error instanceof RequestError||error instanceof ProjectFileError
      if(!res.headersSent)json(res,known?error.status:500,{error:known?error.message:'Request failed. Check the server.'})
      else res.end()
    }
  })
  return {
    server,invites,
    async listen(port=0){
      if(provider?.persistent&&provider.verifyCoordinator){
        try { await provider.verifyCoordinator() }
        catch {
          workspace.coordinatorBlocked=true
          console.error('Coordinator disabled. The read-only Codex startup check failed. Verify the CLI version and model, then restart.')
        }
      }
      return new Promise((resolve,reject)=>{
        server.once('error',reject)
        server.listen(port,'127.0.0.1',()=>{
          server.off('error',reject)
          updates?.start(workspace)
          resolve('http://127.0.0.1:'+server.address().port)
        })
      })
    },
    async close(){
      updates?.stop()
      changed()
      for(const item of views.values())clearTimeout(item.timer)
      const done=new Promise(resolve=>server.close(resolve))
      server.closeAllConnections()
      workspace.close()
      await Promise.all([done,workspace.provider.close?.()])
    }
  }
}

function openWindowsDemo(url){
  const exe=join(process.env.SystemRoot,'System32','rundll32.exe')
  const child=require('node:child_process').spawn(exe,['url.dll,FileProtocolHandler',url],
    {windowsHide:true,stdio:'ignore',shell:false})
  child.on('error',()=>console.log('Open in your browser: '+url))
  child.unref()
}

async function main(){
  const useGoogle=process.argv.includes('--google')
  const live=process.argv.includes('--live')
  const check=process.argv.includes('--check')
  const paired=process.argv.includes('--invites')||process.argv.includes('--paired')
  const site=publicSite(process.env.TEAM_PUBLIC_ORIGIN??null)
  if((live||site)&&!useGoogle)throw new Error('--live and TEAM_PUBLIC_ORIGIN require --google')
  if(useGoogle&&paired)throw new Error('Use either Google login or invitations')
  const portText=process.env.TEAM_CODEX_PORT??(useGoogle?'4622':'4621')
  const port=Number(portText)
  if(!/^\d{1,5}$/.test(portText)||port>65535||(site&&port===0))throw new Error('Invalid TEAM_CODEX_PORT')
  const dir=process.env.TEAM_CODEX_DATA_DIR??join(__dirname,'data')
  if(!isAbsolute(dir))throw new Error('TEAM_CODEX_DATA_DIR must be an absolute path')
  const google=useGoogle?require('./src/google-login').googleConfig(process.env):null
  const open=process.platform==='win32'&&!paired&&!google&&!check&&process.argv.includes('--open')
  if(open&&Number.isInteger(port)&&port>0){
    const url='http://127.0.0.1:'+port
    try{
      const res=await fetch(url+'/api/mode',{signal:AbortSignal.timeout(800),redirect:'error'})
      const existing=await res.json()
      if(existing.mode==='demo-only'&&existing.paired===false&&!existing.google){
        openWindowsDemo(url+'/#maya')
        return
      }
    }catch{/* No running demo. Start a fresh listener below. */}
  }
  mkdirSync(dir,{recursive:true,mode:0o700})
  const updates=live?await require('./src/codex-updates').openUpdates(dir,process.env.TEAM_CODEX_AUTO_UPDATE):undefined
  if(updates&&process.env.TEAM_CODEX_SESSION_MODE!=='research')
    throw new Error('Managed Codex updates require research mode')
  const provider=live?require('./src/lab-config').createLiveProvider({...process.env,TEAM_CODEX_DATA_DIR:dir,
    TEAM_CODEX_BINARY:updates?.binary??process.env.TEAM_CODEX_BINARY}):undefined
  const limitUsd=live?provider.limitUsd:process.env.TEAM_CODEX_LIMIT_USD===undefined?null:Number(process.env.TEAM_CODEX_LIMIT_USD)
  const roster=paired?invitationNames(process.env.TEAM_INVITE_NAMES):demoMembers
  const file=live?'lab-live.sqlite':google?'lab-google.sqlite':paired?'lab-invites.sqlite':'lab-demo.sqlite'
  if(check){
    if(limitUsd!==null&&(!Number.isFinite(limitUsd)||limitUsd<=0))throw new Error('Invalid project threshold')
    const fs=require('node:fs')
    fs.accessSync(dir,fs.constants.R_OK|fs.constants.W_OK)
    for(const [path] of staticFiles.values())fs.accessSync(join(__dirname,path),fs.constants.R_OK)
    console.log('Configuration check passed. No login, provider process, model call or server startup.')
    console.log('Access:',google?'Google':paired?'Invitations':'Local demo',
      '| Members:',Object.keys(google?.members??roster).length,'| Database:',file)
    if(google)console.log('OAuth redirect:',(site?.origin??'http://127.0.0.1:'+port)+'/auth/google/callback')
    console.log('Model:',provider?.model??'offline calculator','| Recorded usage threshold:',limitUsd??'none')
    if(provider)console.log('Default effort:',provider.reasoningEffort,'| Configured models:',provider.catalog.length,
      provider.persistent?'| Persistent native sessions':'| Single agent, text only','| Parallel studies:',provider.maxConcurrent)
    if(provider?.research)console.log('Research: native Linux executor | Web search:',provider.search)
    if(updates)console.log('Codex updates:',updates.enabled?'stable':'off','| In use:',updates.state?.current.version??'configured installation')
    provider?.close()
    return
  }
  if(live){
    try{await provider.verifyCatalog()}catch(error){provider.close();throw error}
  }
  const fileSecrets=[google?process.env.TEAM_GOOGLE_CLIENT_SECRET?.trim():null,
    provider?.research===true?process.env.TEAM_CODEX_API_KEY:null]
  const app=createPilot({filename:join(dir,file),paired,limitUsd,google,roster,provider,updates,publicOrigin:site?.origin,fileSecrets})
  const upstream=await app.listen(port)
  const origin=site?.origin??upstream
  if(!live&&process.argv.includes('--preview')){
    const idle=setTimeout(()=>app.close(),60*60*1000)
    idle.unref()
    app.server.on('request',()=>idle.refresh())
  }
  console.log('Roundtable | '+(live?'Live model, billed to the project':'No model calls')+' | '+origin)
  if(site)console.log('HTTPS proxy upstream: '+upstream)
  if(google){
    console.log('Google login | Register the exact callback: '+origin+'/auth/google/callback')
  }else if(paired){
    console.log('Single-use member links for this machine only. Keep private.')
    for(const [code,member] of app.invites)console.log(roster[member],origin+'/#join='+code)
  }else{
    for(const [id,name] of Object.entries(demoMembers))console.log(name,origin+'/#'+id)
    if(open)openWindowsDemo(origin+'/#maya')
  }
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>app.close())
}
if(require.main===module)main().catch(e=>{
  console.error('Could not start Roundtable:',e.message)
  process.exitCode=1
})
module.exports={createPilot,openWindowsDemo,publicSite}
