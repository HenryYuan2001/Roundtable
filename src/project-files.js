'use strict'

// Immutable objects live outside the agent's mounts. The caller saves a
// manifest ID with the completed turn in SQLite. A fork reuses that ID, and
// checkout always copies bytes, never links to a previous run's files.
const fs = require('node:fs')
const path = require('node:path')
const {createHash, randomUUID} = require('node:crypto')

const MAX_FILE_BYTES = 16 * 1024 * 1024
const MAX_PROJECT_BYTES = 64 * 1024 * 1024
const MAX_FILES = 256
const digest = data => createHash('sha256').update(data).digest('hex')
const validId = id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)
const caches = new Set(['__pycache__','.ipynb_checkpoints','.pytest_cache','.mypy_cache','.ruff_cache','.cache'])
const ignored = new Set(['.ds_store','thumbs.db','desktop.ini'])

class ProjectFileError extends Error {
  constructor(status,message) { super(message); this.status=status }
}
function reject(status,message) { throw new ProjectFileError(status,message) }
function invalid() { reject(400,'Use regular research files with safe, relative names. Links and hidden files are not supported.') }
function corrupt() { reject(500,'Project files could not be verified. Contact the lab operator.') }
function checkSize(size) {
  if (size > MAX_FILE_BYTES) reject(413,'A project file may contain at most 16 MiB.')
}
function safeName(name) {
  if (typeof name !== 'string' || !name.isWellFormed() || Buffer.byteLength(name)>240) invalid()
  const parts=name.split('/')
  if (parts.length>8) invalid()
  for (const part of parts) {
    const key=part.normalize('NFKC').toLowerCase()
    if (!/^[\p{L}\p{N}\p{M}_@(),+.\[\] -]+$/u.test(key) || /^[ .]|[ .]$/.test(key) ||
        caches.has(key) || ignored.has(key) ||
        /^(con|prn|aux|nul|com[0-9]|lpt[0-9]) *(?:\.|$)/.test(key) ||
        /^(agents(?:\.override)?\.md|claude\.md|gemini\.md|mcp\.json|plugin\.json|sitecustomize\.py|usercustomize\.py|pyvenv\.cfg)$/.test(key) ||
        /^(auth\.json|credentials.*\.json|client[_-]secret.*|id_(rsa|ed25519|ecdsa)|secrets?(?:\..*)?)$/.test(key) ||
        /\.(pem|pfx|key|p12|env|pth|exe|dll|lnk|url|bat|cmd|ps1|msi|vbs|scr|com)$/.test(key)) invalid()
  }
  return parts
}

