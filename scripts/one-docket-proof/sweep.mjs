import { spawn, spawnSync } from 'node:child_process'
import { closeSync, existsSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { checkRun, unfinished } from './audit.mjs'
import { read, root, runMode, save, servicePid } from './data.mjs'
import { lockNow, lockWait, note } from './line.mjs'
import { revoke } from './window.mjs'

// Finish a window whose runner is gone: revoke what it made, audit it and
// record its end. The caller holds the run's lock, so no runner lives. It
// needs no owner marker because it only takes access away.
export function finishDead(base, name, how = 'swept') {
  const dir = base + '/' + name
  if (runMode(name) !== 'window' || !existsSync(dir)) return false
  if (realpathSync(dir) !== dir) throw Error('Unexpected run path')
  // A runner killed between making its folder and writing run.json had no
  // client name yet, so no pairing or key: finished with nothing to revoke.
  if (!existsSync(dir + '/run.json')) {
    if (existsSync(dir + '/revoked.json')) return false
    save(dir + '/revoked.json', { revoked: [], remaining: 0, noRun: true })
    scrub(dir)
    note(base, { event: 'end', run: name, id: null, how: 'never ran' })
    return true
  }
  const run = read(dir + '/run.json')
  if (run.mode !== 'window' || (run.name ?? name) !== name) throw Error('Unexpected run record')
  const owed = !existsSync(dir + '/revoked.json')
  revoke(dir, run)
  scrub(dir)
  checkRun(dir, { ...run, name })
  if (owed) note(base, { event: 'end', run: name, id: run.started, thread: run.thread, how })
  return owed
}

// A revoked window's profile: his mail, files and threads as the app cached
// them. Evidence (run, audit, revoked, evidence, pictures, log) stays. Only a
// holder of the free run lock calls it (the keeper, the sweep), so no app of
// the run is alive to write there.
const PROFILE = ['data', 'home', 'aliax']
export function scrub(dir) {
  if (!existsSync(dir + '/revoked.json')) throw Error('Scrub follows revocation')
  for (const folder of PROFILE) rmSync(dir + '/' + folder, { recursive: true, force: true, maxRetries: 3 })
}

// Every window whose runner died before it recorded its revocation. Live runs
// are left alone. One folder that fails is said and passed over, so it never
// keeps the sweep from the folders after it; it stays unfinished, and new
// windows stay refused until it is put right.
export function sweep(base = root, finish = finishDead, say = console.error) {
  const swept = []
  for (const { name, live } of unfinished(base)) {
    if (live) continue
    const fd = lockNow(base + '/' + name + '.lock')
    if (fd === null) continue // Its keeper or its owner's stop is at work.
    try {
      if (finish(base, name)) swept.push(name)
    } catch (error) {
      say(new Date().toISOString() + ' ' + name + ': ' + error.message)
    } finally {
      closeSync(fd)
    }
  }
  // A finished window whose profile is still there: its keeper died before the
  // scrub, or a scrub failed. Remove it once nothing of the run holds its lock.
  for (const item of readdirSync(base, { withFileTypes: true })) {
    const dir = base + '/' + item.name
    if (!/^window-[1-9]\d{3,4}$/.test(item.name) || !item.isDirectory()) continue
    if (!existsSync(dir + '/revoked.json') || !PROFILE.some((f) => existsSync(dir + '/' + f))) continue
    let fd
    try {
      fd = lockNow(dir + '.lock', { create: false })
    } catch (error) {
      if (error.code === 'ENOENT') continue // No lock to prove the run is over: left alone.
      throw error
    }
    if (fd === null) continue
    try {
      scrub(dir)
    } catch (error) {
      say(new Date().toISOString() + ' ' + item.name + ': ' + error.message)
    } finally {
      closeSync(fd)
    }
  }
  return swept
}

// A process's start time, so a reused PID is never taken for the one we watch.
export function born(pid, proc = '/proc') {
  try {
    const stat = readFileSync(proc + '/' + pid + '/stat', 'utf8')
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]
  } catch {
    return null
  }
}

// The kit as master keeps it: a worktree goes away, the project's checkout stays.
export const KIT = '/srv/agents/work/temp-code/scripts/one-docket-proof'
const MARK = '# one-docket-proof sweep'
// A service restart kills every runner and keeper with it. Cron runs outside
// the service, so it sweeps what they left, every two minutes.
export const CRON_LINE =
  `*/2 * * * * test -f ${KIT}/sweep.mjs && ${KIT}/proof sweep >> ${root}/sweep.log 2>&1 ` + MARK

