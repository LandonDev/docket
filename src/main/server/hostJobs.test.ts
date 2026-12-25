import { EventEmitter } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClientRequestSchema } from '@shared/contract'
import type { HostLogPush } from '@shared/contract-host'
import {
  DEPLOY_NOT_INSTALLED,
  DeployTrigger,
  FEED_UNREAD,
  HostLog,
  Publisher,
  handleHost,
  installedAppOf,
  DEPLOY_NOT_ON_WINDOWS,
  notesFrom,
  releaseCommand,
  scriptsEnv,
  subjectClause
} from './hostJobs'
import { withToolPath } from './loginShell'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-hostjobs-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const triggerDir = (): string => {
  const dir = join(root, 'deploy')
  mkdirSync(dir, { recursive: true })
  return dir
}
/** What deploy-runner does when it picks the request up, in the same order. */
const runnerStart = (dir: string): void => {
  const ref = readFileSync(join(dir, 'request'), 'utf8').trim()
  rmSync(join(dir, 'exit'), { force: true })
  writeFileSync(join(dir, 'log'), '')
  writeFileSync(join(dir, 'ref'), `${ref}\n`)
  rmSync(join(dir, 'request'))
}
const runnerLog = (dir: string, text: string): void => writeFileSync(join(dir, 'log'), text, { flag: 'a' })
const runnerExit = (dir: string, code: number): void => writeFileSync(join(dir, 'exit'), `${code}\n`)

describe('HostLog', () => {
  it('keeps the text, pushes appends and statuses to subscribers, and caps the text at a line', () => {
    const log = new HostLog('deploy', false)
    const seen: HostLogPush[] = []
    const off = log.subscribe(1, (p) => seen.push(p))
    log.append('one\n')
    log.setStatus({ ...log.status, phase: 'running' })
    expect(log.snapshot().text).toBe('one\n')
    expect(seen.map((p) => p.append ?? p.status.phase)).toEqual(['one\n', 'running'])
    log.reset({ ...log.status, phase: 'pending' })
    expect(log.snapshot().text).toBe('')
    expect(seen[2]?.reset).toBe(true)
    off()
    log.append('unseen')
    expect(seen).toHaveLength(3)
    log.append('x'.repeat(600 * 1024) + '\ntail\n')
    expect(log.snapshot().text.length).toBeLessThanOrEqual(512 * 1024)
    expect(log.snapshot().text.endsWith('tail\n')).toBe(true)
  })
})

