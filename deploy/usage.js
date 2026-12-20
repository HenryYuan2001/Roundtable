'use strict'
// Offline operator tool. It only opens an existing live database on this server.
// A reconciliation decision is separate from increasing the spend threshold.
const {DatabaseSync}=require('node:sqlite')
const {join,isAbsolute}=require('node:path')
const {existsSync}=require('node:fs')
const UsageLedger=require('../src/usage-ledger')

function review(dir,action='status'){
  if(!['status','pause','resume-after-review'].includes(action)||!isAbsolute(dir||'')){
    throw new Error('Usage: node deploy/usage.js /absolute/data/directory [status|pause|resume-after-review]')
  }
  const file=join(dir,'lab-live.sqlite')
  if(!existsSync(file))throw new Error('No existing lab-live.sqlite in this directory')
  const db=new DatabaseSync(file)
  try{
    db.exec('BEGIN EXCLUSIVE')
    const ledger=new UsageLedger(db.prepare('SELECT event FROM usage ORDER BY rowid').all().map(r=>JSON.parse(r.event)))
    const incomplete=db.prepare("SELECT COUNT(*) AS n FROM messages WHERE kind IN ('ask','summary','brief','coordinate','projectAsk') AND status!='done'").get().n
    if(action==='resume-after-review'&&db.prepare("SELECT id FROM messages WHERE status='running' LIMIT 1").get()){
      throw new Error('Unfinished work remains. Restart the service once to mark it interrupted, then stop and review again.')
    }
    if(action!=='status'){
      db.prepare('UPDATE policy SET paused=? WHERE id=1').run(Number(action==='pause'))
      db.exec('CREATE TABLE IF NOT EXISTS operator_actions (stamp INTEGER, action TEXT, estimate REAL)')
      db.prepare('INSERT INTO operator_actions VALUES(?,?,?)').run(Date.now(),action,ledger.summary().group)
    }
    const paused=!!db.prepare('SELECT paused FROM policy WHERE id=1').get().paused
    db.exec('COMMIT')
    return {paused,recordedUsd:ledger.summary().group,incompleteTurns:incomplete}
  }finally{db.close()}
}
if(require.main===module){
  try{console.log(JSON.stringify(review(process.argv[2],process.argv[3])))}
  catch(error){console.error(error.message);process.exitCode=1}
}
module.exports={review}
