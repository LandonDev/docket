import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { listeners, debugPort } from './mac-ports.mjs'
import { state, tree } from './mac-wall.mjs'

export function validateSandbox(pids, check) {
  if (!pids.length) throw Error('No proof PID to check')
  for (const pid of pids) {
    if (!Number.isSafeInteger(pid) || pid <= 1 || pid > 2147483647) throw Error('Invalid proof PID')
    const answer = check(pid, null, 0)
    if (!Number.isInteger(answer) || answer <= 0) throw Error('sandbox_check failed for PID ' + pid)
  }
}

export async function libSystem() {
  const { dlopen, FFIType } = await import('bun:ffi')
  const lib = dlopen('/usr/lib/libSystem.B.dylib', {
    sandbox_check: { args: [FFIType.i32, FFIType.ptr, FFIType.i32], returns: FFIType.i32 }
  })
  return (pids) => validateSandbox(pids, lib.symbols.sandbox_check)
}

export function processes() {
  // The normal listing omits environments. For detached Electron helpers
  // from this private build only, keep just their inherited proof marker.
  const table = execFileSync('/bin/ps', ['-axww', '-o', 'pid=,ppid=,command='], {
    encoding: 'utf8',
    timeout: 3000,
    maxBuffer: 16 * 1024 * 1024
  })
  const helpers = table
    .split('\n')
    .filter((line) =>
      line.includes(
        tree + '/node_modules/electron/dist/Electron.app/Contents/Frameworks/Electron Helper'
      )
    )
    .map((line) => line.trim().split(/\s+/)[0])
    .filter((pid) => /^\d+$/.test(pid))
  if (!helpers.length) return table
  let detail
  try {
    detail = execFileSync(
      '/bin/ps',
      ['-wwE', '-p', helpers.join(','), '-o', 'pid=,ppid=,command='],
      {
        encoding: 'utf8',
        timeout: 2000,
        maxBuffer: 16 * 1024 * 1024
      }
    )
  } catch {
    // Keep any partial process environment output out of exceptions.
    throw Error('Could not verify the environment marker on Electron helpers')
  }
  const tags = detail.split('\n').flatMap((line) => {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+.*\sOD_APP_MARKER=([a-f0-9]{24})(?:\s|$)/)
    return match ? [match[1] + ' ' + match[2] + ' OD_APP_MARKER=' + match[3]] : []
  })
  return table + '\n' + tags.join('\n')
}

export function marked(text, marker) {
  if (!/^[a-f0-9]{24}$/.test(marker)) throw Error('Invalid proof marker')
  const rows = text.split('\n').flatMap((line) => {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(.+)$/)
    return m ? [{ pid: Number(m[1]), parent: Number(m[2]), command: m[3] }] : []
  })
  const pids = new Set()
  for (const { pid, command } of rows) {
    if (
      command.split(/\s+/).includes('--one-docket-proof-run=' + marker) ||
      command === 'OD_APP_MARKER=' + marker
    )
      pids.add(pid)
  }
  let count
  do {
    count = pids.size
    for (const { pid, parent } of rows) if (pids.has(parent)) pids.add(pid)
  } while (count !== pids.size)
  return [...pids]
}

export function checkMarked(run, check, table = processes()) {
  const pids = marked(table, run.marker)
  if (!pids.includes(run.pid)) throw Error('Missing marked Electron process')
  check(pids)
  return pids
}

export function checkWatcher(run) {
  if (existsSync(join(state, 'violation.json')))
    throw Error('Proof watcher stopped the run. See private violation.json')
  const beat = JSON.parse(readFileSync(join(state, 'watch.json'), 'utf8'))
  if (beat.marker !== run.marker || beat.pid !== run.watcher || Date.now() - beat.at > 4500)
    throw Error('Proof watcher failed or is stale')
  process.kill(beat.pid, 0)
}

export function checkSelf() {
  const result = execFileSync(
    'bun',
    ['--no-env-file', import.meta.filename, 'pid', String(process.pid)],
    {
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'inherit'],
      encoding: 'utf8'
    }
  )
  if (result !== 'checked') throw Error('Missing sandbox_check result')
}

export function beforeBatch(run) {
  if (run.debug !== debugPort) throw Error('Unexpected proof CDP port')
  listeners(run, [run.pid])
  checkWatcher(run)
  const result = execFileSync(
    'bun',
    ['--no-env-file', import.meta.filename, 'app', String(run.pid), run.marker],
    {
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'inherit'],
      encoding: 'utf8'
    }
  )
  if (result !== 'checked') throw Error('Missing sandbox_check result')
}

if (process.argv[1] === import.meta.filename) {
  const check = await libSystem()
  const pid = Number(process.argv[3])
  if (process.argv[2] === 'pid') check([pid])
  else if (process.argv[2] === 'app') checkMarked({ pid, marker: process.argv[4] }, check)
  else throw Error('Expected sandbox_check target')
  process.stdout.write('checked')
}
