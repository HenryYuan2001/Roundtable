'use strict'
const {join}=require('node:path')

function localBinary(){
  if(process.platform!=='win32')return 'codex'
  // The desktop bundle need not be on PATH when launched from Explorer.
  const powershell=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
  try{
    const path=require('node:child_process').execFileSync(powershell,
      ['-NoProfile','-NonInteractive','-Command','(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation'],
      {encoding:'utf8',windowsHide:true,timeout:6000,stdio:['ignore','pipe','ignore']}).trim()
    if(path&&require('node:path').isAbsolute(path)){
      const file=join(path,'app','resources','codex.exe')
      if(require('node:fs').existsSync(file))return file
    }
  }catch{}
  return 'codex.exe'
}

module.exports={localBinary}
