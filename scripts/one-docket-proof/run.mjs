import { execFileSync, spawn } from 'node:child_process'
import {
  closeSync,
  constants,
  mkdirSync,
  openSync,
  writeFileSync,
  existsSync,
  unlinkSync
} from 'node:fs'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { checkWindows, checkRun } from './audit.mjs'
import { clientName, read, root, runMode, save } from './data.mjs'
import { claim } from './owner.mjs'
import { boxNative } from './native.mjs'
import { revision } from './revision.mjs'
import { bridge, get } from './bridge.mjs'
import { note, span, take } from './line.mjs'
import { born, ensureSweep, keep, keeping, sweep, threadProcess } from './sweep.mjs'

const [mode, tree, rawPort] = process.argv.slice(2)
const port = Number(rawPort)
const name = process.env.OD_RUN
if (runMode(name) !== mode || (mode === 'window' && name !== 'window-' + port))
  throw Error('Use ./proof')
const ownerHash = claim(name)
const dir = root + '/' + name
const window = mode === 'window'
// The thread that opened a window names its key. Its process is watched: with
// it gone, no one is left to use the window or to stop it.
const thread = window ? process.env.OD_THREAD || undefined : undefined
const watch = window ? threadProcess() : null
if (window) {
  // No key without the sweep that revokes it should this run and its keeper both die.
  await ensureSweep()
  // Finish what dead runs left before adding a key, and refuse while any cannot be finished.
  sweep(root)
  checkWindows(root)
}
mkdirSync(dir) // Never reuse a profile or overwrite a running instance.
const client = clientName(thread)
const run = { name, ownerHash, client, started: Date.now(), port, mode }
if (thread) run.thread = thread
save(dir + '/run.json', run)
writeFileSync(dir + '/pid', String(process.pid))
let stopped = false
let how = 'stopped'
let child, revoke, opened, keeper, line
const halt = new AbortController()
const stop = () => {
  stopped = true
  halt.abort()
}
process.on('SIGTERM', stop).on('SIGINT', stop).on('SIGHUP', stop)
const pulse = setInterval(() => {
  if (stopped || !watch || born(watch.pid) === watch.born) return
  how = 'thread ended'
  stop()
}, 3000)
try {
  if (window) {
    // Wait for one of the box's windows. The lock on a slot is the count: it
    // frees when this process and its keeper are gone, whatever ended them.
    const event = { run: name, id: run.started, thread }
    note(root, { event: 'join', ...event })
    console.log('Run', name)
    if (!watch) console.log('No thread process found. The window lives until its stop or its hour.')
    const turn = await take(root, { name, thread }, { signal: halt.signal, say: console.log })
    opened = Date.now()
    note(root, { event: 'open', ...event, slot: turn.slot, ahead: turn.ahead })
    console.log('Slot', turn.slot, 'after', span(turn.waitedMs))
    const log = openSync(
      root + '/keeper.log',
      constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW,
      0o600
    )
    keeper = keep(name, turn.fd, log)
    closeSync(log)
    line = { thread: thread ?? null, slot: turn.slot, waitedMs: turn.waitedMs, ahead: turn.ahead }
    sweep(root)
    checkWindows(root)
  }
  const begun = opened ?? run.started
  for (const folder of ['home', 'data', 'aliax']) mkdirSync(dir + '/' + folder)
  if (mode === 'copy') {
    run.commit = revision()
    save(dir + '/run.json', run)
    boxNative(tree)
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
    if (!stopped) {
      process.exitCode = 1
      how = 'app exited'
    }
    stop()
  })
  const until = Math.min(
    Date.now() + (mode === 'pair' ? 240000 : 120000),
    begun + (mode === 'pair' ? 540000 : mode === 'copy' ? 600000 : 120000)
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
    // No key without the keeper that revokes it should this process die.
    if (!keeping(keeper, name)) throw Error('The keeper is not running. Check keeper.log.')
    evidence = { ...(await win.pair(dir, run, () => stopped)), ...line, watch: watch ? 'thread' : null }
  }
  if (stopped || Date.now() >= until) throw Error('App exited or missed the Ready deadline')
  save(dir + '/evidence.json', { ...evidence, name, port })
  save(dir + '/ready.json', { ...evidence, name, port })
  console.log('Ready', dir, port, evidence.workspaces, 'workspaces')
  while (!stopped) {
    if (window && Date.now() - begun >= 60 * 60 * 1000) {
      how = 'hour ended'
      break
    }
    await sleep(300)
  }
  stop()
} catch (error) {
  console.error(error.message)
  if (!stopped) how = 'failed'
  else if (opened === undefined && how === 'stopped') how = 'left the line'
  process.exitCode = 1
} finally {
  clearInterval(pulse)
  if (existsSync(dir + '/ready.json')) unlinkSync(dir + '/ready.json')
  if (child?.pid && child.exitCode === null && !child.signalCode) {
    const exited = once(child, 'exit')
    child.kill('SIGKILL') // unshare --kill-child tears down only this PID namespace.
    await exited
  }
  // A window records its revocation even if it never paired: revoked.json marks the run finished.
  if (window) revoke ??= (await import('./window.mjs')).revoke
  if (revoke) revoke(dir, run)
  if (window) note(root, { event: 'end', run: name, id: run.started, thread, how })
  checkRun(dir, run)
  unlinkSync(dir + '/pid')
  process.exit(process.exitCode || (stopped ? 0 : 1))
}
