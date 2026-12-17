#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { once } from 'node:events'
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  unlinkSync,
  realpathSync,
  rmSync
} from 'node:fs'
import { createServer } from 'node:net'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { macRun, read, root, save } from './data.mjs'
import { copyProfile, scratchName, sourceOf, stateDir, verifyEntries } from './mac-copy.mjs'
import { windowLists } from './mac-paths.mjs'
import { checkTunnel, profileStep } from './mac-profile.mjs'
import { helperPath, revision } from './revision.mjs'

import { ssh, sshArgs, login, remote, guardClean } from './mac-access.mjs'
export { verifySsh } from './mac-access.mjs'

import { originalRoots, sweep } from './mac-sweep.mjs'
import { beforeBatch, checkSelf, checkWatcher, marked, processes } from './mac-check.mjs'
import { wall, sandbox, wrap, inside, payload, canary, tree, electron } from './mac-wall.mjs'

const socket = root + '/' + macRun + '/in.sock'
const ps = '/bin/ps'
const support = join(userInfo().homedir, 'Library/Application Support')
const dir = join(support, scratchName)
const state = join(dir, stateDir)
const runFile = state + '/run.json'
const log = state + '/app.log'

export function macEnv(profile, debug) {
  const base = join(profile, stateDir)
  return {
    HOME: base + '/home',
    TMPDIR: '/tmp',
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    LANG: 'en_US.UTF-8',
    TEMP_CODE_USER_DATA: profile,
    TEMP_CODE_ALIAX_DATA_DIR: base + '/aliax',
    TEMP_CODE_WORK_ROOT: base + '/work',
    TEMP_CODE_REMOTE_PORT: '0',
    TEMP_CODE_NO_PROVIDER_CLI: '1',
    TEMP_CODE_DEBUG_PORT: String(debug),
    TEMP_CODE_ONE_DOCKET_PROOF: '1',
    TEMP_CODE_WARM_HARNESS: '0',
    TEMP_CODE_CLAIM_SHIM: '0',
    TEMP_CODE_FAKE_PROVIDERS: 'http://127.0.0.1:9',
    TEMP_CODE_LIFEOS_URL: 'http://127.0.0.1:9',
    TEMP_CODE_LIFEOS_MCP_URL: 'http://127.0.0.1:9/mcp'
  }
}

export function booted(text, debug) {
  if (/the grant is removed|deleted here/i.test(text)) throw Error('Grant activity in proof log')
  return (
    /\[boot\] \d+ server-returned/.test(text) &&
    text.includes('DevTools listening on ws://127.0.0.1:' + debug + '/')
  )
}

function credentials(commit, mode, mint = false) {
  const response = remote(mode, helperPath(commit) + (mint ? ' mac-key' : ' mac-info'))
  try {
    const result = JSON.parse(response)
    if (result.commit !== commit) throw Error()
    return result
  } catch {
    throw Error('Cannot reach the pinned copy key helper')
  }
}

export function debugOwner(output, debug) {
  const listeners = output.split('\n').filter((line) => line.startsWith('n'))
  if (
    !Number.isInteger(debug) ||
    debug < 1024 ||
    debug > 65535 ||
    listeners.length !== 1 ||
    listeners[0] !== 'n127.0.0.1:' + debug
  )
    throw Error('Debug port is not private to the proof')
}

export function startupLog(text, run) {
  // Read the whole log for grant loss, but never count an earlier startup.
  booted(text, run.debug)
  return booted(text.slice(run.logFrom ?? 0), run.debug)
}

export function deadline(end, phase) {
  if (Date.now() >= end) throw Error(phase + ' timed out. Stop and report.')
}

function readRun() {
  if (realpathSync(state) !== state || !lstatSync(runFile).isFile())
    throw Error('Unexpected proof path')
  const run = read(runFile)
  if (!/^[0-9a-f]{24}$/.test(run.marker) || !run.macId || run.macId === run.sourceId)
    throw Error('Invalid proof run')
  return run
}

function owned(pid, mark) {
  if (!Number.isSafeInteger(pid) || pid <= 1) throw Error('Expected a proof PID')
  try {
    process.kill(pid, 0)
  } catch (e) {
    if (e.code === 'ESRCH') return false
    throw e
  }
  const command = execFileSync(ps, ['-ww', '-p', String(pid), '-o', 'command='], {
    encoding: 'utf8'
  })
  if (!command.includes(mark)) throw Error('Refusing to signal a different process')
  return true
}

