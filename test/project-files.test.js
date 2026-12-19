'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const {execFileSync}=require('node:child_process')
const {ProjectFiles,ProjectFileError,MAX_FILE_BYTES,MAX_PROJECT_BYTES,MAX_FILES}=require('../src/project-files')

function setup(t,secrets=[]) {
  const base=fs.mkdtempSync(join(tmpdir(),'lab-files-'))
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}))
  const store=join(base,'objects')
  const work=fs.mkdtempSync(join(base,'work-'))
  const files=new ProjectFiles(store,{secrets})
  return {base,store,work,files}
}
const failure=status=>error=>error instanceof ProjectFileError && error.status===status
const bytes=Buffer.from([0,1,2,255])

test('immutable project files survive checkout, agent edits, branching from a prior turn and restart',t=>{
  const {files,base,store,work}=setup(t)
  const a=files.upload(null,'notebook.ipynb',Buffer.from('{}'))
  const b=files.upload(a,'data/trial 01.npy',bytes)
  assert.deepEqual(files.list(a),[{path:'notebook.ipynb',size:2}])
  assert.deepEqual(files.list(null),[])
  assert.deepEqual(files.list(b),[{path:'data/trial 01.npy',size:4},{path:'notebook.ipynb',size:2}])
  files.checkout(b,work)
  assert.equal(files.capture(work),b)
  fs.writeFileSync(join(work,'data','trial 01.npy'),'modified')
  fs.writeFileSync(join(work,'generate.py'),'print(5)')
  fs.unlinkSync(join(work,'notebook.ipynb'))
  const c=files.capture(work)
  assert.notEqual(b,c)
  assert.equal(files.download(c,'data/trial 01.npy').toString(),'modified')
  assert.deepEqual(files.download(b,'data/trial 01.npy'),bytes)
  assert.throws(()=>files.download(c,'notebook.ipynb'),failure(404))
  const recovered=new ProjectFiles(store)
  const fork=fs.mkdtempSync(join(base,'fork-'))
  recovered.checkout(b,fork)
  assert.deepEqual(fs.readFileSync(join(fork,'data','trial 01.npy')),bytes)
  assert.equal(fs.existsSync(join(fork,'generate.py')),false)
  fs.writeFileSync(join(fork,'result.png'),bytes)
  const d=recovered.capture(fork)
  assert.equal(recovered.remove(d,'result.png'),b)
  assert.deepEqual(recovered.download(d,'result.png'),bytes)
  assert.equal(recovered.download(c,'generate.py').toString(),'print(5)')
  assert.throws(()=>files.download(b,'result.png'),failure(404))
  assert.throws(()=>files.remove(b,'result.png'),failure(404))
  assert.throws(()=>files.checkout(a,work),failure(409))
})

test('reject traversal, leading dots, aliases, reserved names and agent startup files',t=>{
  const {files,store,work,base}=setup(t)
  for(const name of [null,{},'',[],'.env','a/../b','../data','a/.git/x','./note','a//b','/etc/hosts',
    'C:\\test.txt','abc:stream','%2e%2e/x','x\ny','file.','AUX.csv','LPT1','a\u202etxt','x/'.repeat(8)+'y',
    'AUX .csv','__pycache__/data.bin','desktop.ini','Thumbs.db','server.pem','credentials.json','lab.env',
    'AgEnTs.md','tests/AGENTS.override.md','Sitecustomize.py',
    'a '.repeat(121)+'z','\ud800','foo.dll','foo.url']) {
    assert.throws(()=>files.upload(null,name,bytes),failure(400))
    assert.throws(()=>files.download(null,name),failure(400))
  }
  assert.throws(()=>files.checkout(null,store),failure(400))
  assert.throws(()=>files.capture(base),failure(400))
  assert.throws(()=>files.list('../manifest'),failure(500))
  const id=files.upload(null,'Output/sample.csv',bytes)
  for(const alias of ['output/other.txt','Output/SAMPLE.CSV','Output','Output/sample.csv/inner']) {
    assert.throws(()=>files.upload(id,alias,bytes),failure(409))
  }
  fs.writeFileSync(join(work,'AGENTS.md'),'untrusted')
  assert.throws(()=>files.capture(work),failure(400))
})

