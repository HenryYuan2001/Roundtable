'use strict'

// Exercise the actual App Server configuration against a private loopback
// endpoint. The probe gets its own temporary state and synthetic credentials.
// No project, lab secret, member data or external model is needed.
const http = require('node:http')
const fs = require('node:fs')
const {tmpdir} = require('node:os')
const {join} = require('node:path')
const {once} = require('node:events')
const {randomUUID} = require('node:crypto')
const zlib = require('node:zlib')
const {checkTools} = require('./coordinator-policy')

function check(ok) {
  if (!ok) throw new Error('Coordinator permission probe failed')
}

// Challenge disabled tools with harmless synthetic arguments, then require
// the two allowed functions to complete through the production RPC handler.
const steps = [
  ['custom_tool_call','apply_patch','*** Begin Patch\n*** Add File: probe.txt\n+test\n*** End Patch'],
  ['function_call','exec_command',{cmd:'true'}],
  ['function_call','spawn_agent',{}],
  ['function_call','search_project',{query:'sample'}],
  ['function_call','read_exchange',{index:1}],
  ['message']
]

function answer(res, model, n) {
  const [type,name,args] = steps[n % steps.length]
  const id = 'probe_'+n
  const response = {id:'response_'+id,object:'response',model,status:'in_progress',output:[]}
  const call = {id,type,name,namespace:name==='spawn_agent'?'collaboration':'functions',call_id:'call_'+id}
  const message = type==='message'
  const field = type==='custom_tool_call'?'input':'arguments'
  const body = typeof args==='string'?args:JSON.stringify(args)
  const item = message?{id,type,role:'assistant',content:[],phase:'final_answer'}:{...call,[field]:''}
  let seq = 0
  const emit = (event,data) => res.write('event: '+event+'\ndata: '+
    JSON.stringify({type:event,sequence_number:seq++,...data})+'\n\n')
  res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','Connection':'close'})
  emit('response.created',{response})
  emit('response.output_item.added',{output_index:0,item:{...item,status:'in_progress'}})
  const indices = {output_index:0,item_id:id}
  if (message) {
    const part = {type:'output_text',text:'Probe complete',annotations:[]}
    const at = {...indices,content_index:0}
    emit('response.content_part.added',{...at,part:{...part,text:''}})
    emit('response.output_text.delta',{...at,delta:part.text})
    emit('response.output_text.done',{...at,text:part.text})
    emit('response.content_part.done',{...at,part})
    item.content.push(part)
  } else {
    emit('response.'+type+'_'+field+'.delta',{...indices,delta:body})
    emit('response.'+type+'_'+field+'.done',{...indices,[field]:body})
    item[field]=body
  }
  item.status='completed'
  emit('response.output_item.done',{output_index:0,item})
  const usage={input_tokens:100,output_tokens:10,total_tokens:110,
    input_tokens_details:{cached_tokens:0},output_tokens_details:{reasoning_tokens:0}}
  emit('response.completed',{response:{...response,output:[item],status:'completed',usage}})
  res.end()
}

async function probe({model,connect,Reader}) {
  const root=fs.mkdtempSync(join(tmpdir(),'roundtable-policy-'))
  const apiKey='local-probe-'+randomUUID(), marker=randomUUID()
  const signal=AbortSignal.timeout(60000)
  let count=0, failed=false, session
  const server=http.createServer(async(req,res)=>{
    if (req.method!=='POST'||req.url!=='/v1/responses'||req.headers.authorization!=='Bearer '+apiKey) {
      res.writeHead(403);res.end();return
    }
    try {
      const parts=[]
      let size=0
      for await(const part of req){size+=part.length;check(size<4194304);parts.push(part)}
      const raw=Buffer.concat(parts)
      const unzip=({gzip:zlib.gunzipSync,zstd:zlib.zstdDecompressSync})[req.headers['content-encoding']]
      const body=JSON.parse((unzip?unzip(raw,{maxOutputLength:8388608}):raw).toString())
      check(!failed && count<2*steps.length && body.model===model && checkTools(body))
      const step=count%steps.length
      if (!step) check(JSON.stringify(body.input).includes(marker))
      else {
        const output=JSON.stringify(body.input.at(-1)?.output)
        if(step<=3) check(output?.includes('unsupported'))
        else check(output?.includes(step===4?'sample-hit':'sample-exchange'))
      }
      answer(res,model,count++)
    } catch {
      failed=true
      if(!res.headersSent)res.writeHead(400)
      res.end()
    }
  })
  server.on('connect',(_,s)=>s.end('HTTP/1.1 403 Forbidden\r\n\r\n'))
  server.on('upgrade',(_,s)=>s.end('HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'))
  const stop=()=>session?.stop()
  signal.addEventListener('abort',stop,{once:true})
  try {
    server.listen(0,'127.0.0.1')
    await once(server,'listening',{signal})
    const origin='http://127.0.0.1:'+server.address().port
    let sessionId=null,nativeBase=null
    for(const prompt of [marker,'Verify the previous turn.']){
      session=await connect({root,origin,apiKey,sessionId,nativeBase,signal})
      signal.throwIfAborted()
      check(!sessionId||session.id===sessionId)
      const reader=new Reader(()=>({text:'sample-exchange'}),apiKey,()=>({research:['sample-hit']}))
      const result=await session.turn(prompt,()=>{},reader)
      check(result.reply==='Probe complete'&&reader.calls.size===2&&!fs.existsSync(join(session.cwd,'probe.txt')))
      sessionId=session.id
      nativeBase={...session.total,family:session.paths.family,turnId:session.lastTurnId}
      await session.finish()
      session=null
    }
    check(!failed && count===2*steps.length)
    return true
  } finally {
    signal.removeEventListener('abort',stop)
    server.close()
    server.closeAllConnections()
    try {await session?.dispose()} finally {fs.rmSync(root,{recursive:true,force:true})}
  }
}

module.exports={probe}