function detach(command, args, env = process.env) {
  const child = spawn(command, args, { cwd: tree, detached: true, stdio: 'ignore', env })
  if (!child.pid) throw Error('Could not start ' + command)
  child.unref()
  return child.pid
}
const tunnelMark = (run) => '/tmp/od-' + run.marker
const appMark = (run) => '--one-docket-proof-run=' + run.marker

// Only the controller can select a new Electron PID. Do not adopt a
// replacement just because it acquired the original profile's lock.
function checkLock(run) {
  const path = dir + '/SingletonLock'
  if (!lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) return
  const pid = Number(readlinkSync(path).match(/-(\d+)$/)?.[1])
  if (pid !== run.pid) throw Error('Unexpected replacement Electron process')
}

async function stop(run) {
  for (const [key, mark] of [
    ['pid', appMark(run)],
    ['tunnel', tunnelMark(run)],
    ['watcher', '--od-watch=' + run.marker]
  ]) {
    const pid = run[key]
    if (!pid) continue
    if (key === 'watcher') {
      const end = Date.now() + 10000
      while (marked(processes(), run.marker).length) {
        deadline(end, 'Proof helper shutdown')
        await sleep(200)
      }
      await sleep(1300)
    }
    if (owned(pid, mark)) {
      process.kill(pid, 'SIGTERM')
      const end = Date.now() + 15000
      while (owned(pid, mark)) {
        if (Date.now() > end) throw Error('Proof process still running. Stop and report.')
        await sleep(200)
      }
    }
    delete run[key]
    save(runFile, run)
  }
}

async function check(run, info, launchEnd = Infinity) {
  const end = Math.min(launchEnd, Date.now() + 120000)
  beforeBatch(run)
  checkLock(run)
  if (
    !run.pid ||
    !run.tunnel ||
    !owned(run.pid, appMark(run)) ||
    !owned(run.tunnel, tunnelMark(run))
  )
    throw Error('Proof is offline')
  if (!startupLog(readFileSync(log, 'utf8'), run)) throw Error('Missing startup evidence')
  if (revision() !== run.commit) throw Error('Mac proof scripts changed')
  await checkTunnel(info)
  if (sourceOf(support).sourceId !== run.sourceId) throw Error('Installed identity changed')
  const pending = profileStep('check', dir, run, info)
  if (!startupLog(readFileSync(log, 'utf8'), run)) throw Error('Lost startup evidence')
  debugOwner(
    execFileSync(
      '/usr/sbin/lsof',
      ['-nP', '-a', '-p', String(run.pid), '-iTCP:' + run.debug, '-sTCP:LISTEN', '-Fn'],
      { encoding: 'utf8', timeout: 5000 }
    ),
    run.debug
  )
  beforeBatch(run)
  const lists = await windowLists(run.debug, dir)
  if (!startupLog(readFileSync(log, 'utf8'), run)) throw Error('Lost startup evidence')
  const db = new DatabaseSync(join(dir, 'docket.db'), { readOnly: true })
  let mirror
  try {
    mirror = db.prepare('SELECT environment_id,written_at FROM launch_mirror_hosts').all()
  } finally {
    db.close()
  }
  deadline(end, 'Mac Ready check')
  save(state + '/evidence.json', {
    pid: run.pid,
    marker: run.marker,
    mirror,
    box: info.environmentId,
    commit: run.commit,
    disk: run.disk,
    lists,
    pending,
    debug: run.debug,
    checkedAt: Date.now()
  })
  return run.debug
}

function cleanBuild(run, keep) {
  if (keep) return
  const home = userInfo().homedir
  const tree = join(import.meta.dirname, '../..')
  const commit = revision()
  if (run?.commit && run.commit !== commit) throw Error('Proof and build differ')
  guardClean(home, tree, commit)
  process.chdir(home)
  rmSync('od-proof-src', { recursive: true })
}

// The controller only receives launch metadata. The source paths, environment
// IDs and private profile stay in the sandbox. Credential input goes by pipe.
function metadata({ marker, commit, identity, pid, tunnel, debug, watcher }) {
  return { marker, commit, identity, pid, tunnel, debug, watcher }
}

async function prepare({ commit, identity, info }) {
  if (realpathSync(support) !== support) throw Error('Unexpected Application Support path')
  const started = Date.now()
  copyProfile(support)
  const run = readRun()
  run.started = started
  const db = new DatabaseSync(join(dir, 'docket.db'), { readOnly: true })
  try {
    run.roots = originalRoots(db)
  } finally {
    db.close()
  }
  run.commit = commit
  run.identity = identity
  for (const folder of ['home', 'aliax', 'work']) mkdirSync(join(state, folder))
  profileStep('scrub', dir, run, info)
  profileStep('preflight', dir, run, info)
  save(runFile, run)
  return metadata(run)
}

