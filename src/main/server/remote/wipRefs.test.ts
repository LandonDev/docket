import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WipPutParams } from '@shared/contract-wip'
import type { SessionMeta } from '@shared/events'
import { WIP_AT_ONCE, WIP_REF_PREFIX, WipMirror, WipRefs, candidatesOf, packOf, snapshot, wipGit, wipSecret, type WipGit } from './wipRefs'

/** Work in progress kept on the box (docs/box.md "Work in progress on the box"), on scratch repositories. */

let root: string
let work: string
let box: string

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
  }).trim()
const write = (path: string, body: string): void => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, body)
}
/** A pack's object count, from its header. */
const objectsIn = (pack: Buffer): number => pack.readUInt32BE(8)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'wip-test-'))
  work = join(root, 'work')
  mkdirSync(work)
  git(work, 'init', '-q', '-b', 'main')
  write(join(work, 'a.txt'), 'one\n')
  write(join(work, '.gitignore'), 'build/\n')
  write(join(work, 'config', '.npmrc'), 'registry=https://example.test\n')
  git(work, 'add', '-A')
  git(work, 'commit', '-q', '-m', 'first')
  // The box's own checkout of the project, cloned before the thread's work.
  git(root, 'clone', '-q', work, 'box')
  box = join(root, 'box')
  git(work, 'checkout', '-q', '-b', 'thread-branch')
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

const mirrorFor = () => new WipMirror({ root: join(root, 'data', 'wip'), checkoutOf: (key) => (key === 'proj' ? box : null) })
const mirrorRepo = (): string => join(root, 'data', 'wip', 'proj.git')
const inMirror = (...args: string[]): string => git(mirrorRepo(), `--git-dir=${mirrorRepo()}`, ...args)

describe('wipSecret', () => {
  it('names keys, credential files and .env, and passes an example env', () => {
    for (const p of ['.env', 'app/.env.local', '.env.production', 'id_ed25519', 'certs/server.pem', '.npmrc', 'auth.json', 'x/release.keystore'])
      expect(wipSecret(p), p).toBe(true)
    for (const p of ['.env.example', '.env.sample', 'src/env.ts', 'README.md', 'keys.ts']) expect(wipSecret(p), p).toBe(false)
  })
})

describe('snapshot', () => {
  it('captures uncommitted and new work, leaves out ignored and secret files, and changes nothing local', async () => {
    write(join(work, 'a.txt'), 'two\n')
    write(join(work, 'new.txt'), 'fresh\n')
    write(join(work, 'build', 'out.log'), 'ignored\n')
    write(join(work, '.env'), 'TOKEN=hunter2\n')
    write(join(work, 'certs', 'server.pem'), 'PRIVATE\n')
    write(join(work, 'config', '.npmrc'), '//registry/:_authToken=hunter2\n')
    git(work, 'add', 'new.txt') // one staged, the rest not
    const index = join(work, '.git', 'index')
    const status = git(work, 'status', '--porcelain', '--ignored') // may refresh the index: read it after
    // A hook that would mark the repo if anything ran one.
    const marker = join(root, 'hook-ran')
    for (const hook of ['post-index-change', 'pre-commit', 'post-commit', 'reference-transaction']) {
      write(join(work, '.git', 'hooks', hook), `#!/bin/sh\ntouch ${marker}\n`)
      chmodSync(join(work, '.git', 'hooks', hook), 0o755)
    }
    const before = { index: readFileSync(index), mtime: statSync(index).mtimeMs, status, refs: git(work, 'for-each-ref'), head: git(work, 'rev-parse', 'HEAD') }

    const snap = await snapshot(work)

    expect(snap).not.toBeNull()
    expect(snap!.branch).toBe('thread-branch')
    expect(snap!.commit).not.toBe(snap!.head)
    expect(git(work, 'show', `${snap!.commit}:a.txt`)).toBe('two')
    expect(git(work, 'show', `${snap!.commit}:new.txt`)).toBe('fresh')
    const files = git(work, 'ls-tree', '-r', '--name-only', snap!.commit).split('\n')
    expect(files).not.toContain('build/out.log')
    expect(files).not.toContain('.env')
    expect(files).not.toContain('certs/server.pem')
    // A secret HEAD tracks keeps HEAD's copy.
    expect(git(work, 'show', `${snap!.commit}:config/.npmrc`)).toBe('registry=https://example.test')
    expect(snap!.leftOut.sort()).toEqual(['.env', 'certs/server.pem', 'config/.npmrc'])

    expect(readFileSync(index).equals(before.index)).toBe(true)
    expect(statSync(index).mtimeMs).toBe(before.mtime)
    expect(existsSync(join(work, '.git', 'index.lock'))).toBe(false)
    expect(git(work, '--no-optional-locks', 'status', '--porcelain', '--ignored')).toBe(before.status)
    expect(git(work, 'for-each-ref')).toBe(before.refs)
    expect(git(work, 'rev-parse', 'HEAD')).toBe(before.head)
    expect(git(work, 'stash', 'list')).toBe('')
    expect(existsSync(marker)).toBe(false)
  })

  it('sees an edit of the same size made in the second the index was written', async () => {
    git(work, 'add', '-A') // the index written now, a.txt's stat cached
    write(join(work, 'a.txt'), 'two\n') // as many bytes, likely the same second
    const snap = (await snapshot(work))!
    expect(git(work, 'show', `${snap.commit}:a.txt`)).toBe('two')
  })

  it('is HEAD itself when nothing is uncommitted', async () => {
    const snap = await snapshot(work)
    expect(snap!.commit).toBe(snap!.head)
  })

  it('takes nothing on the default branch or a detached head', async () => {
    git(work, 'checkout', '-q', 'main')
    expect(await snapshot(work)).toBeNull()
    git(work, 'checkout', '-q', '--detach')
    expect(await snapshot(work)).toBeNull()
  })
})

