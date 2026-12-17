import { checkRun } from './audit.mjs'
import {
  appendFileSync,
  constants,
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync
} from 'node:fs'
import { helperDir, macRun, read, root, runMode } from './data.mjs'
import { ownedRun } from './owner.mjs'

const [action, name] = process.argv.slice(2)
if (process.cwd() !== root || !['signal', 'stop', 'clean', 'clean-stale'].includes(action))
  throw Error('Use ./proof')
const stale = action === 'clean-stale'
const legacy = stale && name === 'box-copy'
if (!legacy) runMode(name)
if (name === macRun && process.env.OD_MAC_REHEARSAL !== '1') throw Error('Reserved Mac rehearsal')

function signalOwner(marker) {
  if (!existsSync(name + '/pid')) return
  const pid = readFileSync(name + '/pid', 'utf8')
  if (!/^[1-9]\d+$/.test(pid) || Number(pid) > 4194304) throw Error('Invalid proof PID')
  try {
    const env = readFileSync('/proc/' + pid + '/environ', 'utf8').split('\0')
    if (!env.includes('OD_RUN=' + name) || !env.includes('OD_PROOF_OWNER=' + marker)) {
      console.warn('not ours, not signalled')
      return
    }
    process.kill(Number(pid), 'SIGTERM')
  } catch (error) {
    if (error.code === 'EACCES') console.warn('not ours, not signalled')
    else if (!['ESRCH', 'ENOENT'].includes(error.code)) throw error
  }
}

// The shell holds the per-run lock. Check every proof process of this user,
// including ones that lost their pid file. Never send a signal for stale cleanup.
function staleRun() {
  if (realpathSync(name) !== root + '/' + name) throw Error('Unexpected run path')
  const run = read(name + '/run.json')
  if (
    legacy
      ? !['copy', 'pair'].includes(run.mode)
      : run.mode !== runMode(name) ||
        (run.name !== name &&
          !(run.mode === 'window' && !run.name && name === 'window-' + run.port))
  )
    throw Error('Unexpected run record')
  for (const pid of readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue
    const path = '/proc/' + pid + '/environ'
    try {
      // Containers on this host reuse the numeric UID with a different group.
      const { uid, gid } = statSync(path)
      if (uid !== process.getuid() || gid !== process.getgid()) continue
      if (
        readFileSync(path, 'utf8')
          .split('\0')
          .includes('OD_RUN=' + name)
      )
        throw Error('A live process still owns ' + name)
    } catch (error) {
      if (!['ESRCH', 'ENOENT'].includes(error.code)) throw error
    }
  }
  return run
}

function staleLog(event) {
  appendFileSync(
    'clean-stale.log',
    JSON.stringify({ time: new Date().toISOString(), name, event }) + '\n',
    {
      mode: 0o600,
      flag: constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW
    }
  )
}

if (existsSync(name)) {
  // Check before signalling and again under the run lock. If a new run took
  // this name while we waited it will have a different owner marker.
  const marker = process.env.OD_PROOF_OWNER
  const run = stale ? staleRun() : ownedRun(name)
  if (action === 'signal') signalOwner(marker)
  else {
    if (stale) staleLog('begin')
    if (run.mode === 'window') (await import('./window.mjs')).revoke(name, run)
    if (action === 'stop' || run.mode === 'window') checkRun(name, run)
    if (action === 'clean' || stale) {
      if (name === macRun && run.pinned)
        rmSync(helperDir(run.commit), { recursive: true, force: true })
      if (legacy && run.mode === 'copy' && run.commit) {
        if (!/^[0-9a-f]{40}$/.test(run.commit)) throw Error('Invalid legacy helper revision')
        rmSync(root + '/box-helper-' + run.commit, { recursive: true, force: true })
      }
      rmSync(name, { recursive: true })
      if (stale) staleLog('removed')
    }
  }
}
