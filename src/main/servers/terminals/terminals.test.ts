import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServerActor, ServerTerminal, StreamOpenAnswer } from '@shared/contract-servers'
import type { ServerStream } from '@shared/servers/service'
import { newOutput, TERMINAL_BEHIND_BYTES, type StreamFrame } from '@shared/servers/wire'
import { engineRig, type EngineRig } from '../../../../scripts/lib/serversEngineRig'
import { delayProxy, hasSshd, startTestSshd, type DelayProxy, type TestSshd } from '../../../../scripts/lib/testSshd'
import { endTmux, folderSaid, startCommand } from './shell'
import { DRIVER_GRACE_MS, TERMINALS_THREAD_MAX } from './terminals'

const agent: ServerActor = { who: 'agent', sessionId: 'thread_1' }
const enc = new TextEncoder()
const dec = new TextDecoder()

/** A window on a stream: what it was sent, and its text as the bytes stand. */
class Window {
  frames: StreamFrame[] = []
  text = ''
  have = 0
  mine: boolean | null = null
  end: Extract<StreamFrame, { type: 'end' }>['end'] | null = null
  gaps = 0
  /** says at once that it drew what came */
  draws = true
  constructor(readonly stream: string, readonly s: ServerStream) {
    s.onFrame((f) => {
      this.frames.push(f)
      if (f.type === 'screen') {
        this.text = f.codes
        this.have = f.seq
      } else if (f.type === 'output') {
        const n = newOutput(this.have, f)
        if (n === 'gap') this.gaps++
        else if (n) {
          this.text = (this.text + dec.decode(n.bytes)).slice(-200_000)
          this.have = n.have
        }
      } else if (f.type === 'driver') this.mine = f.mine
      else if (f.type === 'end') this.end = f.end
      if (this.draws && (f.type === 'screen' || f.type === 'output')) this.ack()
    })
  }
  ack(): void {
    this.s.send({ type: 'ack', upTo: this.have })
  }
  type(text: string): void {
    this.s.send({ type: 'input', bytes: enc.encode(text) })
  }
}
const until = async (ok: () => boolean, what = 'it'): Promise<void> => {
  for (let i = 0; !ok(); i++) {
    if (i > 1000) throw new Error(`${what} never came`)
    await new Promise((r) => setTimeout(r, 10))
  }
}

