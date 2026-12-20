'use strict'

// An opt-in Linux service downloads only the official platform package.
// npm verifies the tarball and registry signature. Nothing from that package
// is executed here, even during installation.
const cp = require('node:child_process')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')

const registry = 'https://registry.npmjs.org/'
const name = '@openai/codex'
const files = Object.freeze(['bin/codex','bin/codex-code-mode-host','codex-resources/bwrap','codex-path/rg'])
const stable = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/

function validate(version) {
  if (typeof version !== 'string' || !stable.test(version)) {
    throw new Error('Expected a stable Codex release')
  }
  return version
}

async function isolated(parent, stop, fn) {
  stop?.throwIfAborted()
  if (process.platform !== 'linux' || process.arch !== 'x64' || !process.getuid?.()) {
    throw new Error('Codex updates require an unprivileged Linux x64 service')
  }
  const dir = await fs.mkdtemp(path.join(parent,'.roundtable-npm-'))
  const bin = path.dirname(process.execPath)
  const env = {
    HOME:dir, TMPDIR:dir, PATH:bin+':/usr/bin:/bin', LANG:'C',
    npm_config_userconfig:path.join(dir,'user.npmrc'), npm_config_globalconfig:path.join(dir,'global.npmrc'),
    npm_config_cache:path.join(dir,'cache'), npm_config_registry:registry,
    npm_config_ignore_scripts:'true', npm_config_bin_links:'false',
    npm_config_audit:'false', npm_config_fund:'false', npm_config_update_notifier:'false',
    npm_config_fetch_retries:'1', npm_config_fetch_timeout:'60000', npm_config_color:'false'
  }
  const timeout = AbortSignal.timeout(180000)
  const signal = stop ? AbortSignal.any([stop,timeout]) : timeout
  function npm(...args) {
    return new Promise((resolve,reject)=>{
      cp.execFile(path.join(bin,'npm'),[...args,'--prefix',dir],{cwd:dir,env,signal,timeout:120000,killSignal:'SIGKILL'},
        (err,out)=>err ? reject(new Error(err.code==='ENOENT' ? 'Install npm alongside Node.js' :
          'Codex download failed during npm '+args[0])) : resolve(out.trim()))
    })
  }
  try {
    // Pin this project root so npm cannot discover an enclosing workspace.
    await fs.writeFile(path.join(dir,'package.json'),'{"private":true}')
    return await fn(npm,dir,signal)
  } finally {
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3})
  }
}

async function latest(signal) {
  return isolated(os.tmpdir(),signal,async npm=>validate(JSON.parse(await npm('view',name+'@latest','version','--json'))))
}

async function download(version,dest,stop) {
  const release = validate(version)+'-linux-x64'
  const spec = name+'@'+release
  const resolved = registry+name+'/-/codex-'+release+'.tgz'
  const target = path.resolve(dest)
  if (await fs.realpath(target)!==target || !(await fs.lstat(target)).isDirectory() || (await fs.readdir(target)).length) {
    throw new Error('Provide an empty Codex staging directory')
  }
  // Keep the large tarball, npm cache and unpacked files on the target volume.
  await isolated(path.dirname(target),stop,async (npm,dir,signal)=>{
    const dist = JSON.parse(await npm('view',spec,'dist','--json'))
    const integrity = dist?.integrity
    if (dist?.tarball!==resolved || typeof integrity!=='string' ||
        !/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity) ||
        !Number.isSafeInteger(dist.unpackedSize) || dist.unpackedSize<=0 || dist.unpackedSize>1024**3 ||
        !Array.isArray(dist.signatures) || !dist.signatures.some(s=>s?.sig && s.keyid)) {
      throw new Error('Unexpected or unsigned Codex package')
    }

    // The platform package is a single leaf. npm ci must use exactly this
    // registry URL and SHA-512 integrity, with no dependency resolution.
    const manifest = {private:true,dependencies:{[name]:release}}
    const lock = {lockfileVersion:3,requires:true,packages:{
      '':manifest, ['node_modules/'+name]:{version:release,resolved,integrity}
    }}
    await fs.writeFile(path.join(dir,'package.json'),JSON.stringify(manifest))
    await fs.writeFile(path.join(dir,'package-lock.json'),JSON.stringify(lock))
    await npm('ci','--ignore-scripts','--no-bin-links')
    const result = await npm('audit','signatures','--no-color')
    // Require a positive signature count, not just a successful exit or a
    // provenance attestation. Match the audited full metadata to our lock.
    if (!/^1 package has a verified registry signature$/m.test(result) ||
        JSON.parse(await npm('view',spec,'dist.integrity','--offline','--json'))!==integrity) {
      throw new Error('Codex registry signature or integrity check failed')
    }

    const bundle = path.join(dir,'node_modules',name,'vendor','x86_64-unknown-linux-musl')
    for (const file of files) {
      const from = path.join(bundle,file)
      const stat = await fs.lstat(from)
      if (!stat.isFile() || !stat.size || stat.nlink!==1 || await fs.realpath(from)!==from) {
        throw new Error('Unexpected Codex package layout')
      }
    }
    for (const file of files) {
      signal.throwIfAborted()
      const to = path.join(target,file)
      await fs.mkdir(path.dirname(to),{recursive:true,mode:0o700})
      await fs.rename(path.join(bundle,file),to)
      await fs.chmod(to,0o755)
    }
  })
}

module.exports = {latest,download,files,stable}
