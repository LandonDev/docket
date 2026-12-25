import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CheckpointStore, MAX_SNAPSHOT_FILES } from './checkpoint'

/**
 * A path the person had changed at the send and whose bytes the checkpoint does not keep is theirs: no settle claims
 * it, and no Undo touches it, however many there are. The baseline used to stop at the first MAX_SNAPSHOT_FILES
 * paths, and the settle took the rest for the agent's: Undo all then deleted the untracked ones and put the edited
 * ones back to HEAD.
 */
const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const git = (dir: string, ...args: string[]): string => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 })
const range = (n: number, name: (i: number) => string): string[] => Array.from({ length: n }, (_, i) => name(i))
/** Bytes of its own for each file, some that are no text. */
const his = (rel: string): Buffer => Buffer.concat([Buffer.from(`his ${rel}\n`), Buffer.from([0, 255, 13, 10])])

/** A repo with `tracked` committed, `a.txt`, `b.txt` and `z.txt` for the agent, and every path of `dirty` changed by the person. */
function setup(tracked: string[], dirty: string[]) {
  const base = mkdtempSync(join(tmpdir(), 'tc-cp-cap-'))
  roots.push(base)
  const repo = join(base, 'repo')
  for (const dir of ['m', 'u']) mkdirSync(join(repo, dir), { recursive: true })
  git(repo, 'init', '-q', '-b', 'main')
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgSign', 'false']]) git(repo, 'config', key, value)
  for (const rel of [...tracked, 'a.txt', 'b.txt', 'z.txt']) writeFileSync(join(repo, rel), 'committed\n')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'init')
  for (const rel of dirty) writeFileSync(join(repo, rel), his(rel))
  const store = new CheckpointStore(join(base, 'checkpoints'))
  return {
    repo,
    store,
    base,
    write: (rel: string, body: string) => writeFileSync(join(repo, rel), body),
    read: (rel: string) => readFileSync(join(repo, rel), 'utf8'),
    /** The person's paths that no longer hold their bytes. */
    lost: () => dirty.filter((rel) => !existsSync(join(repo, rel)) || !readFileSync(join(repo, rel)).equals(his(rel))),
    manifestAt: join(base, 'checkpoints', 's1', 'manifest.json'),
    /** The agent's turn: one edit and one new file named by its tools, one of each by its shell. */
    turn: async () => {
      for (const rel of ['a.txt', 'b.txt', 'made.txt', 'z-made.txt']) writeFileSync(join(repo, rel), 'agent\n')
      await store.capture('s1', repo, ['a.txt', 'made.txt'])
      await store.sync('s1', repo)
    },
    shown: async () => {
      const { files, left } = await store.status('s1', repo)
      return { files: files.map((f) => f.relative), left }
    }
  }
}
const AGENTS = ['a.txt', 'b.txt', 'made.txt', 'z-made.txt']