describe.skipIf(!hasSshd)('terminals on a real server', () => {
  let sshd: TestSshd
  let line: DelayProxy
  let rig: EngineRig
  let web: string
  beforeEach(async () => {
    sshd = await startTestSshd()
    line = await delayProxy(sshd.port, 0)
    rig = engineRig()
    web = (await rig.add('web', { port: line.port, user: sshd.user, userKey: sshd.userKey }, { startIn: sshd.dir })).id
    await rig.call('servers.access.set', { of: { at: 'server', id: web }, access: 'free' })
  })
  afterEach(async () => {
    vi.useRealTimers()
    await rig.stop()
    await line.stop()
    await sshd.stop()
  })
  const open = (by?: ServerActor): Promise<ServerTerminal> => rig.call('servers.terminal.open', { serverId: web, cols: 80, rows: 24 }, by)
  const look = async (id: string, drive = false): Promise<Window & { answer: StreamOpenAnswer }> => {
    const answer = await rig.call('servers.terminal.attach', { terminalId: id, drive })
    return Object.assign(new Window(answer.stream, rig.engine.join(answer.stream, answer.ticket)!), { answer })
  }
  const row = (id: string): ServerTerminal => rig.state().terminals.find((t) => t.id === id)!

  it('opens where the server starts, runs what the driver types, and shows a window that comes back the same screen with no byte lost or twice', async () => {
    const t = await open()
    const a = await look(t.id, true)
    expect(a.answer.drive).toBe(true)
    a.type('pwd; echo "é$((20+3))"\r')
    await until(() => a.text.includes('é23'))
    expect(a.text).toContain(sshd.dir)
    a.s.close()
    // it goes on with nobody looking
    await rig.call('servers.terminal.type', { terminalId: t.id, text: 'for i in $(seq 1 40); do echo line-$i; done; echo all-$((1+1))\r' })
    const text = (): Promise<{ text: string }> => rig.call('servers.terminal.text', { terminalId: t.id, lines: 200 })
    for (let i = 0; !(await text()).text.includes('all-2'); i++) {
      if (i > 500) throw new Error('no output')
      await new Promise((r) => setTimeout(r, 10))
    }
    const b = await look(t.id, true)
    expect(b.answer.drive).toBe(true)
    expect(b.text).toContain('é23')
    expect([...b.text.matchAll(/line-(\d+)\s/g)].map((m) => Number(m[1])).filter((n, i, all) => all.indexOf(n) === i)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1))
    expect(b.gaps).toBe(0)
  })

  it('tells the windows where a shell stands a few times a second, however often its server says a new place', async () => {
    const t = await open()
    const at = (): number => rig.said.filter((p) => p.push === 'servers' && p.change.terminals).length
    const before = at()
    await rig.call('servers.terminal.type', { terminalId: t.id, text: 'for i in $(seq 1 3000); do printf "\\033]7;file:///tmp/d$i\\007"; done\r' })
    await until(() => row(t.id).folder === '/tmp/d3000', 'the last place')
    expect(at() - before).toBeLessThan(60)
  })

  it('leaves one thread so many terminals and no more, and him as many as before', async () => {
    const mine = await Promise.all(Array.from({ length: TERMINALS_THREAD_MAX }, () => open(agent)))
    await expect(open(agent)).rejects.toThrow(/of this thread are open/)
    expect((await open()).state).toBe('open')
    await rig.call('servers.terminal.close', { terminalId: mine[0].id }, agent)
    expect((await open(agent)).state).toBe('open')
  }, 60_000)

  it('gives the keyboard to his next window when the first never came', async () => {
    const t = await open()
    const first = await rig.call('servers.terminal.attach', { terminalId: t.id, drive: true })
    const w = await look(t.id, true)
    expect([first.drive, w.answer.drive, w.mine]).toEqual([true, true, true])
    // the first comes late: it watches
    const late = new Window(first.stream, rig.engine.join(first.stream, first.ticket)!)
    expect([late.mine, (await look(t.id, true)).mine]).toEqual([false, false])
    w.type('echo mine-$((1+1))\r')
    await until(() => late.text.includes('mine-2'))
  })

  it('takes keys and sizes from the one who drives alone; Take over is at once, Hand back is the agent’s again', async () => {
    const t = await open(agent)
    expect(row(t.id).driver).toEqual({ who: 'agent', sessionId: 'thread_1' })
    const w = await look(t.id, true)
    expect(w.answer.drive).toBe(false)
    expect(w.mine).toBe(false)
    w.type('echo from-$((1+1))-watcher\r')
    w.s.send({ type: 'resize', cols: 33, rows: 9 })
    await rig.call('servers.terminal.type', { terminalId: t.id, text: 'echo agent-$((1+1)) $(stty size)\r' }, agent)
    await until(() => /agent-2 24 80/.test(w.text))
    expect(w.text).not.toContain('from-')
    // his press
    await rig.call('servers.terminal.drive', { terminalId: t.id, stream: w.stream, take: true })
    expect(w.mine).toBe(true)
    await expect(rig.call('servers.terminal.type', { terminalId: t.id, text: 'x' }, agent)).rejects.toMatchObject({ code: 'someone-drives' })
    await expect(rig.call('servers.terminal.drive', { terminalId: t.id, stream: w.stream, take: false }, agent)).rejects.toMatchObject({ code: 'his-press' })
    const watcher = await look(t.id, true)
    expect(watcher.mine).toBe(false)
    w.s.send({ type: 'resize', cols: 60, rows: 20 })
    w.type('echo his-$((1+1)) $(stty size)\r')
    await until(() => /his-2 20 60/.test(w.text))
    expect(watcher.frames).toContainEqual({ type: 'size', cols: 60, rows: 20 })
    expect(row(t.id)).toMatchObject({ cols: 60, rows: 20, viewers: 2 })
    // another window's Hand back is not the driver's
    expect((await rig.call('servers.terminal.drive', { terminalId: t.id, stream: watcher.stream, take: false })).driver).toMatchObject({ stream: w.stream })
    expect((await rig.call('servers.terminal.drive', { terminalId: t.id, stream: w.stream, take: false })).driver).toEqual({ who: 'agent', sessionId: 'thread_1' })
    expect(w.mine).toBe(false)
    await rig.call('servers.terminal.type', { terminalId: t.id, text: 'echo again-$((1+1))\r' }, agent)
    await until(() => w.text.includes('again-2'))
  })

  it('keeps the keyboard from the agent while a window that dropped comes back, and gives it to that window', async () => {
    const t = await open(agent)
    const w = await look(t.id)
    await rig.call('servers.terminal.drive', { terminalId: t.id, stream: w.stream, take: true })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    w.s.close()
    await expect(rig.call('servers.terminal.type', { terminalId: t.id, text: 'x' }, agent)).rejects.toMatchObject({ code: 'someone-drives' })
    const back = await look(t.id, true)
    expect(back.mine).toBe(true)
    back.s.close()
    vi.advanceTimersByTime(DRIVER_GRACE_MS + 1)
    expect(row(t.id).driver).toBeNull()
    // one that took a ticket and never came holds nothing either
    await rig.call('servers.terminal.attach', { terminalId: t.id, drive: true })
    expect(row(t.id).driver).toMatchObject({ who: 'owner' })
    vi.advanceTimersByTime(32_000)
    expect(row(t.id).driver).toBeNull()
  })

  it('leaves a window that draws nothing behind, lets the rest go on, and shows it the screen when it asks', async () => {
    const t = await open()
    const fast = await look(t.id, true)
    const hidden = await look(t.id)
    hidden.draws = false
    fast.type('seq 1 400000; echo done-$((1+1))\r')
    await until(() => fast.text.includes('done-2'), 'the flood')
    expect(fast.gaps).toBe(0)
    const sent = hidden.frames.reduce((n, f) => n + (f.type === 'output' ? f.bytes.length : 0), 0)
    expect(sent).toBeLessThanOrEqual(TERMINAL_BEHIND_BYTES)
    expect(hidden.text).not.toContain('done-2')
    hidden.s.send({ type: 'redraw' })
    await until(() => hidden.text.includes('done-2'))
    expect(hidden.text).toContain('399999')
    expect(hidden.gaps).toBe(0)
  })

  it('says how a shell ended, keeps its last screen to be read, and takes no more', async () => {
    const t = await open()
    const w = await look(t.id, true)
    w.type('echo bye-$((1+1)); exit 3\r')
    await until(() => w.end !== null)
    expect(w.end).toEqual({ code: 3, error: null, words: null })
    expect(row(t.id)).toMatchObject({ state: 'ended', driver: null, ended: { code: 3 } })
    expect((await rig.call('servers.terminal.text', { terminalId: t.id })).text).toContain('bye-2')
    await expect(rig.call('servers.terminal.attach', { terminalId: t.id })).rejects.toMatchObject({ code: 'ended' })
    await rig.call('servers.terminal.close', { terminalId: t.id })
    expect(rig.state().terminals).toEqual([])
  })

  it('ends with its connection, and says so', async () => {
    const t = await open()
    const w = await look(t.id)
    line.cut()
    await until(() => w.end !== null)
    expect(w.end).toMatchObject({ code: null, error: 'dropped' })
    expect(w.end?.words).toMatch(/dropped/)
    expect(row(t.id).ended?.why).toBe(w.end?.words)
  })
})

