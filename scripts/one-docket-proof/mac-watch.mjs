// Run inside the same wall as the app. Never record a process listing or
// another app's windows. Only proof refusals go into the private log.
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { libSystem, marked, processes } from './mac-check.mjs'
import { listeners, checkConnection } from './mac-ports.mjs'
import { state, wall, tunnelMark } from './mac-wall.mjs'

export function refusal(row, pids) {
  const message = String(row.eventMessage ?? '')
  if (!/\bdeny(?:\(\d+\))?\s|\bdenied\b|\bviolation\b/i.test(message)) return false
  const target = message.match(/\((\d+)\)\s*(?:deny|denied)/i)
  // The sender can be the kernel. Check the offending PID in the message
  // too, including a helper which exited between two samples.
  return (
    pids.has(Number(row.processID)) ||
    pids.has(Number(target?.[1])) ||
    /\bElectron(?: Helper)?\b|temp-code-od-proof|od-proof-src/.test(message)
  )
}

export function openFiles(output, pids, policy, owners) {
  const seen = new Set()
  let pid
  for (const line of output.split('\n')) {
    if (line.startsWith('p')) {
      pid = Number(line.slice(1))
      seen.add(pid)
    }
    if (!line.startsWith('n')) continue
    const path = line.slice(1)
    if (
      (path === policy.home || path.startsWith(policy.home + '/')) &&
      !policy.allowed.some((root) => path === root || path.startsWith(root + '/'))
    )
      throw Error('Open file outside scratch paths')
    checkConnection(path, pid, owners)
  }
  if (pids.some((pid) => !seen.has(pid))) throw Error('Missing lsof sample')
}

// Core Graphics provides window IDs without capturing pixels. This uses
// no Apple Events, accessibility scripting or interaction with the app.
const observe = `
ObjC.import('AppKit')
ObjC.import('CoreGraphics')
const apps=$.NSWorkspace.sharedWorkspace.runningApplications
const installed=[]
for(let i=0;i<apps.count;i++){
  const app=apps.objectAtIndex(i)
  if(/^(Docket|TempCode|Temp Code)$/.test(ObjC.unwrap(app.localizedName)) ||
    ObjC.unwrap(app.bundleIdentifier)==='dev.landon.tempcode')
    installed.push(Number(app.processIdentifier))
}
const windows=ObjC.deepUnwrap($.CGWindowListCopyWindowInfo(0,0))
if(!Array.isArray(windows)) throw Error('Window list unavailable')
JSON.stringify({front:Number($.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier),
 installed, windows:windows.filter(w=>installed.indexOf(w.kCGWindowOwnerPID)>=0)
 .map(w=>[w.kCGWindowOwnerPID,w.kCGWindowNumber,w.kCGWindowIsOnscreen,w.kCGWindowBounds])})
`
function activity() {
  return JSON.parse(
    execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', observe], {
      timeout: 1800,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    })
  )
}
export function checkActivity(first, now) {
  if (
    !Array.isArray(now.installed) ||
    !Array.isArray(now.windows) ||
    !Number.isInteger(now.front) ||
    now.installed.includes(now.front) ||
    JSON.stringify([now.installed, now.windows]) !==
      JSON.stringify([first.installed, first.windows])
  )
    throw Error('Installed Docket activity or a changed window')
}

function write(name, data) {
  const path = join(state, name + '.json')
  const tmp = path + '.' + process.pid
  writeFileSync(tmp, JSON.stringify(data), { flag: 'wx', mode: 0o600 })
  renameSync(tmp, path)
}

async function watch(marker) {
  const check = await libSystem()
  check([process.pid])
  const policy = wall()
  const known = new Set()
  const log = join(state, 'refusals.ndjson')
  writeFileSync(log, '', { flag: 'wx', mode: 0o600 })
  const stream = spawn(
    '/usr/bin/log',
    ['stream', '--style', 'ndjson', '--predicate', 'sender == "Sandbox"'],
    {
      stdio: ['ignore', 'pipe', 'pipe']
    }
  )
  let quitting = false
  const stop = (reason) => {
    if (quitting) return
    quitting = true
    try {
      // On a safety failure stop all still-marked processes, even in the
      // gap between the old main PID and its replacement's run record.
      for (const pid of marked(processes(), marker).reverse()) {
        try {
          process.kill(pid, 'SIGKILL')
        } catch {}
      }
      const run = JSON.parse(readFileSync(join(state, 'run.json'), 'utf8'))
      if (
        run.marker === marker &&
        Number.isInteger(run.tunnel) &&
        run.tunnel > 1 &&
        execFileSync('/bin/ps', ['-ww', '-p', String(run.tunnel), '-o', 'command='], {
          encoding: 'utf8'
        }).includes(tunnelMark(run))
      )
        process.kill(run.tunnel, 'SIGTERM')
    } finally {
      stream.kill()
      if (!existsSync(join(state, 'violation.json'))) write('violation', { reason, at: Date.now() })
      process.exit(1)
    }
  }
  stream.on('error', () => stop('Sandbox refusal log failed'))
  stream.on('exit', () => stop('Sandbox refusal log ended'))
  stream.stderr.on('data', () => stop('Sandbox refusal log error'))
  createInterface({ input: stream.stdout }).on('line', (line) => {
    if (!line.trim() || line.startsWith('Filtering the log data')) return
    try {
      const row = JSON.parse(line)
      if (refusal(row, known)) {
        appendFileSync(log, line + '\n')
        stop('Sandbox denial. See refusals.ndjson')
      }
    } catch {
      stop('Unreadable sandbox refusal log')
    }
  })
  process.on('SIGTERM', () => {
    if (marked(processes(), marker).length)
      return stop('Watcher stopped with live Electron processes')
    quitting = true
    stream.kill()
    process.exit(0)
  })
  try {
    const run = JSON.parse(readFileSync(join(state, 'run.json'), 'utf8'))
    if (run.marker !== marker) throw Error('Unexpected watcher run')
    const initial = activity()
    const original = processes()
      .split('\n')
      .filter((s) => /\/tc-computer(?:\s|$)/.test(s))
    while (true) {
      const at = Date.now()
      if (existsSync(join(state, 'violation.json'))) throw Error('Proof reported a violation')
      const table = processes()
      const pids = marked(table, marker)
      const owners = listeners(run, pids, false)
      if (pids.length) {
        for (const pid of pids) known.add(pid)
        check(pids)
        const files = execFileSync('/usr/sbin/lsof', ['-nP', '-p', pids.join(','), '-Fpn'], {
          timeout: 1800,
          encoding: 'utf8',
          maxBuffer: 16 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'pipe']
        })
        openFiles(files, pids, policy, owners)
      }
      if (table.split('\n').some((s) => /\/tc-computer(?:\s|$)/.test(s) && !original.includes(s)))
        throw Error('New tc-computer process')
      checkActivity(initial, activity())
      if (Date.now() - at > 2000) throw Error('Watcher missed the sample deadline')
      write('watch', { marker, pid: process.pid, pids, at: Date.now() })
      await sleep(Math.max(20, 1200 - (Date.now() - at)))
    }
  } catch (error) {
    stop(error.message.startsWith('Command failed') ? 'Watcher command failed' : error.message)
  }
}

if (process.argv[1] === import.meta.filename) {
  process.umask(0o077)
  const marker = process.argv[2]?.match(/^--od-watch=([a-f0-9]{24})$/)?.[1]
  if (!marker || process.platform !== 'darwin') throw Error('Expected Mac proof watcher')
  await watch(marker)
}
