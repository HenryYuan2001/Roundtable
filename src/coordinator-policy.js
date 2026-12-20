'use strict'

// The research CLI is pinned by deploy/prepare-research.sh. Recheck the
// model-facing catalog on every service start and whenever the binary changes.
const cp = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const checks = new Map()

function identity(binary) {
  const file = fs.lstatSync(binary, {bigint:true})
  if (!file.isFile() || !path.isAbsolute(binary)) throw new Error('Invalid Coordinator binary')
  return [file.dev, file.ino, file.size, file.ctimeNs, file.mtimeNs].join(':')
}

// Read the CLI's bundled metadata without loading a lab home, credentials
// or user config. --bundled skips remote discovery and catalog refresh.
function inspect(binary, args, dir) {
  const env = {
    ...(process.platform === 'win32' ? {SystemRoot:process.env.SystemRoot} : {}),
    HOME:dir, USERPROFILE:dir, CODEX_HOME:dir, APPDATA:dir, LOCALAPPDATA:dir,
    XDG_CONFIG_HOME:dir, XDG_DATA_HOME:dir, TMP:dir, TEMP:dir, TMPDIR:dir,
    CODEX_EXEC_SERVER_URL:'none', OPENAI_BASE_URL:'http://127.0.0.1:1/v1',
    HTTP_PROXY:'http://127.0.0.1:1', HTTPS_PROXY:'http://127.0.0.1:1'
  }
  return new Promise((resolve,reject) => {
    cp.execFile(binary,args,{env,cwd:dir,windowsHide:true,timeout:20000,maxBuffer:8*1024*1024},
      (error,stdout) => error ? reject(new Error('Cannot inspect the bundled Codex catalog')) : resolve(stdout))
  })
}

async function catalog(binary, model, effort) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'roundtable-inspect-'))
  try {
    const release = await inspect(binary,['--version'],dir)
    // The installer pins the trusted bundle. A stable replacement must
    // independently pass the live start/resume test before receiving data.
    if (!/^codex-cli \d+\.\d+\.\d+$/.test(release.trim())) throw new Error('Unverified Codex release')
    const text = await inspect(binary,['debug','models','--bundled'],dir)
    let rows
    try { rows = JSON.parse(text).models } catch {}
    const matches = Array.isArray(rows) && rows.filter(m=>m?.slug===model)
    const selected = matches?.[0]
    if (matches?.length!==1 || selected.supported_in_api!==true ||
        !Array.isArray(selected.supported_reasoning_levels) ||
        !selected.supported_reasoning_levels.some(r=>r?.effort===effort)) {
      throw new Error('The bundled Codex catalog does not support the Coordinator model and effort')
    }
    // Preserve native prompt, context window and compaction settings.
    return JSON.stringify({models:[{...selected, tool_mode:'direct', shell_type:'disabled',
      apply_patch_tool_type:null, experimental_supported_tools:[], supports_search_tool:false}]})
  } finally {
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3})
  }
}

// A successful probe is valid only for this model, effort and executable.
// Concurrent projects share the in-flight check. Failures never grant access.
async function verify(binary, model, effort, probe) {
  const key = JSON.stringify([binary,model,effort])
  const initial = identity(binary)
  const unchanged = () => {
    if (identity(binary)!==initial) throw new Error('Codex changed during the Coordinator check')
  }
  let pending = checks.get(key)
  if (pending?.initial !== initial) {
    const result = catalog(binary,model,effort).then(async json => {
      unchanged()
      if (await probe(json)!==true) throw new Error('Coordinator read-only check failed')
      return json
    })
    pending = {initial,result}
    checks.set(key,pending)
  }
  try {
    const json = await pending.result
    unchanged()
    return json
  } catch (error) {
    if (checks.get(key)===pending) checks.delete(key)
    throw error
  }
}

// Add these settings to the provider's ordinary read-only flags for both
// the loopback check and live launches. Never alter a research catalog.
function configure(args, env, dir, catalogJSON) {
  const file = path.join(dir,'coordinator-model.json')
  fs.writeFileSync(file,catalogJSON,{flag:'wx',mode:0o600})
  env.CODEX_EXEC_SERVER_URL = 'none'
  args.push('-c','model_catalog_json='+JSON.stringify(file),'-c','agents.enabled=false',
    '-c','tools.update_plan.enabled=false','-c','tools.experimental_request_user_input.enabled=false',
    '-c','features.goals=false','-c','check_for_update_on_startup=false')
  for (const tool of ['view_image','code_mode_host','code_mode','code_mode_only','sleep_tool','multi_agent_v2','tool_suggest']) {
    args.push('--disable',tool)
  }
}

// Check the actual Responses wire payload. Extra namespaces, duplicates,
// top-level tools or Code Mode wrappers all fail the read-only check.
function checkTools(body) {
  const invalid = () => { throw new Error('Unexpected Coordinator tool catalog') }
  if (!Array.isArray(body?.input) || body.tools!==undefined && (!Array.isArray(body.tools) || body.tools.length)) invalid()
  const blocks = body.input.filter(row=>row?.type==='additional_tools')
  const tools = blocks[0]?.tools
  if (blocks.length!==1 || blocks[0].role!=='developer' || !Array.isArray(tools) || tools.length!==1) invalid()
  const ns = tools[0]
  if (ns?.type!=='namespace' || ns.name!=='functions' || !Array.isArray(ns.tools) || ns.tools.length!==2) invalid()
  const expected = new Set(['read_exchange','search_project'])
  for (const tool of ns.tools) {
    if (tool?.type!=='function' || !expected.delete(tool.name)) invalid()
  }
  return true
}

module.exports = { verify, configure, checkTools }