async function connect(run, { tunnel, info }) {
  run.tunnel = tunnel
  save(runFile, run)
  const end = Date.now() + 30000
  for (;;) {
    if (!owned(run.tunnel, tunnelMark(run))) throw Error('Tunnel exited')
    try {
      await checkTunnel(info)
      break
    } catch (e) {
      if (Date.now() > end) throw e
      await sleep(300)
    }
  }
  deadline(end, 'Mac tunnel')
}

async function install(run, { fresh, info }) {
  if (fresh.environmentId !== info.environmentId) throw Error('Copy changed')
  profileStep('install', dir, run, fresh)
  profileStep('check', dir, run, info)
  await checkTunnel(fresh)
  if (sourceOf(support).sourceId !== run.sourceId) throw Error('Installed identity changed')
  const probe = createServer()
  probe.listen(0, '127.0.0.1')
  await once(probe, 'listening')
  run.debug = probe.address().port
  probe.close()
  await once(probe, 'close')
  const entries = verifyEntries(dir)
  save(state + '/preflight.json', { commit: run.commit, disk: run.disk, entries })
  save(runFile, run)
  return metadata(run)
}

async function worker(action, input) {
  checkSelf()
  if (action === 'prepare') return prepare(input)
  if (realpathSync(support) !== support) throw Error('Unexpected Application Support path')
  if (!lstatSync(dir, { throwIfNoEntry: false }) && ['stop', 'clean'].includes(action)) return null
  const run = readRun()
  if (action === 'watch') {
    run.watcher = input.pid
    save(runFile, run)
    const until = Date.now() + 10000
    while (!lstatSync(join(state, 'watch.json'), { throwIfNoEntry: false })) {
      deadline(until, 'Proof watcher')
      await sleep(100)
    }
    checkWatcher(run)
    return
  }
  if (action === 'restart') return restartRequest(run, input)
  if (action === 'boot') return boot(run, input)
  if (action === 'metadata') return metadata(run)
  if (action === 'connect') return connect(run, input)
  if (action === 'install') return install(run, input)
  if (action === 'check') return check(run, input.info, input.end)
  if (!['stop', 'clean'].includes(action)) throw Error('Unknown sandbox operation')
  await stop(run)
  sweep(run)
  if (lstatSync(join(state, 'violation.json'), { throwIfNoEntry: false }))
    throw Error('Safety stop. Keep the private refusal evidence and report to the master.')
  if (action === 'clean') {
    if (lstatSync(dir + '/SingletonLock', { throwIfNoEntry: false }))
      throw Error('Scratch profile still locked')
    if (realpathSync(dir) !== dir || sourceOf(support).dir === dir)
      throw Error('Unexpected profile')
    process.chdir(support)
    rmSync(scratchName, { recursive: true })
  }
  return metadata(run)
}

function controller(policy) {
  return (action, input = {}, timeout) =>
    inside(policy, process.execPath, [import.meta.filename, '--inside', action], input, timeout)
}

function prepareStart(policy, call, app, endpoint) {
  if (
    endpoint !== socket ||
    app !== tree ||
    !lstatSync(join(tree, 'out/main/boot.js')).isFile() ||
    !lstatSync(electron).isFile()
  )
    throw Error('Use the unpackaged proof tree and copy socket')
  const plist = execFileSync('/usr/bin/plutil', ['-p', join(electron, '../../Info.plist')], {
    encoding: 'utf8'
  })
  if (plist.includes('CFBundleURLTypes')) throw Error('Electron bundle registers URL handlers')
  const commit = revision()
  guardClean(userInfo().homedir, app, commit)
  const identity = login()
  const info = credentials(commit, identity)
  const run = call('prepare', { commit, identity, info }, 300000)
  canary(policy, run.marker)
  const tunnel = detach(ssh, [
    ...sshArgs(identity, true),
    '-N',
    '-M',
    '-S',
    tunnelMark(run),
    '-o',
    'ExitOnForwardFailure=yes',
    '-L',
    '127.0.0.1:18643:' + endpoint,
    'box'
  ])
  try {
    call('connect', { tunnel, info }, 36000)
    const fresh = credentials(commit, identity, true)
    if (fresh.environmentId !== info.environmentId) throw Error('Copy changed')
    return call('install', { fresh, info: credentials(commit, identity) })
  } catch (error) {
    if (owned(tunnel, tunnelMark(run))) process.kill(tunnel, 'SIGTERM')
    throw error
  }
}