describe('DeployTrigger', () => {
  it('refuses a ref that is not master or a v1.0.N tag before touching the directory', async () => {
    const dir = triggerDir()
    const trigger = new DeployTrigger({ dir, version: '1.0.270', pollMs: 5 })
    for (const bad of ['main', 'v1.0', 'v2.0.1', 'master; rm -rf /', '../x', 'release-3', ''])
      await expect(trigger.deploy(bad)).rejects.toThrow('master or a v1.0.N tag only')
    expect(existsSync(join(dir, 'request'))).toBe(false)
    expect(ClientRequestSchema.safeParse({ id: '1', method: 'host.deploy', params: { ref: 'main' } }).success).toBe(false)
    expect(ClientRequestSchema.safeParse({ id: '1', method: 'host.deploy', params: { ref: 'v1.0.273' } }).success).toBe(true)
    trigger.dispose()
  })

  it('refuses when the trigger directory is missing or not writable, naming the install step', async () => {
    const missing = new DeployTrigger({ dir: join(root, 'nope'), version: '1.0.270' })
    expect(missing.status().installed).toBe(false)
    expect(missing.status().installHint).toContain('--from 87')
    await expect(missing.deploy('master')).rejects.toThrow(DEPLOY_NOT_INSTALLED)
    const dir = triggerDir()
    chmodSync(dir, 0o500)
    const readOnly = new DeployTrigger({ dir, version: '1.0.270' })
    const expectWritable = process.getuid?.() === 0 // root writes anywhere
    expect(readOnly.status().installed).toBe(expectWritable)
    chmodSync(dir, 0o700)
    missing.dispose()
    readOnly.dispose()
  })

  it('drops the request, follows the runner through pending, running and done, and refuses a second deploy meanwhile', async () => {
    const dir = triggerDir()
    let now = 1_000_000
    const trigger = new DeployTrigger({ dir, version: '1.0.270', pollMs: 5, now: () => now })
    const seen: HostLogPush[] = []
    trigger.subscribe(7, (p) => seen.push(p))
    const status = await trigger.deploy('master')
    expect(readFileSync(join(dir, 'request'), 'utf8')).toBe('master\n')
    expect(status.phase).toBe('pending')
    expect(status.target).toBe('master')
    expect(status.startedAt).toBe(now)
    expect(status.stoppable).toBe(false)
    await expect(trigger.deploy('master')).rejects.toThrow('in progress')

    runnerStart(dir)
    runnerLog(dir, '== box-update master\nbuilding\n')
    await new Promise((r) => setTimeout(r, 30))
    expect(trigger.status().phase).toBe('running')
    expect(trigger.log.snapshot().text).toContain('building\n')
    await expect(trigger.deploy('v1.0.273')).rejects.toThrow('in progress')

    runnerLog(dir, 'PASS\n')
    runnerExit(dir, 0)
    await new Promise((r) => setTimeout(r, 30))
    const done = trigger.status()
    expect(done.phase).toBe('done')
    expect(done.exit).toBe(0)
    expect(done.finishedAt).not.toBeNull()
    expect(trigger.log.snapshot().text).toContain('PASS\n')
    const appends = seen.filter((p) => p.append).map((p) => p.append).join('')
    expect(appends).toContain('building\n')
    expect(appends).toContain('PASS\n')
    expect(seen.some((p) => p.reset)).toBe(true)
    // Done: the next deploy is allowed again, and the log starts over.
    now += 60_000
    await trigger.deploy('v1.0.273')
    expect(trigger.log.snapshot().text).not.toContain('PASS')
    expect(trigger.status().target).toBe('v1.0.273')
    trigger.dispose()
  })

  it('a second ask for the deploy running joins it: the same tag, or master bound to the same commit; any other is refused', async () => {
    const dir = triggerDir()
    const trigger = new DeployTrigger({ dir, version: '1.0.270', pollMs: 5 })
    const first = await trigger.deploy('v1.0.273', 'first')
    expect(first.id).toBe('first')
    // The step asked again after the restart its own deploy made: no new request, the answer names the run it joined.
    const again = await trigger.deploy('v1.0.273', 'second')
    expect(again.id).toBe('first')
    expect(again.phase).toBe('pending')
    expect(trigger.log.snapshot().text).toContain('asked for again; joined the one running')
    await expect(trigger.deploy('v1.0.274', 'third')).rejects.toThrow('in progress')
    runnerStart(dir)
    runnerLog(dir, '== box-update v1.0.273\n')
    runnerExit(dir, 0)
    await new Promise((r) => setTimeout(r, 30))
    // master bound to a commit: the same commit joins, another, or master unbound, is refused.
    const sha = 'a'.repeat(40)
    await trigger.deploy('master', 'bound', sha)
    expect((await trigger.deploy('master', 'other-master', sha)).id).toBe('bound')
    await expect(trigger.deploy('master', 'moved', 'b'.repeat(40))).rejects.toThrow('in progress')
    await expect(trigger.deploy('master', 'plain')).rejects.toThrow('in progress')
    trigger.dispose()
  })

  it('reads a deploy in flight or finished from the files alone (this process restarted into the new build)', async () => {
    const dir = triggerDir()
    writeFileSync(join(dir, 'ref'), 'master\n')
    writeFileSync(join(dir, 'log'), 'cloning\nbuilding\n')
    const running = new DeployTrigger({ dir, version: '1.0.273', pollMs: 5 })
    expect(running.status().phase).toBe('running')
    expect(running.status().target).toBe('master')
    const seen: HostLogPush[] = []
    running.subscribe(1, (p) => seen.push(p))
    expect(running.log.snapshot().text).toBe('cloning\nbuilding\n')
    runnerLog(dir, 'PASS: deployed\n')
    runnerExit(dir, 0)
    await new Promise((r) => setTimeout(r, 30))
    expect(running.status().phase).toBe('done')
    expect(seen.map((p) => p.append).filter(Boolean)).toEqual(['PASS: deployed\n'])
    running.dispose()

    const finished = new DeployTrigger({ dir, version: '1.0.273' })
    const s = finished.status()
    expect(s.phase).toBe('done')
    expect(s.exit).toBe(0)
    expect(finished.log.snapshot().text).toContain('PASS: deployed')
    finished.dispose()

    const idle = new DeployTrigger({ dir: triggerDir() + '', version: '1.0.273' })
    rmSync(join(dir, 'log'))
    rmSync(join(dir, 'exit'))
    rmSync(join(dir, 'ref'))
    expect(new DeployTrigger({ dir, version: '1.0.273' }).status().phase).toBe('idle')
    idle.dispose()
  })

  it("names each deploy by its id through pending, running and done, across a restart; the files of a run it did not ask for name none; done carries the log's last line", async () => {
    const dir = triggerDir()
    // An earlier run's files: no id this host gave.
    writeFileSync(join(dir, 'ref'), 'master\n')
    writeFileSync(join(dir, 'log'), 'old run\n')
    writeFileSync(join(dir, 'exit'), '0\n')
    const trigger = new DeployTrigger({ dir, version: '1.0.270', pollMs: 5 })
    expect(trigger.status().id).toBeNull()
    const pending = await trigger.deploy('master', 'deploy-1')
    expect(pending.id).toBe('deploy-1')
    await new Promise((r) => setTimeout(r, 5))
    runnerStart(dir)
    runnerLog(dir, 'building\n')
    await new Promise((r) => setTimeout(r, 30))
    expect(trigger.status()).toMatchObject({ phase: 'running', id: 'deploy-1' })
    trigger.dispose()
    // The service restarts into the new build: the id comes back from `run`.
    runnerLog(dir, 'ERROR: bundle failed\n')
    runnerExit(dir, 4)
    const after = new DeployTrigger({ dir, version: '1.0.271' })
    expect(after.status()).toMatchObject({ phase: 'done', exit: 4, id: 'deploy-1', last: 'ERROR: bundle failed' })
    after.dispose()
    // A request whose id was kept but which never reached the runner (the process died between the two): the files
    // still show deploy-1's run, which keeps its own id; a run with no request of this host's behind it names none.
    const crashed = new DeployTrigger({ dir, version: '1.0.271' })
    writeFileSync(join(dir, 'run'), JSON.stringify({ id: 'deploy-2', ref: 'master', after: statSync(join(dir, 'ref')).mtimeMs }))
    const fresh = new DeployTrigger({ dir, version: '1.0.271' })
    expect(fresh.status()).toMatchObject({ phase: 'done', id: null })
    crashed.dispose()
    fresh.dispose()
  })

  it('host.deploy takes the asker\'s id', async () => {
    const dir = triggerDir()
    const trigger = new DeployTrigger({ dir, version: '1.0.270', pollMs: 5 })
    const req = ClientRequestSchema.parse({ id: 'r1', method: 'host.deploy', params: { ref: 'master', id: 'from-the-mac' } })
    const out = (await handleHost(req, { deploy: trigger } as never, {} as never, 'linux')) as { handled: true; result: { id?: string } }
    expect(out.result.id).toBe('from-the-mac')
    trigger.dispose()
  })

  it('host.deploy of master@<sha> is master bound to that commit: the request names master, want names the commit (R3-S2)', async () => {
    const dir = triggerDir()
    const repo = join(__dirname, '../../../scripts/box')
    const trigger = new DeployTrigger({ dir, version: '1.0.270', pollMs: 5, helpers: { runner: join(repo, 'deploy-runner.sh'), update: join(repo, 'box-update.sh'), lib: join(repo, 'box-update-lib.sh') } })
    const sha = 'd'.repeat(40)
    const req = ClientRequestSchema.parse({ id: 'r1', method: 'host.deploy', params: { ref: `master@${sha}`, id: 'bound' } })
    await handleHost(req, { deploy: trigger } as never, {} as never, 'linux')
    expect(readFileSync(join(dir, 'request'), 'utf8')).toBe('master\n')
    expect(readFileSync(join(dir, 'want'), 'utf8')).toBe(`${sha}\n`)
    expect(ClientRequestSchema.safeParse({ id: 'r2', method: 'host.deploy', params: { ref: `main@${sha}` } }).success).toBe(false)
    trigger.dispose()
  })

  it('withdraws a request nobody picks up and says the trigger is not installed', async () => {
    const dir = triggerDir()
    let now = 5_000
    const trigger = new DeployTrigger({ dir, version: '1.0.270', pollMs: 5, pickupMs: 100, now: () => now })
    await trigger.deploy('master')
    now += 200
    await new Promise((r) => setTimeout(r, 30))
    const status = trigger.status()
    expect(status.phase).toBe('done')
    expect(status.exit).toBeNull()
    expect(existsSync(join(dir, 'request'))).toBe(false)
    expect(trigger.log.snapshot().text).toContain(DEPLOY_NOT_INSTALLED)
    trigger.dispose()
  })
})

