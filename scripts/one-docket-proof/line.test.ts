import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { capabilityRefusal, METHOD_CAPABILITY } from '../../src/shared/capabilities'
import { ClientRequestSchema } from '../../src/shared/contract'
import { CLIENT, clientName } from './data.mjs'
import {
  WINDOW_CEILING,
  describe as lineOf,
  fold,
  isHeld,
  lockNow,
  note,
  span,
  take,
  totals,
  words
} from './line.mjs'
import { born, CRON_LINE, ensureSweep, keeping, KIT, sweep, threadProcess, withSweep } from './sweep.mjs'
import { refusal, WRITES } from './window.mjs'

const linux = process.platform === 'linux'
const scratch = (label: string) => mkdtempSync(join(tmpdir(), 'proof-' + label + '-'))
const free = (turn: { fd: number; shared: number }) => {
  closeSync(turn.fd)
  closeSync(turn.shared)
}

describe('what a proof key may ask', () => {
  it('holds read alone: the box’s own rule refuses every method that needs more', () => {
    const read: string[] = []
    for (const [method, needs] of Object.entries(METHOD_CAPABILITY)) {
      const answer = capabilityRefusal(['read'], { method: method as never })
      if (needs === 'read') read.push(method)
      expect(answer === null, method).toBe(needs === 'read')
    }
    // What is left is reads, a window's own tickets and push registration: no send,
    // approval, clear, setting or layout save. Three names only sound like writes:
    // unanswered messages are a list, an archive is a zip's table of contents, and a
    // document socket carries a read key's frames under a view token (work/docs/index.ts).
    expect(
      read.filter((m) => /(send|approve|answer|clear|archive|create|delete|remove|revoke|\.set$)/i.test(m))
    ).toEqual(['work.messages.unanswered', 'work.docs.send', 'work.files.archive'])
    expect(read).not.toContain('workspaceLayout.get')
    expect(read).toContain('workspace.list')
  })

  it('names one harmless request for each write path, and the box refuses each by its cap', () => {
    expect(WRITES.map(([method]) => method)).toEqual([
      'session.send',
      'session.approve',
      'session.clearNeed',
      'appearance.set',
      'workspaceLayout.set',
      'remote.keys.list'
    ])
    for (const [method, params, needs] of WRITES) {
      // A real request, so the live probe reaches the capability check and is not turned away as malformed.
      expect(ClientRequestSchema.safeParse({ id: 'p', method, params }).success, method).toBe(true)
      expect(METHOD_CAPABILITY[method as keyof typeof METHOD_CAPABILITY]).toBe(needs)
      const answer = capabilityRefusal(['read'], { method: method as never, params })
      expect(refusal(method, needs, answer)).toEqual({ method, needs })
    }
  })

  it('fails the run when the box takes a write or refuses it in other words', () => {
    expect(() => refusal('session.send', 'operate', 'allowed')).toThrow('did not refuse session.send')
    expect(() => refusal('session.send', 'operate', 'no such thread')).toThrow('did not refuse')
    expect(() => refusal('session.send', 'operate', 'forbidden: session.send needs approve')).toThrow()
    expect(() => refusal('session.send', 'operate', undefined)).toThrow()
  })

  it('opens a window with a pairing for read alone and nothing a caller can widen', () => {
    const source = readFileSync(new URL('./window.mjs', import.meta.url), 'utf8')
    expect(source.match(/remote\.pairings\.create/g)).toHaveLength(1)
    expect(source).toMatch(/audience: 'client',\s+caps: \['read'\],\s+ttlMinutes: 2/)
    expect(source.match(/caps: \[/g)).toHaveLength(1)
    // Neither the launcher nor the runner takes a capability from its caller.
    for (const file of ['proof', 'run.mjs', 'inside.mjs', 'sweep.mjs', 'line.mjs'])
      expect(readFileSync(new URL('./' + file, import.meta.url), 'utf8')).not.toMatch(
        /caps|operate|approve|admin/
      )
  })

  it('never writes a key, a code or an owner marker to a log or a record', () => {
    for (const file of ['run.mjs', 'sweep.mjs', 'line.mjs', 'window.mjs', 'audit.mjs']) {
      const source = readFileSync(new URL('./' + file, import.meta.url), 'utf8')
      const writes = source.split('\n').filter((line) => /console\.\w+\(|\bnote\(|\bsave\(|appendFileSync\(/.test(line))
      expect(writes.length, file).toBeGreaterThan(0)
      for (const line of writes) expect(line, file).not.toMatch(/offer|code\b|token|secret|marker|OD_PROOF_OWNER/)
    }
  })
})

describe('a proof client’s name', () => {
  it('carries its thread and twenty random digits, in a form a hostname takes', () => {
    const plain = clientName(undefined)
    expect(plain).toMatch(/^od-[a-f0-9]{20}$/)
    const named = clientName('hv1B_2Ow-GtdM3')
    expect(named).toMatch(/^od-hv1B-2Ow-GtdM3-[a-f0-9]{20}$/)
    const long = clientName('674cced4-8fbd-42a8-b18c-4b29cfa6b9be')
    expect(long.length).toBeLessThanOrEqual(63)
    for (const name of [plain, named, long, clientName('-IsLjZ16j5ON')]) expect(name).toMatch(CLIENT)
    expect(clientName('a')).not.toBe(clientName('a'))
    // The longest thread still makes a hostname: at most 63 characters.
    expect(clientName('a'.repeat(39))).toHaveLength(63)
    for (const bad of ['', 'a b', 'a/b', '../x', 'a'.repeat(40), 'a\nb'])
      expect(() => clientName(bad)).toThrow('Invalid thread')
    for (const bad of ['od-', 'od-xyz', 'regular', 'od-' + 'a'.repeat(19), 'od-a_b-' + 'a'.repeat(20)])
      expect(CLIENT.test(bad)).toBe(false)
  })
})

describe.runIf(linux)('the line for a window', () => {
  it('reads the ceiling from one place', () => {
    expect(WINDOW_CEILING).toBe(4)
    const kit = readdirSync(import.meta.dirname).filter((f) => /\.mjs$|^proof$|^isolate$/.test(f))
    const named = kit.filter((f) =>
      /WINDOW_CEILING\s*=/.test(readFileSync(join(import.meta.dirname, f), 'utf8'))
    )
    expect(named).toEqual(['line.mjs'])
  })

  it('gives each window a slot up to the ceiling and the next one waits its turn', async () => {
    const base = scratch('line')
    try {
      const a = await take(base, { name: 'window-19643', thread: 'ta' }, { ceiling: 2 })
      const b = await take(base, { name: 'window-19644', thread: 'tb' }, { ceiling: 2 })
      expect([a.slot, b.slot].sort()).toEqual([1, 2])
      expect(a.ahead + b.ahead).toBe(0)
      const said: string[] = []
      let third: Awaited<ReturnType<typeof take>> | undefined
      const waiting = take(
        base,
        { name: 'window-19645', thread: 'tc' },
        { ceiling: 2, say: (text: string) => said.push(text) }
      ).then((turn) => (third = turn))
      await vi.waitFor(() => expect(lineOf(base, 2).waiting).toHaveLength(1), { timeout: 4000 })
      const state = lineOf(base, 2)
      expect(state.open.map((row) => [row.slot, row.name, row.thread])).toEqual(
        [
          [a.slot, 'window-19643', 'ta'],
          [b.slot, 'window-19644', 'tb']
        ].sort()
      )
      expect(state.waiting).toMatchObject([{ name: 'window-19645', thread: 'tc' }])
      expect(said[0]).toContain('2 of 2 windows open')
      expect(said[0]).toContain('No one ahead of you')
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(third).toBeUndefined()
      // The slot frees when its holder's descriptors close, as they do when it dies.
      free(a)
      await waiting
      expect(third!.slot).toBe(a.slot)
      expect(third!.waitedMs).toBeGreaterThanOrEqual(300)
      expect(lineOf(base, 2)).toMatchObject({ waiting: [], open: [{}, {}] })
      free(b)
      free(third!)
      expect(lineOf(base, 2).open).toEqual([])
      expect(readdirSync(join(base, 'line')).filter((f) => f.endsWith('.json'))).toEqual([])
    } finally {
      rmSync(base, { recursive: true })
    }
  })

  it('serves the line in the order of arrival and tells each who is ahead', async () => {
    const base = scratch('order')
    try {
      const holder = await take(base, { name: 'window-19643', thread: 'ta' }, { ceiling: 1 })
      const order: string[] = []
      const said: Record<string, string> = {}
      const join = (name: string, thread: string) =>
        take(base, { name, thread }, { ceiling: 1, say: (text: string) => (said[name] = text) }).then(
          (turn) => {
            order.push(name)
            return turn
          }
        )
      const second = join('window-19644', 'tb')
      await vi.waitFor(() => expect(lineOf(base, 1).waiting).toHaveLength(1), { timeout: 4000 })
      const third = join('window-19645', 'tc')
      await vi.waitFor(() => expect(lineOf(base, 1).waiting).toHaveLength(2), { timeout: 4000 })
      expect(said['window-19645']).toContain('1 ahead of you')
      expect(said['window-19645']).toContain('thread tb (window-19644)')
      expect(said['window-19645']).toContain('thread ta (window-19643)')
      expect(lineOf(base, 1).waiting.map((row) => row.name)).toEqual(['window-19644', 'window-19645'])
      free(holder)
      const b = await second
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(order).toEqual(['window-19644'])
      free(b)
      free(await third)
      expect(order).toEqual(['window-19644', 'window-19645'])
    } finally {
      rmSync(base, { recursive: true })
    }
  })

  it('lets a waiter leave the line, and the one behind it moves up', async () => {
    const base = scratch('leave')
    try {
      const holder = await take(base, { name: 'window-19643' }, { ceiling: 1 })
      const halt = new AbortController()
      const leaving = take(base, { name: 'window-19644' }, { ceiling: 1, signal: halt.signal })
      const outcome = leaving.then(
        () => 'opened',
        (error: Error) => error.message
      )
      await vi.waitFor(() => expect(lineOf(base, 1).waiting).toHaveLength(1), { timeout: 4000 })
      const behind = take(base, { name: 'window-19645' }, { ceiling: 1 })
      await vi.waitFor(() => expect(lineOf(base, 1).waiting).toHaveLength(2), { timeout: 4000 })
      halt.abort()
      expect(await outcome).toBe('Stopped')
      await vi.waitFor(() =>
        expect(lineOf(base, 1).waiting.map((row) => row.name)).toEqual(['window-19645'])
      )
      free(holder)
      free(await behind)
      const gone = new AbortController()
      gone.abort()
      await expect(take(base, { name: 'window-19646' }, { ceiling: 1, signal: gone.signal })).rejects.toThrow(
        'Stopped'
      )
      expect(lineOf(base, 1)).toMatchObject({ open: [], waiting: [] })
    } finally {
      rmSync(base, { recursive: true })
    }
  })

  it('waits while a checkout from before the line holds the one window of its kit', async () => {
    const base = scratch('older')
    try {
      const older = lockNow(join(base, 'window.lock'))
      expect(lineOf(base, 2).older).toBe(true)
      let turn: Awaited<ReturnType<typeof take>> | undefined
      const waiting = take(base, { name: 'window-19643' }, { ceiling: 2 }).then((t) => (turn = t))
      await new Promise((resolve) => setTimeout(resolve, 400))
      expect(turn).toBeUndefined()
      closeSync(older!)
      await waiting
      // Ours share that lock, so an older kit's launcher finds a window running and refuses.
      expect(lockNow(join(base, 'window.lock'))).toBeNull()
      const second = await take(base, { name: 'window-19644' }, { ceiling: 2 })
      free(turn!)
      free(second)
      expect(isHeld(join(base, 'window.lock'))).toBe(false)
    } finally {
      rmSync(base, { recursive: true })
    }
  })

  it('says who holds a window and who waits, and for how long', () => {
    const state = {
      ceiling: 4,
      older: false,
      open: [{ slot: 1, name: 'window-19643', thread: 'ta', at: 1000 }],
      waiting: [
        { name: 'window-19644', thread: 'tb', at: 61000 },
        { name: 'window-19645', thread: null, at: 100000 }
      ]
    }
    expect(words(state, 121000)).toBe(
      [
        '1 of 4 windows open',
        '  open 2m 0s: thread ta (window-19643)',
        '2 waiting',
        '  waiting 1m 0s: thread tb (window-19644)',
        '  waiting 21s: no thread (window-19645)'
      ].join('\n')
    )
    expect(words(state, 121000, 'window-19645')).toContain('1 ahead of you\n  waiting 1m 0s: thread tb')
    expect(words(state, 121000, 'window-19644')).toContain('No one ahead of you')
    expect(words({ ...state, waiting: [] }, 121000)).toContain('No one waiting')
    // A slot taken a moment ago has no record yet.
    const starting = { ...state, open: [{ slot: 2, name: 'unknown', thread: null, at: NaN }], waiting: [] }
    expect(words(starting, 121000)).toBe('1 of 4 windows open\n  a window starting\nNo one waiting')
    expect(span(3723000)).toBe('1h 2m')
    expect(span(NaN)).toBe('unknown')
  })
})

describe('the record of who held a window and who waited', () => {
  it('appends one private line per event and folds them into a row per run', () => {
    const base = scratch('record')
    try {
      vi.useFakeTimers()
      const event = (at: number, fields: object) => {
        vi.setSystemTime(at)
        note(base, fields)
      }
      event(1000, { event: 'join', run: 'window-19643', id: 1000, thread: 'ta' })
      event(1200, { event: 'open', run: 'window-19643', id: 1000, thread: 'ta', slot: 1, ahead: 0 })
      event(2000, { event: 'join', run: 'window-19644', id: 2000, thread: 'tb' })
      event(62000, { event: 'end', run: 'window-19643', id: 1000, thread: 'ta', how: 'stopped' })
      event(62500, { event: 'open', run: 'window-19644', id: 2000, thread: 'tb', slot: 1, ahead: 0 })
      event(70000, { event: 'join', run: 'window-19645', id: 70000 })
      event(75000, { event: 'end', run: 'window-19645', id: 70000, how: 'left the line' })
      event(90000, { event: 'end', run: 'window-19644', id: 2000, thread: 'tb', how: 'runner died' })
      // A later run under the same name is its own row; a second end never rewrites the first.
      event(95000, { event: 'join', run: 'window-19643', id: 95000, thread: 'td' })
      event(96000, { event: 'end', run: 'window-19644', id: 2000, how: 'swept' })
      vi.useRealTimers()
      const text = readFileSync(join(base, 'windows.log'), 'utf8')
      if (linux)
        expect(spawnSync('stat', ['-c', '%a', join(base, 'windows.log')], { encoding: 'utf8' }).stdout.trim()).toBe('600')
      const rows = fold(text + 'not json\n{"event":"open","run":"window-1","id":1,"at":5}\n')
      expect(rows).toMatchObject([
        { run: 'window-19643', thread: 'ta', waitedMs: 200, heldMs: 60800, how: 'stopped' },
        { run: 'window-19644', thread: 'tb', waitedMs: 60500, heldMs: 27500, how: 'runner died' },
        { run: 'window-19645', thread: null, waitedMs: 5000, heldMs: 0, how: 'left the line' },
        { run: 'window-19643', thread: 'td', joined: 95000 }
      ])
      expect(totals(rows)).toMatchObject({
        runs: 4,
        opened: 2,
        waited: 1,
        waitMs: 60700,
        longestWaitMs: 60500,
        heldMs: 88300,
        unended: 1
      })
    } finally {
      vi.useRealTimers()
      rmSync(base, { recursive: true })
    }
  })
})

describe('the cron line that sweeps after a service restart', () => {
  it('runs the project checkout’s kit every two minutes and keeps every other line', () => {
    expect(KIT).toBe('/srv/agents/work/temp-code/scripts/one-docket-proof')
    expect(CRON_LINE).toMatch(/^\*\/2 \* \* \* \* test -f \S+\/sweep\.mjs && \S+\/proof sweep >> \S+\/sweep\.log 2>&1 # one-docket-proof sweep$/)
    const his = 'SHELL=/bin/sh\n7,22,37,52 * * * * poll >> log 2>&1\n'
    expect(withSweep(his)).toBe(his + CRON_LINE + '\n')
    expect(withSweep(his + CRON_LINE + '\n')).toBeNull()
    // An older sweep line is replaced, never doubled; an empty table gets the line alone.
    const old = '*/5 * * * * old/proof sweep # one-docket-proof sweep'
    expect(withSweep(his + old + '\n')).toBe(his + CRON_LINE + '\n')
    expect(withSweep('')).toBe(CRON_LINE + '\n')
  })

  it('writes the table once, and refuses a window when the table cannot be read or written', async () => {
    const calls: unknown[][] = []
    const fake =
      (answers: Record<string, { status: number; stdout?: string; stderr?: string }>) =>
      (cmd: string, args: string[], options: { input?: string }) => {
        calls.push([cmd, ...args, options.input])
        return answers[args[0]]
      }
    const base = scratch('cron')
    try {
      expect(await ensureSweep(fake({ '-l': { status: 0, stdout: CRON_LINE + '\n' } }) as never, base)).toBe(false)
      expect(calls).toEqual([['crontab', '-l', undefined]])
      calls.length = 0
      expect(
        await ensureSweep(fake({ '-l': { status: 1, stderr: 'no crontab for agents' }, '-': { status: 0 } }) as never, base)
      ).toBe(true)
      expect(calls.at(-1)).toEqual(['crontab', '-', CRON_LINE + '\n'])
      await expect(ensureSweep(fake({ '-l': { status: 1, stderr: 'permission denied' } }) as never, base)).rejects.toThrow(
        'No window opens without its sweep'
      )
      await expect(
        ensureSweep(fake({ '-l': { status: 0, stdout: '' }, '-': { status: 1 } }) as never, base)
      ).rejects.toThrow('Cannot write the crontab')
    } finally {
      rmSync(base, { recursive: true })
    }
  })

  it('opens no window before the line is in place', () => {
    const source = readFileSync(new URL('./run.mjs', import.meta.url), 'utf8')
    expect(source.indexOf('await ensureSweep()')).toBeGreaterThan(0)
    expect(source.indexOf('await ensureSweep()')).toBeLessThan(source.indexOf('await take('))
  })
})

describe.runIf(linux)('the sweep of dead runs', () => {
  it('finishes only a window whose runner is gone and whose revocation is not recorded', () => {
    const base = scratch('sweep')
    try {
      for (const name of ['window-19643', 'window-19644', 'window-19645', 'window-19646']) {
        mkdirSync(join(base, name))
        writeFileSync(join(base, name + '.lock'), '')
      }
      mkdirSync(join(base, 'pair-jobs'))
      writeFileSync(join(base, 'window-19645/revoked.json'), '{}')
      const live = lockNow(join(base, 'window-19643.lock'))
      const finished: string[] = []
      const finish = (root: string, name: string) => {
        expect(root).toBe(base)
        // The sweep holds the dead run's lock while it finishes it.
        expect(lockNow(join(base, name + '.lock'))).toBeNull()
        finished.push(name)
        return name !== 'window-19646'
      }
      expect(sweep(base, finish)).toEqual(['window-19644'])
      expect(finished).toEqual(['window-19644', 'window-19646'])
      expect(isHeld(join(base, 'window-19644.lock'))).toBe(false)
      closeSync(live!)
      // A failure to revoke stops the sweep: the caller must not open another window.
      expect(() =>
        sweep(base, () => {
          throw Error('box is down')
        })
      ).toThrow('box is down')
      expect(isHeld(join(base, 'window-19643.lock'))).toBe(false)
    } finally {
      rmSync(base, { recursive: true })
    }
  })

  it('watches the thread’s own process: the ancestor the box’s service started', () => {
    const proc = scratch('proc')
    try {
      const add = (pid: number, parent: number, start: number, name = 'node') => {
        mkdirSync(join(proc, String(pid)))
        writeFileSync(join(proc, String(pid), 'status'), `Name:\t${name}\nPPid:\t${parent}\n`)
        writeFileSync(
          join(proc, String(pid), 'stat'),
          `${pid} (${name}) S ${parent} ` + Array.from({ length: 17 }, (_, i) => i).join(' ') + ` ${start} 0 0\n`
        )
        writeFileSync(join(proc, String(pid), 'environ'), 'OD_KEEP=window-19643\0')
      }
      add(900, 1, 50, 'electron')
      add(1000, 900, 111, 'claude (x) y')
      add(1001, 1000, 222, 'bash')
      add(1002, 1001, 333)
      expect(born(1000, proc)).toBe('111')
      expect(threadProcess(900, 1002, proc)).toEqual({ pid: 1000, born: '111' })
      expect(threadProcess(900, 1000, proc)).toEqual({ pid: 1000, born: '111' })
      // Not started by the service, a broken chain, or no service at all: no thread to watch.
      expect(threadProcess(555, 1002, proc)).toBeNull()
      expect(threadProcess(900, 4242, proc)).toBeNull()
      expect(threadProcess(null, 1002, proc)).toBeNull()
      // The PID given to another process is not the thread.
      rmSync(join(proc, '1000'), { recursive: true })
      expect(born(1000, proc)).toBeNull()
      add(1000, 900, 999)
      expect(born(1000, proc)).not.toBe('111')
      expect(keeping(1000, 'window-19643', proc)).toBe(true)
      expect(keeping(1000, 'window-19644', proc)).toBe(false)
      expect(keeping(77, 'window-19643', proc)).toBe(false)
    } finally {
      rmSync(proc, { recursive: true })
    }
  })
})

// The real launcher, locks and line across processes, with a runner that holds a
// slot and sleeps. No app, key, service or live audit runs here.
describe.runIf(linux)('several windows through the launcher', () => {
  function fixture() {
    const dir = scratch('several')
    const root = join(dir, 'runs')
    const tree = join(dir, 'tree')
    mkdirSync(root)
    mkdirSync(join(tree, 'node_modules/electron/dist'), { recursive: true })
    mkdirSync(join(tree, 'out/main'), { recursive: true })
    writeFileSync(join(tree, 'node_modules/electron/dist/electron'), '', { mode: 0o700 })
    writeFileSync(join(tree, 'out/main/boot.js'), '')
    for (const file of ['proof', 'data.mjs', 'owner.mjs', 'line.mjs']) {
      const source = readFileSync(join(import.meta.dirname, file), 'utf8')
      writeFileSync(
        join(dir, file),
        source
          .replaceAll('/srv/agents/home/.one-docket-proof', root)
          .replace('WINDOW_CEILING = 4', 'WINDOW_CEILING = 2'),
        { mode: 0o700 }
      )
    }
    writeFileSync(
      join(dir, 'run.mjs'),
      `
      import { mkdirSync, writeFileSync } from 'node:fs'
      import { claim } from './owner.mjs'
      import { root, save, clientName } from './data.mjs'
      import { take } from './line.mjs'
      const name = process.env.OD_RUN
      const thread = process.env.OD_THREAD || undefined
      mkdirSync(root + '/' + name)
      save(root + '/' + name + '/run.json', { name, mode: 'window', ownerHash: claim(name), client: clientName(thread), thread })
      console.log('Run', name)
      const turn = await take(root, { name, thread }, { say: console.log })
      console.log('Slot', turn.slot)
      writeFileSync(root + '/' + name + '/slot', String(turn.slot))
      setInterval(() => {}, 1000)
    `
    )
    const proof = join(dir, 'proof')
    const launch = (thread: string, ...port: string[]) => {
      const child = spawn(proof, ['window', tree, ...port], {
        env: { OD_PROOF_OWNER: randomBytes(16).toString('hex'), TEMP_CODE_THREAD: thread },
        stdio: ['ignore', 'pipe', 'pipe']
      })
      const out = { text: '', error: '' }
      child.stdout.on('data', (chunk) => (out.text += chunk))
      child.stderr.on('data', (chunk) => (out.error += chunk))
      return { child, out, exited: new Promise((resolve) => child.once('exit', resolve)) }
    }
    const line = () => spawnSync(proof, ['line'], { encoding: 'utf8', timeout: 5000 }).stdout
    return { dir, root, launch, line }
  }

  it('names each run, holds two at a ceiling of two, and gives a killed one’s slot to the next', async () => {
    const { dir, root, launch, line } = fixture()
    const runs = [launch('thread_a'), launch('thread_b')]
    try {
      await vi.waitFor(() => expect(readdirSync(root).filter((f) => existsSync(join(root, f, 'slot')))).toHaveLength(2), {
        timeout: 30000
      })
      const names = runs.map((run) => /^Run (window-\d+)$/m.exec(run.out.text)![1])
      expect(new Set(names).size).toBe(2)
      for (const name of names) expect(name).toMatch(/^window-1964[34]$/)
      // The key's name would carry the thread, with no underscore.
      expect(JSON.parse(readFileSync(join(root, names[0], 'run.json'), 'utf8'))).toMatchObject({
        thread: 'thread_a',
        client: expect.stringMatching(/^od-thread-a-[a-f0-9]{20}$/)
      })
      // A named port that is taken is refused with the way out; no port gets a name of its own.
      const taken = launch('thread_c', names[0].slice(7))
      await taken.exited
      expect(taken.out.error).toContain(names[0] + ' is running. Leave out the port')
      const third = launch('thread_c')
      runs.push(third)
      await vi.waitFor(() => expect(third.out.text).toContain('2 of 2 windows open'), { timeout: 30000 })
      expect(third.out.text).toMatch(/^Run window-19645$/m)
      expect(third.out.text).toContain('thread thread_a')
      expect(third.out.text).not.toContain('Slot')
      const state = line()
      expect(state).toContain('2 of 2 windows open')
      expect(state).toContain('1 waiting')
      expect(state).toContain('thread thread_c (window-19645)')
      // SIGKILL leaves no handler to run: the kernel frees the slot and the waiter takes it.
      const slot = readFileSync(join(root, names[0], 'slot'), 'utf8')
      runs[0].child.kill('SIGKILL')
      await runs[0].exited
      await vi.waitFor(() => expect(third.out.text).toContain('Slot ' + slot), { timeout: 30000 })
      expect(line()).toContain('No one waiting')
    } finally {
      for (const run of runs) if (run.child.exitCode === null && !run.child.signalCode) run.child.kill('SIGKILL')
      await Promise.all(runs.map((run) => run.exited))
      rmSync(dir, { recursive: true })
    }
  }, 120000)
})
