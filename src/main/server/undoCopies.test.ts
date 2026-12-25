import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { CheckpointStore, inHeadMany, listTracked } from './checkpoint'
import { CheckpointTurns } from './checkpointTurns'
import { KEEP_MS, keepBeforeUndo, sweepUndoCopies } from './undoCopies'

/** Undo's net: whatever its plan is wrong about, every byte on disk just before it is on disk after it or in the copies' folder. */
const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
const temp = (): string => {
  const base = mkdtempSync(join(tmpdir(), 'tc-undone-'))
  roots.push(base)
  return base
}

/** Each file, link and empty folder under `dir`, by path; not git's own. */
function disk(dir: string, at = ''): Map<string, string> {
  const all = new Map<string, string>()
  for (const name of readdirSync(join(dir, at))) {
    if (!at && name === '.git') continue
    const path = at + name
    const meta = lstatSync(join(dir, path))
    if (meta.isSymbolicLink()) all.set(path, `link ${readlinkSync(join(dir, path))}`)
    else if (meta.isDirectory()) for (const [inner, held] of disk(dir, `${path}/`)) all.set(inner, held)
    else all.set(path, readFileSync(join(dir, path), 'latin1'))
  }
  return all
}
/** What of `before` is neither as it was on disk nor in the copies, by its own path. */
function gone(dir: string, before: Map<string, string>, kept: string | undefined): string[] {
  const after = disk(dir)
  const copies = kept ? disk(kept) : new Map<string, string>()
  return [...before].filter(([path, held]) => after.get(path) !== held && copies.get(path) !== held).map(([path]) => path)
}

function setup(files: Record<string, string> = {}) {
  const base = temp()
  const dir = join(base, 'work')
  mkdirSync(dir)
  const git = (...args: string[]): string =>
    execFileSync('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', ...args], { encoding: 'utf8', stdio: 'pipe' })
  const write = (name: string, body: string): void => {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), body)
  }
  git('init', '-q', '-b', 'main')
  for (const [name, body] of Object.entries({ '.gitignore': '.env\n*.log\nnode_modules/\n', 'a.txt': 'committed\n', 'd/b.txt': 'committed\n', ...files })) write(name, body)
  git('add', '-A')
  git('commit', '-qm', 'init')
  const store = new CheckpointStore(join(base, 'checkpoints'))
  const turns = new CheckpointTurns({ store, session: () => ({ id: 's1', cwd: dir }) as SessionMeta, listTracked, inHeadMany, push: () => {} })
  let seq = 0
  const observe = (event: Parameters<CheckpointTurns['observe']>[0]['event']) => turns.observe({ sessionId: 's1', seq: ++seq, ts: 0, event })
  return {
    base,
    dir,
    git,
    write,
    turns,
    read: (name: string): string | null => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : null),
    rm: (name: string) => rmSync(join(dir, name), { recursive: true, force: true }),
    mv: (from: string, to: string) => renameSync(join(dir, from), join(dir, to)),
    send: () => turns.ensure('s1', dir),
    tool: async (name: string, body = 'agent\n') => {
      await turns.look('s1', join(dir, name))
      await observe({ type: 'tool-call', callId: `c${seq}`, name: 'Write', input: { file_path: join(dir, name) } })
      write(name, body)
    },
    end: () => observe({ type: 'turn-complete' }),
    /** Undo, and what of the disk just before it is nowhere now. */
    undo: async (file?: string) => {
      const before = disk(dir)
      const { kept } = await turns.undo('s1', file)
      return { kept, gone: gone(dir, before, kept) }
    }
  }
}
type Rig = ReturnType<typeof setup>