// ── the Mac ─────────────────────────────────────────────────────────────

type FakeChild = EventEmitter & { pid: number; stdout: EventEmitter; stderr: EventEmitter; kill: (sig?: string) => boolean; killed: string[] }
const fakeChild = (): FakeChild => {
  const child = new EventEmitter() as FakeChild
  child.pid = 4242
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.killed = []
  child.kill = (sig) => {
    child.killed.push(sig ?? 'SIGTERM')
    return true
  }
  return child
}

const store = () => {
  const rows: Record<string, string> = {}
  return {
    rows,
    getSetting: (key: string) => rows[key] ?? null,
    setSetting: (key: string, value: string | null) => {
      if (value === null) delete rows[key]
      else rows[key] = value
    }
  }
}

/** A checkout as git would answer for it. */
const HEAD_SHA = 'ab'.repeat(20)

/** The clean trees, as a list of what was made and dropped (releaseTree.ts). */
function fakeTrees(opts: { fail?: string; hold?: Promise<void> } = {}) {
  const made: { repo: string; sha: string; name: string }[] = []
  const dropped: string[] = []
  const swept: string[] = []
  const trees = {
    make: async (ask: { repo: string; sha: string; name: string }) => {
      made.push(ask)
      await opts.hold
      if (opts.fail) throw new Error(opts.fail)
      const dir = join(root, 'trees', ask.name)
      return { dir, drop: async () => void dropped.push(dir) }
    },
    sweep: async (repo: string) => void swept.push(repo)
  }
  return { trees, made, dropped, swept }
}

function fakeGit(state: { dirty?: string; branch?: string; version?: string; cut?: string; master?: string; tag?: string; subjects?: string[] }) {
  const calls: string[][] = []
  const git = async (args: string[]): Promise<string> => {
    calls.push(args)
    const key = args.join(' ')
    if (key === 'status --porcelain') return state.dirty ?? ''
    if (key === 'rev-parse --abbrev-ref HEAD') return `${state.branch ?? 'master'}\n`
    if (key === 'show HEAD:package.json') return JSON.stringify({ version: state.version ?? '1.0.273' })
    if (key === 'rev-parse HEAD') return `${HEAD_SHA}\n`
    if (key === 'rev-parse --absolute-git-dir') return '/checkout/.git\n'
    if (args[0] === 'show' && /^[a-f0-9]{40}:package\.json$/.test(args[1] ?? '')) return JSON.stringify({ version: state.cut ?? state.version ?? '1.0.273' })
    if (args[0] === 'fetch') return ''
    if (key === 'show origin/master:package.json') {
      if (state.master === undefined) throw new Error('no origin/master')
      return JSON.stringify({ version: state.master })
    }
    if (key.startsWith('describe --tags')) {
      if (!state.tag) throw new Error('no tag')
      return `${state.tag}\n`
    }
    if (args[0] === 'log') return (state.subjects ?? []).join('\n') + '\n'
    throw new Error(`unexpected git ${key}`)
  }
  return { git, calls }
}

const checkoutAt = (dir: string, n = 272): string => {
  mkdirSync(join(dir, '.git'), { recursive: true })
  writeFileSync(join(dir, 'release.json'), JSON.stringify({ n, notes: 'x', ts: 1 }))
  return dir
}