// Adds the sweep's line to this user's crontab once, keeping every other line.
export function withSweep(table) {
  const lines = table.split('\n').filter((line) => line !== '')
  if (lines.includes(CRON_LINE)) return null
  return [...lines.filter((line) => !line.endsWith(MARK)), CRON_LINE].join('\n') + '\n'
}

export async function ensureSweep(run = spawnSync, base = root) {
  const lock = lockWait(base + '/cron.lock')
  if (!(await lock.held)) throw Error('Lost the cron lock')
  // No crontab yet answers 1 with "no crontab for"; anything else is a failure.
  const table = () => {
    const now = run('crontab', ['-l'], { encoding: 'utf8' })
    if (now.status !== 0 && !/no crontab for/.test(now.stderr ?? ''))
      throw Error('Cannot read the crontab. No window opens without its sweep.')
    return now.status === 0 ? now.stdout : ''
  }
  try {
    // cron.lock orders the kit's own writers alone. Read again just before
    // writing, and start over if anyone else changed the table in between.
    for (let tries = 0; tries < 5; tries++) {
      const was = table()
      const next = withSweep(was)
      if (next === null) return false
      if (table() !== was) continue
      const wrote = run('crontab', ['-'], { input: next, encoding: 'utf8' })
      if (wrote.status !== 0) throw Error('Cannot write the crontab. No window opens without its sweep.')
      return true
    }
    throw Error('The crontab kept changing. No window opens without its sweep.')
  } finally {
    closeSync(lock.fd)
  }
}

// The thread's own process: the ancestor of this run that the box's service
// started. Null from a shell the service did not start, or once that shell is gone.
export function threadProcess(service = servicePid(), pid = process.ppid, proc = '/proc') {
  for (let hops = 0; service && pid > 1 && hops < 64; hops++) {
    let parent
    try {
      parent = Number(/^PPid:\s*(\d+)/m.exec(readFileSync(proc + '/' + pid + '/status', 'utf8'))[1])
    } catch {
      return null
    }
    const at = born(pid, proc)
    if (parent === service) return at ? { pid, born: at } : null
    pid = parent
  }
  return null
}

// The keeper sleeps on the run's lock, which the runner and its app hold while
// they live, and finishes the run the moment they are gone. It runs in its own
// session and carries the window's slot, so the slot frees once the key is revoked.
export function keep(name, slot, log) {
  const close =
    'for f in /proc/$$/fd/*; do n=${f##*/}; if ((n > 3)); then eval "exec $n>&-"; fi; done; '
  const child = spawn(
    '/bin/bash',
    [
      '-c',
      close + 'exec "$0" --disable-warning=ExperimentalWarning "$1" keep "$2"',
      process.execPath,
      import.meta.filename,
      name
    ],
    {
      detached: true,
      stdio: ['ignore', log, log, slot],
      env: { PATH: process.env.PATH, OD_KEEP: name }
    }
  )
  child.unref()
  return child.pid
}

export function keeping(pid, name, proc = '/proc') {
  try {
    return readFileSync(proc + '/' + pid + '/environ', 'utf8')
      .split('\0')
      .includes('OD_KEEP=' + name)
  } catch {
    return false
  }
}

if (process.argv[1] === import.meta.filename) {
  const [action, name] = process.argv.slice(2)
  if (action === 'keep') {
    runMode(name)
    const lock = lockWait(root + '/' + name + '.lock')
    if (!(await lock.held)) throw Error('Lost the run lock')
    // The box may be restarting. Try for ten minutes before leaving the key to the next sweep.
    for (let tries = 0; ; tries++) {
      try {
        finishDead(root, name, 'runner died')
        break
      } catch (error) {
        console.error(new Date().toISOString(), name, error.message)
        if (tries >= 60) throw error
        await new Promise((resolve) => setTimeout(resolve, 10000))
      }
    }
  } else if (action === 'sweep') {
    // Cron runs this every two minutes: it says something only when it finishes a run.
    const swept = sweep()
    if (swept.length || process.stdout.isTTY)
      console.log(JSON.stringify({ at: new Date().toISOString(), swept, unfinished: unfinished(root) }))
  } else throw Error('Use ./proof')
}
