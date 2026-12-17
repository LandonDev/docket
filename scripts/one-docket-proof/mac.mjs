#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { once } from 'node:events'
import {
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync
} from 'node:fs'
import { createServer } from 'node:net'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { read, save } from './data.mjs'
import { scratchName, sourceOf, stateDir, verifyEntries } from './mac-copy.mjs'
import { windowLists } from './mac-paths.mjs'
import { checkTunnel, profileStep } from './mac-profile.mjs'
import { helperPath, revision } from './revision.mjs'

import { ssh, sshArgs, login, remote, guardClean } from './mac-access.mjs'
export { verifySsh } from './mac-access.mjs'

const socket = '/srv/agents/home/.one-docket-proof/box-copy/in.sock'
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

function detach(command, args, output) {
  const fd = openSync(output, 'wx', 0o600)
  try {
    const child = spawn(command, args, { cwd: state, detached: true, stdio: ['ignore', fd, fd] })
    if (!child.pid) throw Error('Could not start ' + command)
    child.unref()
    return child.pid
  } finally {
    closeSync(fd)
  }
}
const tunnelMark = (run) => '/tmp/od-' + run.marker
const appMark = (run) => '--one-docket-proof-run=' + run.marker

// The layout switch calls app.relaunch. Accept the replacement PID only
// from this profile's lock and only with this run's argument still present.
function followRelaunch(run) {
  const path = dir + '/SingletonLock'
  if (!lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) return
  const pid = Number(readlinkSync(path).match(/-(\d+)$/)?.[1])
  if (pid !== run.pid && owned(pid, appMark(run))) {
    run.pid = pid
    save(runFile, run)
  }
}

async function stop(run) {
  followRelaunch(run)
  for (const [key, mark] of [
    ['pid', appMark(run)],
    ['tunnel', tunnelMark(run)]
  ]) {
    const pid = run[key]
    if (!pid) continue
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

async function check(run, launchEnd = Infinity) {
  const end = Math.min(launchEnd, Date.now() + 120000)
  followRelaunch(run)
  if (
    !run.pid ||
    !run.tunnel ||
    !owned(run.pid, appMark(run)) ||
    !owned(run.tunnel, tunnelMark(run))
  )
    throw Error('Proof is offline')
  if (!startupLog(readFileSync(log, 'utf8'), run)) throw Error('Missing startup evidence')
  if (revision() !== run.commit) throw Error('Mac proof scripts changed')
  login(run.identity)
  const info = credentials(run.commit, run.identity)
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
  console.log('Ready on 127.0.0.1:' + run.debug)
}

async function restarted(run, oldPid, offset) {
  if (!Number.isSafeInteger(offset) || offset < 1 || oldPid !== run.pid)
    throw Error('Invalid restart checkpoint')
  const end = Date.now() + 120000
  run.logFrom = offset
  for (;;) {
    deadline(end, 'Mac Restart')
    const ready = startupLog(readFileSync(log, 'utf8'), run)
    followRelaunch(run)
    if (run.pid !== oldPid && ready && !owned(oldPid, appMark(run))) break
    await sleep(250)
  }
  await sleep(2000)
  await check(run)
}

async function start(tree, endpoint) {
  const launchEnd = Date.now() + 720000
  const identity = login()
  if (endpoint !== socket) throw Error('Expected the copy box socket')
  const app = realpathSync(tree)
  const electron = app + '/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'
  if (
    app !== join(userInfo().homedir, 'od-proof-src') ||
    app !== realpathSync(join(import.meta.dirname, '../..')) ||
    !lstatSync(app + '/out/main/boot.js').isFile() ||
    !lstatSync(electron).isFile()
  )
    throw Error('Use an unpackaged Mac build')
  const plist = execFileSync('/usr/bin/plutil', ['-p', join(electron, '../../Info.plist')], {
    encoding: 'utf8'
  })
  if (plist.includes('CFBundleURLTypes')) throw Error('Electron bundle registers URL handlers')
  const commit = revision()
  guardClean(userInfo().homedir, app, commit)
  const info = credentials(commit, identity)
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import {copyProfile} from './mac-copy.mjs'; process.umask(0o077); copyProfile(process.argv[1])",
      support
    ],
    { cwd: import.meta.dirname, timeout: 300000, stdio: ['ignore', 'ignore', 'inherit'] }
  )
  const run = readRun()
  run.commit = commit
  run.identity = identity
  for (const folder of ['home', 'aliax', 'work']) mkdirSync(join(state, folder))
  profileStep('scrub', dir, run, info)
  profileStep('preflight', dir, run, info)
  save(runFile, run)
  try {
    run.tunnel = detach(
      ssh,
      [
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
      ],
      state + '/ssh.log'
    )
    save(runFile, run)
    const end = Date.now() + 30000
    while (true) {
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
    const fresh = credentials(commit, identity, true)
    if (fresh.environmentId !== info.environmentId) throw Error('Copy changed')
    profileStep('install', dir, run, fresh)
    profileStep('check', dir, run, credentials(commit, identity))
    await checkTunnel(fresh)
    if (sourceOf(support).sourceId !== run.sourceId) throw Error('Installed identity changed')
    const probe = createServer()
    probe.listen(0, '127.0.0.1')
    await once(probe, 'listening')
    run.debug = probe.address().port
    probe.close()
    await once(probe, 'close')
    const env = Object.entries(macEnv(dir, run.debug)).map(([k, v]) => k + '=' + v)
    const entries = verifyEntries(dir)
    save(state + '/preflight.json', { commit, disk: run.disk, entries })
    run.pid = detach(
      '/usr/bin/env',
      ['-i', ...env, electron, app, '--tempcode-bundle-code', appMark(run)],
      log
    )
    save(runFile, run)
    const until = Date.now() + 120000
    while (!startupLog(readFileSync(log, 'utf8'), run)) {
      if (Date.now() > until || !owned(run.pid, appMark(run))) throw Error('Mac proof did not boot')
      await sleep(300)
    }
    await sleep(2000)
    deadline(until, 'Mac startup')
    await check(run, launchEnd)
  } catch (e) {
    await stop(run)
    throw e
  }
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

async function main([action, tree, endpoint]) {
  if (process.platform !== 'darwin') throw Error('Mac only')
  process.umask(0o077)
  if (realpathSync(support) !== support) throw Error('Unexpected Application Support path')
  if (action === 'start') return start(tree, endpoint)
  if (!['check', 'restarted', 'stop', 'clean'].includes(action))
    throw Error('Use start TREE SOCKET, check, stop or clean')
  if (
    action === 'clean' &&
    (process.argv.length > 4 || (tree !== undefined && tree !== '--keep-source'))
  )
    throw Error('Use clean [--keep-source]')
  const keep = tree === '--keep-source'
  if (!lstatSync(dir, { throwIfNoEntry: false }) && ['stop', 'clean'].includes(action)) {
    if (action === 'clean') cleanBuild(undefined, keep)
    return
  }
  const run = readRun()
  if (action === 'check') return check(run)
  if (action === 'restarted') return restarted(run, Number(tree), Number(endpoint))
  await stop(run)
  if (action === 'clean') {
    if (lstatSync(dir + '/SingletonLock', { throwIfNoEntry: false }))
      throw Error('Scratch profile still locked')
    if (realpathSync(dir) !== dir || sourceOf(support).dir === dir)
      throw Error('Unexpected profile')
    process.chdir(support)
    rmSync(scratchName, { recursive: true })
    cleanBuild(run, keep)
  }
}

if (process.argv[1] === import.meta.filename) await main(process.argv.slice(2))