describe('Publisher', () => {
  it('reads release.checkout, defaulting to ~/IdeaProjects/temp-code, and the status prefills the notes from the commits since the last tag', async () => {
    const s = store()
    const home = join(root, 'home')
    const checkout = checkoutAt(join(home, 'IdeaProjects', 'temp-code'))
    const { git } = fakeGit({
      tag: 'v1.0.270',
      master: '1.0.273',
      subjects: [
        'release: v273 — Restored panes keep their host',
        'A full-access thread is never prompted on the Mac: the box sends the thread\'s permission with every mac.* call',
        'Mark all read in the rail'
      ]
    })
    const publisher = new Publisher({ store: s, home, git, feedVersion: async () => '1.0.100' })
    expect(publisher.checkout()).toBe(checkout)
    const status = await publisher.status()
    expect(status.readable).toBe(true)
    expect(status.branch).toBe('master')
    expect(status.version).toBe('1.0.273')
    expect(status.masterVersion).toBe('1.0.273')
    expect(status.publishedVersion).toBe('1.0.270')
    expect(status.commits).toEqual(['A full-access thread is never prompted on the Mac', 'Mark all read in the rail'])
    expect(status.notes).toBe('A full-access thread is never prompted on the Mac; Mark all read in the rail')
    expect(status.refusal).toBeNull()
    publisher.setCheckout('~/elsewhere')
    expect(s.rows['release.checkout']).toBe('~/elsewhere')
    expect(publisher.checkout()).toBe(join(home, 'elsewhere'))
    expect((await publisher.status()).refusal).toContain('not a checkout')
    publisher.setCheckout('')
    expect(s.rows['release.checkout']).toBeUndefined()
  })

  it('refuses a dirty tree, a branch other than master, a published version and a running publish', async () => {
    const home = join(root, 'home')
    checkoutAt(join(home, 'IdeaProjects', 'temp-code'))
    const make = (state: Parameters<typeof fakeGit>[0], feed: string | null = '1.0.100') =>
      new Publisher({ store: store(), home, git: fakeGit(state).git, feedVersion: async () => feed, spawnScripts: () => fakeChild() as never, trees: fakeTrees().trees })
    await expect(make({ dirty: ' M src/a.ts\n' }).publish('notes')).rejects.toThrow('uncommitted changes')
    expect((await make({ dirty: '?? scratch.txt\n' }).status()).refusal).toBeNull()
    await expect(make({ branch: 'feature' }).publish('notes')).rejects.toThrow('on feature, not master')
    await expect(make({ version: '1.0.270', tag: 'v1.0.273' }).publish('notes')).rejects.toThrow('already published')
    await expect(make({}, '1.0.273').publish('notes')).rejects.toThrow('v1.0.273 is already published; the feed serves it')
    await expect(make({}).publish('   ')).rejects.toThrow('empty')
    // A feed that cannot be read: nothing is published on a guess, by the button or for a peer, and no tree is made.
    await expect(make({}, null).publish('notes')).rejects.toThrow(FEED_UNREAD)
    await expect(make({}, null).publish('notes', { train: false, at: { sha: HEAD_SHA, version: '1.0.200' } })).rejects.toThrow('the feed could not be read')
    const down = new Publisher({ store: store(), home, git: fakeGit({}).git, feedVersion: async () => Promise.reject(new Error('ENOTFOUND')), spawnScripts: () => fakeChild() as never, trees: fakeTrees().trees })
    await expect(down.publish('notes')).rejects.toThrow(FEED_UNREAD)
    const running = make({})
    await running.publish('notes')
    await expect(running.publish('again')).rejects.toThrow('already running')
    expect((await running.status()).refusal).toBe('a publish of v1.0.273 is already running')
  })

  it('cuts in the checkout, publishes in a clean tree of the cut commit, streams both, removes the tree, and Stop kills the group', async () => {
    const home = join(root, 'home')
    const checkout = checkoutAt(join(home, 'IdeaProjects', 'temp-code'), 272)
    const spawned: { cwd: string; notes: string; env: NodeJS.ProcessEnv; step: string; child: FakeChild }[] = []
    const kills: [number, string][] = []
    const realKill = process.kill
    process.kill = ((pid: number, sig: string) => {
      kills.push([pid, sig])
      return true
    }) as never
    try {
      const t = fakeTrees()
      const { git, calls } = fakeGit({ tag: 'v1.0.270', subjects: ['one'] })
      const publisher = new Publisher({
        store: store(),
        home,
        git,
        feedVersion: async () => '1.0.270',
        spawnScripts: (opts) => {
          const child = fakeChild()
          spawned.push({ cwd: opts.cwd, notes: opts.notes, env: opts.env, step: opts.step, child })
          return child as never
        },
        trees: t.trees,
        installedApp: () => '/Users/me/Applications/Docket.app',
        env: { PATH: '/usr/bin', HOME: home },
        now: () => 99
      })
      const seen: HostLogPush[] = []
      publisher.subscribe(3, (p) => seen.push(p))
      const status = await publisher.publish('  Panes keep their host  ')
      await vi.waitFor(() => expect(spawned).toHaveLength(1))
      // The cut: release.ts in the checkout, whose master it commits to. No tree yet.
      expect(spawned[0]).toMatchObject({ cwd: checkout, notes: 'Panes keep their host', step: 'cut' })
      expect(spawned[0].env.TEMP_CODE_INSTALLED_APP).toBeUndefined()
      expect(t.made).toEqual([])
      expect(status.phase).toBe('running')
      expect(status.target).toBe('v1.0.273')
      expect(status.startedAt).toBe(99)
      expect(status.stoppable).toBe(true)
      spawned[0].child.stdout.emit('data', Buffer.from('› typecheck\n'))
      expect(publisher.log.snapshot().text).toContain('› typecheck\n')
      spawned[0].child.emit('exit', 0, null)
      // The publish: release:publish in a clean tree at the commit the cut left, never in the checkout.
      await vi.waitFor(() => expect(spawned).toHaveLength(2))
      expect(t.made).toEqual([{ repo: checkout, sha: HEAD_SHA, name: 'publish-1.0.273' }])
      expect(spawned[1]).toMatchObject({ cwd: join(root, 'trees', 'publish-1.0.273'), step: 'publish' })
      // The app that started it names its own bundle: the ShipIt check's first reference.
      expect(spawned[1].env.TEMP_CODE_INSTALLED_APP).toBe('/Users/me/Applications/Docket.app')
      // The gate's state goes to the checkout's own git dir, not the tree's: the rows that passed, the computer
      // proofs the night owes and every proof's log are still there when the tree is removed.
      expect(spawned[1].env.TEMP_CODE_GATE_DIR).toBe('/checkout/.git/temp-code-gate')
      expect(spawned[0].env.TEMP_CODE_GATE_DIR).toBeUndefined()
      // The tag of the release the feed serves, by its exact ref: the notes and the proofs count from it.
      expect(calls).toContainEqual(['fetch', '-q', '--no-tags', 'origin', '+refs/tags/v1.0.270:refs/tags/v1.0.270'])
      expect(publisher.log.snapshot().text).toContain(`== release tree at ${HEAD_SHA.slice(0, 10)}`)
      spawned[1].child.stderr.emit('data', 'REFUSING TO PUBLISH 1.0.273: the publish gate is red\n')
      expect(publisher.log.snapshot().text).toContain('the publish gate is red')
      publisher.stop()
      expect(kills).toEqual([[-4242, 'SIGTERM']])
      expect(t.dropped).toEqual([])
      spawned[1].child.emit('exit', null, 'SIGTERM')
      await vi.waitFor(() => expect(publisher.log.status.phase).toBe('done'))
      const done = await publisher.status()
      expect(done.exit).toBe(143)
      expect(publisher.log.snapshot().text).toContain('== stopped (SIGTERM)')
      expect(seen.at(-1)?.status.phase).toBe('done')
      // The tree is gone before the job says done, however it ended.
      expect(t.dropped).toEqual([join(root, 'trees', 'publish-1.0.273')])
      // A failed cut's exit lands as the status, and no tree is made for it.
      await publisher.publish('again')
      await vi.waitFor(() => expect(spawned).toHaveLength(3))
      spawned[2].child.emit('exit', 1, null)
      await vi.waitFor(() => expect(publisher.log.status.phase).toBe('done'))
      expect((await publisher.status()).exit).toBe(1)
      expect(publisher.log.snapshot().text).toContain('== exited 1')
      expect(t.made).toHaveLength(1)
      expect(spawned).toHaveLength(3)
    } finally {
      process.kill = realKill
    }
  })

  it("a peer's publish runs in a clean tree of the commit it names: the checkout's own branch, changed files and untracked files do not matter", async () => {
    const home = join(root, 'home')
    const checkout = checkoutAt(join(home, 'IdeaProjects', 'temp-code'), 400)
    const sha = 'cd'.repeat(20)
    const spawned: { cwd: string; step: string; env: NodeJS.ProcessEnv; child: FakeChild }[] = []
    const t = fakeTrees()
    // A checkout that is behind (1.0.530), on another branch, with changed and untracked files.
    const publisher = new Publisher({
      store: store(),
      home,
      git: fakeGit({ version: '1.0.530', branch: 'scratch', dirty: ' M src/a.ts\n?? PROJECT.md\n?? .c2crop.ts\n' }).git,
      feedVersion: async () => '1.0.543',
      spawnScripts: (opts) => {
        const child = fakeChild()
        spawned.push({ cwd: opts.cwd, step: opts.step, env: opts.env, child })
        return child as never
      },
      trees: t.trees
    })
    // The button still refuses that checkout: its cut commits there.
    await expect(publisher.publish('notes')).rejects.toThrow('uncommitted changes')
    const status = await publisher.publish('notes', { train: false, at: { sha, version: '1.0.544' }, relay: true })
    expect(status.target).toBe('v1.0.544')
    await vi.waitFor(() => expect(spawned).toHaveLength(1))
    expect(t.made).toEqual([{ repo: checkout, sha, name: 'publish-1.0.544' }])
    expect(spawned[0]).toMatchObject({ cwd: join(root, 'trees', 'publish-1.0.544'), step: 'publish', env: { TEMP_CODE_RELAY: '1' } })
    spawned[0].child.stdout.emit('data', 'phase ✓ total 4m12s 1.0.544\n')
    spawned[0].child.emit('exit', 0, null)
    await vi.waitFor(() => expect(publisher.log.status.phase).toBe('done'))
    expect(publisher.log.status.exit).toBe(0)
    expect(t.dropped).toEqual([join(root, 'trees', 'publish-1.0.544')])
    // Unasked, the script makes the Windows files; a caller that makes them itself has them left out, and said so.
    expect(spawned[0].env.TEMP_CODE_WIN).toBeUndefined()
    await publisher.publish('notes', { train: false, at: { sha, version: '1.0.545' }, leaveWindows: true })
    await vi.waitFor(() => expect(spawned).toHaveLength(2))
    expect(spawned[1].env).toMatchObject({ TEMP_CODE_WIN: '0', TEMP_CODE_WIN_LEFT: 'the box: its batch builds them' })
    spawned[1].child.emit('exit', 0, null)
    await vi.waitFor(() => expect(t.dropped).toHaveLength(2))
    // A version the feed already serves is refused before any tree is made.
    await expect(publisher.publish('notes', { train: false, at: { sha, version: '1.0.543' } })).rejects.toThrow('v1.0.543 is already published; the feed serves it')
    expect(t.made).toHaveLength(2)
  })

  it('a tree that cannot be made (a full disk, a tree still in use) fails the job with why, and no script runs', async () => {
    const home = join(root, 'home')
    checkoutAt(join(home, 'IdeaProjects', 'temp-code'), 400)
    const spawned: string[] = []
    const t = fakeTrees({ fail: 'no clean tree at cdcdcdcdcd: only 3.1 GB free on the disk that holds /x/publish, and a release tree needs 15.0 GB: free some space, then run it again' })
    const publisher = new Publisher({
      store: store(),
      home,
      git: fakeGit({}).git,
      feedVersion: async () => '1.0.100',
      spawnScripts: (opts) => {
        spawned.push(opts.step)
        return fakeChild() as never
      },
      trees: t.trees
    })
    await publisher.publish('notes', { train: false, at: { sha: 'cd'.repeat(20), version: '1.0.544' } })
    await vi.waitFor(() => expect(publisher.log.status.phase).toBe('done'))
    expect(publisher.log.status.exit).toBe(1)
    expect(spawned).toEqual([])
    expect(publisher.log.snapshot().text).toContain('ERROR: no clean tree at cdcdcdcdcd: only 3.1 GB free')
    expect(publisher.log.snapshot().text).toContain('== exited 1')
  })

  it('Stop while the tree is being made starts no script, removes the tree and ends stopped', async () => {
    const home = join(root, 'home')
    checkoutAt(join(home, 'IdeaProjects', 'temp-code'), 400)
    let release!: () => void
    const t = fakeTrees({ hold: new Promise<void>((resolve) => (release = resolve)) })
    const spawned: string[] = []
    const publisher = new Publisher({
      store: store(),
      home,
      git: fakeGit({}).git,
      feedVersion: async () => '1.0.100',
      spawnScripts: (opts) => {
        spawned.push(opts.step)
        return fakeChild() as never
      },
      trees: t.trees
    })
    await publisher.publish('notes', { train: false, at: { sha: 'cd'.repeat(20), version: '1.0.544' } })
    await vi.waitFor(() => expect(t.made).toHaveLength(1))
    publisher.stop()
    expect(publisher.log.snapshot().text).toContain('== stop requested')
    release()
    await vi.waitFor(() => expect(publisher.log.status.phase).toBe('done'))
    expect(spawned).toEqual([])
    expect(publisher.log.status.exit).toBe(143)
    expect(t.dropped).toEqual([join(root, 'trees', 'publish-1.0.544')])
    // Stop with nothing running says nothing.
    const before = publisher.log.snapshot().text
    publisher.stop()
    expect(publisher.log.snapshot().text).toBe(before)
  })

  it('sweeps what an earlier publish left, and names the installed app a process runs from', async () => {
    const home = join(root, 'home')
    const checkout = checkoutAt(join(home, 'IdeaProjects', 'temp-code'))
    const t = fakeTrees()
    const publisher = new Publisher({ store: store(), home, git: fakeGit({}).git, feedVersion: async () => '1.0.100', trees: t.trees })
    await publisher.sweepTrees()
    expect(t.swept).toEqual([checkout])
    expect(installedAppOf('/Users/me/Applications/Docket.app/Contents/MacOS/Docket', 'darwin')).toBe('/Users/me/Applications/Docket.app')
    // A helper inside the bundle names the app itself, not the helper.
    expect(installedAppOf('/Applications/Docket.app/Contents/Frameworks/Docket Helper.app/Contents/MacOS/Docket Helper', 'darwin')).toBe('/Applications/Docket.app')
    // A dev run's Electron is no installed app; nor is anything off a Mac.
    expect(installedAppOf('/Users/me/tc/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron', 'darwin')).toBeNull()
    expect(installedAppOf('/usr/bin/node', 'darwin')).toBeNull()
    expect(installedAppOf('/Applications/Docket.app/Contents/MacOS/Docket', 'linux')).toBeNull()
  })

  it('long notes reach release.ts in a file, not argv or the environment; the file goes when the scripts close; a peer publish carries none', async () => {
    // A fake login shell on the real spawn path: it records its argv, its
    // environment's longest value and the notes file it was pointed at.
    const home = join(root, 'home')
    checkoutAt(join(home, 'IdeaProjects', 'temp-code'))
    const out = join(root, 'shell-out')
    mkdirSync(out)
    const shell = join(root, 'fake-shell')
    writeFileSync(
      shell,
      `#!/bin/sh\nn=$(ls "${out}" | wc -l | tr -d " ")\nprintf '%s\\n' "$@" > "${out}/argv-$n"\nenv | awk '{ if (length($0) > m) m = length($0) } END { print m }' > "${out}/env-$n"\nif [ -n "$TC_RELEASE_NOTES_FILE" ]; then cp "$TC_RELEASE_NOTES_FILE" "${out}/notes-$n"; echo "$TC_RELEASE_NOTES_FILE" > "${out}/path-$n"; fi\n`
    )
    chmodSync(shell, 0o755)
    const publisher = new Publisher({
      store: store(),
      home,
      shell,
      git: fakeGit({ tag: 'v1.0.270', subjects: ['one'] }).git,
      feedVersion: async () => '1.0.270',
      trees: { make: async () => ({ dir: home, drop: async () => {} }), sweep: async () => {} },
      env: { PATH: '/usr/bin:/bin', HOME: home }
    })
    const notes = Array.from({ length: 60 }, (_, i) => `Subject ${i} `.padEnd(3_000, 'x')).join('; ')
    await publisher.publish(notes)
    await vi.waitFor(() => expect(publisher.log.status.phase).toBe('done'))
    // Two scripts ran: the cut, with the notes file, then the publish, with none.
    expect(readdirSync(out).filter((f) => f.startsWith('argv-'))).toHaveLength(2)
    const argv = readFileSync(join(out, 'argv-0'), 'utf8').trim().split('\n')
    expect(argv[0]).toBe('-lc')
    expect(argv.every((a) => Buffer.byteLength(a) < 4096)).toBe(true)
    expect(Number(readFileSync(join(out, 'env-0'), 'utf8'))).toBeLessThan(4096)
    expect(readFileSync(join(out, 'notes-0'), 'utf8')).toBe(notes)
    const file = readFileSync(join(out, 'path-0'), 'utf8').trim()
    await vi.waitFor(() => expect(existsSync(file)).toBe(false))
    // A peer's publish of the release the box cut: no notes file at all.
    await publisher.publish(notes, { train: false })
    await vi.waitFor(() => expect(readdirSync(out).filter((f) => f.startsWith('argv-'))).toHaveLength(3))
    await vi.waitFor(() => expect(publisher.log.status.phase).toBe('done'))
    expect(readdirSync(out).filter((f) => f.startsWith('notes-'))).toHaveLength(1)
  })

  it('publishes without the train when a peer already cut the release, using that version for the target and feed check', async () => {
    const home = join(root, 'home')
    // Deliberately different from HEAD: no-train mode must use package.json, not n + 1.
    checkoutAt(join(home, 'IdeaProjects', 'temp-code'), 999)
    const children: FakeChild[] = []
    const spawned: { step: string; cwd: string }[] = []
    const make = (feed: string) => new Publisher({
      store: store(), home, git: fakeGit({ version: '1.0.273' }).git,
      feedVersion: async () => feed,
      trees: fakeTrees().trees,
      spawnScripts: (opts) => {
        spawned.push(opts)
        const child = fakeChild()
        children.push(child)
        return child as never
      }
    })
    await expect(make('1.0.273').publish('notes', { train: false })).rejects.toThrow('v1.0.273 is already published; the feed serves it')
    expect(spawned).toHaveLength(0)
    const publisher = make('1.0.272')
    const status = await publisher.publish('notes', { train: false })
    expect(status.target).toBe('v1.0.273')
    // With no commit named, the checkout's HEAD is the release; still in a clean tree of it.
    await vi.waitFor(() => expect(spawned).toEqual([expect.objectContaining({ cwd: join(root, 'trees', 'publish-1.0.273'), step: 'publish' })]))
    expect(releaseCommand('publish')).toBe(withToolPath('bun run release:publish'))
    expect(releaseCommand('cut')).toBe(withToolPath('bun scripts/release.ts --notes-file "$TC_RELEASE_NOTES_FILE"'))
    expect(releaseCommand('publish')).toMatch(/^for d in .*; export PATH; bun run release:publish$/)
    children[0].emit('exit', 0, null)
  })

  it('scriptsEnv drops what Electron, npm and the post-commit hook leak', () => {
    const env = scriptsEnv({ PATH: '/x', ELECTRON_RUN_AS_NODE: '1', npm_config_x: 'y', GIT_INDEX_FILE: '/i', NODE_ENV: 'production', TEMP_CODE_USER_DATA: '/d', HOME: '/h' })
    expect(env).toEqual({ PATH: '/x', HOME: '/h', TERM: 'dumb', NO_COLOR: '1', FORCE_COLOR: '0' })
  })

  it('subjectClause and notesFrom cut each subject to its first clause and skip the train\'s own commits', () => {
    expect(subjectClause('Mac bridge commands from a box no longer fill the Mac\'s screen: a command or job admitted')).toBe(
      'Mac bridge commands from a box no longer fill the Mac\'s screen'
    )
    expect(subjectClause('fix: typo')).toBe('fix: typo')
    expect(subjectClause('a'.repeat(50) + ' ' + 'b'.repeat(80))).toBe('a'.repeat(50) + '…')
    expect(notesFrom(['release: v273 — x', 'Second', 'The first clause: its detail'])).toBe('Second; The first clause')
    expect(notesFrom([])).toBe('')
  })
})

