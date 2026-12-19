'use strict'

const { randomBytes, createHash } = require('node:crypto')
const { RequestError } = require('./workspace')

const codeLifetime = 3 * 60 * 1000
const tokenLifetime = 30 * 60 * 1000
const digest = value => createHash('sha256').update(value).digest('hex')
const deny = (status, message) => { throw new RequestError(status, message) }
const unauthorized = () => deny(401, 'The link is invalid or expired. Pair again in Roundtable.')
const bad = () => deny(400, 'Invalid native request.')

function fields(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => !allowed.includes(key))) bad()
}

// Only project visible text. Also withhold common credential and local path
// patterns in user-authored prose. This cannot identify every sensitive value.
const sensitive = [
  /\x00|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)[\w-]{12,}/,
  /\bBearer\s+[\w.~-]{8,}|\beyJ[\w-]+\.eyJ[\w-]+\.[\w-]+|https?:\/\/[^\s/:@]+:[^\s/@]+@/i,
  /\b(?:[a-z0-9_]*_)?(?:api[-_ ]?key|client[-_ ]?secret|access[-_ ]?token|refresh[-_ ]?token|password|authorization)["']?\s*[:=]\s*["']?\S+/i,
  /file:\/\/|\b[A-Z]:[\\/]|\\\\[^\s\\]+\\|(?:~|\/(?:home|Users|root|var|tmp|etc|opt))\//i
]
const blocked = text => sensitive.some(re => re.test(text))
function visible(value, limit, shortened) {
  if (typeof value !== 'string') return ''
  if (blocked(value)) { shortened?.(); return '[Withheld]' }
  if (value.length <= limit) return value
  shortened?.()
  return value.slice(0, limit - 1).toWellFormed() + '…'
}

function excerpt(workspace, link, body) {
  fields(body, ['turns', 'posts'])
  const { turns = 6, posts = 6 } = body
  for (const count of [turns, posts]) {
    if (!Number.isInteger(count) || count < 0 || count > 12) bad()
  }
  // The workspace can fall back to its default thread on a missing selection.
  // Always reselect by exact ID, never return that default or the raw state.
  const room = workspace.state(link.actor, link.room).rooms.find(r => r.id === link.room)
  if (!room) unauthorized()
  let truncated = room.turns.length > turns || room.posts.length > posts
  const shorten = () => { truncated = true }
  const message = m => ({
    id: m.id, author: visible(workspace.names[m.actor] || 'Former member', 80, shorten),
    body: visible(m.body, 2000, shorten)
  })
  return {
    turns: room.turns.slice(Math.max(0, room.turns.length - turns)).map(m => ({
      ...message(m), status: m.status, reply: m.status === 'done' ? visible(m.reply, 4000, shorten) : null
    })),
    posts: room.posts.slice(Math.max(0, room.posts.length - posts)).map(message),
    truncated
  }
}

// One authorizing browser session, one thread and one live grant. Restarting
// this process forgets all links. The CLI never receives a browser session.
function createNativeLink({ workspace, validSession, origin }) {
  if (!workspace || typeof validSession !== 'function') throw new Error('Native links require browser sessions.')
  const grants = new Map()
  function verify(link) {
    if (!link || typeof link.sessionId !== 'string' || !link.sessionId ||
        !Object.hasOwn(workspace.members, link.actor) || validSession(link.sessionId, link.actor) !== true) unauthorized()
  }
  function revoke(sessionId) {
    const now = Date.now()
    for (const [key, link] of grants) {
      if (link.sessionId === sessionId || link.expiresAt <= now) grants.delete(key)
    }
  }
  function lookup(value, kind) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) unauthorized()
    const link = grants.get(digest(value))
    if (!link || link.kind !== kind || link.expiresAt <= Date.now()) unauthorized()
    verify(link)
    return link
  }
  function summary(link) {
    const thread = workspace.get('SELECT title FROM threads WHERE id=?', link.room)
    if (!thread) deny(404, 'Research thread not found.')
    return {
      member: visible(workspace.members[link.actor], 80), room: link.room, title: visible(thread.title, 88),
      mode: workspace.provider.model === 'demo-only' ? 'demo' : 'live',
      allowAsk: link.allowAsk, expiresAt: link.expiresAt
    }
  }
  function issue(kind, fields, lifetime) {
    const link = { ...fields, kind, expiresAt: Date.now() + lifetime }
    const info = summary(link)
    const secret = randomBytes(32).toString('base64url')
    revoke(link.sessionId)
    grants.set(digest(secret), link)
    return { ...info, [kind]: secret }
  }
  return async function handle({ req, res, route, readBody, json, actor, sessionId }) {
    if (req.method !== 'POST') deny(405, 'Use a JSON POST request.')
    if (!req.headers.origin || (origin && req.headers.origin !== origin)) deny(403, 'Same-origin requests only.')
    if (req.url?.includes('?')) bad()
    // Revalidate the browser session and every grant *after* reading the body.
    // Revocation takes effect even if a previous request is still arriving.
    const body = await readBody(req)
    const ok = data => json(res, 200, data)
    if (['/api/native/code', '/api/native/revoke', '/api/native/status'].includes(route)) {
      verify({ sessionId, actor })
      if (route === '/api/native/status') {
        fields(body, [])
        for (const link of grants.values()) {
          if (link.sessionId === sessionId && link.actor === actor && link.expiresAt > Date.now()) {
            return ok({ ...summary(link), state: link.kind === 'code' ? 'pending' : 'connected' })
          }
        }
        return ok({ state: 'off' })
      }
      if (route === '/api/native/revoke') {
        fields(body, [])
        revoke(sessionId)
        return ok({ ok: true })
      }
      fields(body, ['room', 'allowAsk'])
      const { room, allowAsk = false } = body
      if (typeof room !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(room) || typeof allowAsk !== 'boolean') bad()
      return ok(issue('code', { sessionId, actor, room, allowAsk }, codeLifetime))
    }
    if (route === '/api/native/exchange') {
      fields(body, ['code'])
      return ok(issue('token', lookup(body.code, 'code'), tokenLifetime))
    }
    if (!['/api/native/read', '/api/native/post', '/api/native/ask'].includes(route)) deny(404, 'Unknown native command.')
    if (req.headersDistinct?.authorization?.length > 1) unauthorized()
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization)?.[1]
    const link = lookup(token, 'token')
    if (route === '/api/native/read') return ok({ ...summary(link), ...excerpt(workspace, link, body) })
    const ask = route === '/api/native/ask'
    if (ask && !link.allowAsk) deny(403, 'This link does not allow model requests.')
    fields(body, ask ? ['room', 'id', 'body', 'model', 'reasoningEffort'] : ['room', 'id', 'body'])
    // An older local conversation may still refer to a previously paired
    // project. Treat its room as a confirmation, never as routing authority.
    if (typeof body.room !== 'string') bad()
    if (body.room !== link.room) deny(403, 'The selected research thread does not match this link.')
    if (typeof body.body !== 'string' || !body.body.trim() || !body.body.isWellFormed() ||
        body.body.length > 2000) bad()
    if (typeof body.id !== 'string' || body.id.includes(token)) bad()
    if (blocked(body.body) || body.body.includes(token)) deny(400, 'Remove credentials or local paths before sharing.')
    return ok(workspace.command(link.actor, { ...body, room: link.room, kind: ask ? 'ask' : 'post' }))
  }
}

module.exports = { createNativeLink }