// Avoid collisions between files and directories and between names that
// would alias when a study moves to a case-insensitive filesystem.
function validate(rows) {
  if (rows.length>MAX_FILES) reject(413,'A project may contain at most 256 files.')
  let bytes=0
  const names=new Map()
  for (const {path:name,size} of rows) {
    if (!Number.isSafeInteger(size) || size<0) corrupt()
    checkSize(size)
    bytes+=size
    if (bytes>MAX_PROJECT_BYTES) reject(413,'Project files may total at most 64 MiB.')
    let prefix=''
    for (const part of safeName(name)) {
      prefix=prefix?prefix+'/'+part:part
      const key=prefix.normalize('NFKC').toLowerCase()
      if (names.has(key) && (names.get(key)!==prefix || prefix===name)) {
        reject(409,'A file or folder already uses this name. Choose a different name.')
      }
      names.set(key,prefix===name?null:prefix)
    }
  }
}
function directory(dir) {
  if (!path.isAbsolute(dir) || !fs.lstatSync(dir).isDirectory() ||
      path.relative(path.resolve(dir),fs.realpathSync.native(dir))) invalid()
  return path.resolve(dir)
}
function regular(info) {
  if (!info.isFile() || info.nlink!==1) invalid()
}
function read(file,expectedSize) {
  const info=fs.lstatSync(file)
  regular(info)
  if (info.size!==expectedSize) corrupt()
  const fd=fs.openSync(file,fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
  try {
    const current=fs.fstatSync(fd)
    regular(current)
    if (current.ino!==info.ino || current.dev!==info.dev || current.size!==expectedSize) corrupt()
    const data=fs.readFileSync(fd)
    if (data.length!==expectedSize) corrupt()
    return data
  } finally { fs.closeSync(fd) }
}

class ProjectFiles {
  #root
  #secrets
  constructor(root,{secrets=[]}={}) {
    if (!path.isAbsolute(root) || path.parse(root).root===path.resolve(root)) invalid()
    fs.mkdirSync(root,{recursive:true,mode:0o700})
    this.#root=directory(root)
    const info=fs.statSync(root)
    if (process.platform!=='win32' && (info.uid!==process.getuid() || (info.mode & 0o077))) {
      reject(500,'Use a private project storage directory owned by the lab service.')
    }
    this.#secrets=secrets.filter(value=>value?.length).map(value=>Buffer.from(value))
  }
  #checkData(data) {
    if (this.#secrets.some(secret=>data.includes(secret)) || data.includes('PRIVATE KEY-----') ||
        (data.includes('sk-') && /\bsk-[A-Za-z0-9_-]{24,}/.test(data.toString('latin1')))) {
      reject(400,'Remove credentials from project files.')
    }
  }
  #load(kind,id,size) {
    if (!validId(id)) corrupt()
    try {
      const file=path.join(directory(this.#root),kind+id)
      const length=size ?? fs.lstatSync(file).size
      if (length>(size===undefined?128*1024:MAX_FILE_BYTES)) corrupt()
      const data=read(file,length)
      if (digest(data)!==id) corrupt()
      if (kind==='data-') this.#checkData(data)
      return data
    } catch (err) {
      if (err instanceof ProjectFileError) throw err
      corrupt()
    }
  }
  #save(kind,data) {
    const id=digest(data)
    const file=path.join(directory(this.#root),kind+id)
    if (fs.lstatSync(file,{throwIfNoEntry:false})) {
      this.#load(kind,id,data.length)
      return id
    }
    const tmp=path.join(this.#root,randomUUID())
    try {
      fs.writeFileSync(tmp,data,{mode:0o600,flag:'wx',flush:true})
      fs.renameSync(tmp,file)
    } finally { fs.rmSync(tmp,{force:true}) }
    return id
  }
  #rows(snapshot) {
    if (snapshot==null) return []
    const rows=JSON.parse(this.#load('manifest-',snapshot).toString('utf8'))
    if (!Array.isArray(rows) || rows.some(row=>!validId(row?.id))) corrupt()
    validate(rows)
    for (const row of rows) this.#checkData(Buffer.from(row.path))
    return rows
  }
  #commit(rows) {
    validate(rows)
    rows.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)
    for (const row of rows) {
      this.#checkData(Buffer.from(row.path))
      if (row.data) this.#checkData(row.data)
    }
    const manifest=rows.map(row=>({path:row.path,size:row.size,id:row.id ?? this.#save('data-',row.data)}))
    return this.#save('manifest-',Buffer.from(JSON.stringify(manifest)))
  }
  list(snapshot) {
    return this.#rows(snapshot).map(({path,size})=>({path,size}))
  }
  upload(snapshot,name,data) {
    if (!Buffer.isBuffer(data)) invalid()
    checkSize(data.length)
    return this.#commit([...this.#rows(snapshot),{path:name,size:data.length,data}])
  }
  download(snapshot,name) {
    safeName(name)
    const row=this.#rows(snapshot).find(row=>row.path===name)
    if (!row) reject(404,'Project file not found.')
    return this.#load('data-',row.id,row.size)
  }
  remove(snapshot,name) {
    safeName(name)
    const rows=this.#rows(snapshot)
    const rest=rows.filter(row=>row.path!==name)
    if (rows.length===rest.length) reject(404,'Project file not found.')
    return this.#commit(rest)
  }
  #work(dir) {
    const work=directory(dir)
    const below=(a,b)=>{
      const relative=path.relative(a,b)
      return !path.isAbsolute(relative) && relative!=='..' && !relative.startsWith('..'+path.sep)
    }
    if (work===path.parse(work).root || below(this.#root,work) || below(work,this.#root)) invalid()
    return work
  }
  checkout(snapshot,dir) {
    const work=this.#work(dir)
    if (fs.readdirSync(work).length) reject(409,'Use an empty working directory.')
    for (const row of this.#rows(snapshot)) {
      const dest=path.join(work,row.path)
      fs.mkdirSync(path.dirname(dest),{recursive:true,mode:0o700})
      fs.writeFileSync(dest,this.#load('data-',row.id,row.size),{flag:'wx',mode:0o600})
    }
  }
  // Call only after the isolated worker and all its children have exited.
  capture(dir) {
    const work=this.#work(dir)
    const rows=[]
    let visited=0
    function walk(current,prefix,depth,skip) {
      if (depth>8) invalid()
      const entries=fs.opendirSync(current)
      try {
        for (let item;(item=entries.readSync());) {
          if (++visited>MAX_FILES*8) reject(413,'Too many project entries.')
          const file=path.join(current,item.name)
          const info=fs.lstatSync(file)
          const name=prefix+item.name
          const key=item.name.toLowerCase()
          if (info.isDirectory()) {
            const omit=skip || caches.has(key)
            if (!omit) safeName(name)
            walk(file,name+'/',depth+1,omit)
          } else {
            regular(info)
            if (!skip && !ignored.has(key)) rows.push({path:name,size:info.size})
          }
        }
      } finally { entries.closeSync() }
    }
    walk(work,'',0,false)
    validate(rows)
    for (const row of rows) row.data=read(path.join(work,row.path),row.size)
    return this.#commit(rows)
  }
}
module.exports={ProjectFiles,ProjectFileError,MAX_FILE_BYTES,MAX_PROJECT_BYTES,MAX_FILES}