test('Python caches stay transient, including on an empty project',t=>{
  const {files,work}=setup(t)
  const empty=files.capture(work)
  for(const name of ['__pycache__','.ipynb_checkpoints','.pytest_cache']) {
    fs.mkdirSync(join(work,name))
    fs.writeFileSync(join(work,name,'test.pyc'),bytes)
  }
  fs.writeFileSync(join(work,'.DS_Store'),bytes)
  assert.equal(files.capture(work),empty)
  fs.writeFileSync(join(work,'plot.svg'),'<svg/>')
  assert.deepEqual(files.list(files.capture(work)),[{path:'plot.svg',size:6}])
})

test('never follow directory links, cached links, hard links or special files',t=>{
  const {base,work,files}=setup(t)
  const other=fs.mkdtempSync(join(base,'foreign-'))
  const target=join(other,'private.csv')
  fs.writeFileSync(target,bytes)
  const alias=join(work,'report.csv')
  fs.linkSync(target,alias)
  assert.throws(()=>files.capture(work),failure(400))
  fs.unlinkSync(alias)
  fs.mkdirSync(join(work,'__pycache__'))
  const link=join(work,'__pycache__','nested')
  fs.symlinkSync(other,link,process.platform==='win32'?'junction':'dir')
  assert.throws(()=>files.capture(work),failure(400))
  assert.throws(()=>files.capture(link),failure(400))
  assert.throws(()=>new ProjectFiles(link),failure(400))
  if(process.platform==='win32') return
  fs.unlinkSync(link)
  fs.symlinkSync(target,alias)
  assert.throws(()=>files.capture(work),failure(400))
  fs.unlinkSync(alias)
  execFileSync('mkfifo',[alias])
  assert.throws(()=>files.capture(work),failure(400))
})

test('configured credentials and standard key markers cannot be persisted as results',t=>{
  const {files,store,work}=setup(t,['mock-operator-credential',Buffer.from('synthetic-key')])
  for(const marker of ['mock-operator-credential','synthetic-key','-----BEGIN RSA PRIVATE KEY-----','sk-proj-'+'a'.repeat(30)]) {
    const blob=Buffer.concat([bytes,Buffer.from(marker)])
    assert.throws(()=>files.upload(null,'output.bin',blob),failure(400))
    fs.writeFileSync(join(work,'other.bin'),blob)
    assert.throws(()=>files.capture(work),failure(400))
  }
  assert.deepEqual(fs.readdirSync(store),[])
  assert.ok(!JSON.stringify(files).includes('synthetic-key'))
})

test('enforce size and count limits before saving a snapshot',t=>{
  const {files,work,store}=setup(t)
  assert.throws(()=>files.upload(null,'large.csv',Buffer.alloc(MAX_FILE_BYTES+1)),failure(413))
  for(let i=0;i<=MAX_PROJECT_BYTES/MAX_FILE_BYTES;i++) {
    const file=join(work,'data-'+i)
    fs.writeFileSync(file,'')
    fs.truncateSync(file,MAX_FILE_BYTES)
  }
  assert.throws(()=>files.capture(work),failure(413))
  for(let i=0;i<=MAX_FILES;i++)fs.writeFileSync(join(work,'data-'+i),'')
  assert.throws(()=>files.capture(work),failure(413))
  assert.deepEqual(fs.readdirSync(store),[])
})

test('detect tampering before a download and refuse linked stored objects',t=>{
  const {files,store,base}=setup(t)
  const id=files.upload(null,'data.bin',bytes)
  const file=join(store,fs.readdirSync(store).find(name=>name.startsWith('data-')))
  fs.writeFileSync(file,Buffer.from('abcd'))
  assert.throws(()=>files.download(id,'data.bin'),failure(500))
  fs.writeFileSync(file,bytes)
  fs.linkSync(file,join(base,'linked'))
  assert.throws(()=>files.download(id,'data.bin'),failure(400))
})
