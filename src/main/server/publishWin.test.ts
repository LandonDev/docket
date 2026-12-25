import { describe, expect, it } from 'vitest'
import { WIN_COMMAND, WindowsHalf, winCommand } from './publishWin'

const SHA = 'c0ffee0000000000000000000000000000000000'

function rig(opts: { tagAt?: string; exit?: number | ((run: string) => number); lines?: string[]; hang?: boolean; ceilingMs?: number; free?: number; fetchFails?: string } = {}) {
  const gits: string[] = []
  const shells: { run: string; cwd: string }[] = []
  const removed: string[] = []
  const half = new WindowsHalf({
    root: '/data/gates/abc/publish',
    git: async (args) => {
      gits.push(args.join(' '))
      if (args[0] === 'fetch' && opts.fetchFails) throw new Error(`Command failed: git fetch\n${opts.fetchFails}`)
      // The tag names the release's commit unless a test says otherwise; the tree's own HEAD is always the commit asked for.
      if (args[0] === 'rev-parse' && args[1] === '--absolute-git-dir') return '/repo/.git\n'
      if (args[0] === 'rev-parse') return `${args.includes('HEAD') ? SHA : (opts.tagAt ?? SHA)}\n`
      return ''
    },
    shell: (run, cwd, onLine) => {
      shells.push({ run, cwd })
      for (const l of opts.lines ?? []) onLine(l)
      if (!opts.hang) return { done: Promise.resolve({ code: typeof opts.exit === 'function' ? opts.exit(run) : (opts.exit ?? 0), signal: null }), stop: () => {} }
      let end!: () => void
      const done = new Promise<{ code: number | null; signal: string | null }>((resolve) => (end = () => resolve({ code: null, signal: 'SIGTERM' })))
      return { done, stop: () => end() }
    },
    remove: async (dir) => void removed.push(dir),
    freeBytes: async () => opts.free ?? 100 * 1024 ** 3,
    ...(opts.ceilingMs !== undefined ? { ceilingMs: opts.ceilingMs } : {})
  })
  return { half, gits, shells, removed }
}

