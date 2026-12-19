'use strict'

const fs = require('node:fs')
const { homedir } = require('node:os')
const { join } = require('node:path')
const { createHash, randomUUID } = require('node:crypto')

const directory = join(homedir(), '.team-codex')
const file = join(directory, 'connection.json')
const secret = /^[A-Za-z0-9_-]{43}$/
const reconnect = 'Open Connect Codex in Team Codex and pair this computer again.'

function validOrigin(value) {
  if (typeof value !== 'string' || !/^(?:https:\/\/[a-z0-9.-]+\.[a-z][a-z0-9-]*|http:\/\/127\.0\.0\.1)(?::[1-9]\d{0,4})?$/.test(value)) return false
  try { return new URL(value).origin === value } catch { return false }
}

async function call(link, action, input) {
  if (!validOrigin(link.origin) || (action !== 'exchange' && !secret.test(link.token))) throw new Error(reconnect)
  const headers = { Origin: link.origin, 'Content-Type': 'application/json' }
  if (action !== 'exchange') headers.Authorization = 'Bearer ' + link.token
  let response
  try {
    response = await fetch(link.origin + '/api/native/' + action, {
      method: 'POST', headers, body: JSON.stringify(input), redirect: 'error',
      signal: AbortSignal.timeout(10000)
    })
  } catch {
    throw new Error('Cannot reach the lab. Check delivery before retrying with the same request ID.')
  }
  if (!response.ok) {
    const errors = {
      400: 'Check the message, ID, model and effort. Remove credentials and local paths.',
      401: reconnect, 403: 'Permission denied. Verify the thread and permissions in Connect Codex.',
      409: 'Request conflict or lab paused. Check the research thread before retrying.'
    }
    throw new Error(errors[response.status] || 'Check the request in the lab workspace.')
  }
  try { return await response.json() } catch { throw new Error('Invalid lab response. Check delivery in the workspace.') }
}

// The browser session and lab API key never leave their owners. Save only
// a short-lived, revocable capability. Never put it in a project or prompt.
async function pair(text) {
  const [prefix, origin, code, ...extra] = text.trim().split('|')
  if (prefix !== 'tc1' || extra.length || !validOrigin(origin) || !secret.test(code)) throw new Error('Copy a fresh code in Connect Codex.')
  const { token, expiresAt, allowAsk, mode } = await call({origin}, 'exchange', {code})
  if (!secret.test(token) || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) throw new Error(reconnect)
  fs.mkdirSync(directory, {recursive:true, mode:0o700})
  const temp = join(directory, randomUUID())
  try {
    fs.writeFileSync(temp, JSON.stringify({origin, token, expiresAt}), {mode:0o600, flag:'wx'})
    fs.renameSync(temp, file)
  } catch {
    fs.rmSync(temp, {force:true})
    throw new Error('Could not store your link. Revoke it in Team Codex.')
  }
  return {origin, expiresAt, allowAsk, mode}
}

function current() {
  let data
  try { data = JSON.parse(fs.readFileSync(file,'utf8')) } catch { throw new Error(reconnect) }
  if (!validOrigin(data?.origin) || !secret.test(data.token) || !Number.isSafeInteger(data.expiresAt) || data.expiresAt <= Date.now()) {
    throw new Error(reconnect)
  }
  // Bind every write to the exact link that produced the last read. Two labs
  // can share room IDs, and different people may pair on the same computer.
  const target = createHash('sha256').update(data.origin + '|' + data.token).digest('hex').slice(0,24)
  return {...data, target}
}

function forget() { fs.rmSync(file, {force:true}) }

module.exports = {pair, current, forget, call, validOrigin}
