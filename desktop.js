'use strict'
// Personal launcher only. Never start it on the lab server.
const {randomBytes}=require('node:crypto')
const {join}=require('node:path')
const {createPilot,openWindowsDemo,publicSite}=require('./server')
const {createLocalCodex}=require('./src/local-codex')

const {localBinary}=require('./native/codex-bin.cjs')

async function main(){
  if(process.env.TEAM_PUBLIC_ORIGIN||process.env.TEAM_CODEX_API_KEY){
    throw Error('Use this launcher on a personal computer without lab server credentials.')
  }
  const lab=process.argv.includes('--lab')
  const destination=lab?publicSite(process.env.TEAM_LIBRARY_DESTINATION||'')?.origin:null
  const port=lab?4623:4621
  const key=randomBytes(32).toString('hex')
  const privateLibrary={client:createLocalCodex({binary:localBinary()}),key,destination}
  const app=createPilot({privateLibrary,filename:lab?':memory:':join(__dirname,'data','lab-demo.sqlite')})
  let base
  try{base=await app.listen(port)}
  catch(e){
    await app.close()
    if(e.code==='EADDRINUSE')throw Error('This port is busy. Close the previous Roundtable launcher before starting another.')
    throw e
  }
  const start=base+(lab?'/picker':'/')+'#local='+key
  console.log('Personal Codex picker · '+base+' · '+(destination||'Demo only')+'\nNo chats are read until you open Import chat.')
  if(process.argv.includes('--open')&&process.platform==='win32'){
    openWindowsDemo(start)
  }else console.log('Private launch link. Keep this on your computer.\n'+start)
  for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>app.close())
  if(process.argv.includes('--preview')){
    const timer=setTimeout(()=>app.close(),3600000)
    timer.unref()
    app.server.on('request',()=>timer.refresh())
  }
}
if(require.main===module){
  require('node:fs').mkdirSync(join(__dirname,'data'),{recursive:true,mode:0o700})
  main().catch(err=>{
    console.error('Unable to start the local picker:',err.message)
    process.exitCode=1
  })
}