describe('handleHost', () => {
  it('routes host.log to the job and registers the close, and leaves other methods alone', async () => {
    const dir = triggerDir()
    const deploy = new DeployTrigger({ dir, version: '1.0.270', pollMs: 5 })
    const publish = new Publisher({ store: store(), home: root, git: fakeGit({}).git, feedVersion: async () => '1.0.100' })
    const offs: (() => void)[] = []
    const pushes: HostLogPush[] = []
    const caller = { connection: 9, send: (p: HostLogPush) => pushes.push(p), onClose: (off: () => void) => offs.push(off) }
    const req = (method: string, params?: unknown) => ClientRequestSchema.parse({ id: 'r', method, params })
    const log = await handleHost(req('host.log', { job: 'deploy' }), { deploy, publish }, caller)
    expect(log).toEqual({ handled: true, result: { text: '', status: expect.objectContaining({ phase: 'idle', job: 'deploy' }) } })
    expect(offs).toHaveLength(1)
    const started = await handleHost(req('host.deploy', { ref: 'master' }), { deploy, publish }, caller)
    expect(started.handled && (started.result as { phase: string }).phase).toBe('pending')
    expect(pushes.some((p) => p.reset)).toBe(true)
    offs[0]()
    deploy.log.append('after close')
    expect(pushes.some((p) => p.append === 'after close')).toBe(false)
    expect(await handleHost(req('host.deployStatus'), { deploy, publish }, caller)).toMatchObject({ handled: true, result: { installed: true, phase: 'pending' } })
    expect(await handleHost(req('catalog.get'), { deploy, publish }, caller)).toEqual({ handled: false })
    expect(await handleHost(req('host.log', { job: 'publish' }), { deploy, publish }, caller)).toMatchObject({ handled: true, result: { text: '' } })
    // A Windows host is never deployed: its status and deploy are refused, which hides its Deploy row.
    await expect(handleHost(req('host.deployStatus'), { deploy, publish }, caller, 'win32')).rejects.toThrow(DEPLOY_NOT_ON_WINDOWS)
    await expect(handleHost(req('host.deploy', { ref: 'master' }), { deploy, publish }, caller, 'win32')).rejects.toThrow(DEPLOY_NOT_ON_WINDOWS)
    expect(await handleHost(req('host.log', { job: 'deploy' }), { deploy, publish }, caller, 'win32')).toMatchObject({ handled: true })
    deploy.dispose()
  })
})

