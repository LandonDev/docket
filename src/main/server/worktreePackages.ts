import { existsSync, realpathSync, statSync } from 'node:fs'
import { mkdir, readdir, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { spawnLowered } from './childPriority'
import { modulesIn, topOf } from './mergeBranch'

/**
 * A new worktree's packages (docs/agents/workspace-links.md "Packages in a private worktree"). git leaves
 * `node_modules` out of one, so its first test or typecheck failed. The checkout it was cut from has them: they are
 * shared the way that repo's own `ready` script would, in the background at the lowest priority, once.
 *
 *   Mac    an APFS clone: the tree is the worktree's own, and its bytes stay shared until one is written.
 *   Linux  hard links, with a package that builds native code copied but for its `prebuilds`, since a rebuild writes
 *          that one in place.
 *
 * Elsewhere, across two disks, or in a repo with no packages installed, nothing is done and the thread installs them.
 */
let line: Promise<unknown> = Promise.resolve()

/** One worktree at a time: a batch starts many at once. Never throws, and nothing waits for it. */
export function sharePackages(from: string, to: string, platform: NodeJS.Platform = process.platform): Promise<void> {
  const run = line.then(() => share(from, to, platform)).catch((err: unknown) => console.warn(`[packages] ${to}: ${err instanceof Error ? err.message : String(err)}`))
  line = run
  return run
}

/** Build caches name the folder they were made in. */
const CACHES = ['.vite', '.vite-temp', '.cache']

async function share(from: string, to: string, platform: NodeJS.Platform): Promise<void> {
  if (platform !== 'darwin' && platform !== 'linux') return
  await (swept ??= sweep())
  // A project may be a folder inside its repo; the worktree is the whole repo.
  from = await topOf(from)
  for (const rel of await modulesIn(from)) {
    const target = join(to, rel)
    // A folder the worktree's commit has no package for is not its dependency (mergeBranch.ts `linkModules`).
    if (!existsSync(join(dirname(target), 'package.json')) || existsSync(target)) continue
    const source = realpathSync(join(from, rel))
    if (statSync(source).dev !== statSync(to).dev) continue
    // Tracked by nothing and ignored by nobody, it would ride the thread's next `git add`.
    if (!(await ran('git', ['-C', to, 'check-ignore', '-q', `${rel}/`]))) continue
    // Made beside the worktree and moved in whole, so no command there ever reads half of it.
    const part = join(partsDir(), `${process.pid}-${basename(to)}`)
    await rm(part, { recursive: true, force: true })
    await mkdir(dirname(part), { recursive: true })
    try {
      if (!(await ran('cp', platform === 'darwin' ? ['-c', '-R', '-P', source, part] : ['-a', '-l', source, part]))) throw new Error(`copying ${source} failed`)
      for (const cache of CACHES) await rm(join(part, cache), { recursive: true, force: true })
      if (platform === 'linux') await ran('sh', ['-c', UNSHARE, 'sh', part])
      // The thread may have installed its own meanwhile: a move onto a folder that holds anything fails, and its own stands.
      await rename(part, target)
    } catch (err) {
      if (!existsSync(target)) throw err
    } finally {
      await rm(part, { recursive: true, force: true })
    }
  }
}

const partsDir = (): string => join(homedir(), '.temp-code', 'packages')

let swept: Promise<void> | undefined
/** What a host that stopped in the middle of a copy left: its worktree goes without, and the thread installs. */
async function sweep(): Promise<void> {
  for (const name of await readdir(partsDir()).catch(() => [])) {
    if (!alive(parseInt(name))) await rm(join(partsDir(), name), { recursive: true, force: true }).catch((err: unknown) => console.warn(`[packages] ${name} stays: ${String(err)}`))
  }
}
const alive = (pid: number): boolean => {
  try {
    return process.kill(pid, 0)
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Real copies of the packages that build native code. Their `prebuilds` stay links: a rebuild writes `build`, and
 *  node-pty's are 58 of its 63 MB, all for the Mac and Windows. */
const UNSHARE = `find "$1" -name binding.gyp -type f | sort | while IFS= read -r f; do find "\${f%/*}" -mindepth 1 -maxdepth 1 ! -name prebuilds -exec sh -c 'for e; do cp -a "$e" "$e.own" && rm -rf "$e" && mv "$e.own" "$e"; done' sh {} +; done`

/** Whether a command exits 0; one that cannot start throws. */
const ran = (file: string, args: string[]): Promise<boolean> =>
  new Promise((resolve, reject) => {
    const child = spawnLowered('job')(file, args, { stdio: 'ignore' })
    child.once('error', reject)
    child.once('exit', (code) => resolve(code === 0))
  })
