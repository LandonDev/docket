/**
 * The Windows half of a release, built on this host (docs/agents/windows-build.md "The release"). Two ways:
 *
 *   ahead   a batch's publish: the files are made here while the Mac signs and uploads its own half, and go on the
 *           release once that half is live. The Mac is told to leave them out: 580 MB take its line over 15 minutes,
 *           and this host's under one.
 *   build   after the release, from its tag: when what was made ahead did not go on, when a restart cut it, or when
 *           a publish that built its own Windows files on the Mac left the release without them.
 *
 * Both work the same way:
 *
 *   1. the release's tag fetched by its exact ref (`+refs/tags/v1.0.N:refs/tags/v1.0.N`, never `--tags`: one old
 *      tag that moved makes a whole tag fetch fail), and held to the commit the release named. Ahead, the
 *      script does this once the release is live;
 *   2. a clean tree of its own at that commit (releaseTree.ts: a git worktree under the app's folder, never the
 *      project checkout; what an earlier build left is removed first, and a disk too full is refused);
 *   3. scripts/release-publish-win.sh there: its own install, the out/ the release's own publish built (its tarball on
 *      the release, held to its checksum and this commit), the files checked, uploaded one at a time and read back.
 *      Only `build` ever builds the app here, when that out/ cannot be used, once the release is live. It owns the
 *      release's Windows files by a claim on the release (scripts/lib/releaseClaim.ts): while another pass holds it,
 *      the script waits for that pass and builds nothing, or takes a dead one's over. Ahead, the claim is made on the
 *      draft and held until the files are up, so no other pass begins beside it;
 *   4. the tree removed, however it ended: an install and a dist are gigabytes.
 *
 * It never fails a release: its outcome is a line beside the live Mac half (batch.ts `windowsTail`).
 */
import { execFile } from 'node:child_process'
import { cleanCommand } from './childPriority'
import { formatDuration } from '@shared/releasePhases'
import { lastLine, ReleaseTrees, type ReleaseTree, type ReleaseTreesLike } from './releaseTree'

export interface WinBuild {
  /** the project checkout: the repo the tag is fetched into and the tree is made from */
  cwd: string
  version: string
  /** the commit the release named: the tag must be there */
  sha: string
}

export interface WinOutcome {
  ok: boolean
  /** one line: what the script said last, or why it did not run */
  text: string
  /** the files are live, and another pass's: this build found them there, or waited for the pass that owned them */
  others?: true
}

/** What the publish step needs of it (batch.ts). */
export interface WindowsHalfLike {
  build(job: WinBuild, onLine: (line: string) => void): WinRun
  /** The files made now, beside the Mac's publish; they go up by themselves once the release is live. Stopped when it
   *  will not be. */
  ahead?(job: WinBuild, onLine: (line: string) => void): WinRun
}

export interface WinRun {
  done: Promise<WinOutcome>
  stop: () => void
}

export interface WindowsHalfDeps {
  /** where the clean tree is made: a folder of the app's own */
  root: string
  /** `git <args>` in `cwd` → stdout; the default runs git with no prompt */
  git?: (args: string[], cwd: string) => Promise<string>
  /** `run` through the login shell in `cwd`, below the server (batch.ts `spawnShellStep`) */
  shell: (run: string, cwd: string, onLine: (line: string) => void) => { done: Promise<{ code: number | null; signal: string | null }>; stop: () => void }
  remove?: (dir: string) => Promise<void>
  /** the clean trees (releaseTree.ts); unset, made here over `root`, `git` and `remove` */
  trees?: ReleaseTreesLike
  /** bytes free on the disk that holds `root`; the default asks the disk */
  freeBytes?: (dir: string) => Promise<number | null>
  /** the ceiling of one build (WIN_BUILD_MS) */
  ceilingMs?: number
}

/** The script, niced, with bun's cache allowed its bare repositories for this one command (a moved git pin's fetch is
 *  refused on the box otherwise). */
export const WIN_COMMAND = 'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.bareRepository GIT_CONFIG_VALUE_0=all nice -n 10 sh scripts/release-publish-win.sh'

/** The command with the gate's state folder named (scripts/lib/gateDir.ts): the project checkout's own git dir, so
 *  the build's log, which its proof line names, is still there when the tree is gone. */
export const winCommand = (gateDir: string | null, ahead = false): string => `${gateDir ? `TEMP_CODE_GATE_DIR='${gateDir.replace(/'/g, `'\\''`)}' ` : ''}${WIN_COMMAND}${ahead ? ' --ahead' : ''}`

/** The most one build of the Windows half may take, install, upload and (ahead) the wait for the release included: a hung build
 *  would hold the line for every later release's. */
export const WIN_BUILD_MS = 60 * 60_000

/** What the Windows build wants free before it starts: an install, an out/ and a dist. */
export const WIN_MIN_FREE_BYTES = 10 * 1024 ** 3

