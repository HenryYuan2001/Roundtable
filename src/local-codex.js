'use strict'

// Optional on-device importer. This module never opens a socket, reads a
// rollout path, or starts, resumes or modifies a thread. The native app-server
// may maintain its own local history index as part of normal startup.
const childProcess = require('node:child_process')
const {randomUUID} = require('node:crypto')
const {createInterface} = require('node:readline')
const {homedir, tmpdir} = require('node:os')
const path = require('node:path')
const {parse} = require('./transcript')

const unavailable = 'Local Codex is unavailable. Install or update Codex, or import an exported file instead.'
const refresh = 'The local conversation list has changed. Refresh it and choose again.'
const limit = 'This local history is too large. Import a smaller exported selection instead.'
const flags = [
  'app-server', '--stdio',
  '-c', 'sandbox_mode="read-only"', '-c', 'approval_policy="never"',
  '-c', 'web_search="disabled"', '-c', 'shell_environment_policy.inherit="none"',
  '-c', 'analytics.enabled=false', '-c', 'feedback.enabled=false',
  '-c', 'check_for_update_on_startup=false',
  ...['shell_tool', 'shell_snapshot', 'unified_exec', 'apps', 'plugins', 'hooks',
    'multi_agent', 'browser_use', 'computer_use', 'image_generation'].flatMap(f => ['--disable', f])
]

function ensure(ok, message = unavailable) {
  if (!ok) throw new Error(message)
}

// One bounded, private stdio session per user action. Pass no Roundtable,
// Google or API credentials to the child. Do not forward native diagnostics.
async function session(options, work) {
  const win = process.platform === 'win32'
  const binary = options.binary || (win ? 'codex.exe' : 'codex')
  const home = options.home || homedir()
  const env = {
    PATH: process.env.PATH, HOME: home, USERPROFILE: home,
    CODEX_HOME: options.home || process.env.CODEX_HOME || path.join(home, '.codex'),
    TMP: tmpdir(), TEMP: tmpdir(), TMPDIR: tmpdir(),
    ...(win ? {SystemRoot: process.env.SystemRoot, APPDATA: options.home || process.env.APPDATA,
      LOCALAPPDATA: options.home || process.env.LOCALAPPDATA} : {}),
    HTTP_PROXY: 'http://127.0.0.1:0', HTTPS_PROXY: 'http://127.0.0.1:0',
    ALL_PROXY: 'http://127.0.0.1:0', CODEX_SANDBOX_NETWORK_DISABLED: '1'
  }
  let child
  try {
    child = childProcess.spawn(binary, flags, {
      shell: false, windowsHide: true, cwd: home, stdio: ['pipe', 'pipe', 'ignore'], env
    })
  } catch { throw new Error(unavailable) }
  const lines = createInterface({input: child.stdout, crlfDelay: Infinity})
  const stream = lines[Symbol.asyncIterator]()
  let seq = 0, bytes = 0, stopped = false
  function stop() {
    if (stopped) return
    stopped = true
    lines.close()
    child.kill()
  }
  const timer = setTimeout(stop, 30000)
  for (const source of [child, child.stdin, lines]) source.on('error', stop)
  child.stdout.on('data', chunk => {
    bytes += chunk.length
    if (bytes > 48 * 1024 * 1024) stop()
  })
  function send(message) {
    ensure(!stopped)
    child.stdin.write(JSON.stringify(message) + '\n')
  }
  async function request(method, params) {
    const id = ++seq
    send({method, id, params})
    for (;;) {
      const {done, value} = await stream.next().catch(() => ({done: true}))
      ensure(bytes <= 48 * 1024 * 1024, limit)
      ensure(!done && !stopped)
      let event
      try { event = JSON.parse(value) } catch { throw new Error(unavailable) }
      // Notifications need no reply. Refuse all reverse requests, including
      // tool dispatch, approvals and authentication recovery.
      ensure(event && event.method !== 'error' && !(event.method && event.id != null))
      if (event.id == null) continue
      ensure(event.id === id)
      if (method === 'project/list' && event.error) return {data: []}
      ensure(!event.error && event.result)
      return event.result
    }
  }
  try {
    await request('initialize', {
      clientInfo: {name: 'team_codex_import', version: '1.0.0'},
      capabilities: {experimentalApi: true, explicitGatewayOauth: true}
    })
    send({method: 'initialized'})
    return await work(request)
  } finally {
    clearTimeout(timer)
    lines.close()
    child.stdin.end()
    const cleanup = setTimeout(stop, 1200)
    cleanup.unref()
    child.once('close', () => clearTimeout(cleanup))
  }
}

function label(value, fallback) {
  if (typeof value !== 'string' || !value.trim() ||
      /[\\/]|\bsk-[\w-]{10,}|\bBearer\s|(?:password|api[_ -]?key|client[_ -]?secret)\s*[:=]/i.test(value)) return fallback
  return Array.from(value.trim().replace(/[\x00-\x1f\x7f]/g, ' ')).slice(0, 88).join('')
}

const scope = {
  archived: false, currentAccountOnly: true, useStateDbOnly: true, modelProviders: [],
  sortKey: 'updated_at', sortDirection: 'desc'
}

