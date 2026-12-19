import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  appendFileSync,
  closeSync,
  constants,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { once } from 'node:events'
import { read, save } from './data.mjs'

// The one place the count lives: how many read-only windows the box runs at once.
// Each holds a slot lock under slots/. A checkout with a smaller number uses fewer.
export const WINDOW_CEILING = 4

const quiet = ['ignore', 'ignore', 'ignore']
const flags = (create) =>
  constants.O_RDWR | constants.O_NOFOLLOW | (create ? constants.O_CREAT : 0)

// Node has no flock. A flock child locks the open file description it shares
// with us, so the lock is ours once the child exits and lasts until every copy
// of the descriptor closes: the kernel frees it when its holders die.
export function lockNow(path, { shared = false, create = true } = {}) {
  const fd = openSync(path, flags(create), 0o600)
  const { status } = spawnSync('flock', ['-n', shared ? '-s' : '-x', '3'], {
    stdio: [...quiet, fd]
  })
  if (status === 0) return fd
  closeSync(fd)
  return null
}

// Sleeps in the kernel until the lock is free. Nothing here polls.
export function lockWait(path, { shared = false, create = true } = {}) {
  const fd = openSync(path, flags(create), 0o600)
  // The waiter dies with us, so a dead run leaves no one asleep on a lock.
  const child = spawn('setpriv', ['--pdeathsig', 'KILL', 'flock', shared ? '-s' : '-x', '3'], {
    stdio: [...quiet, fd]
  })
  const done = once(child, 'exit').then(([code]) => code === 0)
  let open = true
  const close = () => {
    if (open) closeSync(fd)
    open = false
  }
  return {
    fd,
    held: done.then((held) => {
      if (!held) close()
      return held
    }),
    // A child killed just after it took the lock leaves it on our descriptor: closing frees it.
    cancel: async () => {
      child.kill('SIGKILL')
      await done
      close()
    }
  }
}

