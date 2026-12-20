'use strict'

// Loaded by the server only for an explicit live launch. Never look up user
// settings, default credentials, a model alias, PATH or a demo price card.
const fs = require('node:fs')
const path = require('node:path')
const { CodexProvider } = require('./codex-provider')

function required(env, name) {
  const value = env?.[name]
  if (typeof value !== 'string' || !value || value.trim() !== value || /[\x00-\x1f\x7f]/.test(value)) {
    throw new Error('Set ' + name + ' explicitly for live mode')
  }
  return value
}

function dollars(env, name) {
  const text = required(env, name)
  const n = Number(text)
  const units = Math.round(n * 1e6)
  if (!/^(?:\d+|\d*\.\d{1,6})$/.test(text) || !Number.isSafeInteger(units) ||
      units <= 0 || units / 1e6 !== n) {
    throw new Error(name + ' must be positive USD with at most six decimal places')
  }
  return n
}

function localPath(env, name) {
  const value = required(env, name)
  if (!path.isAbsolute(value) || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(value))) {
    throw new Error(name + ' must be an absolute local path')
  }
  return path.resolve(value)
}

// Reject command wrappers and scripts. The trusted operator must select an
// official installation. The app-server handshake checks actual capabilities.
function nativeBinary(env) {
  const file = localPath(env, 'TEAM_CODEX_BINARY')
  try {
    if (!/^codex(?:-[\w-]+)?(?:\.exe)?$/i.test(path.basename(file))) throw new Error()
    const real = fs.realpathSync.native(file)
    if (!fs.statSync(real).isFile()) throw new Error()
    fs.accessSync(real, fs.constants.X_OK)
    const header = Buffer.alloc(4)
    const fd = fs.openSync(real, 'r')
    try { fs.readSync(fd, header) } finally { fs.closeSync(fd) }
    const magic = header.toString('hex')
    const native = process.platform === 'win32' ? magic.startsWith('4d5a') && /\.exe$/i.test(real)
      : process.platform === 'darwin' ? ['cffaedfe', 'feedfacf', 'cafebabe', 'cafebabf'].includes(magic)
      : magic === '7f454c46'
    if (!native) throw new Error()
    return real
  } catch {
    throw new Error('TEAM_CODEX_BINARY must point to an existing executable native Codex CLI')
  }
}

function contains(parent, child) {
  const rel = path.relative(parent, child)
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}

function processRoot(env, persistent) {
  const root = localPath(env, 'TEAM_CODEX_ROOT')
  const data = env.TEAM_CODEX_DATA_DIR === undefined ? null : localPath(env, 'TEAM_CODEX_DATA_DIR')
  if (data && (contains(root, data) || contains(data, root))) {
    throw new Error('TEAM_CODEX_ROOT and TEAM_CODEX_DATA_DIR must be separate directories')
  }
  try {
    if (path.parse(root).root === root) throw new Error()
    fs.mkdirSync(root, { recursive: true, mode: 0o700 })
    const info = fs.lstatSync(root)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error()
    for (const name of fs.readdirSync(root)) {
      if (!persistent || !['studies','coordinators'].includes(name)) throw new Error()
      const entry = fs.lstatSync(path.join(root,name))
      if (!entry.isDirectory() || entry.isSymbolicLink() ||
          (process.platform !== 'win32' && (entry.uid !== process.getuid() || (entry.mode & 0o077)))) throw new Error()
    }
    // Windows access is governed by the host account's directory ACL.
    if (process.platform !== 'win32' && (info.uid !== process.getuid() || (info.mode & 0o077))) {
      throw new Error()
    }
    fs.accessSync(root, fs.constants.W_OK | fs.constants.X_OK)
    const real = fs.realpathSync.native(root)
    if (data && fs.existsSync(data)) {
      const realData = fs.realpathSync.native(data)
      if (contains(real, realData) || contains(realData, real)) throw new Error()
    }
    return real
  } catch {
    throw new Error('TEAM_CODEX_ROOT must be private, writable and empty except for persistent studies and coordinators')
  }
}