export function restartRecord(run, oldPid, offset, request) {
  if (
    !Number.isSafeInteger(offset) ||
    offset < 1 ||
    oldPid !== run.pid ||
    request.pid !== oldPid ||
    request.marker !== run.marker
  )
    throw Error('Invalid app restart checkpoint')
}

async function restartRequest(run, { oldPid, offset, end }) {
  const path = join(state, 'restart.json')
  while (!lstatSync(path, { throwIfNoEntry: false }) || owned(oldPid, appMark(run))) {
    checkWatcher(run)
    deadline(end, 'App restart')
    await sleep(150)
  }
  restartRecord(run, oldPid, offset, read(path))
  checkWatcher(run)
  unlinkSync(path)
  run.logFrom = offset
  delete run.pid
  save(runFile, run)
  return metadata(run)
}

async function boot(run, { pid, end }) {
  run.pid = pid
  save(runFile, run)
  while (
    !lstatSync(log, { throwIfNoEntry: false }) ||
    !startupLog(readFileSync(log, 'utf8'), run)
  ) {
    checkWatcher(run)
    deadline(end, 'Mac startup')
    if (!owned(pid, appMark(run))) throw Error('Mac proof did not boot')
    await sleep(250)
  }
  await sleep(2000)
  deadline(end, 'Mac startup')
  beforeBatch(run)
}

export function appArgs(policy, run) {
  // The shell opens the log only after entering the wall. exec preserves
  // the PID, and the same command handles the initial launch and both restarts.
  return wrap(policy, '/bin/sh', [
    '-ec',
    'umask 077; cd "$1"; shift; exec "$@" >>app.log 2>&1',
    'proof',
    state,
    electron,
    '--no-sandbox',
    join(import.meta.dirname, 'mac-electron.cjs'),
    '--tempcode-bundle-code',
    appMark(run)
  ])
}

function launch(policy, call, run, end) {
  deadline(end, 'Launch')
  const pid = detach(sandbox, appArgs(policy, run), {
    ...macEnv(dir, run.debug),
    OD_APP_MARKER: run.marker
  })
  try {
    call('boot', { pid, end }, Math.max(1, end - Date.now() + 3000))
  } catch (error) {
    if (owned(pid, appMark(run))) process.kill(pid, 'SIGKILL')
    throw error
  }
}

async function main([action, arg, endpoint]) {
  if (process.platform !== 'darwin') throw Error('Mac only')
  process.umask(0o077)
  if (action === '--inside') {
    const result = await worker(arg, payload())
    process.stdout.write(JSON.stringify(result ?? null))
    return
  }
  const policy = wall()
  const call = controller(policy)
  if (action === 'stop' || action === 'clean') {
    if (
      action === 'clean' &&
      (process.argv.length > 4 || (arg !== undefined && arg !== '--keep-source'))
    )
      throw Error('Use clean [--keep-source]')
    const result = call(action, {}, 300000)
    if (action === 'clean') cleanBuild(result, arg === '--keep-source')
    return
  }
  if (!['start', 'check', 'restarted'].includes(action))
    throw Error('Use start TREE SOCKET, check, stop or clean')
  const startEnd = Date.now() + 720000
  let run
  try {
    if (action === 'start') {
      run = prepareStart(policy, call, arg, endpoint)
      const watcher = detach(
        sandbox,
        wrap(policy, '/usr/bin/env', [
          'bun',
          '--no-env-file',
          join(import.meta.dirname, 'mac-watch.mjs'),
          '--od-watch=' + run.marker
        ])
      )
      call('watch', { pid: watcher }, 15000)
      launch(policy, call, run, Date.now() + 120000)
    } else if (action === 'restarted') {
      const end = Date.now() + 120000
      run = call('restart', { oldPid: Number(arg), offset: Number(endpoint), end })
      launch(policy, call, run, end)
    } else run = call('metadata')
    login(run.identity)
    const info = credentials(run.commit, run.identity)
    const debug = call('check', { info, end: startEnd })
    console.log('Ready on 127.0.0.1:' + debug)
  } catch (error) {
    if (action !== 'start' || run) call('stop', {}, 300000)
    throw error
  }
}

if (process.argv[1] === import.meta.filename) await main(process.argv.slice(2))
