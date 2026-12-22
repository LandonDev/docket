import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WipPutParams, WipReplaced } from '@shared/contract-wip'
import type { AgentEvent, SessionMeta } from '@shared/events'
import type { HostsAnswer } from '@shared/hostFacts'
import { START_AGAIN_AFTER_MS } from '@shared/startAgain'
import type { RemoteChildRecord } from './crossHostAgents'
import { WIP_REF_PREFIX, WipMirror, WipRefs } from './remote/wipRefs'
import { BRIEF_PREFIX, RETIRED_PREFIX, StartAgain, isRetired, retire, startAgainBrief, startFromWip, type StartAgainDeps } from './startAgain'

/** Start again on another computer (startAgain.ts, plan two's N8), on scratch repositories and a fake fleet. */

let root: string
let work: string
let box: string
let pc: string

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
  }).trim()
const write = (path: string, body: string): void => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, body)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'start-again-test-'))
  work = join(root, 'work')
  mkdirSync(work)
  git(work, 'init', '-q', '-b', 'main')
  write(join(work, 'a.txt'), 'one\n')
  git(work, 'add', '-A')
  git(work, 'commit', '-q', '-m', 'first')
  // The box's checkout and another computer's, both cloned before the thread's work.
  git(root, 'clone', '-q', work, 'box')
  git(root, 'clone', '-q', work, 'pc')
  box = join(root, 'box')
  pc = join(root, 'pc')
  // The thread's work on its own computer: a commit of its own, then uncommitted changes.
  git(work, 'checkout', '-q', '-b', 'thread-branch')
  write(join(work, 'b.txt'), 'committed\n')
  git(work, 'add', 'b.txt')
  git(work, 'commit', '-q', '-m', 'thread work')
  write(join(work, 'a.txt'), 'two\n')
  write(join(work, 'new.txt'), 'fresh\n')
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

const mirrorFor = () => new WipMirror({ root: join(root, 'data', 'wip'), checkoutOf: (key) => (key === 'proj' ? box : null) })
const meta = (over: Partial<SessionMeta> = {}): SessionMeta => ({ id: 't1', cwd: work, status: 'idle', masterId: 'm1', projectId: 'p', ...over }) as SessionMeta

/** The old computer's sender, its settings and what it heard. */
function sender(mirror: WipMirror, notes: string | null = 'Done: the parser. Left: the tests.') {
  const settings = new Map<string, string>()
  const replaced: { id: string; r: WipReplaced }[] = []
  const refs = new WipRefs({
    environmentId: 'mac',
    box: () => ({ request: (p) => mirror.handle(p) }),
    projectOf: () => 'proj',
    get: () => meta(),
    getSetting: (k) => settings.get(k) ?? null,
    setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)),
    settingsWithPrefix: (prefix) => new Map([...settings].filter(([k]) => k.startsWith(prefix))),
    notesOf: () => notes,
    isRetired: (id) => isRetired((k) => settings.get(k) ?? null, id),
    onReplaced: (id, r) => replaced.push({ id, r }),
    debounceMs: 0
  })
  return { refs, settings, replaced }
}