// True while another process holds the file's lock alone. Never creates the file.
export function isHeld(path) {
  let fd
  try {
    fd = lockNow(path, { shared: true, create: false })
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
  if (fd === null) return true
  closeSync(fd)
  return false
}

const slotPath = (base, n) => base + '/slots/slot-' + n
const TICKET = /^\d{10}-window-[1-9]\d{3,4}\.json$/

function tickets(base) {
  return readdirSync(base + '/line')
    .filter((file) => TICKET.test(file))
    .sort()
}

function info(path) {
  try {
    const { name, thread, at } = read(path)
    return { name: String(name), thread: thread ? String(thread) : null, at: Number(at) }
  } catch {
    return null
  }
}

function folders(base) {
  mkdirSync(base + '/slots', { recursive: true, mode: 0o700 })
  mkdirSync(base + '/line', { recursive: true, mode: 0o700 })
}

// Who holds a window and who waits, in order. A slot or a ticket counts only
// while its lock is held, so a dead run drops out with no one clearing it.
export function describe(base, ceiling = WINDOW_CEILING) {
  folders(base)
  const open = []
  for (let n = 1; n <= ceiling; n++) {
    if (!isHeld(slotPath(base, n) + '.lock')) continue
    const row = info(slotPath(base, n) + '.json')
    open.push({ slot: n, ...(row ?? { name: 'unknown', thread: null, at: NaN }) })
  }
  const waiting = []
  for (const file of tickets(base)) {
    if (!isHeld(base + '/line/' + file)) continue
    const row = info(base + '/line/' + file)
    if (row) waiting.push(row)
  }
  // A checkout from before the line holds window.lock alone for its one window. Ours share it.
  return { ceiling, open, waiting, older: isHeld(base + '/window.lock') }
}

export function span(ms) {
  if (!Number.isFinite(ms) || ms < 0) return 'unknown'
  const s = Math.round(ms / 1000)
  if (s < 60) return s + 's'
  const m = Math.floor(s / 60)
  return m < 60 ? m + 'm ' + (s % 60) + 's' : Math.floor(m / 60) + 'h ' + (m % 60) + 'm'
}

// A time he reads: 12-hour, in his own zone.
export const clock = (at) =>
  new Date(at).toLocaleString('en-US', {
    timeZone: 'America/Chicago',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit'
  })

const who = (row) => (row.thread ? 'thread ' + row.thread : 'no thread') + ' (' + row.name + ')'

// `me` names the asking run: it sees only those who joined before it.
export function words(state, now = Date.now(), me) {
  const lines = [state.open.length + ' of ' + state.ceiling + ' windows open']
  for (const row of state.open)
    lines.push(Number.isFinite(row.at) ? '  open ' + span(now - row.at) + ': ' + who(row) : '  a window starting')
  if (state.older) lines.push('  a checkout from before the line holds the one window of its kit')
  const mine = state.waiting.findIndex((row) => row.name === me)
  const ahead = mine < 0 ? state.waiting : state.waiting.slice(0, mine)
  if (!ahead.length) lines.push(me ? 'No one ahead of you' : 'No one waiting')
  else {
    lines.push(ahead.length + (me ? ' ahead of you' : ' waiting'))
    for (const row of ahead) lines.push('  waiting ' + span(now - row.at) + ': ' + who(row))
  }
  return lines.join('\n')
}

// One line per event, appended. It holds run names, thread ids and times: no key, code or name of his.
export function note(base, event) {
  appendFileSync(base + '/windows.log', JSON.stringify({ at: Date.now(), ...event }) + '\n', {
    mode: 0o600,
    flag: constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW
  })
}

// One row per run from the log: when it joined the line, opened and ended, and how.
export function fold(text) {
  const runs = new Map()
  for (const line of text.split('\n')) {
    let event
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    if (!event?.run || !Number.isFinite(event.at)) continue
    const key = event.run + '/' + event.id
    if (event.event === 'join')
      runs.set(key, { run: event.run, thread: event.thread ?? null, joined: event.at })
    const row = runs.get(key)
    if (!row) continue
    if (event.event === 'open' && row.opened === undefined) {
      row.opened = event.at
      row.slot = event.slot
      row.ahead = event.ahead
    }
    if (event.event === 'end' && row.ended === undefined) {
      row.ended = event.at
      row.how = event.how
    }
  }
  return [...runs.values()].map((row) => ({
    ...row,
    waitedMs: (row.opened ?? row.ended ?? NaN) - row.joined,
    heldMs: row.opened === undefined ? 0 : (row.ended ?? NaN) - row.opened
  }))
}

export function totals(rows) {
  const waits = rows
    .filter((row) => row.opened !== undefined)
    .map((row) => row.waitedMs)
    .sort((a, b) => a - b)
  const held = rows.map((row) => row.heldMs).filter(Number.isFinite)
  return {
    runs: rows.length,
    opened: waits.length,
    waited: waits.filter((ms) => ms >= 1000).length,
    waitMs: waits.reduce((sum, ms) => sum + ms, 0),
    medianWaitMs: waits.length ? waits[Math.floor(waits.length / 2)] : 0,
    longestWaitMs: waits.at(-1) ?? 0,
    heldMs: held.reduce((sum, ms) => sum + ms, 0),
    unended: rows.filter((row) => row.ended === undefined).length
  }
}

// What a window needs to start without pressing the box: its app took about
// 1 GB on the live box, and the service shares the slice that memory.high throttles.
export const MEMORY_ROOM = 4 * 1024 ** 3

// The least room under memory.high of this process's cgroup and every one above
// it, in bytes. Null when no level sets a limit or the files cannot be read.
export function memoryRoom(fs = '/sys/fs/cgroup', self = '/proc/self/cgroup') {
  let path
  try {
    path = /^0::(\/.*)$/m.exec(readFileSync(self, 'utf8'))?.[1]
  } catch {
    return null
  }
  if (!path) return null
  let least = null
  for (let at = path; ; at = at.slice(0, at.lastIndexOf('/')) || '/') {
    try {
      const high = readFileSync(fs + at + '/memory.high', 'utf8').trim()
      const current = Number(readFileSync(fs + at + '/memory.current', 'utf8').trim())
      if (high !== 'max' && Number.isFinite(current)) {
        const room = Number(high) - current
        if (Number.isFinite(room) && (least === null || room < least)) least = room
      }
    } catch {}
    if (at === '/') return least
  }
}

const gb = (bytes) => (bytes / 1024 ** 3).toFixed(1) + ' GB'

// Resolves with the first lock taken, or null when every try ended without one.
async function first(tries) {
  return new Promise((resolve) => {
    let left = tries.length
    for (const t of tries)
      t.lock.held.then((held) => {
        if (held) resolve(t)
        else if (--left === 0) resolve(null)
      })
  })
}

// Join the line and return once a slot is ours. The caller keeps `fd` and
// `shared` open for as long as the window lives. Aborting ends the wait.
export async function take(
  base,
  me,
  { ceiling = WINDOW_CEILING, signal, say = () => {}, room = memoryRoom, pause = 15000 } = {}
) {
  folders(base)
  let waiter
  const abort = () => void waiter?.cancel()
  signal?.addEventListener('abort', abort)
  const wait = async (path, options) => {
    if (signal?.aborted) throw Error('Stopped')
    const lock = lockWait(path, options)
    waiter = lock
    const held = await lock.held
    waiter = undefined
    if (signal?.aborted) {
      await lock.cancel()
      throw Error('Stopped')
    }
    if (!held) throw Error('Lost the lock on ' + path)
    return lock.fd
  }
  const kept = []
  let mine, ticket
  try {
    // Tickets are numbered and locked under line.lock, so the order is the order of arrival.
    const gate = await wait(base + '/line.lock')
    let ahead
    try {
      for (const file of tickets(base)) {
        const fd = lockNow(base + '/line/' + file, { create: false })
        if (fd === null) continue
        unlinkSync(base + '/line/' + file) // Its waiter died or has its slot.
        closeSync(fd)
      }
      let seq = 1
      try {
        seq = Number(readFileSync(base + '/line/seq', 'utf8')) + 1
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
      if (!Number.isSafeInteger(seq) || seq < 1 || seq > 9999999999)
        throw Error('Invalid line number')
      writeFileSync(base + '/line/seq', String(seq), { mode: 0o600 })
      ahead = tickets(base)
      // Lock the ticket before it has its name, so no one sees it unheld.
      const draft = base + '/line/.' + randomBytes(8).toString('hex')
      ticket = lockNow(draft)
      writeFileSync(ticket, JSON.stringify({ ...me, at: Date.now() }))
      mine = base + '/line/' + String(seq).padStart(10, '0') + '-' + me.name + '.json'
      renameSync(draft, mine)
    } finally {
      closeSync(gate)
    }
    const joined = Date.now()
    say(words(describe(base, ceiling), joined, me.name))
    // Each one ahead holds its ticket until it has a slot or dies.
    for (const file of ahead) {
      try {
        closeSync(await wait(base + '/line/' + file, { shared: true, create: false }))
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    }
    // An older kit's single window and ours never run together.
    kept.push(await wait(base + '/window.lock', { shared: true }))
    // First of the line. While the box is short of memory, wait here, still
    // first, and say why; then sleep on every slot at once and keep the first
    // to come free. With a slot, look again: memory may have gone meanwhile.
    let won
    for (let said = false; ; ) {
      const free = room()
      if (free !== null && free < MEMORY_ROOM) {
        if (!said)
          say(
            'Waiting for memory: ' + gb(free) + ' left under the slice’s limit, a window needs ' +
              gb(MEMORY_ROOM)
          )
        said = true
        await new Promise((resolve) => {
          const done = () => {
            clearTimeout(timer)
            signal?.removeEventListener('abort', done)
            resolve()
          }
          const timer = setTimeout(done, pause)
          signal?.addEventListener('abort', done)
        })
        if (signal?.aborted) throw Error('Stopped')
        continue
      }
      if (signal?.aborted) throw Error('Stopped')
      const tries = []
      for (let n = 1; n <= ceiling; n++)
        tries.push({ n, lock: lockWait(slotPath(base, n) + '.lock') })
      waiter = { cancel: () => Promise.all(tries.map((t) => t.lock.cancel())) }
      won = await first(tries)
      waiter = undefined
      for (const t of tries) if (t !== won) await t.lock.cancel()
      if (!won) throw Error('Stopped')
      const after = room()
      if (after === null || after >= MEMORY_ROOM) break
      closeSync(won.lock.fd)
      won = undefined
    }
    kept.push(won.lock.fd)
    if (signal?.aborted) throw Error('Stopped')
    save(slotPath(base, won.n) + '.json', { ...me, at: Date.now() })
    return {
      fd: won.lock.fd,
      shared: kept[0],
      slot: won.n,
      joined,
      waitedMs: Date.now() - joined,
      ahead: ahead.length
    }
  } catch (error) {
    for (const fd of kept) closeSync(fd)
    throw error
  } finally {
    signal?.removeEventListener('abort', abort)
    if (mine)
      try {
        unlinkSync(mine)
      } catch {}
    if (ticket !== undefined) closeSync(ticket)
  }
}

if (process.argv[1] === import.meta.filename) {
  const { root } = await import('./data.mjs')
  const [action, form] = process.argv.slice(2)
  if (action === 'line') console.log(words(describe(root)))
  else if (action === 'record') {
    let text = ''
    try {
      text = readFileSync(root + '/windows.log', 'utf8')
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    const rows = fold(text)
    if (form === 'json') console.log(JSON.stringify({ totals: totals(rows), rows }, null, 2))
    else {
      const sum = totals(rows)
      for (const row of rows.slice(-40))
        console.log(
          [
            clock(row.joined),
            row.run,
            row.thread ?? '-',
            'waited ' + span(row.waitedMs),
            row.opened === undefined ? 'never opened' : 'held ' + span(row.heldMs),
            row.how ?? 'open or unrecorded'
          ].join('  ')
        )
      console.log(
        sum.runs + ' runs, ' + sum.opened + ' opened, ' + sum.waited + ' waited in line. Wait: ' +
          span(sum.waitMs) + ' in all, ' + span(sum.medianWaitMs) + ' median, ' +
          span(sum.longestWaitMs) + ' longest. Held: ' + span(sum.heldMs) + ' in all.'
      )
    }
  } else throw Error('Use ./proof')
}
