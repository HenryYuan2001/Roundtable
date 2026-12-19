'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {join}=require('node:path')
const fs=require('node:fs')
const {spawnSync}=require('node:child_process')
const {Workspace}=require('../src/workspace')
const {review}=require('../deploy/usage')
const root=join(__dirname,'..')
function scratch(t) {
  const data=join(root,'data')
  fs.mkdirSync(data,{recursive:true})
  const dir=fs.mkdtempSync(join(data,'check-'))
  t.after(()=>{fs.rmSync(dir,{recursive:true,force:true})})
  return dir
}
test('offline operator can review and clear a pause without resetting recorded usage',async t=>{
  const dir=scratch(t)
  assert.throws(()=>review(dir),/No existing/)
  const file=join(dir,'lab-live.sqlite')
  const ws=new Workspace(file,()=>{})
  ws.command('maya',{id:'review-test-msg',kind:'ask',body:'Try 12 nodes in a cycle.',room:'cycle'})
  ws.close()
  assert.throws(()=>review(dir,'resume-after-review'),/Unfinished/)
  const restarted=new Workspace(file,()=>{})
  restarted.close()
  const before=review(dir,'pause')
  assert.ok(before.paused)
  assert.ok(before.recordedUsd>0)
  assert.equal(before.incompleteTurns,1)
  assert.throws(()=>review(dir,'reset'),/Usage/)
  assert.deepEqual(review(dir,'resume-after-review'),{...before,paused:false})
})
test('offline preflight exits without a listener, secrets, account access or database initialization',t=>{
  const dir=scratch(t)
  const run=(...flags)=>spawnSync(process.execPath,['server.js','--check',...flags],{
    cwd:root,encoding:'utf8',timeout:5000,
    env:{SystemRoot:process.env.SystemRoot||'',TEAM_CODEX_DATA_DIR:dir,TEAM_CODEX_PORT:'0'}
  })
  const result=run()
  assert.equal(result.status,0,result.stderr)
  assert.match(result.stdout,/Configuration check passed/)
  assert.deepEqual(fs.readdirSync(dir),[])
  assert.notEqual(run('--live').status,0)
  assert.notEqual(run('--google','--live').status,0)
})