describe('changes the person had at the send, past the snapshots a checkpoint keeps', () => {
  const tracked = range(600, (i) => `m/f${i}.txt`)
  const untracked = range(600, (i) => `u/f${i}.txt`)

  it('Undo all leaves 600 untracked and 600 edited files byte for byte, and undoes the agent alone', async () => {
    const t = setup(tracked, [...tracked, ...untracked])
    await t.store.ensure('s1', t.repo)
    await t.turn()
    expect(await t.shown()).toEqual({ files: AGENTS, left: undefined })
    expect(await t.store.undo('s1', t.repo)).toEqual({ files: [], kept: expect.any(String) })
    expect(t.lost()).toEqual([])
    expect([t.read('a.txt'), t.read('b.txt'), existsSync(join(t.repo, 'made.txt')), existsSync(join(t.repo, 'z-made.txt'))]).toEqual(['committed\n', 'committed\n', false, false])
  })

  it('so does the Undo of one file, whichever it names', async () => {
    const t = setup(tracked, [...tracked, ...untracked])
    await t.store.ensure('s1', t.repo)
    await t.turn()
    for (const rel of ['m/f0.txt', 'm/f99.txt', 'u/f0.txt', 'u/f99.txt']) await t.store.undo('s1', t.repo, rel)
    expect((await t.shown()).files).toEqual(AGENTS)
    for (const rel of AGENTS) await t.store.undo('s1', t.repo, rel)
    expect((await t.shown()).files).toEqual([])
    expect(t.lost()).toEqual([])
    expect([t.read('a.txt'), t.read('b.txt'), existsSync(join(t.repo, 'made.txt')), existsSync(join(t.repo, 'z-made.txt'))]).toEqual(['committed\n', 'committed\n', false, false])
  })

  it('and so it is when they came between two sends, over many turns', async () => {
    const t = setup(tracked, [])
    await t.store.ensure('s1', t.repo)
    await t.turn()
    const dirty = [...tracked, ...untracked]
    for (const rel of dirty) t.write(rel, `his ${rel}\n`)
    for (let i = 0; i < 3; i++) {
      await t.store.ensure('s1', t.repo)
      await t.store.sync('s1', t.repo)
    }
    expect(await t.shown()).toEqual({ files: AGENTS, left: undefined })
    await t.store.undo('s1', t.repo)
    expect(dirty.filter((rel) => t.read(rel) !== `his ${rel}\n`)).toEqual([])
  })

  for (const n of [MAX_SNAPSHOT_FILES - 1, MAX_SNAPSHOT_FILES, MAX_SNAPSHOT_FILES + 1]) {
    it(`at ${n} files none is lost, and one the agent then edits goes back to the person's bytes while they are kept`, async () => {
      const dirty = range(n, (i) => `u/f${String(i).padStart(4, '0')}.txt`)
      const t = setup([], dirty)
      await t.store.ensure('s1', t.repo)
      for (const rel of [dirty[0], dirty[n - 1]]) t.write(rel, 'agent\n')
      await t.store.capture('s1', t.repo, [dirty[0], dirty[n - 1]])
      await t.turn()
      const kept = n <= MAX_SNAPSHOT_FILES
      expect(await t.shown()).toEqual({ files: [...AGENTS.slice(0, 3), dirty[0], ...(kept ? [dirty[n - 1]] : []), 'z-made.txt'], left: kept ? undefined : 1 })
      await t.store.undo('s1', t.repo)
      expect(t.lost()).toEqual(kept ? [] : [dirty[n - 1]])
      expect(t.read(dirty[n - 1])).toBe(kept ? his(dirty[n - 1]).toString('utf8') : 'agent\n')
    })
  }

  it("the agent's edit of a file past them stays: not HEAD's bytes, not deleted, and the status counts it", async () => {
    const t = setup(tracked, [...tracked, ...untracked])
    await t.store.ensure('s1', t.repo)
    const edited = ['m/f99.txt', 'u/f99.txt']
    for (const rel of edited) t.write(rel, 'his and the agent’s\n')
    await t.store.capture('s1', t.repo, edited)
    await t.turn()
    expect(await t.shown()).toEqual({ files: AGENTS, left: 2 })
    for (const rel of edited) await t.store.undo('s1', t.repo, rel)
    await t.store.undo('s1', t.repo)
    expect(edited.map(t.read)).toEqual(['his and the agent’s\n', 'his and the agent’s\n'])
    expect(t.lost().filter((rel) => !edited.includes(rel))).toEqual([])
    // What Undo left is the person's from here on.
    await t.store.ensure('s1', t.repo)
    await t.store.sync('s1', t.repo)
    expect((await t.shown()).files).toEqual([])
  })

  it('files whose bytes cannot be kept are theirs too: a large one, a link to nowhere, one that may not be read', async () => {
    const t = setup([], ['u/first.txt'])
    t.write('u/large.bin', 'x'.repeat(8 * 1024 * 1024 + 1))
    symlinkSync('nowhere', join(t.repo, 'u/link'))
    t.write('u/secret.txt', 'his\n')
    chmodSync(join(t.repo, 'u/secret.txt'), 0)
    t.write('z.txt', 'his\n')
    await t.store.ensure('s1', t.repo)
    await t.store.capture('s1', t.repo, ['u/large.bin', 'u/link'])
    await t.turn()
    expect(await t.shown()).toEqual({ files: AGENTS, left: 2 })
    await t.store.undo('s1', t.repo)
    expect([lstatSync(join(t.repo, 'u/large.bin')).size, lstatSync(join(t.repo, 'u/link')).isSymbolicLink(), existsSync(join(t.repo, 'u/secret.txt')), t.read('z.txt')]).toEqual([8 * 1024 * 1024 + 1, true, true, 'his\n'])
    expect(t.lost()).toEqual([])
  })
})