// Each price card belongs to its own model. A configured file is the sole
// source of rates, so a new model never inherits the legacy global prices.
const validEfforts = new Set(['none','minimal','low','medium','high','xhigh','max'])
function validateEffort(value) {
  if (!validEfforts.has(value)) throw new Error('Unsupported TEAM_CODEX_REASONING_EFFORT')
  return value
}
function profiles(env) {
  if (env.TEAM_CODEX_CATALOG_FILE === undefined) {
    const model = required(env, 'TEAM_CODEX_MODEL')
    if (!/^[a-z0-9][\w.-]*$/i.test(model) || /^(?:default|auto|latest|demo-only)$/i.test(model)) {
      throw new Error('TEAM_CODEX_MODEL must name a specific model')
    }
    const defaultEffort = validateEffort(env.TEAM_CODEX_REASONING_EFFORT === undefined ? 'max' : env.TEAM_CODEX_REASONING_EFFORT)
    const rates = {
      input: dollars(env, 'TEAM_CODEX_INPUT_USD_PER_MILLION'),
      cached: dollars(env, 'TEAM_CODEX_CACHED_USD_PER_MILLION'),
      output: dollars(env, 'TEAM_CODEX_OUTPUT_USD_PER_MILLION')
    }
    return [{model, efforts:[defaultEffort], defaultEffort, rates}]
  }
  const file = localPath(env, 'TEAM_CODEX_CATALOG_FILE')
  let rows
  try {
    const stat = fs.statSync(file)
    if (!stat.isFile() || stat.size > 131072) throw Error()
    rows = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    throw new Error('TEAM_CODEX_CATALOG_FILE must be a readable JSON file up to 128 KiB')
  }
  if (!Array.isArray(rows) || !rows.length || rows.length > 100) {
    throw new Error('TEAM_CODEX_CATALOG_FILE must contain 1 to 100 model entries')
  }
  const seen = new Set()
  return rows.map((entry, index) => {
    const invalid = () => { throw new Error('Invalid or duplicate TEAM_CODEX_CATALOG_FILE entry ' + (index + 1)) }
    if (!entry || typeof entry !== 'object' || Object.keys(entry).length !== 4) invalid()
    const {model,efforts,defaultEffort,rates} = entry
    if (typeof model !== 'string' || !/^[a-z0-9][\w.-]{0,95}$/i.test(model) ||
        /^(?:default|auto|latest|demo-only|sk-.*)$/i.test(model) || seen.has(model) ||
        !Array.isArray(efforts) || !efforts.includes(defaultEffort) ||
        efforts.some(value => !validEfforts.has(value)) || new Set(efforts).size !== efforts.length ||
        !rates || typeof rates !== 'object' || Object.keys(rates).length !== 3) invalid()
    const card = {}
    for (const kind of ['input','cached','output']) {
      const value = rates[kind]
      const micros = Math.round(value * 1e6)
      if (typeof value !== 'number' || !Number.isSafeInteger(micros) || micros <= 0 || micros / 1e6 !== value) invalid()
      card[kind] = value
    }
    seen.add(model)
    return {model,efforts,defaultEffort,rates:card}
  })
}

function createLiveProvider(env) {
  const apiKey = required(env, 'TEAM_CODEX_API_KEY')
  if (!/^[\x21-\x7e]+$/.test(apiKey) || /^(?:<|your[-_]|replace[-_]|changeme$)/i.test(apiKey)) {
    throw new Error('Set TEAM_CODEX_API_KEY to a dedicated project key')
  }
  const catalog = profiles(env)
  const model = env.TEAM_CODEX_MODEL ?? catalog[0].model
  const entry = catalog.find(row => row.model === model)
  if (!entry) throw new Error('TEAM_CODEX_MODEL must be listed in the configured catalog')
  const reasoningEffort = env.TEAM_CODEX_REASONING_EFFORT === undefined ? entry.defaultEffort : validateEffort(env.TEAM_CODEX_REASONING_EFFORT)
  if (!entry.efforts.includes(reasoningEffort)) throw new Error('TEAM_CODEX_REASONING_EFFORT is unavailable for the default model')
  // An explicit launch default can override the file's preferred effort,
  // only inside this model's allowed set.
  entry.defaultEffort = reasoningEffort
  const rates = entry.rates
  const limitUsd = dollars(env, 'TEAM_CODEX_LIMIT_USD')
  const binary = nativeBinary(env)
  const mode = env.TEAM_CODEX_SESSION_MODE ?? 'ephemeral'
  if (!['persistent','ephemeral','research'].includes(mode)) throw new Error('Invalid TEAM_CODEX_SESSION_MODE')
  const research = mode === 'research'
  const persistent = mode === 'persistent' || research
  const search = env.TEAM_CODEX_WEB_SEARCH ?? 'disabled'
  if (!['live','cached','disabled'].includes(search) || !research && search !== 'disabled') {
    throw new Error('Use live, cached or disabled for TEAM_CODEX_WEB_SEARCH in research mode')
  }
  const searchUsd = search === 'disabled' ? 0.01 : dollars(env,'TEAM_CODEX_SEARCH_USD_PER_CALL')
  const parallel = env.TEAM_CODEX_MAX_CONCURRENT ?? '1'
  if (!/^(?:[1-9]|1[0-6])$/.test(parallel)) throw new Error('TEAM_CODEX_MAX_CONCURRENT must be 1 to 16')
  const reserveUsd = Number(parallel)>1 ? dollars(env,'TEAM_CODEX_RESERVE_USD') : null
  if (reserveUsd > limitUsd) throw new Error('TEAM_CODEX_RESERVE_USD cannot exceed the lab limit')
  const root = processRoot(env,persistent)
  const provider = new CodexProvider({ binary, root, model, reasoningEffort, apiKey, rates, catalog, persistent, research, search, searchUsd })
  provider.limitUsd = limitUsd
  provider.maxConcurrent = Number(parallel)
  if (reserveUsd !== null) provider.reserveUsd = reserveUsd
  return Object.freeze(provider)
}

module.exports = { createLiveProvider }