async function projects(request, threads) {
  const ids = new Set(threads.map(t => t.projectId).filter(Boolean))
  const names = new Map()
  let cursor = null
  for (let i = 0; ids.size && i < 12; i++) {
    const page = await request('project/list', {cursor, limit: 64})
    if (!Array.isArray(page.data)) break
    for (const project of page.data) {
      if (ids.delete(project?.id)) names.set(project.id, project.name)
    }
    cursor = page.nextCursor
    if (!cursor || typeof cursor !== 'string') break
  }
  return names
}

function visibleTurn(turn, warnings) {
  if (turn.status !== 'completed' || turn.error || !Array.isArray(turn.items)) return
  const questions = []
  let final
  for (const item of turn.items) {
    if (item?.type === 'userMessage') {
      if (!Array.isArray(item.content)) return
      const parts = []
      for (const part of item.content) {
        if (part?.type === 'text' && typeof part.text === 'string') parts.push(part.text)
        else warnings.add('Only text was read. Attachments were omitted.')
      }
      if (!parts.length) return
      questions.push(parts.join('\n'))
      final = undefined
    } else if (item?.type === 'agentMessage') {
      // Older clients omit phase. Only the last answer of a completed turn
      // can then qualify. Never use partial answers or progress updates.
      if (item.moderation?.moderated || item.delivery ||
          (item.phase != null && item.phase !== 'final_answer')) {
        final = undefined
      } else final = item.text
    }
  }
  if (!questions.length || typeof final !== 'string' || !final.trim()) return
  if (questions.length > 1) warnings.add('Messages sent during the same turn are grouped with the final answer.')
  return {body: questions.join('\n\n'), reply: final}
}

async function transcript(request, id, title) {
  const turns = [], warnings = new Set(), seen = new Set()
  let cursor = null, revision
  for (let i = 0; ; i++) {
    ensure(i < 128, limit)
    const page = await request('thread/turns/list', {
      threadId: id, limit: 32, cursor, sortDirection: 'asc', itemsView: 'summary', deferImages: true
    })
    ensure(Array.isArray(page.data))
    if (i === 0) revision = page.itemsRevision
    ensure(page.itemsRevision === revision, refresh)
    for (const turn of page.data) {
      ensure(typeof turn?.id === 'string' && !seen.has(turn.id), refresh)
      seen.add(turn.id)
      const pair = visibleTurn(turn, warnings)
      if (pair) turns.push(pair)
      else warnings.add('Incomplete or unsupported exchanges were omitted.')
    }
    if (!page.nextCursor) break
    ensure(typeof page.nextCursor === 'string' && page.nextCursor !== cursor, refresh)
    cursor = page.nextCursor
  }
  // Apply the same private-context and credential checks as file imports.
  const [preview] = parse(JSON.stringify({format: 'roundtable/v1', title, turns}))
  return {...preview, source: 'Codex', warnings: [...preview.warnings, ...warnings]}
}

function createLocalCodex(options = {}) {
  // Neither app-server cursors nor native IDs cross into the browser.
  // Only a previously listed local conversation can be selected for reading.
  const threads = new Map(), pages = new Map(), groups = new Map()
  function remember(map, value, max) {
    if (map.size >= max) map.delete(map.keys().next().value)
    const key = randomUUID()
    map.set(key, value)
    return key
  }
  return {
    async list(cursor = null) {
      ensure(cursor === null || pages.has(cursor), refresh)
      return session(options, async request => {
        const page = await request('thread/list', {...scope, cursor: pages.get(cursor) ?? null, limit: 40})
        ensure(Array.isArray(page.data) && (page.nextCursor == null || typeof page.nextCursor === 'string'))
        const data = page.data.filter(t => typeof t?.id === 'string' && t.id && !t.ephemeral && !t.attachedToThreadId)
        const names = await projects(request, data)
        const items = data.map(t => {
          const folder = typeof t.cwd === 'string' ? path.win32.basename(t.cwd) : ''
          const parent = t.projectId ? 'project:' + t.projectId : 'directory:' + (t.cwd || '')
          if (!groups.has(parent)) {
            if (groups.size >= 4000) groups.delete(groups.keys().next().value)
            groups.set(parent, randomUUID())
          }
          return {
            group: groups.get(parent),
            id: remember(threads, t.id, 4000),
            project: label(names.get(t.projectId), label(folder, 'Unassigned')),
            title: label(t.name, 'Untitled conversation'),
            updatedAt: Number.isSafeInteger(t.updatedAt) ? t.updatedAt * 1000 : 0
          }
        })
        return {items, cursor: page.nextCursor ? remember(pages, page.nextCursor, 128) : null}
      })
    },
    async read(id) {
      const thread = threads.get(id)
      ensure(thread, refresh)
      return session(options, async request => {
        // The native direct-ID read is not scoped to the signed-in account.
        // Recheck access before reading, including after an account switch.
        const page = await request('thread/list', {...scope, includedThreadIds: [thread], limit: 1})
        const current = page.data?.[0]
        ensure(current?.id === thread && !current.ephemeral && !current.attachedToThreadId, refresh)
        return transcript(request, thread, label(current.name, 'Untitled conversation'))
      })
    }
  }
}

module.exports = {createLocalCodex}