it('a turn that changes more files than Undo offers leaves the rest, and says how many', async () => {
  const t = setup([], [])
  await t.store.ensure('s1', t.repo)
  const named = range(20, (i) => `m/tool${i}.txt`)
  const made = range(MAX_SNAPSHOT_FILES + 30, (i) => `u/new${i}.txt`)
  for (const rel of [...made, ...named]) t.write(rel, 'agent\n')
  await t.store.sync('s1', t.repo)
  await t.store.capture('s1', t.repo, named)
  const { files, left } = await t.shown()
  expect([files.length, left]).toEqual([MAX_SNAPSHOT_FILES, 50])
  await t.store.undo('s1', t.repo)
  expect([...made, ...named].filter((rel) => existsSync(join(t.repo, rel)))).toHaveLength(50)
}, 60_000) // Undo asks git about each of the 500

describe('a manifest of a version that stopped at the first MAX_SNAPSHOT_FILES paths', () => {
  const dirty = range(1200, (i) => (i % 2 ? `m/f${i}.txt` : `u/f${i}.txt`))

  /** What that version left on disk: the first paths' bytes, the next ones claimed at a settle beside the agent's own, no `complete`. */
  function older(t: ReturnType<typeof setup>, claimed: string[]): void {
    const files = join(t.base, 'checkpoints', 's1', 'files')
    const sorted = [...dirty].sort().slice(0, MAX_SNAPSHOT_FILES)
    for (const rel of sorted) {
      mkdirSync(join(files, rel, '..'), { recursive: true })
      writeFileSync(join(files, rel), his(rel))
    }
    const inHead = (rel: string): boolean => rel.startsWith('m/') || rel === 'a.txt'
    writeFileSync(t.manifestAt, JSON.stringify({
      cwd: t.repo,
      files: Object.fromEntries(sorted.map((rel) => [rel, 'contents'])),
      touched: claimed,
      tracked: [...sorted, ...claimed].filter(inHead)
    }))
  }

  it("Undo touches none of the person's files, those it had claimed among them, and a send makes the manifest whole", async () => {
    const t = setup(dirty.filter((rel) => rel.startsWith('m/')), dirty)
    const past = [...dirty].sort().slice(MAX_SNAPSHOT_FILES)
    t.write('a.txt', 'agent\n')
    older(t, ['a.txt', ...past.slice(0, 499)])
    // Which of the touched paths are the agent's cannot be told, so none is offered.
    expect(await t.shown()).toEqual({ files: [], left: 500 })
    // The turn the update cut settles, by its tools and by its shell.
    t.write('b.txt', 'agent\n')
    t.write('z.txt', 'agent\n')
    await t.store.record('s1', t.repo, [{ relative: 'b.txt', inHead: true }], { sync: true })
    expect(await t.shown()).toEqual({ files: [], left: 501 })
    for (const rel of [past[0], past[499], past[699], 'a.txt']) await t.store.undo('s1', t.repo, rel)
    expect(t.lost()).toEqual([])

    await t.store.ensure('s1', t.repo)
    t.write('made.txt', 'agent\n')
    await t.store.sync('s1', t.repo)
    expect(await t.shown()).toEqual({ files: ['made.txt'], left: 501 })
    await t.store.undo('s1', t.repo)
    expect(t.lost()).toEqual([])
    expect([existsSync(join(t.repo, 'made.txt')), t.read('a.txt')]).toEqual([false, 'agent\n'])
  })

  it('Undo all right after the update leaves them as well', async () => {
    const t = setup(dirty.filter((rel) => rel.startsWith('m/')), dirty)
    older(t, [...dirty].sort().slice(MAX_SNAPSHOT_FILES, 2 * MAX_SNAPSHOT_FILES))
    await t.store.undo('s1', t.repo)
    expect(t.lost()).toEqual([])
  })

  it('a smaller one was never cut, and is undone as before', async () => {
    const t = setup([], ['u/f0.txt'])
    await t.store.ensure('s1', t.repo)
    await t.turn()
    const { complete, ...rest } = JSON.parse(readFileSync(t.manifestAt, 'utf8'))
    expect(complete).toBe(true)
    writeFileSync(t.manifestAt, JSON.stringify(rest))
    expect(await t.shown()).toEqual({ files: AGENTS, left: undefined })
    await t.store.undo('s1', t.repo)
    expect([t.read('a.txt'), existsSync(join(t.repo, 'made.txt')), t.lost()]).toEqual(['committed\n', false, []])
  })
})
