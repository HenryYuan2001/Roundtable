'use strict'

// One turn, one native Codex executor. The app-server owns model credentials,
// context and search. Only the disposable executor can see the writable copy.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const cp = require('node:child_process')
const {randomBytes, createHash} = require('node:crypto')
const {once} = require('node:events')

const workspace = '/workspace'
const environmentId = 'research'
const environments = [{environmentId, cwd: workspace, runtimeWorkspaceRoots: [workspace]}]

function selected(list) {
  const env = list?.[0]
  return Array.isArray(list) && list.length === 1 && env?.environmentId === environmentId &&
    env.cwd === workspace && env.runtimeWorkspaceRoots?.length === 1 && env.runtimeWorkspaceRoots[0] === workspace
}

function installation(binary) {
  if (process.platform !== 'linux' || process.getuid() === 0) {
    throw new Error('Research mode requires an unprivileged Linux service account')
  }
  const bin = path.dirname(binary)
  const root = path.dirname(bin)
  const bwrap = path.join(root, 'codex-resources', 'bwrap')
  const rg = path.join(root, 'codex-path', 'rg')
  const host = path.join(bin, 'codex-code-mode-host')
  try {
    for (const file of [binary, bwrap, rg, host, '/usr/bin/python3', '/usr/bin/prlimit']) {
      if (!fs.statSync(file).isFile()) throw new Error()
      fs.accessSync(file,fs.constants.X_OK)
    }
  } catch {
    throw new Error('Install the complete native Linux Codex bundle, Python 3 and util-linux')
  }
  return {binary, bwrap, rg, host}
}

function launch({binary,bwrap,rg,host},work,token) {
  const args = [
    '--unshare-all', '--unshare-user', '--unshare-net', '--unshare-pid',
    '--die-with-parent', '--new-session', '--cap-drop', 'ALL', '--hostname', 'research',
    ...['/usr/bin','/usr/lib','/usr/share'].flatMap(p => ['--ro-bind', p, p]),
    ...['/usr/lib64','/etc/ld.so.cache','/etc/fonts','/etc/alternatives','/etc/matplotlibrc'].flatMap(p => ['--ro-bind-try',p,p]),
    '--symlink','usr/bin','/bin','--symlink','usr/lib','/lib','--symlink','usr/lib64','/lib64',
    '--proc','/proc','--dev','/dev','--size','134217728','--tmpfs','/tmp','--dir','/tmp/home',
    '--ro-bind',binary,'/opt/codex/bin/codex','--ro-bind',host,'/opt/codex/bin/codex-code-mode-host',
    '--ro-bind',bwrap,'/opt/codex/codex-resources/bwrap','--ro-bind',rg,'/opt/codex/codex-path/rg',
    '--ro-bind',path.join(__dirname,'exec-relay.py'),'/relay.py',
    '--bind',work,workspace,'--chdir',workspace,'--','/usr/bin/prlimit',
    '--cpu=300','--fsize=16777216','--as=4294967296','--nofile=1024','--nproc=512','--core=0',
    '--','/usr/bin/python3','-I','/relay.py',createHash('sha256').update(token).digest('hex')
  ]
  return cp.spawn(bwrap,args,{
    cwd:work,stdio:['pipe','pipe','ignore'],shell:false,
    env:{PATH:'/usr/bin:/bin',SHELL:'/bin/bash',HOME:'/tmp/home',LANG:'C.UTF-8',
      OPENBLAS_NUM_THREADS:'1',OMP_NUM_THREADS:'1',MPLBACKEND:'Agg'}
  })
}

// The executor has only its own loopback. Forward a single authenticated
// upgrade over pipes, then close the host listener. Codex speaks its own
// protocol end to end. No public container port or host network is exposed.
async function attach(session, child, token, state) {
  const server = http.createServer({headersTimeout:5000},(_,res)=>res.writeHead(403).end())
  state.server = server
  server.on('connection',s => {
    state.sockets.add(s)
    s.on('error',()=>s.destroy())
    s.on('close',()=>state.sockets.delete(s))
  })
  server.on('upgrade',(req,socket,head)=>{
    if (state.connected || req.method !== 'GET' || req.headers.authorization !== 'Bearer '+token ||
        req.headers.upgrade?.toLowerCase() !== 'websocket') return socket.destroy()
    state.connected = true
    server.close()
    const lines = ['GET '+req.url+' HTTP/1.1']
    for (let i=0; i<req.rawHeaders.length; i+=2) lines.push(req.rawHeaders[i]+': '+req.rawHeaders[i+1])
    child.stdin.write(lines.join('\r\n')+'\r\n\r\n','latin1')
    if (head.length) child.stdin.write(head)
    socket.pipe(child.stdin)
    child.stdout.pipe(socket)
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  await session.request('environment/add',{
    environmentId,execServerUrl:'ws://127.0.0.1:'+server.address().port,
    authBearerToken:token,connectTimeoutMs:15000
  })
  const info = await session.request('environment/info',{environmentId})
  if (info.cwd !== 'file:///workspace' || !info.shell?.name || !state.connected || state.exited) throw new Error('No isolated Codex executor')
}

async function withEnvironment(binary,session,files,snapshot,task) {
  const bundle = installation(binary)
  const work = fs.mkdtempSync(path.join(os.tmpdir(),'research-'))
  const state = {sockets:new Set()}
  let child, closed
  try {
    if (files) files.checkout(snapshot,work)
    const token = randomBytes(32).toString('hex')
    child = launch(bundle,work,token)
    closed = new Promise(resolve => child.once('close',code => {
      state.exited = true
      if (!session.finishing && !session.closed) session.stop()
      for (const socket of state.sockets) socket.destroy()
      resolve(code)
    }))
    for (const stream of [child,child.stdin,child.stdout]) stream.on('error',()=>child.kill())
    await attach(session,child,token,state)
    const result = await task(environments)
    // The app-server has flushed history and disconnected. Wait until the
    // whole PID namespace has exited before walking untrusted filenames.
    const timer = setTimeout(()=>child.kill('SIGKILL'),3500)
    try {
      if (await closed !== 0) throw new Error('Executor did not shut down cleanly')
    } finally { clearTimeout(timer) }
    if (files) result.fileSnapshot = files.capture(work)
    return result
  } finally {
    state.server?.close()
    for (const socket of state.sockets) socket.destroy()
    if (child && !state.exited) {
      child.kill('SIGKILL')
      await closed
    }
    fs.rmSync(work,{force:true,recursive:true,maxRetries:3})
  }
}

module.exports = {installation,withEnvironment,selected}