describe.skipIf(!hasSshd)('the terminals of before a restart', () => {
  it('are ended, and still in the list', async () => {
    const sshd = await startTestSshd()
    const rig = engineRig()
    try {
      const web = await rig.add('web', sshd)
      const t = await rig.call('servers.terminal.open', { serverId: web.id, cols: 80, rows: 24 })
      await rig.restart()
      expect(rig.state().terminals).toMatchObject([{ id: t.id, state: 'ended', viewers: 0, ended: { why: 'Servers restarted.' } }])
      await rig.call('servers.remove', { id: web.id })
      expect(rig.state().terminals).toEqual([])
    } finally {
      await rig.stop()
      await sshd.stop()
    }
  })

  it('go on when they are inside tmux: joined again when looked at, while the server is away too', async () => {
    // a stand-in tmux: a session is a file, joining it says so
    const sshd = await startTestSshd()
    const line = await delayProxy(sshd.port, 0)
    const bin = mkdtempSync(join(tmpdir(), 'docket-tmux-'))
    const tmux = join(bin, 'tmux')
    writeFileSync(tmux, `#!/bin/sh\ncase " $* " in *" new-session "*) touch ${bin}/on; echo made; cat;; *" capture-pane "*) echo above;; *" attach-session "*) [ -e ${bin}/on ] || exit 1; echo joined; cat;; *" kill-session "*) rm ${bin}/on;; esac\n`)
    chmodSync(tmux, 0o755)
    const rig = engineRig()
    try {
      const web = await rig.add('web', { port: line.port, user: sshd.user, userKey: sshd.userKey })
      // the commands name `tmux`: this one stands where a login shell looks first
      const real = rig.engine as unknown as { svc: { connect(id: string): Promise<unknown>; reconnect(id: string, s: AbortSignal): Promise<unknown>; state(): unknown } }
      const through = (conn: unknown): unknown => {
        const c = conn as { exec(o: { command?: string }): unknown; onClose: unknown }
        // what the server has is read through it too, not kept from the plain one
        return { ...c, about: null, onClose: (fn: never) => (c.onClose as (f: never) => unknown).call(c, fn), exec: (o: { command?: string }) => c.exec({ ...o, command: o.command?.replaceAll('tmux ', `${tmux} `) }) }
      }
      const { connect, reconnect } = real.svc
      real.svc.connect = async (id) => through(await connect.call(real.svc, id))
      real.svc.reconnect = async (id, s) => through(await reconnect.call(real.svc, id, s))
      // its first connection: whether it has tmux is asked before the shell opens
      expect(web.facts).toBeNull()
      const t = await rig.call('servers.terminal.open', { serverId: web.id, cols: 80, rows: 24, tmux: true })
      expect(t.tmux).toBe(true)
      const a = await rig.call('servers.terminal.attach', { terminalId: t.id, drive: true })
      const w = new Window(a.stream, rig.engine.join(a.stream, a.ticket)!)
      await until(() => w.text.includes('made'))
      line.cut()
      await new Promise((r) => setTimeout(r, 300))
      expect(rig.state().terminals[0].state).toBe('open')
      expect(w.end).toBeNull()
      // typed into the gap: it waits for the session, and Ctrl+C does not end what joins it
      w.type('\x03typed in the gap\n')
      line.heal()
      await until(() => w.text.includes('joined') && w.text.includes('typed in the gap'), 'its session, and what was typed')
      // the lines tmux kept above come first, on a screen that starts afresh
      expect(w.text).toMatch(/\x1bcabove[^]*joined/)
      // and nothing shows it but the session
      expect(w.text.match(/(joined|typed in the gap)/g)).toEqual(['joined', 'typed in the gap'])
      await rig.call('servers.terminal.close', { terminalId: t.id })
      await until(() => !existsSync(join(bin, 'on')), 'the end of its session')
    } finally {
      await rig.stop()
      await line.stop()
      await sshd.stop()
      rmSync(bin, { recursive: true, force: true })
    }
  })
})