export class WindowsHalf implements WindowsHalfLike {
  /** one build at a time: each is an install and an electron-builder run */
  private line: Promise<unknown> = Promise.resolve()
  private readonly trees: ReleaseTreesLike

  constructor(private readonly deps: WindowsHalfDeps) {
    this.trees = deps.trees ?? new ReleaseTrees({ root: deps.root, git: deps.git ?? runGit, ...(deps.remove ? { remove: deps.remove } : {}), ...(deps.freeBytes ? { freeBytes: deps.freeBytes } : {}) })
  }

  build(job: WinBuild, onLine: (line: string) => void): WinRun {
    return this.start(job, onLine, false)
  }

  ahead(job: WinBuild, onLine: (line: string) => void): WinRun {
    return this.start(job, onLine, true)
  }

  private start(job: WinBuild, onLine: (line: string) => void, ahead: boolean): WinRun {
    let stopped = false
    let stopRun: (() => void) | null = null
    const run = async (): Promise<WinOutcome> => {
      if (stopped) return { ok: false, text: 'stopped before it began' }
      const git = this.deps.git ?? runGit
      const tag = `v${job.version}`
      let tree: ReleaseTree
      // Ahead, the release is a draft: its tag is held to the commit by the script, before anything goes up.
      if (!ahead) {
        try {
          await git(['fetch', '-q', '--no-tags', 'origin', `+refs/tags/${tag}:refs/tags/${tag}`], job.cwd)
          const at = (await git(['rev-parse', '-q', '--verify', `${tag}^{commit}`], job.cwd)).trim()
          if (at.toLowerCase() !== job.sha.toLowerCase()) return { ok: false, text: `the tag ${tag} names ${at.slice(0, 10)}, not the release's commit ${job.sha.slice(0, 10)}` }
        } catch (err) {
          return { ok: false, text: `the tag ${tag} could not be fetched: ${lastLine(err instanceof Error ? err.message : String(err))}` }
        }
      }
      try {
        // What a build before this one left (the host restarted under it) goes first; a disk too full is refused.
        tree = await this.trees.make({ repo: job.cwd, sha: job.sha, name: `windows-${job.version}`, minFreeBytes: WIN_MIN_FREE_BYTES })
      } catch (err) {
        return { ok: false, text: err instanceof Error ? err.message : String(err) }
      }
      try {
        onLine(`== the Windows files of ${tag}, built here ${ahead ? `at ${job.sha.slice(0, 10)} beside the Mac's publish` : 'from a clean tree at the tag'}`)
        let said = ''
        let why = ''
        let others = false
        const gitDir = await git(['rev-parse', '--absolute-git-dir'], job.cwd).then(
          (out) => out.trim(),
          () => ''
        )
        const child = this.deps.shell(winCommand(gitDir ? `${gitDir}/temp-code-gate` : null, ahead), tree.dir, (line) => {
          onLine(line)
          if (line.startsWith('windows: ')) said = line.slice('windows: '.length)
          if (/^windows: v\S+ already has its Windows files; /.test(line)) others = true
          if (line.startsWith('proof ✗ windows ')) why = line.slice('proof ✗ windows '.length)
        })
        stopRun = child.stop
        if (stopped) child.stop()
        const ceiling = this.deps.ceilingMs ?? WIN_BUILD_MS
        let timer: NodeJS.Timeout | undefined
        const over = new Promise<'over'>((resolve) => {
          timer = setTimeout(() => resolve('over'), ceiling)
          timer.unref?.()
        })
        const ended = await Promise.race([child.done, over]).finally(() => clearTimeout(timer))
        if (ended === 'over') {
          child.stop()
          await child.done
          onLine(`== the Windows build was stopped after ${formatDuration(ceiling)}, its ceiling`)
          return { ok: false, text: `stopped after ${formatDuration(ceiling)}, its ceiling` }
        }
        const { code } = ended
        if (stopped) return { ok: false, text: 'stopped' }
        return code === 0 ? { ok: true, text: said || 'the Windows files are on the release', ...(others ? { others: true as const } : {}) } : { ok: false, text: why || `release-publish-win.sh exited ${code ?? 'without a status'}` }
      } finally {
        stopRun = null
        await tree.drop()
      }
    }
    const done = this.line.then(run, run)
    this.line = done.catch(() => undefined)
    return {
      done,
      stop: () => {
        stopped = true
        stopRun?.()
      }
    }
  }
}

const runGit = (args: string[], cwd: string): Promise<string> =>
  new Promise((resolve, reject) => {
    // Up to five minutes of git over a whole tree: on the box, in the jobs group (childPriority.ts).
    const c = cleanCommand('git', args, { cwd })
    execFile(c.file, c.args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 5 * 60_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (err, stdout, stderr) =>
      err ? reject(new Error(`${err.message}${stderr ? `\n${stderr}` : ''}`)) : resolve(stdout)
    )
  })
