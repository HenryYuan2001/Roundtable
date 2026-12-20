'use strict'
// Offline integration with a real Codex bundle. Only a fake key, synthetic
// research files and a scripted loopback model are used.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'), path=require('node:path'), http=require('node:http'), zlib=require('node:zlib')
const cp=require('node:child_process')
const {once}=require('node:events')
const {ProjectFiles}=require('../src/project-files')
const {createLiveProvider}=require('../src/lab-config')
const {coordinatorReadTool}=require('../src/codex-provider')

const binary=process.env.TEAM_CODEX_TEST_CLI && fs.realpathSync.native(process.env.TEAM_CODEX_TEST_CLI)
// A single bundle exercises restart. With two bundles the previous CLI writes
// real native state and the candidate must reopen it without replaying text.
const previous=binary && fs.realpathSync.native(process.env.TEAM_CODEX_PREVIOUS_CLI || binary)
test('native Codex retains the read-only project coordinator and isolates research, search and forks',
 {timeout:300000,skip:!binary || process.platform!=='linux'},async t=>{
 const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'test-research-'))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 const fake='offline-credential-test-unique-4141919'
 let seq=0,searches=0,failure,checkingProject=false
 const queue=[]
 let reviewing=false,waited=false,reviewed=false,ranCheck=false
function output(request,res){
 const i=++seq
 let answer
 const last=request.input.at(-1)
 if (reviewing && last.type==='function_call_output' && !waited) {
   waited=true
   answer={name:'wait_agent',args:{timeout_ms:10000}}
 } else if (reviewing && last.type==='custom_tool_call_output') {
   assert.ok(JSON.stringify(last.output).includes('isolated-child-confirmed'))
   reviewed=true
   answer={text:'The branch result is correct.'}
 } else if (reviewing && !ranCheck && last.type!=='function_call_output') {
   ranCheck=true
   answer=command(`python3 - <<'PY'
from pathlib import Path
import socket
assert Path.cwd() == Path('/workspace') and socket.gethostname() == 'research'
assert Path('result.txt').read_text().strip() == '8'
print('isolated-child-confirmed')
PY`)
 } else {
   answer=queue.shift()
   if(!answer)throw Error('Unexpected model call')
   if(answer.name==='spawn_agent')reviewing=true
 }
 if (checkingProject) scoped(JSON.stringify(request.input),request.tools)
 if (answer.check) answer.check(JSON.stringify(request.input),request.tools)
 const inputTokens=answer.inputTokens??100+i
 const usage={input_tokens:inputTokens,input_tokens_details:{cached_tokens:0},output_tokens:10+i,output_tokens_details:{reasoning_tokens:0},total_tokens:inputTokens+10+i}

 const response={id:'resp_local_'+i,object:'response',created_at:Math.floor(Date.now()/1000),model:request.model,status:'in_progress',output:[]}
 res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','Connection':'close'})
 let n=0
 const emit=(type,data)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,sequence_number:n++,...data})+'\n\n')
 emit('response.created',{response})
 let item
 if(answer.compact){
  item={id:'cmp_'+i,type:'compaction',encrypted_content:'mock-compaction-item'}
  emit('response.output_item.added',{output_index:0,item})
 }else if(answer.name){
  const base={type:'function_call',id:'fc_'+i,call_id:'call_'+i,namespace:answer.namespace||'collaboration',name:answer.name,status:'in_progress',arguments:''}
  const args=JSON.stringify(answer.args)
  emit('response.output_item.added',{output_index:0,item:base})
  emit('response.function_call_arguments.delta',{output_index:0,item_id:base.id,delta:args})
  emit('response.function_call_arguments.done',{output_index:0,item_id:base.id,arguments:args})
  item={...base,arguments:args,status:'completed'}
 }else if(answer.custom){
 const base={type:'custom_tool_call',id:'ctc_'+i,call_id:'call_'+i,namespace:'functions',name:'exec',status:'in_progress',input:''}
 emit('response.output_item.added',{output_index:0,item:base})
 emit('response.custom_tool_call_input.delta',{output_index:0,item_id:base.id,delta:answer.custom})
 emit('response.custom_tool_call_input.done',{output_index:0,item_id:base.id,input:answer.custom})
 item={...base,input:answer.custom,status:'completed'}
 }else{
  const added={type:'message',id:'msg_'+i,role:'assistant',phase:'final_answer',status:'in_progress',content:[]}
  const part={type:'output_text',text:answer.text,annotations:[]}
  item={...added,status:'completed',content:[part]}
  emit('response.output_item.added',{output_index:0,item:added})
  const indexes={output_index:0,item_id:item.id,content_index:0}
  emit('response.content_part.added',{...indexes,part:{...part,text:''}})
  emit('response.output_text.delta',{...indexes,delta:answer.text})
  emit('response.output_text.done',{...indexes,text:answer.text})
  emit('response.content_part.done',{...indexes,part})
 }
 emit('response.output_item.done',{output_index:0,item})
 emit('response.completed',{response:{...response,status:'completed',output:[item],usage}})
 res.end()
}
const server=http.createServer(async(req,res)=>{
 try{
  const chunks=[]
  for await(const c of req)chunks.push(c)
  if(req.url==='/v1/alpha/search' && req.headers.authorization==='Bearer '+fake){
    searches++; res.setHeader('content-type','application/json')
    res.end(JSON.stringify({output:'Mock literature result'})); return
  }
  if(req.url==='/v1/models'){res.setHeader('content-type','application/json');res.end('{"data":[],"models":[]}');return}
  if(req.url!=='/v1/responses'||req.method!=='POST'||req.headers.authorization!=='Bearer '+fake||seq>=36){
   res.writeHead(403);res.end('disabled');return
  }
  const enc=req.headers['content-encoding']
  const raw=Buffer.concat(chunks)
  const buf=enc==='zstd'?zlib.zstdDecompressSync(raw):enc==='gzip'?zlib.gunzipSync(raw):raw
  const parsed=JSON.parse(buf.toString())
  output(parsed,res)
 }catch(e){failure=e;res.writeHead(400);res.end()}
})
server.on('connect',(_,s)=>s.end('HTTP/1.1 403 Forbidden\r\n\r\n'))