describe('the new computer takes the work', () => {
  it('a worktree on the branch, its commits, its uncommitted changes uncommitted, and its notes', async () => {
    const mirror = mirrorFor()
    const { refs } = sender(mirror)
    await refs.send('t1')
    await mirror.replace({ ask: 'replace', from: 'box', project: 'proj', thread: 't1', by: { host: 'pc', thread: 'n1' } })

    const from = await startFromWip({ environmentId: 'pc', box: () => ({ request: (p: WipPutParams) => mirror.handle(p) }), mirror: null }, { project: 'proj', thread: 't1' }, pc)

    expect(from.cwd).toBe(join(pc, '.claude', 'worktrees', 'thread-branch'))
    expect(from.branch).toBe('thread-branch')
    expect(from.notes).toBe('Done: the parser. Left: the tests.')
    expect(git(from.cwd, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('thread-branch')
    expect(git(from.cwd, 'log', '-1', '--format=%s')).toBe('thread work')
    expect(readFileSync(join(from.cwd, 'a.txt'), 'utf8')).toBe('two\n')
    expect(readFileSync(join(from.cwd, 'new.txt'), 'utf8')).toBe('fresh\n')
    expect(git(from.cwd, 'status', '--porcelain').split('\n').map((l) => l.trim()).sort()).toEqual(['?? new.txt', 'M a.txt'])
    expect(git(from.cwd, 'diff', '--cached', '--name-only')).toBe('')
    // The objects stay named: git's housekeeping keeps them.
    expect(git(pc, 'rev-parse', '--verify', `${WIP_REF_PREFIX}t1`)).toMatch(/^[0-9a-f]{40}$/)
  })

  it('on the box it fetches from its own mirror', async () => {
    const mirror = mirrorFor()
    await sender(mirror).refs.send('t1')
    const from = await startFromWip({ environmentId: 'box', box: () => null, mirror }, { project: 'proj', thread: 't1' }, box)
    expect(readFileSync(join(from.cwd, 'a.txt'), 'utf8')).toBe('two\n')
    expect(git(from.cwd, 'log', '-1', '--format=%s')).toBe('thread work')
  })

  it('takes another name where the repository already has the branch', async () => {
    const mirror = mirrorFor()
    await sender(mirror).refs.send('t1')
    git(pc, 'branch', 'thread-branch')
    const from = await startFromWip({ environmentId: 'pc', box: () => ({ request: (p: WipPutParams) => mirror.handle(p) }), mirror: null }, { project: 'proj', thread: 't1' }, pc)
    expect(from.branch).toBe('thread-branch-again')
  })

  it('refuses when the box keeps no work of the thread', async () => {
    const mirror = mirrorFor()
    await expect(mirror.replace({ ask: 'replace', from: 'box', project: 'proj', thread: 'nope', by: { host: 'pc', thread: 'n1' } })).rejects.toThrow(/keeps no work/)
  })
})

describe('never both to the end', () => {
  it("a replaced thread's next put stores nothing and its host hears it; back on its link it asks", async () => {
    const mirror = mirrorFor()
    const s = sender(mirror)
    await s.refs.send('t1')
    const kept = (await mirror.sideOf('proj', 't1'))!
    const before = git(join(root, 'data', 'wip', 'proj.git'), `--git-dir=${join(root, 'data', 'wip', 'proj.git')}`, 'rev-parse', `${WIP_REF_PREFIX}t1`)
    await mirror.replace({ ask: 'replace', from: 'box', project: 'proj', thread: 't1', by: { host: 'pc', thread: 'n1' } })

    write(join(work, 'a.txt'), 'three\n')
    await s.refs.send('t1')
    expect(s.replaced.map((x) => [x.id, x.r.by])).toEqual([['t1', { host: 'pc', thread: 'n1' }]])
    expect(git(join(root, 'data', 'wip', 'proj.git'), `--git-dir=${join(root, 'data', 'wip', 'proj.git')}`, 'rev-parse', `${WIP_REF_PREFIX}t1`)).toBe(before)
    expect(kept.branch).toBe('thread-branch')

    // Its host back on the link: it asks, and hears once more (retire runs once by its own mark).
    s.replaced.length = 0
    await s.refs.checkReplaced()
    expect(s.replaced.map((x) => x.id)).toEqual(['t1'])
    // Retired: nothing of it is asked or sent again.
    s.settings.set(`${RETIRED_PREFIX}t1`, '{}')
    s.replaced.length = 0
    await s.refs.checkReplaced()
    await s.refs.send('t1')
    expect(s.replaced).toEqual([])
  })

  it('a dropped ref keeps who replaced it, so a host back late still hears', async () => {
    const mirror = mirrorFor()
    await sender(mirror).refs.send('t1')
    await mirror.replace({ ask: 'replace', from: 'box', project: 'proj', thread: 't1', by: { host: 'pc', thread: 'n1' } })
    await mirror.drop('proj', 't1')
    const { replaced } = await mirror.state({ ask: 'state', from: 'mac', threads: [{ project: 'proj', thread: 't1' }] })
    expect(replaced.map((r) => r.by.thread)).toEqual(['n1'])
  })
})

describe('retire, on the old computer back', () => {
  function deps(over: { lastSent?: string | null } = {}) {
    const settings = new Map<string, string>()
    const events: AgentEvent[] = []
    const stop = vi.fn(async () => undefined)
    const notes = join(root, 'attachments', 't1', 'notes.md')
    return {
      settings,
      events,
      stop,
      notes,
      d: {
        get: () => meta(),
        stop,
        append: (_id: string, e: AgentEvent) => void events.push(e),
        notesPath: () => notes,
        fallbackDir: join(root, 'fallback'),
        lastSent: () => (over.lastSent ? { commit: over.lastSent } : null),
        getSetting: (k: string) => settings.get(k) ?? null,
        setSetting: (k: string, v: string | null) => void (v === null ? settings.delete(k) : settings.set(k, v)),
        hostName: (id: string) => (id === 'pc' ? 'Gaming PC' : null)
      }
    }
  }
  const replaced: WipReplaced = { thread: 't1', by: { host: 'pc', thread: 'n1' }, at: 1 }

  it('stops the thread, saves what it had not sent beside its notes, says so once', async () => {
    const mirror = mirrorFor()
    const s = sender(mirror)
    await s.refs.send('t1')
    // Work after the last send: the minutes the box never saw.
    write(join(work, 'late.txt'), 'after the drop\n')
    const h = deps({ lastSent: s.refs.lastSent('t1')!.commit })

    const patch = await retire(h.d, 't1', replaced)

    expect(h.stop).toHaveBeenCalledWith('t1')
    expect(patch).toBe(join(root, 'attachments', 't1', 'start-again.patch'))
    const body = readFileSync(patch!, 'utf8')
    expect(body).toContain('late.txt')
    expect(body).not.toContain('new.txt') // the box has that one
    expect(h.events).toEqual([{ type: 'notice', kind: 'batch', message: `Started again on Gaming PC as n1 while this computer was offline, so this thread stops here and leaves its batch. What it had not sent to the box is saved at ${patch}.` }])
    expect(isRetired((k) => h.settings.get(k) ?? null, 't1')).toBe(true)
    // The thread's own checkout is as it was.
    expect(existsSync(join(work, 'late.txt'))).toBe(true)

    expect(await retire(h.d, 't1', replaced)).toBeNull()
    expect(h.events).toHaveLength(1)
  })

  it('writes no patch when the box had everything', async () => {
    const mirror = mirrorFor()
    const s = sender(mirror)
    await s.refs.send('t1')
    const h = deps({ lastSent: s.refs.lastSent('t1')!.commit })
    expect(await retire(h.d, 't1', replaced)).toBeNull()
    expect((h.events[0] as { message: string }).message).toMatch(/It had sent the box everything\.$/)
  })
})

describe('StartAgain, on the master', () => {
  const T0 = 1_000_000_000
  const master = { id: 'm1', isMaster: true, projectId: 'p', cwd: '/box/proj', permission: 'safe' } as SessionMeta
  const rec = (over: Partial<RemoteChildRecord> = {}): RemoteChildRecord =>
    ({ environmentId: 'mac', sessionId: 't1', title: 'Parser', kind: 'started', status: 'running', cwd: '/w', provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', agentType: 'implementer', threadType: 'implementation', masterId: 'm1', seenAt: 0, work: false, fenced: false, projectPress: false, ...over }) as RemoteChildRecord

  function fleet(opts: { since?: number; up?: boolean; records?: RemoteChildRecord[]; here?: boolean; startFails?: boolean; settled?: boolean } = {}) {
    let now = T0
    let up = opts.up ?? false
    const asks: WipPutParams[] = []
    const starts: { host: string; args: Record<string, unknown> }[] = []
    const heres: unknown[] = []
    const forgot: string[] = []
    const goesOn: string[] = []
    const told: string[] = []
    const settings = new Map<string, string>([[`${BRIEF_PREFIX}mac:t1`, 'Build the parser.']])
    const hosts = (): HostsAnswer => ({
      order: [],
      hosts: [
        { environmentId: 'mac', name: 'MacBook', platform: 'darwin', link: up ? 'up' : 'down', since: opts.since ?? T0 - START_AGAIN_AFTER_MS, screen: 'unlocked', power: 'awake', lastSeenAt: null, build: null, facts: {} },
        { environmentId: 'pc', name: 'Gaming PC', platform: 'win32', link: 'up', since: 0, screen: 'unlocked', power: 'awake', lastSeenAt: null, build: null, facts: {} }
      ] as unknown as HostsAnswer['hosts']
    })
    const deps: StartAgainDeps = {
      environmentId: 'box',
      box: () => ({ request: async (p) => (asks.push(p), p.ask === 'replace' ? { ok: true, commit: 'c'.repeat(40), branch: 'thread-branch' } : {}) }),
      hosts,
      crossHost: {
        batchChildren: () => opts.records ?? [rec()],
        place: (_id, env) => {
          if (opts.here) return { host: 'box', why: 'the box is free', here: true }
          if (env && env !== 'any') return { host: env, why: null }
          return { host: 'pc', why: 'Gaming PC is free' }
        },
        startThread: async (_m, host, args) => {
          if (opts.startFails) throw new Error('no copy of the project')
          starts.push({ host, args: args as unknown as Record<string, unknown> })
          return { threadId: `${host}:${args.childId}`, host }
        },
        forgetReplaced: (_m, id, again) => void (forgot.push(id), goesOn.push(again)),
        offers: () => true,
        hostName: (id) => ({ mac: 'MacBook', pc: 'Gaming PC', box: 'The box' })[id] ?? null
      },
      projectKeyOf: () => 'link-1',
      projectCwdOf: () => '/box/proj',
      getSetting: (k) => settings.get(k) ?? null,
      said: () => [{ text: 'Tests next' }, { text: 'Parser done' }],
      settled: () => !!opts.settled,
      startHere: async (_m, start) => (heres.push(start), { threadId: start.childId }),
      tell: (_m, text) => void told.push(text),
      now: () => now
    }
    // Its computer answers again the next time the hosts are read.
    const comeBack = (): void => {
      const read = deps.hosts
      let n = 0
      deps.hosts = () => (++n > 1 ? ((up = true), read()) : read())
    }
    return { engine: new StartAgain(deps), asks, starts, heres, forgot, goesOn, told, setNow: (t: number) => (now = t), comeBack }
  }

  it('refuses protected members of saved batches and unconfirmed records before claiming a copy, by tool or rule', async () => {
    for (const member of [rec({ fenced: true }), rec({ projectPress: true }), rec({ linkCode: true }), rec({ work: true }),
      rec({ projectPress: undefined }), rec({ fenced: undefined })]) {
      const f = fleet({ records: [member] })
      expect(await f.engine.restart(master, 'mac:t1')).toMatch(/^refused: .*Nothing was started/)
      await f.engine.tick(master, 1)
      expect([f.asks, f.starts, f.heres]).toEqual([[], [], []])
    }
    const f = fleet({ here: true })
    expect(await f.engine.restart({ ...master, projectPress: true }, 'mac:t1')).toContain('whose sends wait for his press, cannot start again')
    expect(f.asks).toEqual([])
  })

  it('waits ten minutes from the drop and says when', async () => {
    const f = fleet({ since: T0 - 4 * 60_000 })
    expect(await f.engine.restart(master, 'mac:t1')).toBe('refused: mac:t1: MacBook has been offline 4 min; it may be started again in 6 min. Nothing was started.')
    expect(f.asks).toEqual([])
    expect(await fleet({ up: true }).engine.restart(master, 'mac:t1')).toMatch(/MacBook is online/)
    expect(await fleet({ settled: true }).engine.restart(master, 'mac:t1')).toMatch(/already landed/)
    expect(await fleet().engine.restart(master, 'mac:nope')).toMatch(/not a thread of your batch on another computer/)
  })

  it('claims the work on the box, then starts the thread where placement picks, from the work, with its brief', async () => {
    const f = fleet()
    const answer = await f.engine.restart(master, 'mac:t1')
    expect(f.asks).toHaveLength(1)
    const claim = f.asks[0] as Extract<WipPutParams, { ask: 'replace' }>
    expect(claim).toMatchObject({ ask: 'replace', from: 'box', project: 'link-1', thread: 't1', by: { host: 'pc' } })
    expect(f.starts).toHaveLength(1)
    const start = f.starts[0]
    expect(start.host).toBe('pc')
    expect(start.args).toMatchObject({ childId: claim.by.thread, wip: { project: 'link-1', thread: 't1' }, title: 'Parser', provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', threadType: 'implementation', cwd: '/box/proj', projectId: 'p' })
    expect(start.args.firstMessage).toBe(
      startAgainBrief({ title: 'Parser', oldId: 'mac:t1', oldHost: 'MacBook', offline: '10 min', said: [{ text: 'Parser done' }, { text: 'Tests next' }], brief: 'Build the parser.' })
    )
    expect(f.forgot).toEqual(['mac:t1'])
    expect(f.goesOn).toEqual([`pc:${claim.by.thread}`])
    expect(answer).toBe(`Started "Parser" again on Gaming PC as pc:${claim.by.thread} (Gaming PC is free), from the box's copy of its work. mac:t1 left your batch; when MacBook is back it stops, and what it had not sent is saved there as a patch.`)
  })

  it("holds the thread it starts again to his playbook's lowest effort, by the tool and by its tick, and says so", async () => {
    const f = fleet({ records: [rec({ reasoning: 'medium' })] })
    ;(f.engine as unknown as { deps: StartAgainDeps }).deps.floorHeld = (_p, _m, asked) =>
      asked === 'medium' ? { reasoning: 'high', note: "raised from medium to high: his playbook's lowest effort is high" } : { reasoning: asked, note: null }
    const answer = await f.engine.restart(master, 'mac:t1')
    expect(f.starts[0].args).toMatchObject({ reasoning: 'high' })
    expect(String(f.starts[0].args.firstMessage)).toMatch(/Your effort was raised from medium to high: his playbook's lowest effort is high\.$/)
    expect(answer).toContain("its raised from medium to high: his playbook's lowest effort is high")
    const g = fleet({ records: [rec({ reasoning: 'low' })] })
    ;(g.engine as unknown as { deps: StartAgainDeps }).deps.floorHeld = (_p, _m, asked) => ({ reasoning: 'high', note: `raised from ${asked} to high: his playbook's lowest effort is high` })
    await g.engine.tick(master, 1)
    expect(g.starts[0].args).toMatchObject({ reasoning: 'high' })
    expect(g.told[0]).toContain('raised from low to high')
  })

  it('starts it on this host when placement picks it', async () => {
    const f = fleet({ here: true })
    await f.engine.restart(master, 'mac:t1')
    expect(f.starts).toEqual([])
    expect(f.heres).toHaveLength(1)
    expect((f.asks[0] as Extract<WipPutParams, { ask: 'replace' }>).by.host).toBe('box')
  })

  it('refuses the computer that dropped', async () => {
    const f = fleet()
    expect(await f.engine.restart(master, 'mac:t1', 'mac')).toMatch(/MacBook is the computer that dropped/)
    expect(f.asks).toEqual([])
  })

  it('its computer back mid-way: nothing is claimed and nothing starts', async () => {
    const f = fleet()
    f.comeBack()
    expect(await f.engine.restart(master, 'mac:t1')).toMatch(/MacBook is online/)
    expect(f.asks).toEqual([])
    expect(f.starts).toEqual([])
  })

  it('a start that fails after the claim keeps the claim and says to try another computer', async () => {
    const f = fleet({ startFails: true })
    const answer = await f.engine.restart(master, 'mac:t1')
    expect(f.asks.map((a) => a.ask)).toEqual(['replace'])
    expect(f.forgot).toEqual([])
    expect(answer).toMatch(/^refused: the start on Gaming PC failed \(no copy of the project\)\. The box already counts mac:t1 replaced, so it stops when its computer is back: call restart_elsewhere again naming another computer\.$/)
  })

  it('the batch rule starts it once its minutes pass, tells the master, and tries a failure again only after them', async () => {
    const f = fleet({ since: T0 - 20 * 60_000, startFails: true })
    await f.engine.tick(master, 30)
    expect(f.asks).toEqual([])
    f.setNow(T0 + 10 * 60_000)
    await f.engine.tick(master, 30)
    expect(f.asks).toHaveLength(1)
    expect(f.told[0]).toMatch(/^Your batch rule started "Parser" again, its computer offline 30 min or more: refused: the start on Gaming PC failed/)
    f.setNow(T0 + 20 * 60_000)
    await f.engine.tick(master, 30)
    expect(f.asks).toHaveLength(1)
    f.setNow(T0 + 41 * 60_000)
    await f.engine.tick(master, 30)
    expect(f.asks).toHaveLength(2)
  })
})