describe.skipIf(process.platform === 'win32')('the command a terminal starts with', () => {
  it('is none for a plain login shell, and names a folder and a session as they are, whatever is in them', () => {
    expect(startCommand({ startIn: null, facts: null }, { id: 't', rows: 24, tmux: false })).toBeUndefined()
    expect(startCommand({ startIn: 'C:/web', facts: { os: 'Windows', tar: true, tmux: false, readAt: 1 } }, { id: 't', rows: 24, tmux: false })).toBeUndefined()
    const dir = mkdtempSync(join(tmpdir(), 'docket-start-'))
    try {
      // stand-ins that say what they were given
      for (const [name, body] of [['tmux', 'pwd >> "$OUT"; for a in "$@"; do echo "[$a]" >> "$OUT"; done'], ['shell', 'pwd >> "$OUT"; echo "[$1]" >> "$OUT"']]) {
        writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`)
        chmodSync(join(dir, name), 0o755)
      }
      const odd = `it's $(touch ran) "a"`
      execFileSync('mkdir', ['-p', join(dir, odd)])
      const run = (command: string): string => {
        rmSync(join(dir, 'out'), { force: true })
        execFileSync('sh', ['-c', command], { cwd: '/', env: { PATH: `${dir}:${process.env.PATH}`, HOME: dir, SHELL: join(dir, 'shell'), OUT: join(dir, 'out') } })
        return readFileSync(join(dir, 'out'), 'utf8')
      }
      expect(run(startCommand({ startIn: `~/${odd}`, facts: null }, { id: 't', rows: 24, tmux: false })!)).toBe(`${join(dir, odd)}\n[-l]\n`)
      expect(run(startCommand({ startIn: '/', facts: null }, { id: 't', rows: 24, tmux: false }, false, join(dir, odd))!)).toBe(`${join(dir, odd)}\n[-l]\n`)
      expect(run(startCommand({ startIn: join(dir, odd), facts: null }, { id: 'terminal_1', rows: 2, tmux: true })!)).toMatch(/^[^]*\n\[-u\]\n\[-L\]\n\[docket\]\n\[-f\]\n\[\/dev\/null\]\n\[start-server\]\n[^]*\[prefix\]\n\[None\]\n\[;\]\n[^]*\[;\]\n\[new-session\]\n\[-s\]\n\[docket-terminal_1\]\n$/)
      const again = run(startCommand({ startIn: null, facts: null }, { id: 'terminal_1', rows: 2, tmux: true }, true)!)
      expect(again).toContain('[capture-pane]\n[-p]\n[-e]\n[-S]\n[-]\n[-E]\n[-1]\n[-t]\n[=docket-terminal_1:]')
      expect(again).toContain('[attach-session]\n[-d]\n[-t]\n[=docket-terminal_1]')
      expect(run(endTmux("a';x"))).toContain("[=docket-a--x]")
      expect(() => readFileSync(join(dir, odd, 'ran'))).toThrow()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('where a shell says it stands', () => {
  it('is read from its title and from OSC 7, and from nothing else', () => {
    expect(folderSaid('title', 'root@web-1: ~/shop')).toBe('~/shop')
    expect(folderSaid('title', 'root@web-1:/srv/it is here')).toBe('/srv/it is here')
    expect(folderSaid('title', 'vim /etc/hosts')).toBeNull()
    expect(folderSaid('title', 'root@web-1: ~/.../deep')).toBeNull()
    expect(folderSaid('address', 'file://web-1/srv/a%20b')).toBe('/srv/a b')
    expect(folderSaid('address', 'https://web-1/srv')).toBeNull()
    expect(folderSaid('address', 'nothing')).toBeNull()
  })
})
