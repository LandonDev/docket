import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, openSync, writeFileSync, existsSync, unlinkSync } from 'node:fs'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { checkWindows, checkRun } from './audit.mjs'
import { macRun, read, root, runMode, save } from './data.mjs'
import { claim } from './owner.mjs'
import { boxNative } from './native.mjs'
import { pinHelper, revision } from './revision.mjs'
import { bridge, get } from './bridge.mjs'

const [mode, tree, rawPort] = process.argv.slice(2)
const port = Number(rawPort)
const name = process.env.OD_RUN
if (runMode(name) !== mode || (mode === 'window' && name !== 'window-' + port))
  throw Error('Use ./proof')
if (name === macRun && process.env.OD_MAC_REHEARSAL !== '1') throw Error('Reserved Mac rehearsal')
delete process.env.OD_MAC_REHEARSAL
const ownerHash = claim(name)
const dir = root + '/' + name
if (mode === 'window') checkWindows(root)
mkdirSync(dir) // Never reuse a profile or overwrite a running instance.
const client = 'od-' + randomBytes(10).toString('hex')
const run = { name, ownerHash, client, started: Date.now(), port, mode }
save(dir + '/run.json', run)
writeFileSync(dir + '/pid', String(process.pid))
let stopped = false
let child, revoke
const stop = () => {
  stopped = true
}
process.on('SIGTERM', stop).on('SIGINT', stop).on('SIGHUP', stop)
try {
  for (const folder of ['home', 'data', 'aliax']) mkdirSync(dir + '/' + folder)
  if (mode === 'copy') {
    run.commit = revision()
    save(dir + '/run.json', run)
    boxNative(tree)
    if (name === macRun) {
      pinHelper(run.commit)
      run.pinned = true
      save(dir + '/run.json', run)
    }
  }
  if (mode !== 'window') {
    // Bound synchronous SQLite work too. A JS timer cannot interrupt VACUUM.
    execFileSync(
      process.execPath,
      ['--input-type=module', '-e', "import {snapshot} from './data.mjs'; snapshot()"],
      {
        cwd: import.meta.dirname,
        timeout: 300000,
        stdio: ['ignore', 'ignore', 'inherit']
      }
    )
  } else await bridge(dir + '/live.sock', 7677)
  if (stopped) throw Error('Stopped')
  const log = openSync(dir + '/app.log', 'wx')
  const here = import.meta.dirname
  child = spawn(
    'setpriv',
    [
      '--pdeathsig',
      'KILL',
      'unshare',
      '-Urnumpf',
      '--mount-proc',
      '--kill-child',
      here + '/isolate',
      dir,
      client,
      here + '/inside.mjs',
      mode,
      tree,
      rawPort
    ],
    { stdio: ['ignore', log, log] }
  )
  child.on('exit', () => {
    if (!stopped) process.exitCode = 1
    stop()
  })
  const until = Math.min(
    Date.now() + (mode === 'pair' ? 240000 : 120000),
    run.started + (mode === 'pair' ? 540000 : mode === 'copy' ? 600000 : 120000)
  )
  while (!existsSync(dir + '/in.sock')) {
    if (stopped || Date.now() > until) throw Error('Launch failed. Check ' + dir + '/app.log')
    await sleep(200)
  }
  let evidence
  if (mode !== 'window') {
    const health = await get(dir, '/healthz')
    if (health !== 'ok') throw Error('Copy failed health check')
    evidence = { ...read(dir + '/isolation.json'), commit: run.commit }
  } else {
    const win = await import('./window.mjs')
    revoke = win.revoke
    evidence = await win.pair(dir, run, () => stopped)
  }
  if (stopped || Date.now() >= until) throw Error('App exited or missed the Ready deadline')
  save(dir + '/evidence.json', { ...evidence, name, port })
  save(dir + '/ready.json', { ...evidence, name, port })
  console.log('Ready', dir, port, evidence.workspaces, 'workspaces')
  while (!stopped && (mode !== 'window' || Date.now() - run.started < 60 * 60 * 1000))
    await sleep(300)
  stop()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  if (existsSync(dir + '/ready.json')) unlinkSync(dir + '/ready.json')
  if (child?.pid && child.exitCode === null && !child.signalCode) {
    const exited = once(child, 'exit')
    child.kill('SIGKILL') // unshare --kill-child tears down only this PID namespace.
    await exited
  }
  if (revoke) revoke(dir, run)
  checkRun(dir, run)
  unlinkSync(dir + '/pid')
  process.exit(process.exitCode || (stopped ? 0 : 1))
}
