'use strict'

// The server owns one workspace. Install beside the running bundle, then
// switch providers in the same event loop only when no paid turn is running.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {createHash,randomUUID} = require('node:crypto')
const {promisify} = require('node:util')
const exec = promisify(require('node:child_process').execFile)
const timers = require('node:timers/promises')
const registry = require('./codex-download')
const {files,stable} = registry
const day = 86400000

function check(ok) {
  if (!ok) throw new Error('Codex bundle or update state failed verification')
}
function newer(version, current) {
  check(typeof version==='string' && stable.test(version) && stable.test(current))
  const installed = current.split('.').map(Number)
  const delta = version.split('.').map((part,i)=>Number(part)-installed[i])
  return (delta.find(n=>n!==0)??0)>0
}

function privateDirectory(dir) {
  const info = fs.lstatSync(dir)
  check(info.isDirectory() && (process.platform==='win32' ||
    info.uid===process.getuid() && !(info.mode & 0o077)))
}

function location(root, entry) {
  check(typeof entry?.version==='string' && stable.test(entry.version) &&
    typeof entry.id==='string' && /^[a-f0-9-]{36}$/.test(entry.id))
  return path.join(root,'bundle-'+entry.id)
}

// npm verifies the download. Bind the recorded selection to the actual
// executable files so a partial backup or local replacement fails closed.
async function fingerprint(dir) {
  privateDirectory(dir)
  const hash = createHash('sha256')
  for (const file of files) {
    const name = path.join(dir,file)
    const info = fs.lstatSync(name)
    check(info.isFile() && info.size>0 && info.nlink===1 && fs.realpathSync(name)===name)
    fs.accessSync(name,fs.constants.X_OK)
    hash.update(file+':'+info.size+':')
    for await (const chunk of fs.createReadStream(name)) hash.update(chunk)
  }
  return hash.digest('hex')
}

async function offline(file, args, extra, signal) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'roundtable-check-'))
  try {
    const env = {HOME:home,CODEX_HOME:home,TMPDIR:home,PATH:'/usr/bin:/bin',LANG:'C.UTF-8',...extra}
    const {stdout}=await exec(file,args,{env,cwd:home,signal,timeout:args[0]==='--version'?20000:330000,
      killSignal:'SIGKILL',maxBuffer:1024*1024})
    return stdout.trim()
  } finally { fs.rmSync(home,{recursive:true,force:true}) }
}

async function versionOf(binary, signal) {
  const line=await offline(binary,['--version'],{},signal)
  check(line.startsWith('codex-cli ') && stable.test(line.slice(10)))
  return line.slice(10)
}

// As in the installer, use the real Linux regression suite with synthetic
// credentials, isolated files and a loopback model. A skipped test is a failure.
async function exercise(previous, binary, signal) {
  const script=path.resolve(__dirname,'../test/research-native.test.js')
  const tap=await offline(process.execPath,['--test','--test-isolation=none','--test-reporter=tap',script],{
    TEAM_CODEX_TEST_CLI:binary,TEAM_CODEX_PREVIOUS_CLI:previous.binary,
    TEAM_CODEX_TEST_MODEL:previous.model,TEAM_CODEX_TEST_EFFORT:previous.reasoningEffort
  },signal)
  check(passed(tap))
}