describe('Publisher: the update phase', () => {
  it('a green script is followed by the app fetching the version its total line names, as a phase of the same log; a red one is not', async () => {
    const home = join(root, 'home')
    checkoutAt(join(home, 'IdeaProjects', 'temp-code'), 272)
    const children: FakeChild[] = []
    let settle!: (outcome: 'ready' | 'error') => void
    const asked: string[] = []
    let now = 1000
    const publisher = new Publisher({
      store: store(),
      home,
      git: fakeGit({ tag: 'v1.0.270', subjects: ['one'] }).git,
      feedVersion: async () => '1.0.270',
      trees: fakeTrees().trees,
      spawnScripts: () => {
        const child = fakeChild()
        children.push(child)
        return child as never
      },
      selfUpdate: (version) => {
        asked.push(version)
        return new Promise((resolve) => (settle = resolve))
      },
      now: () => now
    })
    await publisher.publish('notes', { train: false, at: { sha: HEAD_SHA, version: '1.0.273' } })
    await vi.waitFor(() => expect(children.length).toBeGreaterThan(0))
    children[0].stdout.emit('data', 'phase › gate\nphase ✓ gate 71s\nphase ✓ total 4m12s 1.0.273\n')
    // The release is live at the total line: the update starts there, before the exit.
    expect(asked).toEqual(['1.0.273'])
    children[0].emit('exit', 0, null)
    // Still running: the job ends with the update phase.
    expect((await publisher.status()).phase).toBe('running')
    expect(publisher.log.snapshot().text).toContain('phase ✓ total 4m12s 1.0.273\nphase › update\n')
    now += 31_000
    settle('ready')
    await new Promise((r) => setTimeout(r, 0))
    expect((await publisher.status()).phase).toBe('done')
    expect((await publisher.status()).exit).toBe(0)
    expect(publisher.log.snapshot().text).toContain('phase ✓ update 31s\n')
    // A red script asks nothing.
    await publisher.publish('again', { train: false, at: { sha: HEAD_SHA, version: '1.0.273' } })
    await vi.waitFor(() => expect(children.length).toBeGreaterThan(1))
    children[1].emit('exit', 1, null)
    await vi.waitFor(() => expect(publisher.log.status.phase).toBe('done'))
    expect(asked).toEqual(['1.0.273'])
  })

  it('starts the update at the total line while the proofs run, keeps whole lines, and names a red row and its log', async () => {
    const home = join(root, 'home')
    checkoutAt(join(home, 'IdeaProjects', 'temp-code'), 272)
    const children: FakeChild[] = []
    const asked: string[] = []
    const publisher = new Publisher({
      store: store(),
      home,
      git: fakeGit({ tag: 'v1.0.270', subjects: ['one'] }).git,
      feedVersion: async () => '1.0.270',
      trees: fakeTrees().trees,
      spawnScripts: () => {
        const child = fakeChild()
        children.push(child)
        return child as never
      },
      selfUpdate: async (version) => {
        asked.push(version)
        return 'ready'
      }
    })
    await publisher.publish('notes', { train: false, at: { sha: HEAD_SHA, version: '1.0.273' } })
    await vi.waitFor(() => expect(children.length).toBeGreaterThan(0))
    // a line cut across two chunks is still one line
    children[0].stdout.emit('data', 'phase ✓ feed 2s\nphase ✓ total 3m1')
    expect(asked).toEqual([])
    children[0].stdout.emit('data', '0s 1.0.273\nphase › pro')
    expect(asked).toEqual(['1.0.273'])
    await new Promise((r) => setTimeout(r, 0))
    expect((await publisher.status()).phase).toBe('running')
    children[0].stdout.emit('data', 'ofs\nproof ✗ ios failed twice, log /g/logs/ios.log\nproof ✓ hub passed on the second try\nphase ✗ proofs 4m2s')
    children[0].emit('exit', 0, null)
    await new Promise((r) => setTimeout(r, 0))
    const text = publisher.log.snapshot().text
    expect(text).toContain('phase ✓ total 3m10s 1.0.273\nphase › update\nphase ✓ update')
    expect(text).toContain('phase › proofs\nproof ✗ ios failed twice, log /g/logs/ios.log\n')
    expect(text).toContain('phase ✗ proofs 4m2s\n== exited 0\n== The proofs after v1.0.273 are red: ios (failed twice, log /g/logs/ios.log). The release stays live.\n')
    expect(asked).toEqual(['1.0.273'])
    expect(await publisher.status()).toMatchObject({ phase: 'done', exit: 0 })
  })

  it('without a total line the target version is fetched; a skipped update is said so', async () => {
    const home = join(root, 'home')
    checkoutAt(join(home, 'IdeaProjects', 'temp-code'), 272)
    const children: FakeChild[] = []
    const asked: string[] = []
    const publisher = new Publisher({
      store: store(),
      home,
      git: fakeGit({ tag: 'v1.0.270', subjects: ['one'] }).git,
      feedVersion: async () => '1.0.270',
      trees: fakeTrees().trees,
      spawnScripts: () => {
        const child = fakeChild()
        children.push(child)
        return child as never
      },
      selfUpdate: async (version) => {
        asked.push(version)
        return 'current'
      }
    })
    await publisher.publish('notes', { train: false, at: { sha: HEAD_SHA, version: '1.0.273' } })
    await vi.waitFor(() => expect(children.length).toBeGreaterThan(0))
    children[0].emit('exit', 0, null)
    await new Promise((r) => setTimeout(r, 0))
    expect(asked).toEqual(['1.0.273'])
    expect(publisher.log.snapshot().text).toContain('phase – update skipped (current)\n')
    expect((await publisher.status()).phase).toBe('done')
  })
})
