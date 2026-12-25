import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CheckpointStore } from './checkpoint'
import { gitDiffIndex, wholeStatus } from './gitops'

/**
 * A send whose git gave no whole answer knows nothing of what the person had changed. That used to read as "nothing
 * was": the settle claimed their files for the agent, and Undo deleted them or put them back to HEAD.
 */
const roots: string[] = []
const PATH = process.env.PATH
afterEach(() => {
  process.env.PATH = PATH
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
const real = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()

/** What a git on PATH does instead: `status` alone answers badly where the others go on, as a cut answer does. */
const BAD = {
  'git fails': 'exit 1',
  'git is killed at its timeout': 'kill -TERM $$; sleep 5',
  'its status is cut inside a path': `case " $* " in *" status "*) ${real} "$@" | head -c -7;; *) exec ${real} "$@";; esac`,
  'its status is cut inside the first line': `case " $* " in *" status "*) ${real} "$@" | head -c 5;; *) exec ${real} "$@";; esac`,
  'its status is empty': `case " $* " in *" status "*) exit 0;; *) exec ${real} "$@";; esac`,
  'its status is something else': `case " $* " in *" status "*) printf '# branch.oid x\\0error: disk\\0';; *) exec ${real} "$@";; esac`
}

/** `linked`: the checkout is a worktree of a repository beside it, where `.git` is a file. */
function setup(linked = false) {
  const base = mkdtempSync(join(tmpdir(), 'tc-cp-gitfail-'))
  roots.push(base)
  const repo = join(base, 'repo')
  const main = linked ? join(base, 'main') : repo
  mkdirSync(main)
  mkdirSync(join(base, 'bin'))
  const git = (...args: string[]): string => execFileSync(real, ['-C', main, ...args], { encoding: 'utf8' })
  git('init', '-q', '-b', 'main')
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgSign', 'false']]) git('config', key, value)
  const write = (name: string, body: string): void => writeFileSync(join(repo, name), body)
  for (const name of ['a.txt', 'b.txt', 'his-edit.txt', 'his-too.txt']) writeFileSync(join(main, name), 'committed\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'init')
  if (linked) git('worktree', 'add', '-q', '-b', 'side', repo)
  const open = (): CheckpointStore => new CheckpointStore(join(base, 'checkpoints'))
  return {
    repo,
    open,
    write,
    /** The person's: an edit and a new file nobody touches, and one the agent's tool edits after them. */
    hisWork: () => {
      for (const name of ['his-edit.txt', 'his-too.txt', 'his-new.txt', 'zz-his-new.txt']) write(name, `his ${name}\n`)
    },
    /** Their files that no longer hold their bytes. */
    lost: () => ['his-edit.txt', 'his-new.txt', 'zz-his-new.txt'].filter((name) => !existsSync(join(repo, name)) || readFileSync(join(repo, name), 'utf8') !== `his ${name}\n`),
    read: (name: string): string | null => (existsSync(join(repo, name)) ? readFileSync(join(repo, name), 'utf8') : null),
    without: async (script: string, run: () => Promise<unknown>): Promise<void> => {
      writeFileSync(join(base, 'bin', 'git'), `#!/bin/sh\n${script}\n`)
      chmodSync(join(base, 'bin', 'git'), 0o755)
      process.env.PATH = `${join(base, 'bin')}:${PATH}`
      try {
        await run()
      } finally {
        process.env.PATH = PATH
      }
    },
    shown: async (store: CheckpointStore) => {
      const { files, left } = await store.status('s1', repo)
      return { files: files.map((f) => f.relative), left: left ?? 0 }
    },
    complete: () => (JSON.parse(readFileSync(join(base, 'checkpoints', 's1', 'manifest.json'), 'utf8')) as { complete?: boolean }).complete
  }
}

for (const [what, script] of Object.entries(BAD)) {
  describe(`when ${what}`, () => {
    it('at the first send, nothing of that turn is claimed or undone, and a later send makes the baseline whole', async () => {
      const t = setup()
      t.hisWork()
      await t.without(script, () => t.open().ensure('s1', t.repo))
      expect(t.complete()).toBe(false)
      // The turn, over a restart: a file of its own, and one of the person's, by its tool; another by its shell.
      let store = t.open()
      for (const name of ['a.txt', 'his-too.txt', 'shell.txt']) t.write(name, 'agent\n')
      await store.capture('s1', t.repo, ['a.txt', 'his-too.txt'])
      await store.sync('s1', t.repo)
      expect(await t.shown(store)).toEqual({ files: [], left: 2 })
      for (const name of ['his-edit.txt', 'his-new.txt', 'his-too.txt', 'a.txt']) await store.undo('s1', t.repo, name)
      expect([t.lost(), t.read('his-too.txt')]).toEqual([[], 'agent\n'])

      await store.ensure('s1', t.repo)
      expect(t.complete()).toBe(true)
      for (const name of ['b.txt', 'made.txt']) t.write(name, 'agent\n')
      await store.sync('s1', t.repo)
      expect(await t.shown(store)).toEqual({ files: ['b.txt', 'made.txt'], left: 2 })
      store = t.open()
      await store.undo('s1', t.repo)
      expect([t.lost(), t.read('his-too.txt'), t.read('shell.txt'), t.read('b.txt'), t.read('made.txt')]).toEqual([[], 'agent\n', 'agent\n', 'committed\n', null])
    })

    it('and Undo all straight after it leaves everything', async () => {
      const t = setup()
      t.hisWork()
      const store = t.open()
      await t.without(script, () => store.ensure('s1', t.repo))
      t.write('a.txt', 'agent\n')
      await store.capture('s1', t.repo, ['a.txt'])
      await store.sync('s1', t.repo)
      await store.undo('s1', t.repo)
      expect([t.lost(), t.read('a.txt')]).toEqual([[], 'agent\n'])
    })

    it('at a later send, the turns before it are still undone and the rest is left', async () => {
      const t = setup()
      let store = t.open()
      await store.ensure('s1', t.repo)
      t.write('a.txt', 'agent\n')
      await store.sync('s1', t.repo)
      t.hisWork()
      await t.without(script, () => store.ensure('s1', t.repo))
      expect(t.complete()).toBe(false)
      store = t.open()
      for (const name of ['his-too.txt', 'shell.txt']) t.write(name, 'agent\n')
      await store.capture('s1', t.repo, ['his-too.txt'])
      await store.sync('s1', t.repo)
      expect(await t.shown(store)).toEqual({ files: ['a.txt'], left: 1 })
      for (const name of ['his-edit.txt', 'his-new.txt', 'his-too.txt']) await store.undo('s1', t.repo, name)
      await store.undo('s1', t.repo)
      expect([t.lost(), t.read('his-too.txt'), t.read('shell.txt'), t.read('a.txt')]).toEqual([[], 'agent\n', 'agent\n', 'committed\n'])
    })

    it("at a turn's end, the paths its tools named are kept and nothing more is claimed", async () => {
      const t = setup()
      const store = t.open()
      await store.ensure('s1', t.repo)
      for (const name of ['a.txt', 'b.txt', 'new.txt']) t.write(name, 'agent\n')
      await t.without(script, () => store.record('s1', t.repo, [{ relative: 'a.txt', inHead: true }], { sync: true }))
      expect(await t.shown(store)).toEqual({ files: ['a.txt'], left: 0 })
    })

    it('the panels still read an empty list, not a failure', async () => {
      const t = setup()
      await t.without(script, () => expect(gitDiffIndex(t.repo)).resolves.toMatchObject({ files: [] }))
      await t.without(script, () => expect(gitDiffIndex(t.repo, { whole: true })).rejects.toThrow())
    })
  })
}

/** How git answers badly at Undo itself: each of its commands, or the one named. */
const AT_UNDO = {
  ...BAD,
  'only its look at HEAD fails': `case " $* " in *" cat-file "*|*" ls-tree "*) exit 128;; *) exec ${real} "$@";; esac`,
  'its look at HEAD is empty': `case " $* " in *" cat-file "*|*" ls-tree "*) exit 0;; *) exec ${real} "$@";; esac`,
  'its look at HEAD is cut': `case " $* " in *" cat-file "*|*" ls-tree "*) ${real} "$@" | head -c 3;; *) exec ${real} "$@";; esac`,
  'only putting files back fails': `case " $* " in *" restore "*) exit 128;; *) exec ${real} "$@";; esac`
}

for (const [what, script] of Object.entries(AT_UNDO)) {
  it(`Undo when ${what} changes nothing on disk, says so, and works once git answers`, async () => {
    const t = setup()
    t.write('his-edit.txt', 'his his-edit.txt\n')
    const store = t.open()
    await store.ensure('s1', t.repo)
    // An edit, a new file, one the agent committed, one staged, a deleted one, and the person's edited after them.
    for (const name of ['a.txt', 'new.txt', 'staged.txt', 'committed.txt', 'his-edit.txt']) t.write(name, 'agent\n')
    execFileSync(real, ['-C', t.repo, 'add', 'staged.txt', 'committed.txt'])
    execFileSync(real, ['-C', t.repo, 'commit', '-q', '-m', 'agent', 'committed.txt'])
    rmSync(join(t.repo, 'b.txt'))
    await store.record('s1', t.repo, ['a.txt', 'new.txt', 'staged.txt', 'committed.txt', 'his-edit.txt', 'b.txt'].map((relative) => ({ relative, inHead: null })), { sync: true })
    const names = ['a.txt', 'b.txt', 'new.txt', 'staged.txt', 'committed.txt', 'his-edit.txt']
    const agents = names.map((name) => t.read(name))
    expect(agents).toEqual(['agent\n', null, 'agent\n', 'agent\n', 'agent\n', 'agent\n'])
    const status = (): string => execFileSync(real, ['-C', t.repo, 'status', '--porcelain'], { encoding: 'utf8' })
    const staged = status()

    await t.without(script, async () => {
      for (const one of ['a.txt', 'b.txt', undefined]) {
        await expect(store.undo('s1', t.repo, one), String(one)).rejects.toThrow('Git failed in repo, so nothing there was changed')
        expect([names.map((name) => t.read(name)), status()], String(one)).toEqual([agents, staged])
      }
      // The committed file is no change any more: at worst nothing is said of it, and it stays.
      await store.undo('s1', t.repo, 'committed.txt').catch(() => null)
      expect(t.read('committed.txt')).toBe('agent\n')
    })
    expect((await t.shown(store)).files).toEqual(['a.txt', 'b.txt', 'his-edit.txt', 'new.txt', 'staged.txt'])
    await store.undo('s1', t.repo)
    expect(names.map((name) => t.read(name))).toEqual(['committed\n', 'committed\n', null, null, 'agent\n', 'his his-edit.txt\n'])
    expect(status()).toBe(' M his-edit.txt\n')
  })
}

it('the refusal names the folder and says nothing there was changed', async () => {
  const t = setup()
  const store = t.open()
  await store.ensure('s1', t.repo)
  t.write('a.txt', 'agent\n')
  await store.sync('s1', t.repo)
  await t.without('echo "fatal: disk" >&2; exit 128', () => expect(store.undo('s1', t.repo)).rejects.toThrow('Git failed in repo, so nothing there was changed (fatal: disk)'))
})

it('Undo knows what HEAD holds: a submodule stays, a file marked for adding goes, with no commit all new ones go', async () => {
  const t = setup()
  const lib = setup()
  const git = (...args: string[]): string => execFileSync(real, ['-C', t.repo, '-c', 'protocol.file.allow=always', ...args], { encoding: 'utf8', stdio: 'pipe' })
  git('submodule', '--quiet', 'add', lib.repo, 'sub')
  git('commit', '-q', '-m', 'sub')
  const store = t.open()
  await store.ensure('s1', t.repo)
  t.write('sub/a.txt', 'agent\n')
  t.write('intent.txt', 'agent\n')
  git('add', '-N', 'intent.txt')
  await store.sync('s1', t.repo)
  expect((await t.shown(store)).files).toEqual(['intent.txt', 'sub'])
  await store.undo('s1', t.repo)
  expect([t.read('intent.txt'), t.read('sub/a.txt')]).toEqual([null, 'agent\n'])

  const base = mkdtempSync(join(tmpdir(), 'tc-cp-gitfail-'))
  roots.push(base)
  mkdirSync(join(base, 'dir'))
  execFileSync(real, ['-C', join(base, 'dir'), 'init', '-q'])
  const fresh = new CheckpointStore(join(base, 'checkpoints'))
  await fresh.ensure('s1', join(base, 'dir'))
  writeFileSync(join(base, 'dir', 'new.txt'), 'agent\n')
  await fresh.sync('s1', join(base, 'dir'))
  await fresh.undo('s1', join(base, 'dir'))
  expect(existsSync(join(base, 'dir', 'new.txt'))).toBe(false)
})

it('a file the agent renamed with git: Undo runs, and gives the old name back', async () => {
  const t = setup()
  const store = t.open()
  await store.ensure('s1', t.repo)
  execFileSync(real, ['-C', t.repo, 'mv', 'a.txt', 'renamed.txt'])
  await store.sync('s1', t.repo)
  await store.undo('s1', t.repo)
  expect([t.read('a.txt'), t.read('renamed.txt')]).toEqual(['committed\n', null])
})

/** A worktree's `.git` file, spoiled as a full table of open files, a permission or a slow disk would. */
const SPOILED = {
  'may not be read': (path: string) => {
    chmodSync(path, 0)
    expect(() => readFileSync(path)).toThrow('EACCES')
  },
  'is empty': (path: string) => writeFileSync(path, '')
}
const root = process.getuid?.() === 0

for (const [what, spoil] of Object.entries(SPOILED)) {
  // chmod 0 stops nobody who is root: there the run reports these as skipped.
  describe.skipIf(root && what === 'may not be read')(`in a worktree whose .git ${what}`, () => {
    const spoiled = async (repo: string, run: () => Promise<unknown>): Promise<void> => {
      const path = join(repo, '.git')
      const line = readFileSync(path, 'utf8')
      spoil(path)
      try {
        await run()
      } finally {
        chmodSync(path, 0o644)
        writeFileSync(path, line)
      }
    }

    it("at a send, no file of the person's is claimed or undone", async () => {
      const t = setup(true)
      t.hisWork()
      let store = t.open()
      await spoiled(t.repo, () => store.ensure('s1', t.repo))
      expect(t.complete()).toBe(false)
      store = t.open()
      for (const name of ['a.txt', 'new.txt']) t.write(name, 'agent\n')
      await store.capture('s1', t.repo, ['a.txt', 'new.txt'])
      await store.sync('s1', t.repo)
      expect(await t.shown(store)).toEqual({ files: [], left: 2 })
      for (const name of ['his-edit.txt', 'his-new.txt', undefined]) await store.undo('s1', t.repo, name)
      expect([t.lost(), t.read('a.txt'), t.read('new.txt')]).toEqual([[], 'agent\n', 'agent\n'])
    })

    it("at a turn's end, nothing but the paths its tools named is claimed", async () => {
      const t = setup(true)
      const store = t.open()
      await store.ensure('s1', t.repo)
      for (const name of ['a.txt', 'b.txt']) t.write(name, 'agent\n')
      await spoiled(t.repo, () => store.record('s1', t.repo, [{ relative: 'a.txt', inHead: true }], { sync: true }))
      expect((await t.shown(store)).files).toEqual(['a.txt'])
    })

    for (const when of ['before Undo', 'right after git listed the checkout']) {
      it(`${when}, nothing is deleted or reverted, and Undo works once it is back`, async () => {
        const t = setup(true)
        t.hisWork()
        const store = t.open()
        await store.ensure('s1', t.repo)
        for (const name of ['a.txt', 'new.txt']) t.write(name, 'agent\n')
        await store.sync('s1', t.repo)
        const path = join(t.repo, '.git')
        const listed = `case " $* " in *" status "*) ${real} "$@"; ${what === 'is empty' ? `: > "${path}"` : `chmod 0 "${path}"`};; *) exec ${real} "$@";; esac`
        for (const one of ['a.txt', 'new.txt', undefined]) {
          const undo = () => expect(store.undo('s1', t.repo, one), String(one)).rejects.toThrow('nothing there was changed')
          if (when === 'before Undo') await spoiled(t.repo, undo)
          else {
            const line = readFileSync(path, 'utf8')
            await t.without(listed, undo)
            chmodSync(path, 0o644)
            writeFileSync(path, line)
          }
          expect([t.lost(), t.read('a.txt'), t.read('new.txt')], String(one)).toEqual([[], 'agent\n', 'agent\n'])
        }
        expect(await t.shown(store)).toEqual({ files: ['a.txt', 'new.txt'], left: 0 })
        await store.undo('s1', t.repo)
        expect([t.lost(), t.read('his-too.txt'), t.read('a.txt'), t.read('new.txt')]).toEqual([[], 'his his-too.txt\n', 'committed\n', null])
      })
    }
  })
}

it('a project reached through a link is looked for where git looks, at what the link names', async () => {
  const t = setup()
  mkdirSync(join(t.repo, 'app'))
  symlinkSync(join(t.repo, 'app'), join(t.repo, '..', 'link'))
  await t.without('exit 1', () => t.open().ensure('s1', join(t.repo, '..', 'link')))
  expect(t.complete()).toBe(false)
})

it("a folder of no repository works as before: a new file the thread named goes, the person's stay", async () => {
  const base = mkdtempSync(join(tmpdir(), 'tc-cp-gitfail-'))
  roots.push(base)
  const dir = join(base, 'dir')
  mkdirSync(dir)
  writeFileSync(join(dir, 'his.txt'), 'his\n')
  const store = new CheckpointStore(join(base, 'checkpoints'))
  await store.ensure('s1', dir)
  // Named before the write, as a tool's call is.
  await store.capture('s1', dir, ['new.txt'])
  writeFileSync(join(dir, 'new.txt'), 'agent\n')
  await store.sync('s1', dir)
  expect((await store.status('s1', dir)).files.map((f) => f.relative)).toEqual(['new.txt'])
  await store.undo('s1', dir)
  expect([existsSync(join(dir, 'new.txt')), readFileSync(join(dir, 'his.txt'), 'utf8')]).toEqual([false, 'his\n'])
})

it('nothing changed is an answer: a clean checkout, one with no commit, and a folder of no repository are whole', async () => {
  const t = setup()
  await t.open().ensure('s1', t.repo)
  expect(t.complete()).toBe(true)
  for (const init of [true, false]) {
    const base = mkdtempSync(join(tmpdir(), 'tc-cp-gitfail-'))
    roots.push(base)
    const dir = join(base, 'dir')
    mkdirSync(dir)
    if (init) execFileSync(real, ['-C', dir, 'init', '-q'])
    const store = new CheckpointStore(join(base, 'checkpoints'))
    await store.ensure('s1', dir)
    expect(JSON.parse(readFileSync(join(base, 'checkpoints', 's1', 'manifest.json'), 'utf8')).complete).toBe(true)
  }
})

it('a whole status holds any path git can write', () => {
  const change = '1 .M N... 100644 100644 100644 0123 0123 '
  const fields = ['# branch.oid (initial)', '# branch.head main', '# stash 2', `${change}a b`, `${change}new\nline`, 'u UU N... 100644 100644 100644 100644 01 02 03  lead', '? \n', '? 1 M. x']
  const out = fields.map((field) => `${field}\0`).join('')
  expect(wholeStatus(out)).toBe(out)
  for (const bad of ['', '\0', out.slice(0, -1), `${out}\0`, `${out}1 .M N... 100644\0`, `${out}? \0`, out.slice(out.indexOf('\0') * 3)]) expect(() => wholeStatus(bad)).toThrow()
})
