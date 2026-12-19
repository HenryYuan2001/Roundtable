'use strict'

const {spawnSync} = require('node:child_process')
const {join} = require('node:path')
const {localBinary} = require('./codex-bin.cjs')

const binary = localBinary()
for (const args of [['marketplace','add','./'],['add','team-codex@team-codex-lab']]) {
  const result = spawnSync(binary,['plugin',...args],{
    cwd:join(__dirname,'..'), stdio:'inherit', windowsHide:true, shell:false
  })
  if (result.error) console.error('Unable to start Codex. Check your desktop installation or CLI.')
  if (result.status !== 0) process.exit(1)
}
