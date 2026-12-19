'use strict'

const {createInterface} = require('node:readline')
const {Writable} = require('node:stream')
const {pair,forget} = require('./connection.cjs')

async function main() {
  if (process.argv.length === 3 && process.argv[2] === '--forget') {
    forget()
    console.log('Local link removed. Choose Revoke in your browser to invalidate the link on the server.')
    return
  }
  if (process.argv.length !== 2) throw new Error('Run node native/pair.cjs without arguments. Never pass a code on the command line.')
  console.log('Team Codex  /  Link this computer')
  console.log('Copy a one-time code from Connect Codex in your own lab browser.')
  console.log('Paste it here, then press Enter. Input is hidden. Never paste a code in chat.')
  const input = createInterface({input:process.stdin, output:new Writable({write(_chunk,_encoding,done){done()}}),
    terminal:process.stdin.isTTY === true, historySize:0})
  input.on('SIGINT', () => input.close())
  let line
  try { for await (const value of input) {line=value;break} } finally {input.close()}
  if (!line) return
  const link = await pair(line)
  console.log('Linked to ' + link.origin + ' until ' + new Date(link.expiresAt).toLocaleTimeString('en-US') + '.')
  console.log(!link.allowAsk ? 'Reading and discussion only.' :
    link.mode === 'demo' ? 'Offline demo questions enabled.' : 'Lab-funded questions enabled.')
  console.log('In a new Codex chat, select Team Codex and ask it to read the shared thread.')
}

main().catch(error => {console.error(error.message); process.exitCode=1})