function passed(tap) {
  return /^(?:# )?ROUNDTABLE_NATIVE_USABLE$/m.test(tap) && /^# pass 1$/m.test(tap) &&
    /^# fail 0$/m.test(tap) && /^# skipped 0$/m.test(tap)
}
const native={versionOf,exercise}

class Updates {
  constructor(root, enabled) {
    this.root=root
    this.enabled=enabled
    this.pointer=path.join(root,'active.json')
    this.control=new AbortController()
  }

  async load() {
    if (!fs.existsSync(this.root)) return
    privateDirectory(this.root)
    const info=fs.lstatSync(this.pointer,{throwIfNoEntry:false})
    if (!info) {
      // An incomplete restore must not open newer sessions with the seed CLI.
      check(!fs.readdirSync(this.root).some(name=>name.startsWith('bundle-')))
      return
    }
    check(info.isFile() && info.size<4096)
    const state=JSON.parse(fs.readFileSync(this.pointer,'utf8'))
    if (state?.seed===true && Object.keys(state).length===1) return
    const dir=location(this.root,state.current)
    if (state.previous) check(location(this.root,state.previous)!==dir)
    check(await fingerprint(dir)===state.current.digest)
    this.state=state
    this.binary=path.join(dir,files[0])
  }

  start(workspace) {
    if (!this.enabled || this.timer) return
    const run=async()=>{
      const status=await this.check(workspace)
      if (!this.control.signal.aborted) {
        this.timer=setTimeout(run,status==='busy'?300000:day).unref()
      }
    }
    this.timer=setTimeout(run,60000).unref()
  }

  stop() {
    clearTimeout(this.timer)
    this.control.abort()
  }

  async check(ws) {
    const signal=this.control.signal
    if (!this.enabled || signal.aborted) return 'disabled'
    if (this.checking || ws.running.size) return 'busy'
    this.checking=true
    const old=ws.provider
    let bundle, next, temporary
    let phase='release discovery'
    try {
      check(old.research && old.persistent)
      const current=await native.versionOf(old.binary,signal)
      if (this.state) check(current===this.state.current.version && old.binary===this.binary)
      const version=await registry.latest(signal)
      if (!newer(version,current)) return 'current'
      signal.throwIfAborted()
      phase='verified download'
      fs.mkdirSync(this.root,{recursive:true,mode:0o700})
      privateDirectory(this.root)
      // Record the initial choice before staging. A shutdown during the
      // first download leaves the configured installation explicitly active.
      if (!fs.existsSync(this.pointer)) {
        check(!this.state)
        fs.writeFileSync(this.pointer,'{"seed":true}\n',{mode:0o600,flag:'wx',flush:true})
      }
      const entry={version,id:randomUUID()}
      const dir=location(this.root,entry)
      fs.mkdirSync(dir,{mode:0o700})
      bundle=dir
      await registry.download(version,dir,signal)
      signal.throwIfAborted()
      const binary=path.join(dir,files[0])
      entry.digest=await fingerprint(dir)
      check(await native.versionOf(binary,signal)===version)
      phase='native upgrade test'
      await native.exercise(old,binary,signal)
      phase='lab catalog and read-only checks'
      next=old.withBinary(binary)
      check(await next.verifyCatalog()===true && await next.verifyCoordinator()===true)
      phase='idle switch'
      do {
        while (ws.running.size) await timers.setTimeout(10000,undefined,{signal})
        check(await fingerprint(dir)===entry.digest)
      } while (ws.running.size)
      signal.throwIfAborted()
      check(ws.provider===old)
      ws.updating=true
      await old.flushCoordinators()
      signal.throwIfAborted()
      check(!ws.running.size && ws.provider===old)

      // No await between committing the durable choice and changing the
      // in-memory provider. No candidate has seen a real project until now.
      const state={current:entry,previous:this.state?.current}
      const expired=this.state?.previous
      temporary=path.join(this.root,'.pending-'+entry.id)
      fs.writeFileSync(temporary,JSON.stringify(state)+'\n',{mode:0o600,flag:'wx',flush:true})
      fs.renameSync(temporary,this.pointer)
      temporary=bundle=null
      this.state=state
      this.binary=binary
      ws.provider=next
      next=null
      ws.coordinatorBlocked=false
      ws.updating=false
      console.info('Codex upgraded from '+current+' to '+version+' after offline checks.')
      try {
        ws.changed()
        await old.close()
        if (expired) fs.rmSync(location(this.root,expired),{recursive:true,force:true})
      } catch { console.error('Codex upgraded. Check the retired bundle and worker cleanup.') }
      return 'updated'
    } catch {
      if (!signal.aborted) console.error('Codex update rejected during '+phase+'. Keeping the current version.')
      return 'rejected'
    } finally {
      ws.updating=false
      try {
        if (next) await next.close()
        if (temporary) fs.rmSync(temporary,{force:true})
        if (bundle) fs.rmSync(bundle,{recursive:true,force:true})
      } catch { console.error('Check the unused Codex staging directory.') }
      this.checking=false
    }
  }
}

async function openUpdates(data, mode='off') {
  if (!['off','stable'].includes(mode)) throw new Error('TEAM_CODEX_AUTO_UPDATE must be off or stable')
  const root=path.join(fs.realpathSync(data),'codex-updates')
  if (mode==='off' && !fs.existsSync(root)) return
  if (process.platform!=='linux' || process.arch!=='x64' || process.getuid()===0)
    throw new Error('Managed Codex updates require an unprivileged Linux x64 service')
  const manager=new Updates(root,mode==='stable')
  await manager.load()
  return manager
}

module.exports={openUpdates,Updates,newer,passed,native}
