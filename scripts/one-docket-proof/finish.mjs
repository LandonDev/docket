import { checkRun } from './audit.mjs'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { helperDir, macRun, root, runMode } from './data.mjs'
import { ownedRun } from './owner.mjs'

const [action, name] = process.argv.slice(2)
if (process.cwd() !== root || !['signal', 'stop', 'clean'].includes(action))
  throw Error('Use ./proof')
runMode(name)

function signalOwner(marker) {
  if (!existsSync(name + '/pid')) return
  const pid = readFileSync(name + '/pid', 'utf8')
  if (!/^[1-9]\d+$/.test(pid) || Number(pid) > 4194304) throw Error('Invalid proof PID')
  try {
    const env = readFileSync('/proc/' + pid + '/environ', 'utf8').split('\0')
    if (!env.includes('OD_RUN=' + name) || !env.includes('OD_PROOF_OWNER=' + marker))
      throw Error('PID belongs to a different launch')
    process.kill(Number(pid), 'SIGTERM')
  } catch (error) {
    if (!['ESRCH', 'ENOENT'].includes(error.code)) throw error
  }
}

if (existsSync(name)) {
  // Check before signalling and again under the run lock. If a new run took
  // this name while we waited it will have a different owner marker.
  const marker = process.env.OD_PROOF_OWNER
  const run = ownedRun(name)
  if (action === 'signal') signalOwner(marker)
  else {
    if (run.mode === 'window') (await import('./window.mjs')).revoke(name, run)
    if (action === 'stop' || run.mode === 'window') checkRun(name, run)
    if (action === 'clean') {
      if (name === macRun && run.pinned)
        rmSync(helperDir(run.commit), { recursive: true, force: true })
      rmSync(name, { recursive: true })
    }
  }
}