describe('the pack and the mirror', () => {
  it('sets the ref from a pack of what the box lacks, and a second pack holds only what is new', async () => {
    write(join(work, 'a.txt'), 'two\n')
    write(join(work, 'deep', 'b.txt'), 'bee\n')
    const mirror = mirrorFor()
    const first = (await snapshot(work))!
    const have1 = await mirror.have('proj', await candidatesOf(work, first.head, null))
    expect(have1).toEqual([first.head]) // the box's checkout already holds the branch's base
    const pack1 = await packOf(work, first.commit, have1)
    await mirror.put({ ask: 'put', from: 'mac', project: 'proj', thread: 't1', commit: first.commit, base: have1, sendId: 's1', part: 0, parts: 1, data: pack1.toString('base64') })
    expect(inMirror('rev-parse', `${WIP_REF_PREFIX}t1`)).toBe(first.commit)
    expect(inMirror('show', `${WIP_REF_PREFIX}t1:deep/b.txt`)).toBe('bee')
    // The box's own checkout is not touched.
    expect(git(box, 'for-each-ref', 'refs/docket')).toBe('')

    write(join(work, 'a.txt'), 'three\n')
    const second = (await snapshot(work))!
    const have2 = await mirror.have('proj', await candidatesOf(work, second.head, first.commit))
    expect(have2).toContain(first.commit)
    const pack2 = await packOf(work, second.commit, have2)
    // The commit, the root tree and a.txt's blob; deep/ is the box's already.
    expect(objectsIn(pack2)).toBe(3)
    expect(pack2.length).toBeLessThan(pack1.length)
    await mirror.put({ ask: 'put', from: 'mac', project: 'proj', thread: 't1', commit: second.commit, base: have2, sendId: 's2', part: 0, parts: 1, data: pack2.toString('base64') })
    expect(inMirror('show', `${WIP_REF_PREFIX}t1:a.txt`)).toBe('three')
  })

  it('refuses a pack that does not reach the commit', async () => {
    write(join(work, 'a.txt'), 'two\n')
    const snap = (await snapshot(work))!
    const mirror = mirrorFor()
    await expect(mirror.put({ ask: 'put', from: 'mac', project: 'proj', thread: 't1', commit: snap.commit, base: [], sendId: 's', part: 0, parts: 0, data: '' })).rejects.toThrow()
    expect(() => inMirror('rev-parse', '--verify', '-q', `${WIP_REF_PREFIX}t1`)).toThrow()
  })

  it('assembles a pack sent in parts', async () => {
    write(join(work, 'a.txt'), 'two\n')
    const snap = (await snapshot(work))!
    const mirror = mirrorFor()
    const pack = await packOf(work, snap.commit, [snap.head])
    const half = Math.ceil(pack.length / 2)
    const base = { ask: 'put' as const, from: 'mac', project: 'proj', thread: 't1', commit: snap.commit, base: [snap.head], sendId: 's', parts: 2 }
    expect(await mirror.put({ ...base, part: 0, data: pack.subarray(0, half).toString('base64') })).toEqual({ ok: true, stored: false })
    expect(await mirror.put({ ...base, part: 1, data: pack.subarray(half).toString('base64') })).toEqual({ ok: true, stored: true })
    expect(inMirror('rev-parse', `${WIP_REF_PREFIX}t1`)).toBe(snap.commit)
  })
})