describe('every way Undo is known to take a file of the person’s', () => {
  const ways: Record<string, (t: Rig) => Promise<void>> = {
    'an untracked file, moved by a shell': async (t) => {
      t.write('his.txt', 'his\n')
      await t.send()
      t.mv('his.txt', 'moved.txt')
    },
    'an ignored .env, moved to a name git lists': async (t) => {
      t.write('.env', 'his\n')
      await t.send()
      t.mv('.env', 'env.txt')
    },
    'an untracked file changed between two messages': async (t) => {
      t.write('his.txt', 'v1\n')
      await t.send()
      await t.end()
      t.write('his.txt', 'v2\n')
      await t.send()
      await t.tool('his.txt', 'v2\nagent\n')
    },
    'a committed file both edited': async (t) => {
      await t.send()
      await t.tool('a.txt')
      await t.end()
      t.write('a.txt', 'his\n')
      await t.send()
    },
    'a file of the agent’s they replaced': async (t) => {
      await t.send()
      await t.tool('new.txt')
      await t.end()
      t.rm('new.txt')
      t.write('new.txt', 'his\n')
      await t.send()
    },
    'node_modules, no longer ignored': async (t) => {
      t.write('node_modules/p/his.txt', 'his\n')
      await t.send()
      t.write('.gitignore', '.env\n')
    },
    'a .env moved onto a committed file': async (t) => {
      t.write('.env', 'his\n')
      await t.send()
      t.mv('.env', 'a.txt')
    },
    'a .env moved onto a committed file an earlier turn had changed': async (t) => {
      await t.send()
      await t.tool('a.txt')
      await t.end()
      t.write('.env', 'his\n')
      await t.send()
      t.mv('.env', 'a.txt')
    },
    'a folder of theirs where the agent’s file was': async (t) => {
      await t.send()
      await t.tool('x')
      await t.end()
      t.rm('x')
      t.write('x/deep/his.txt', 'his\n')
      await t.send()
    },
    'a folder of theirs where a committed file was': async (t) => {
      await t.send()
      await t.tool('a.txt')
      await t.end()
      t.rm('a.txt')
      t.write('a.txt/his.txt', 'his\n')
      await t.send()
    },
    'a file of theirs where a folder was': async (t) => {
      await t.send()
      await t.tool('d/b.txt')
      await t.end()
      t.rm('d')
      t.write('d', 'his\n')
      await t.send()
    },
    'a committed file deleted at one message and back at the next': async (t) => {
      t.rm('a.txt')
      await t.send()
      await t.end()
      t.write('a.txt', 'his own\n')
      await t.send()
      await t.tool('a.txt', 'his own\nagent\n')
    },
    'a .env a shell removed and a tool wrote again': async (t) => {
      t.write('.env', 'his\n')
      await t.send()
      t.rm('.env')
      await t.tool('.env', 'his\nagent\n')
    },
    'a branch without the file, checked out in the turn': async (t) => {
      t.git('branch', 'bare')
      t.write('c.txt', 'committed\n')
      t.git('add', 'c.txt')
      t.git('commit', '-qm', 'c')
      await t.send()
      t.git('checkout', '-q', 'bare')
      await t.tool('c.txt', 'edited\n')
    }
  }
  for (const [name, turn] of Object.entries(ways)) {
    it(`leaves the bytes in place or in the copies: ${name}`, async () => {
      const t = setup()
      await turn(t)
      await t.end()
      const undone = await t.undo().catch(async (error: Error) => ({ gone: gone(t.dir, disk(t.dir), undefined), kept: undefined, error }))
      expect(undone.gone).toEqual([])
    })
  }
})