server.on('upgrade',(req,s)=>s.end('HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'))
server.listen(0,'127.0.0.1')
await once(server,'listening')
t.after(()=>{server.closeAllConnections();server.close()})
const origin='http://127.0.0.1:'+server.address().port
const spawn=cp.spawn
const scratch=[]
const coordinatorWorkers=[]
let simulateDrift=true,driftChecks=0
t.mock.method(cp,'spawn',(bin,args,opts)=>{
  assert.ok(!JSON.stringify({args,env:opts.env}).includes(fake))
  if(bin===binary || bin===previous){
    if(args[0]!=='app-server')return spawn(bin,args,opts)
    // The upgrade check has its own offline endpoint. Simulate an added
    // tool on the first check without changing the installed Codex bundle.
    const target=args.find(a=>a.startsWith('openai_base_url='))
    if(target){
      assert.match(target,/^openai_base_url="http:\/\/127\.0\.0\.1:/)
      if(simulateDrift){
        assert.equal(bin,binary)
        args.push('-c','features.goals=true')
        driftChecks++
      }
      return spawn(bin,args,opts)
    }
    if(opts.env.CODEX_EXEC_SERVER_URL==='none')coordinatorWorkers.push({bin,home:opts.env.CODEX_HOME})
    args.push('-c','openai_base_url="'+origin+'/v1"','-c','chatgpt_base_url="'+origin+'/chatgpt"')
    Object.assign(opts.env,{OPENAI_BASE_URL:origin+'/v1',HTTP_PROXY:origin,HTTPS_PROXY:origin,
        ALL_PROXY:origin,NO_PROXY:'127.0.0.1,localhost'})
  }else {
    assert.equal(path.basename(bin),'bwrap')
    scratch.push(opts.cwd)
  }
  return spawn(bin,args,opts)
})
const settings={
  TEAM_CODEX_MODEL:process.env.TEAM_CODEX_TEST_MODEL??'gpt-6.3-astra',
  TEAM_CODEX_REASONING_EFFORT:process.env.TEAM_CODEX_TEST_EFFORT??'high',
  TEAM_CODEX_INPUT_USD_PER_MILLION:'1',TEAM_CODEX_CACHED_USD_PER_MILLION:'0.5',
  TEAM_CODEX_OUTPUT_USD_PER_MILLION:'1',TEAM_CODEX_LIMIT_USD:'1',
  TEAM_CODEX_SESSION_MODE:'research',TEAM_CODEX_WEB_SEARCH:'live',TEAM_CODEX_SEARCH_USD_PER_CALL:'0.01',
  TEAM_CODEX_ROOT:path.join(root,'codex'),TEAM_CODEX_API_KEY:fake,TEAM_CODEX_BINARY:binary
}
const provider=createLiveProvider(settings)
t.after(()=>provider.close())
fs.writeFileSync(path.join(root,'secret.txt'),'do not share')
const files=new ProjectFiles(path.join(root,'store'))
const charges=[],progress=[]
const first=files.upload(null,'input.csv',Buffer.from('node\n1\n2\n'))
const command=cmd=>({custom:'text(await tools.exec_command('+JSON.stringify({cmd,login:false,yield_time_ms:15000})+'))'})
const common={threadId:'one',actor:'Amy',question:'Run the analysis',projectFiles:files,
  fileSnapshot:first,onUsage:c=>charges.push(c),onProgress:p=>progress.push(p.progress)}
async function ask(options={},client=provider) {
  try { return await client.reply({...common,...options}) }
  finally { if(failure)throw failure }
}
// No live worker or research prompt can reach the lab model until all
// read-only checks pass. A failed verification must not poison later checks.
await assert.rejects(provider.projectTurn({threadId:'coordinator:drift',prompt:'Keep this local.',
  onUsage:()=>{},readExchange:()=>({}),searchProject:()=>({})}),{code:'COORDINATOR_UNVERIFIED'})
assert.ok(driftChecks>0)
assert.deepEqual(coordinatorWorkers,[])
assert.equal(seq,0)
simulateDrift=false
assert.equal(await provider.verifyCoordinator(),true)
assert.equal(seq,0)
assert.equal(await provider.verifyCatalog(),true)
const writer=createLiveProvider({...settings,TEAM_CODEX_BINARY:previous})
t.after(()=>writer.close())
assert.equal(await writer.verifyCoordinator(),true)
queue.push(command(`python3 - <<'PY'
from pathlib import Path
import os, socket
assert Path.cwd() == Path('/workspace')
assert not Path("${root}/secret.txt").exists()
assert not Path("${root}/store").exists()
assert not Path("/home").exists()
assert not any("API_KEY" in key for key in os.environ)
try:
    with socket.socket() as s:
        assert s.connect_ex(('127.0.0.1',${server.address().port})) != 0
except PermissionError:
    pass
import numpy as np, pandas as pd, scipy, networkx as nx
import matplotlib
matplotlib.use('Agg')
from matplotlib import pyplot as plt
data=pd.read_csv('input.csv')
plt.plot(data.node)
plt.savefig('chart.png')
Path('result.txt').write_text(str(np.sum(data.node)))
Path('/tmp/transient').write_text('volatile')
print("analysis-completed")
PY`),
{custom:'text(await tools.web__run({search_query:[{q:"Synthetic research query"}],response_length:"short"}))',
  check:txt=>assert.ok(txt.includes('analysis-completed') && !txt.includes('Traceback'),txt.slice(-960))},
{custom:'image(await tools.view_image({path:"/workspace/chart.png"}))',
 check:txt=>assert.ok(txt.includes('Mock literature result'))},
{text:'Done.',check:txt=>assert.ok(txt.includes('data:image/'),txt.slice(-350))})
const a=await ask({},writer)
assert.equal(searches,1)
assert.equal(charges.at(-1).searchCalls,1)
assert.equal(files.download(a.fileSnapshot,'result.txt').toString(),'3')
assert.ok(files.download(a.fileSnapshot,'chart.png').length>100)
assert.ok(progress.includes('Running a command in the project'))
assert.ok(progress.includes('Searching the web'))
assert.ok(progress.includes('Inspecting an image in the project'))
assert.ok(scratch.every(dir=>!fs.existsSync(dir)))
// Summaries never start the research executor, reuse the previous thread or
// make the summary itself part of the next experiment's model context.
const workers=scratch.length
const summaryUsage=[]
queue.push({text:'A separate summary [1].',check:(txt,tools)=>{
  assert.match(txt,/summarize-only-this-exchange/)
  assert.doesNotMatch(txt,/Run the analysis|result\.txt|analysis-completed/)
  assert.deepEqual(tools??[],[])
  assert.ok(!JSON.parse(txt).some(item=>item.type==='additional_tools' && item.tools?.length))
}})
try{
  const summary=await provider.summarize({prompt:'summarize-only-this-exchange',onUsage:u=>summaryUsage.push(u)})
  assert.deepEqual(summary,{reply:'A separate summary [1].'})
}finally{if(failure)throw failure}
assert.ok(summaryUsage.at(-1)?.inputTokens>0)
// Private follow-ups use fresh, isolated Codex workers. Neither an earlier
// research session nor a summary provides an implicit source of evidence.
const coordinatorUsage=[]
queue.push({text:'The cited exchange reports a sum of three [1].',check:(txt,tools)=>{
  assert.match(txt,/private-follow-up/)
  assert.doesNotMatch(txt,/Run the analysis|result\.txt|summarize-only-this-exchange|A separate summary/)
  assert.deepEqual(tools??[],[])
  assert.ok(!JSON.parse(txt).some(item=>item.type==='additional_tools' && item.tools?.length))
}})
try{
  const answer=await provider.coordinate({prompt:'private-follow-up, source [1] reports a sum of three',
    onUsage:u=>coordinatorUsage.push(u)})
  assert.deepEqual(answer,{reply:'The cited exchange reports a sum of three [1].'})
}finally{if(failure)throw failure}
assert.ok(coordinatorUsage.at(-1)?.inputTokens>0)
// Exercise the actual Codex dynamic tool protocol. The model can ask for
// a bounded source by citation, page through it and recover at the read limit.
const lookups=[],readUsage=[]
const callsBefore=seq
const read={name:'read_exchange',namespace:'functions'}
queue.push({...read,args:{index:2},check:(txt,tools)=>{
  const input=JSON.parse(txt)
  const extra=input.filter(item=>item.type==='additional_tools').flatMap(item=>item.tools)
  const {type,name,description,inputSchema}=coordinatorReadTool
  assert.deepEqual(tools??[],[])
  assert.deepEqual(extra,[{type:'namespace',name:'functions',description:'',
    tools:[{type,name,description,strict:false,parameters:inputSchema}]}])
  assert.doesNotMatch(txt,/source-page-|private-follow-up|analysis-completed|result\.txt/)
}}, {...read,args:{index:2,offset:42},check:txt=>{
  assert.deepEqual(JSON.parse(JSON.parse(txt).at(-1).output),{part:'source-page-0'})
}}, {...read,args:{index:1},check:txt=>{
  assert.deepEqual(JSON.parse(JSON.parse(txt).at(-1).output),{part:'source-page-42'})
}}, {...read,args:{index:2,offset:128},check:txt=>{
  assert.deepEqual(JSON.parse(JSON.parse(txt).at(-1).output),{part:'source-page-0'})
}}, {text:'See the original [2].',check:txt=>{
  assert.match(JSON.parse(JSON.parse(txt).at(-1).output).error,/Read limit reached/)
}})
try{
  const answer=await provider.coordinate({prompt:'Project evidence [1] and [2]',onUsage:u=>readUsage.push(u),
    readExchange:args=>{lookups.push(args);return {part:'source-page-'+args.offset}}})
  assert.deepEqual(answer,{reply:'See the original [2].'})
}finally{if(failure)throw failure}
assert.deepEqual(lookups,[{index:2,offset:0},{index:2,offset:42},{index:1,offset:0}])
assert.equal(seq,callsBefore+5)
assert.deepEqual(readUsage.at(-1),{inputTokens:5*(103+callsBefore),cachedInputTokens:0,outputTokens:5*(13+callsBefore)})
assert.equal(scratch.length,workers)
assert.equal(searches,1)
// A second member sees the first member's exact native turn. Only the two
// scoped lookups exist, including on the automatic compaction request.
const updates=[],costs=[]
const shared={threadId:'coordinator:project-one',onUsage:u=>costs.push(u),
  onProgress:p=>updates.push(p.progress),readExchange:()=>({part:'shared-page'}),
  searchProject:({query})=>({research:[{index:1,question:query,reply:'shared-hit'}]})}
function scoped(txt,tools) {
  const extra=JSON.parse(txt).filter(item=>item.type==='additional_tools').flatMap(item=>item.tools)
  assert.deepEqual(tools??[],[])
  assert.deepEqual(extra.map(ns=>[ns.name,ns.tools.map(t=>t.name).sort()]),
    [['functions',['read_exchange','search_project']]])
  assert.doesNotMatch(txt,/private-follow-up|source-page-|analysis-completed|result\.txt/)
}
async function project(p,checkpoint,prompt,options) {
  checkingProject=true
  try{return await p.projectTurn({...shared,...checkpoint,prompt,...options})}
  finally{checkingProject=false;if(failure)throw failure}
}
queue.push({text:'First shared reply.'})
const amy=await project(writer,null,'Amy, Member 1, first-shared-question',{
  readExchange:()=>({part:'stale-page'}),searchProject:()=>({research:[]})
})
const prior=seq
const search={name:'search_project',namespace:'functions',args:{query:'target'}}
queue.push({...search,check:txt=>{
  assert.match(txt,/Amy, Member 1, first-shared-question/)
  assert.match(txt,/First shared reply/)
  assert.match(txt,/Ben, Member 2/)
}}, {...read,args:{index:1},check:txt=>assert.match(txt,/shared-hit/)},
// Reporting an oversized context triggers Codex's default compaction
// threshold before the next turn. No threshold override or manual compact.
{text:'Second shared reply [1].',inputTokens:5000000,check:txt=>assert.match(txt,/shared-page/)})
const ben=await project(writer,amy,'Ben, Member 2, second-shared-question')
assert.equal(ben.sessionId,amy.sessionId)
assert.deepEqual(costs.at(-1),{inputTokens:5000203+prior*2,cachedInputTokens:0,outputTokens:36+prior*3})
assert.equal(ben.nativeBase.inputTokens,amy.nativeBase.inputTokens+costs.at(-1).inputTokens)
queue.push({compact:true,check:txt=>{
  assert.equal(JSON.parse(txt).at(-1).type,'compaction_trigger')
}}, {text:'Newcomer brief.',check:txt=>{
  assert.match(txt,/mock-compaction-item/)
  assert.match(txt,/brief-for-newcomer/)
}})
const brief=await project(writer,ben,'brief-for-newcomer')
assert.equal(brief.sessionId,amy.sessionId)
assert.ok(updates.some(p=>p.startsWith('Compacting')))
// The native service reports thread totals. Charge the observed delta,
// never the previous turn's usage or an estimate of hidden service calls.
assert.equal(costs.at(-1).inputTokens,brief.nativeBase.inputTokens-ben.nativeBase.inputTokens)
assert.equal(coordinatorWorkers.length,1)
assert.equal(coordinatorWorkers[0].bin,previous)
await writer.close()
// Reopen the native rollout from disk with only its ID and checkpoint.
// A text replay would lose the native compaction item. Tool callbacks
// must be rebound to the new request and billing must start at the checkpoint.
const fresh=createLiveProvider(settings)
t.after(()=>fresh.close())
queue.push({...search,check:txt=>{
  assert.match(txt,/mock-compaction-item/)
  assert.match(txt,/brief-for-newcomer/)
  assert.match(txt,/Newcomer brief/)
  assert.match(txt,/After restart/)
}}, {...read,args:{index:1},check:txt=>assert.match(txt,/new-search-result/)},
{text:'Resumed.',check:txt=>assert.match(txt,/new-exchange-page/)})
const restored=await project(fresh,{sessionId:brief.sessionId,nativeBase:brief.nativeBase},'After restart',{
  searchProject:()=>({research:[{index:1,reply:'new-search-result'}]}),
  readExchange:()=>({part:'new-exchange-page'})
})
assert.equal(restored.sessionId,brief.sessionId)
assert.notEqual(restored.nativeBase.turnId,brief.nativeBase.turnId)
assert.equal(restored.reply,'Resumed.')
assert.equal(coordinatorWorkers.length,2)
assert.deepEqual(coordinatorWorkers[1],{bin:binary,home:coordinatorWorkers[0].home})
assert.deepEqual(costs.at(-1),{inputTokens:3*(99+seq),cachedInputTokens:0,outputTokens:3*(9+seq)})
assert.equal(restored.nativeBase.inputTokens,brief.nativeBase.inputTokens+costs.at(-1).inputTokens)
assert.equal(restored.nativeBase.outputTokens,brief.nativeBase.outputTokens+costs.at(-1).outputTokens)
// A stale pre-upgrade checkpoint must never replace a newer completed turn.
const afterResume=seq
await assert.rejects(project(fresh,brief,'Stale checkpoint'),{code:'COORDINATOR_SESSION_UNAVAILABLE'})
assert.equal(seq,afterResume)
await fresh.close()
assert.equal(scratch.length,workers)
assert.equal(searches,1)
queue.push(command("test ! -e /tmp/transient && test $(cat result.txt) = 3 && echo 4 > result.txt"),{text:'Continued.'})
queue[0].check=txt=>{
  assert.match(txt,/Run the analysis/)
  assert.match(txt,/analysis-completed/)
  assert.doesNotMatch(txt,/summarize-only-this-exchange|A separate summary|private-follow-up|cited exchange|source-page-|read_exchange|search_project|shared-question|After restart/)
}
const b=await ask({actor:'Ben',sessionId:a.sessionId,nativeBase:a.nativeBase,fileSnapshot:a.fileSnapshot})
assert.equal(b.sessionId,a.sessionId)
assert.notEqual(b.nativeBase.turnId,a.nativeBase.turnId)
assert.equal(b.nativeBase.inputTokens,a.nativeBase.inputTokens+charges.at(-1).inputTokens)
assert.equal(b.nativeBase.outputTokens,a.nativeBase.outputTokens+charges.at(-1).outputTokens)
assert.equal(files.download(b.fileSnapshot,'result.txt').toString().trim(),'4')
assert.equal(files.download(a.fileSnapshot,'result.txt').toString(),'3')
queue.push(command('test $(cat result.txt) = 3 && echo 8 > result.txt'),
  {name:'spawn_agent',args:{task_name:'review',message:'Confirm the branch file in Python.',fork_turns:'none'}},
  {text:'Branched.'})
const c=await ask({threadId:'two',fileSnapshot:a.fileSnapshot,
  forkFrom:{...a.nativeBase,threadId:'one',sessionId:a.sessionId}})
assert.notEqual(c.sessionId,a.sessionId)
assert.equal(files.download(c.fileSnapshot,'result.txt').toString().trim(),'8')
assert.equal(files.download(b.fileSnapshot,'result.txt').toString().trim(),'4')
assert.equal(queue.length,0)
assert.ok(waited && reviewed && ranCheck)
reviewing=false
const stop=new AbortController()
queue.push(command("echo interrupted > result.txt && sleep 15"))
await assert.rejects(ask({threadId:'cancelled',fileSnapshot:a.fileSnapshot,signal:stop.signal,
  onProgress:p=>{if(p.progress==='Running a command in the project')stop.abort()}}),/failed/)
assert.ok(stop.signal.aborted)
assert.equal(files.download(a.fileSnapshot,'result.txt').toString(),'3')
assert.ok(scratch.every(dir=>!fs.existsSync(dir)))
await provider.close()
for (const name of fs.readdirSync(root,{recursive:true})){
  assert.notEqual(path.basename(name),'auth.json')
  const file=path.join(root,name)
  if(fs.lstatSync(file).isFile())assert.ok(!fs.readFileSync(file).includes(fake))
}
console.log('ROUNDTABLE_NATIVE_USABLE')
})
