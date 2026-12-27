import { existsSync, readFileSync, statSync } from 'fs'
import { dirname, isAbsolute, join, resolve } from 'path'
import release from '../../release.json'
import { version as appVersion } from '../../package.json'
import type { BuildFacts } from '../shared/deployDrift'
import { versionLine } from '../shared/codeUpdate'
import { APP_NAME } from '../shared/appName'
import { codeBoot } from './codeBoot'
import { isHeadless } from './headless'
import { isWorker } from './worker'

/**
 * What this process runs: the release number every green master commit
 * bumps (release.json `n`, package.json `1.0.N`) and the commit it was
 * built from. Both ride in the hello frame and `/api/hello`, so every host
 * can say what the others run, and the deploy-drift mark compares the
 * number with master's (deployDrift.ts).
 *
 * The sha has two sources. A published Mac build carries it in the bundled
 * package.json under `tempcodeBuild.sha` (scripts/release-publish.sh passes
 * it through electron-builder's extraMetadata, the way the e2e harness
 * block rides). The box runs a detached clone (box-update.sh) and a dev
 * instance runs the tree, so there `.git/HEAD` names the commit, through a
 * worktree's `gitdir:` file, a symbolic ref and packed-refs when needed.
 */
export interface BuildInfo {
  /** release.json `n`. */
  release: number
  /** package.json's version, `1.0.N`. */
  version: string
  /** The full commit sha, or null when neither source has one. */
  sha: string | null
}

const SHA = /^[0-9a-f]{40}$/

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/** `tempcodeBuild.sha` of the package.json at `appPath`, when a build recorded one. */
export function bundledBuildSha(appPath: string): string | null {
  const text = readText(join(appPath, 'package.json'))
  if (!text) return null
  try {
    const sha = (JSON.parse(text) as { tempcodeBuild?: { sha?: unknown } }).tempcodeBuild?.sha
    return typeof sha === 'string' && SHA.test(sha.trim()) ? sha.trim() : null
  } catch {
    return null
  }
}

/** The git dir of a checkout: `.git` itself, or the dir a worktree's `.git` file points at. */
function gitDir(appPath: string): string | null {
  const dotGit = join(appPath, '.git')
  let st
  try {
    st = statSync(dotGit)
  } catch {
    return null
  }
  if (st.isDirectory()) return dotGit
  const text = readText(dotGit)
  const m = text?.match(/^gitdir:\s*(.+?)\s*$/m)
  if (!m) return null
  return isAbsolute(m[1]) ? m[1] : resolve(appPath, m[1])
}

function readRef(dir: string, ref: string): string | null {
  const direct = readText(join(dir, ref))?.trim()
  if (direct && SHA.test(direct)) return direct
  const packed = readText(join(dir, 'packed-refs'))
  if (!packed) return null
  for (const line of packed.split('\n')) {
    const [sha, name] = line.trim().split(/\s+/)
    if (name === ref && sha && SHA.test(sha)) return sha
  }
  return null
}

/** The commit `.git/HEAD` names at `appPath`, or null when it is not a checkout. */
export function checkoutSha(appPath: string): string | null {
  const dir = gitDir(appPath)
  if (!dir) return null
  const head = readText(join(dir, 'HEAD'))?.trim()
  if (!head) return null
  if (SHA.test(head)) return head
  const m = head.match(/^ref:\s*(\S+)/)
  if (!m) return null
  // A worktree keeps its own HEAD; branches and packed-refs are the main repo's.
  const common = readText(join(dir, 'commondir'))?.trim()
  const dirs = [dir, ...(common ? [isAbsolute(common) ? common : resolve(dir, common)] : [])]
  for (const d of dirs) {
    const sha = readRef(d, m[1])
    if (sha) return sha
  }
  return null
}

export function readBuildSha(appPath: string): string | null {
  return bundledBuildSha(appPath) ?? checkoutSha(appPath)
}

/** This process's build: the bundled release number and version, the sha from `appPath`.
 *  Under a code-only update (codeChoice.ts) it is the staged code's: the
 *  release its commit became and that commit. The numbers baked into a
 *  staged `out/` are its parent's, since the gate builds before the bump. */
export function buildInfo(appPath?: string): BuildInfo {
  const staged = codeBoot()?.running
  if (staged) return { release: staged.release, version: `1.0.${staged.release}`, sha: staged.commit }
  return { release: release.n, version: appVersion, sha: appPath ? readBuildSha(appPath) : null }
}

/** This host's platform as every host decision reads it (the hello's
 *  `build.platform`, the settings home of a linked project, the box's id
 *  winning a link conflict). `TEMP_CODE_BUILD_PLATFORM` lets an isolated
 *  instance of a proof play a Mac on the box (scripts/e2e-linked-projects.ts). */
export function hostPlatform(env: NodeJS.ProcessEnv = process.env): string {
  return env.TEMP_CODE_BUILD_PLATFORM?.trim() || process.platform
}

/** Whether this host is headless as the hello says it (the settings home
 *  reads it, projectLinks.ts `settingsHomeOf`). A platform played through
 *  `TEMP_CODE_BUILD_PLATFORM` plays the desktop too: only a played linux
 *  host may be headless, so a proof's Mac on the box is never the home.
 *  Every peer, and every build before workers, reads this field as "the box":
 *  a worker (worker.ts) says false, and `worker` beside it. */
export function hostHeadless(env: NodeJS.ProcessEnv = process.env, worker: boolean = isWorker()): boolean {
  const played = env.TEMP_CODE_BUILD_PLATFORM?.trim()
  return !worker && isHeadless(env) && (!played || played === 'linux')
}

/** The hello's `build`: this build plus the platform that decides how it is brought up to master, and whether it is headless. */
export function buildFacts(appPath?: string, platform: string = hostPlatform(), headless: boolean = hostHeadless()): BuildFacts {
  return { ...buildInfo(appPath), platform, headless, ...(isWorker() ? { worker: true } : {}) }
}

/** Where a checkout's package.json lives for a path inside it (tests and tools). */
export function checkoutRootOf(path: string): string {
  let dir = path
  while (!existsSync(join(dir, 'package.json')) && dirname(dir) !== dir) dir = dirname(dir)
  return dir
}

/** The About panel's and Finder's copyright line (electron-builder.yml's `copyright` says the same). */
export const COPYRIGHT = 'Copyright © 2026 Landon Hale'

/** The About panel: the version with its commit, the copyright, no credits.
 *  The release number is the N in the version, so it is not repeated. With no
 *  commit `version` is empty, not absent: absent, macOS shows the bundle's
 *  build number, which is the version again. Under a code-only update the
 *  line is the bundle's version plus the commit that runs ("1.0.371 +
 *  3f9c2ab", shared/codeUpdate.ts `versionLine`), with nothing in brackets. */
export function aboutPanelOptions(info: BuildInfo, staged?: { bundleVersion: string; commit: string } | null): {
  applicationName: string
  applicationVersion: string
  version: string
  copyright: string
  credits: string
} {
  return {
    applicationName: APP_NAME,
    applicationVersion: staged ? versionLine(staged.bundleVersion, staged.commit) : info.version,
    version: staged ? '' : info.sha ? info.sha.slice(0, 7) : '',
    copyright: COPYRIGHT,
    credits: ''
  }
}