describe("the Windows half built from the release's tag", () => {
  it('runs release-publish-win.sh in a clean tree of its own at the tag, then removes the tree', async () => {
    const r = rig({ lines: ['phase › windows', 'windows: temp-code-1.0.537-setup.exe: uploaded and checked', 'phase ✓ windows 4m02s'] })
    const lines: string[] = []
    const out = await r.half.build({ cwd: '/repo', version: '1.0.537', sha: SHA }, (l) => lines.push(l)).done
    expect(out).toEqual({ ok: true, text: 'temp-code-1.0.537-setup.exe: uploaded and checked' })
    expect(r.gits[0]).toBe('fetch -q --no-tags origin +refs/tags/v1.0.537:refs/tags/v1.0.537')
    // By the commit the tag was held to, in a tree read back clean (releaseTree.ts).
    expect(r.gits).toContain(`worktree add --detach --force /data/gates/abc/publish/windows-1.0.537 ${SHA}`)
    expect(r.gits).toContain('status --porcelain --untracked-files=all')
    // Its log, which a red build's proof line names, is kept in the project checkout's git dir: the tree's own goes with the tree.
    expect(r.shells).toEqual([{ run: `TEMP_CODE_GATE_DIR='/repo/.git/temp-code-gate' ${WIN_COMMAND}`, cwd: '/data/gates/abc/publish/windows-1.0.537' }])
    expect(winCommand("/it's/.git/temp-code-gate")).toBe(`TEMP_CODE_GATE_DIR='/it'\\''s/.git/temp-code-gate' ${WIN_COMMAND}`)
    expect(winCommand(null)).toBe(WIN_COMMAND)
    expect(WIN_COMMAND).toMatch(/nice -n 10 sh scripts\/release-publish-win\.sh$/)
    // Removed after, however it ended.
    expect(r.gits.at(-2)).toBe('worktree remove --force /data/gates/abc/publish/windows-1.0.537')
    expect(r.removed.at(-1)).toBe('/data/gates/abc/publish/windows-1.0.537')
    expect(lines[0]).toBe('== the Windows files of v1.0.537, built here from a clean tree at the tag')
  })

  it("says the files are another pass's when the script found them live or waited for them", async () => {
    const r = rig({ lines: ['windows: a Mac, since 12:00:00 UTC, last heard from 9s ago, is making them: waiting for that pass, and nothing is built here meanwhile', 'phase ✓ windows 3m02s', 'windows: v1.0.537 already has its Windows files; nothing built or uploaded'] })
    expect(await r.half.build({ cwd: '/repo', version: '1.0.537', sha: SHA }, () => {}).done).toEqual({ ok: true, text: 'v1.0.537 already has its Windows files; nothing built or uploaded', others: true })
  })

  it('builds nothing when the tag names another commit than the release', async () => {
    const r = rig({ tagAt: 'beef'.repeat(10) })
    const out = await r.half.build({ cwd: '/repo', version: '1.0.537', sha: SHA }, () => {}).done
    expect(out).toEqual({ ok: false, text: "the tag v1.0.537 names beefbeefbe, not the release's commit c0ffee0000" })
    expect(r.shells).toEqual([])
  })

  it('fetches the one tag ref it needs, and says so when it cannot; a disk too full builds nothing', async () => {
    // A whole tag fetch is refused on the box by one old tag that moved (v1.0.348): only the exact ref is asked for.
    const refused = rig({ fetchFails: " ! [rejected]        v1.0.537 -> v1.0.537  (would clobber existing tag)" })
    const out = await refused.half.build({ cwd: '/repo', version: '1.0.537', sha: SHA }, () => {}).done
    expect(out).toEqual({ ok: false, text: 'the tag v1.0.537 could not be fetched: ! [rejected]        v1.0.537 -> v1.0.537  (would clobber existing tag)' })
    expect(refused.gits).toEqual(['fetch -q --no-tags origin +refs/tags/v1.0.537:refs/tags/v1.0.537'])
    expect(refused.shells).toEqual([])
    const full = rig({ free: 2 * 1024 ** 3 })
    const none = await full.half.build({ cwd: '/repo', version: '1.0.537', sha: SHA }, () => {}).done
    expect(none.ok).toBe(false)
    expect(none.text).toBe('no clean tree at c0ffee0000: only 2.0 GB free on the disk that holds /data/gates/abc/publish, and a release tree needs 10.0 GB: free some space, then run it again')
    expect(full.shells).toEqual([])
    expect(full.gits.some((g) => g.startsWith('worktree add'))).toBe(false)
  })

  it("says the script's own reason when it fails", async () => {
    const r = rig({ exit: 1, lines: ['proof ✗ windows the upload of latest.yml failed 6 times: GitHub answered 503, log /x/windows.log'] })
    const out = await r.half.build({ cwd: '/repo', version: '1.0.537', sha: SHA }, () => {}).done
    expect(out).toEqual({ ok: false, text: 'the upload of latest.yml failed 6 times: GitHub answered 503, log /x/windows.log' })
    expect(r.removed).toContain('/data/gates/abc/publish/windows-1.0.537')
  })

  it('is stopped at its ceiling, says so, and still removes its tree', async () => {
    const r = rig({ hang: true, ceilingMs: 20 })
    const lines: string[] = []
    const out = await r.half.build({ cwd: '/repo', version: '1.0.537', sha: SHA }, (l) => lines.push(l)).done
    expect(out).toEqual({ ok: false, text: 'stopped after 0s, its ceiling' })
    expect(lines.at(-1)).toBe('== the Windows build was stopped after 0s, its ceiling')
    expect(r.removed).toContain('/data/gates/abc/publish/windows-1.0.537')
  })
})

describe("the Windows half made ahead, beside the Mac's publish", () => {
  const JOB = { cwd: '/repo', version: '1.0.537', sha: SHA }
  const DIR = '/data/gates/abc/publish/windows-1.0.537'

  it('runs the script once at the commit, claims and uploads left to it, and asks for no tag of a release still a draft', async () => {
    const r = rig({ lines: ['windows: temp-code-1.0.537-setup.exe: uploaded and checked'] })
    expect(await r.half.ahead(JOB, () => {}).done).toEqual({ ok: true, text: 'temp-code-1.0.537-setup.exe: uploaded and checked' })
    expect(r.shells.map((s) => s.run)).toEqual([expect.stringMatching(/release-publish-win\.sh --ahead$/)])
    expect(r.shells[0].cwd).toBe(DIR)
    expect(r.gits.some((g) => g.startsWith('fetch'))).toBe(false)
    expect(r.gits).toContain(`worktree add --detach --force ${DIR} ${SHA}`)
    expect(r.removed.at(-1)).toBe(DIR)
  })

  it('says why when the files did not go on, and leaves the line free for the build from the tag', async () => {
    const r = rig({ exit: (run) => (run.includes('--ahead') ? 1 : 0), lines: ['proof ✗ windows not built: x, log /g/windows.log'] })
    expect(await r.half.ahead(JOB, () => {}).done).toEqual({ ok: false, text: 'not built: x, log /g/windows.log' })
    expect(r.removed.at(-1)).toBe(DIR)
    expect((await r.half.build(JOB, () => {}).done).ok).toBe(true)
  })

  it('stopped, it ends its run and removes its tree', async () => {
    const r = rig({ hang: true })
    const cut = r.half.ahead(JOB, () => {})
    await new Promise((done) => setTimeout(done, 10))
    cut.stop()
    expect(await cut.done).toEqual({ ok: false, text: 'stopped' })
    expect(r.removed.at(-1)).toBe(DIR)
  })
})