describe('what an Undo keeps', () => {
  it('copies edited, new and removed files under their paths, for the owner alone, and answers with the folder', async () => {
    const t = setup()
    await t.send()
    await t.tool('a.txt', 'edited\n')
    await t.tool('d/new.sh', 'new\n')
    chmodSync(join(t.dir, 'd/new.sh'), 0o755)
    t.rm('d/b.txt')
    await t.end()
    const { kept, gone } = await t.undo()
    expect(gone).toEqual([])
    expect(dirname(kept!)).toBe(join(t.base, 'undone'))
    expect(disk(kept!)).toEqual(new Map([['a.txt', 'edited\n'], ['d/new.sh', 'new\n']]))
    expect([t.read('a.txt'), t.read('d/new.sh'), t.read('d/b.txt')]).toEqual(['committed\n', null, 'committed\n'])
    const mode = (path: string): number => statSync(path).mode & 0o777
    if (process.platform !== 'win32') expect([join(t.base, 'undone'), kept!, join(kept!, 'd'), join(kept!, 'a.txt'), join(kept!, 'd/new.sh'), `${kept}.json`].map(mode)).toEqual([0o700, 0o700, 0o700, 0o600, 0o700, 0o600])
    // The next status is not an Undo's answer.
    expect(await t.turns.status('s1')).not.toHaveProperty('kept')
  })

  it('keeps one folder for each Undo, of one file too, and none when nothing is written over', async () => {
    const t = setup()
    await t.send()
    await t.tool('a.txt')
    await t.tool('new.txt')
    t.rm('d/b.txt')
    await t.end()
    const one = await t.undo('a.txt')
    expect([...disk(one.kept!).keys()]).toEqual(['a.txt'])
    const none = await t.undo('d/b.txt')
    expect([none.kept, t.read('d/b.txt')]).toEqual([undefined, 'committed\n'])
    const all = await t.undo()
    expect([...disk(all.kept!).keys()]).toEqual(['new.txt'])
    expect(all.kept).not.toBe(one.kept)
  })

  it.skipIf(process.platform === 'win32')('keeps a link as a link, and the file Undo writes through it', async () => {
    const t = setup()
    writeFileSync(join(t.base, 'far.txt'), 'v1\n')
    symlinkSync(join(t.base, 'far.txt'), join(t.dir, 'his-link'))
    await t.send()
    await t.tool('his-link', 'agent\n')
    symlinkSync('nowhere', join(t.dir, 'made-link'))
    await t.end()
    const { kept, gone } = await t.undo()
    expect(gone).toEqual([])
    const copies = disk(kept!)
    expect(copies.get('made-link')).toBe('link nowhere')
    if (readFileSync(join(t.base, 'far.txt'), 'utf8') !== 'agent\n') expect(copies.get('his-link (the file it leads to)')).toBe('agent\n')
  })

  it('leaves a submodule’s folder alone: only its commit goes back', async () => {
    const t = setup()
    const inner = join(t.base, 'inner')
    mkdirSync(inner)
    const git = (at: string, ...args: string[]) => execFileSync('git', ['-C', at, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', '-c', 'protocol.file.allow=always', ...args], { stdio: 'pipe' })
    git(inner, 'init', '-q')
    writeFileSync(join(inner, 'm.txt'), 'm\n')
    git(inner, 'add', '-A')
    git(inner, 'commit', '-qm', 'm')
    git(t.dir, 'submodule', '--quiet', 'add', inner, 'mod')
    git(t.dir, 'commit', '-qm', 'mod')
    git(t.dir, 'config', 'submodule.recurse', 'true')
    await t.send()
    writeFileSync(join(t.dir, 'mod/m.txt'), 'edited\n')
    git(join(t.dir, 'mod'), 'commit', '-qam', 'moved')
    writeFileSync(join(t.dir, 'mod/his.txt'), 'his\n')
    await t.end()
    await t.undo()
    expect([readFileSync(join(t.dir, 'mod/m.txt'), 'utf8'), readFileSync(join(t.dir, 'mod/his.txt'), 'utf8')]).toEqual(['edited\n', 'his\n'])
  })
})

describe('a copy that cannot be made', () => {
  const twoFiles = async (): Promise<Rig> => {
    const t = setup()
    await t.send()
    await t.tool('a.txt', 'edited\n')
    await t.tool('new.txt')
    await t.end()
    return t
  }
  const untouched = async (t: Rig, before: Map<string, string>): Promise<void> => {
    await expect(t.turns.undo('s1')).rejects.toThrow(/keeps a copy first.*nothing there was changed/)
    expect(disk(t.dir)).toEqual(before)
    expect((await t.turns.status('s1')).files).toHaveLength(2)
  }

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('stops the Undo with nothing changed when a file cannot be read, and Undo works once it can', async () => {
    const t = await twoFiles()
    // With the next turn under way: once one has ended, a file no longer to be read is one Undo leaves.
    await t.turns.ensure('s1', t.dir)
    const before = disk(t.dir)
    chmodSync(join(t.dir, 'new.txt'), 0o200)
    await expect(t.turns.undo('s1')).rejects.toThrow(/keeps a copy first.*nothing there was changed/)
    chmodSync(join(t.dir, 'new.txt'), 0o644)
    expect(disk(t.dir)).toEqual(before)
    // Nothing half made is left behind.
    expect(readdirSync(join(t.base, 'undone'))).toEqual([])
    expect((await t.undo()).gone).toEqual([])
    expect(t.read('new.txt')).toBeNull()
  })

  it('stops it when the folder cannot be made', async () => {
    const t = await twoFiles()
    writeFileSync(join(t.base, 'undone'), 'in the way')
    await untouched(t, disk(t.dir))
  })

  it('refuses past the size or the number of files one Undo may copy, and makes no folder', async () => {
    const t = await twoFiles()
    const base = join(t.base, 'elsewhere')
    const changes = ['a.txt', 'new.txt'].map((relative) => ({ relative, git: false }))
    await expect(keepBeforeUndo(base, t.dir, changes, { bytes: 8, files: 9 })).rejects.toThrow('too much to copy')
    await expect(keepBeforeUndo(base, t.dir, changes, { bytes: 99, files: 1 })).rejects.toThrow('too much to copy')
    expect(existsSync(base)).toBe(false)
    expect(await keepBeforeUndo(base, t.dir, changes, { bytes: 99, files: 9 })).toContain(base)
  })
})

describe('how long the copies stay', () => {
  it('drops the old, then the oldest past the total, and never the newest', async () => {
    const t = setup()
    const base = join(t.base, 'undone')
    const now = Date.now()
    const at = (days: number) => keepBeforeUndo(base, t.dir, [{ relative: 'a.txt', git: false }], undefined, now - days * 24 * 60 * 60_000)
    const [old, third, second, newest] = [await at(31), await at(3), await at(2), await at(1)]
    const left = (): string[] => readdirSync(base).filter((name) => !name.endsWith('.json')).map((name) => join(base, name)).sort()
    await sweepUndoCopies(base, undefined, now)
    expect(left()).toEqual([third, second, newest].sort())
    expect(existsSync(`${old}.json`)).toBe(false)
    await sweepUndoCopies(base, { ms: KEEP_MS, bytes: 'committed\n'.length * 2 }, now)
    expect(left()).toEqual([second, newest].sort())
    await sweepUndoCopies(base, { ms: KEEP_MS, bytes: 1 }, now)
    expect(left()).toEqual([newest])
  })
})

/** Threads at random, the person and the agent both at work: UNDO_THREADS of them, from UNDO_SEED on. */
it('loses nothing in threads at random', { timeout: 600_000 }, async () => {
  const from = Number(process.env.UNDO_SEED ?? 0)
  let lost = 0
  for (let seed = from; seed < from + Number(process.env.UNDO_THREADS ?? 12); seed++) {
    let state = seed * 7919 + 1
    const r = (): number => (state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    const names = ['a.txt', 'd/b.txt', 'd', 'n1', 'n2', 'n2/deep', 'd/n3', 'x.log', '.env', 'node_modules/y', 'z/q']
    const pick = (): string => names[Math.floor(r() * names.length)]!
    const t = setup()
    const log: string[] = []
    const act = async (who: string): Promise<void> => {
      const [op, name, other] = [r(), pick(), pick()]
      try {
        if (op < 0.35 && who === 'agent') await t.tool(name, `agent ${r()}\n`)
        else if (op < 0.6) t.write(name, `${who} ${r()}\n`)
        else if (op < 0.75) t.rm(name)
        else if (op < 0.92) t.mv(name, other)
        else if (op < 0.96) t.write('.gitignore', '')
        else t.git('stash', '-u')
        log.push(`${who} ${op.toFixed(2)} ${name} ${other}`)
      } catch {
        // A path under a file, a move onto a folder: the disk refuses, the thread goes on.
      }
    }
    for (let turn = 0; turn < 1 + r() * 3; turn++) {
      for (let i = 0; i < 3; i++) await act('person')
      log.push('message')
      await t.send()
      for (let i = 0; i < 1 + r() * 5; i++) await act('agent')
      await t.end()
    }
    const before = disk(t.dir)
    const one = r() < 0.3 ? (await t.turns.status('s1')).files[0]?.relative : undefined
    const kept = await t.turns.undo('s1', one).then((status) => status.kept, (error: Error) => /are in (.+)$/.exec(error.message)?.[1])
    const missing = gone(t.dir, before, kept)
    expect({ seed, missing, log: missing.length ? log : [] }).toEqual({ seed, missing: [], log: [] })
    lost += missing.length
    rmSync(t.base, { recursive: true, force: true })
  }
  expect(lost).toBe(0)
})