describe('WipRefs', () => {
  const meta = (over: Partial<SessionMeta> = {}): SessionMeta => ({ id: 't1', cwd: work, status: 'idle', masterId: 'm1', projectId: 'p', ...over }) as SessionMeta

  function harness(m: SessionMeta, boxUp = true) {
    const mirror = mirrorFor()
    const settings = new Map<string, string>()
    const calls: WipPutParams['ask'][] = []
    let up = boxUp
    let current = m
    const refs = new WipRefs({
      environmentId: 'mac',
      box: () => (up ? { request: (p) => (calls.push(p.ask), mirror.handle(p)) } : null),
      projectOf: () => 'proj',
      get: () => current,
      getSetting: (k) => settings.get(k) ?? null,
      setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)),
      debounceMs: 0
    })
    return { refs, calls, settings, setUp: (v: boolean) => (up = v), set: (n: SessionMeta) => (current = n) }
  }
  const refOf = (): string | null => {
    try {
      return inMirror('rev-parse', '--verify', '-q', `${WIP_REF_PREFIX}t1`)
    } catch {
      return null
    }
  }

  it('sends at a settle, sends nothing when nothing changed, and drops the ref at landing', async () => {
    write(join(work, 'a.txt'), 'two\n')
    const h = harness(meta())
    h.refs.onMeta(meta({ status: 'running' }))
    h.refs.onMeta(meta({ status: 'idle' }))
    await expect.poll(() => h.settings.has('wip.sent.t1')).toBe(true)
    await h.refs.send('t1') // waits out the settle's own send
    expect(inMirror('show', `${WIP_REF_PREFIX}t1:a.txt`)).toBe('two')

    h.calls.length = 0
    await h.refs.send('t1')
    expect(h.calls).toEqual([])

    await h.refs.drop('t1')
    expect(refOf()).toBeNull()
    expect(h.settings.size).toBe(0)
  })

  it('keeps a drop while the box is out of reach and sends it when the link comes up', async () => {
    const h = harness(meta())
    await h.refs.send('t1')
    expect(refOf()).not.toBeNull()
    h.setUp(false)
    await h.refs.drop('t1')
    expect(refOf()).not.toBeNull()
    h.setUp(true)
    await h.refs.flush()
    expect(refOf()).toBeNull()
  })

  it('drops the ref when the thread is archived', async () => {
    const h = harness(meta())
    await h.refs.send('t1')
    h.refs.onMeta(meta({ archived: true }))
    await expect.poll(refOf).toBeNull()
  })

  it('keeps protected batch members out of the mirror even when the batch predates the mark', async () => {
    const link = { by: 'thread' as const, host: 'box', workspaceId: 'job' }
    for (const m of [meta({ linkFrom: link }), meta({ linkFrom: { ...link, projectSector: 'purdue' } }), meta({ projectPress: true }), meta({ farStarter: 'project' })]) {
      const h = harness(m)
      await h.refs.send(m.id)
      expect(h.calls).toEqual([])
    }
    expect(refOf()).toBeNull()
  })

  it('checks again if a message marks the member while the box answers', async () => {
    const m = meta()
    const asks: string[] = []
    const refs = new WipRefs({
      environmentId: 'mac', projectOf: () => 'proj', get: () => m, getSetting: () => null, setSetting: () => {},
      notesOf: () => 'private notes',
      box: () => ({ request: async p => {
        asks.push(p.ask)
        m.projectPress = true
        return { have: [] }
      } })
    })
    await refs.send(m.id)
    expect(asks).toEqual(['have'])
  })

  it('sends nothing for a thread outside a batch, a master, a Work thread, or one on the default branch', async () => {
    write(join(work, 'a.txt'), 'two\n')
    for (const m of [meta({ masterId: null }), meta({ isMaster: true }), meta({ scope: 'work' })]) {
      const h = harness(m)
      await h.refs.send('t1')
      expect(h.calls).toEqual([])
    }
    git(work, 'checkout', '-q', 'main')
    const h = harness(meta())
    await h.refs.send('t1')
    expect(h.calls).toEqual([])
  })

  it('a thread recorded in the shared checkout is sent from the worktree it made, and its notes name work left behind', async () => {
    git(work, 'checkout', '-q', 'main')
    const tree = join(root, 'own-tree')
    git(work, 'worktree', 'add', '-q', '-b', 'own-branch', tree)
    write(join(tree, 'a.txt'), 'mine\n')
    const mirror = new WipMirror({ root: join(root, 'data', 'wip'), checkoutOf: (key) => (key === 'proj' ? box : null) })
    const settings = new Map<string, string>()
    const refs = new WipRefs({
      environmentId: 'mac',
      box: () => ({ request: (p) => mirror.handle(p) }),
      projectOf: () => 'proj',
      get: () => meta(),
      folderOf: async () => ({ folder: tree, left: ['/work/second'] }),
      notesOf: () => '## Goal',
      getSetting: (k) => settings.get(k) ?? null,
      setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)),
      debounceMs: 0
    })
    await refs.send('t1')
    expect(inMirror('show', `${WIP_REF_PREFIX}t1:a.txt`)).toBe('mine')
    expect(JSON.parse(settings.get('wip.sent.t1')!).notes).toMatch(/^## Goal[^]*\/work\/second/)
  })

  it('on the box, a thread in a worktree of the checkout the mirror borrows from is set with no pack', async () => {
    // The thread works in a worktree of the box's own checkout: its snapshot's objects are the mirror's already.
    const tree = join(root, 'box-thread')
    git(box, 'worktree', 'add', '-q', '-b', 'box-branch', tree)
    write(join(tree, 'a.txt'), 'local\n')
    const ran: string[] = []
    const counted: WipGit = (cwd, args, opts) => (ran.push(args.filter((a) => !a.startsWith('-')).join(' ')), wipGit(cwd, args, opts))
    const mirror = new WipMirror({ root: join(root, 'data', 'wip'), checkoutOf: (key) => (key === 'proj' ? box : null), git: counted })
    const settings = new Map<string, string>()
    const refs = new WipRefs({
      environmentId: 'box',
      box: () => ({ local: true, request: (p) => mirror.handle(p) }),
      projectOf: () => 'proj',
      get: () => meta({ cwd: tree }),
      getSetting: (k) => settings.get(k) ?? null,
      setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)),
      git: counted,
      debounceMs: 0
    })
    await refs.send('t1')
    expect(inMirror('show', `${WIP_REF_PREFIX}t1:a.txt`)).toBe('local')
    expect(ran.filter((a) => /pack-objects|index-pack|merge-base|for-each-ref/.test(a))).toEqual([])
    // A thread in a clone of its own still sends a pack.
    write(join(work, 'a.txt'), 'two\n')
    ran.length = 0
    const other = new WipRefs({ environmentId: 'box', box: () => ({ local: true, request: (p) => mirror.handle(p) }), projectOf: () => 'proj', get: () => meta({ id: 't2', cwd: work }), getSetting: () => null, setSetting: () => {}, git: counted, debounceMs: 0 })
    await other.send('t2')
    expect(inMirror('show', `${WIP_REF_PREFIX}t2:a.txt`)).toBe('two')
    expect(ran.some((a) => a.includes('pack-objects'))).toBe(true)
  })

  it('two first snapshots set up the shared mirror once', async () => {
    let starts = 0
    const mirror = new WipMirror({
      root: join(root, 'data', 'wip'),
      checkoutOf: () => box,
      git: (cwd, args, opts) => {
        if (args[0] === 'rev-parse') starts++
        return wipGit(cwd, args, opts)
      }
    })
    const paths = await Promise.all([mirror.mirrorOf('proj'), mirror.mirrorOf('proj')])
    expect(paths).toEqual([mirrorRepo(), mirrorRepo()])
    expect(starts).toBe(1)
    expect(inMirror('config', 'gc.pruneExpire')).toBe('1.day.ago')
  })

  it(`runs at most ${WIP_AT_ONCE} snapshots at once, and every settle is still sent`, async () => {
    write(join(work, 'a.txt'), 'two\n')
    const mirror = mirrorFor()
    const settings = new Map<string, string>()
    let now = 0
    let most = 0
    const refs = new WipRefs({
      environmentId: 'mac',
      box: () => ({
        request: async (p) => {
          if (p.ask !== 'have') return mirror.handle(p)
          most = Math.max(most, ++now)
          await new Promise((r) => setTimeout(r, 30))
          now--
          return mirror.handle(p)
        }
      }),
      projectOf: () => 'proj',
      get: (id) => meta({ id }),
      getSetting: (k) => settings.get(k) ?? null,
      setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)),
      debounceMs: 0
    })
    const ids = ['t1', 't2', 't3', 't4', 't5']
    await Promise.all(ids.map((id) => refs.send(id)))
    expect(most).toBe(WIP_AT_ONCE)
    for (const id of ids) expect(settings.has(`wip.sent.${id}`)).toBe(true)
  })
})
