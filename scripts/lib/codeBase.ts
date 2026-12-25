/**
 * The base stamp of a tree (docs/agents/code-only-updates.md): what the built
 * `out/` needs under it and cannot carry. The build writes it to
 * `out/code-base.json` (electron.vite.config.ts), so every bundle knows its
 * own, and scripts/code-pack.ts puts the same stamp in a code-only update's
 * manifest. The Mac takes the update only when the two are equal part by
 * part (src/main/codeChoice.ts); a part that differs names the reason a full
 * release is needed.
 *
 * - `electron`: the version in node_modules/electron.
 * - `lock`: bun.lock, which is node_modules.
 * - `beside`: what the bundle ships outside `out/` and the code reads at run
 *   time: every tracked file under resources/, the .mjs and .cjs under
 *   scripts/ (electron-builder.yml leaves the .ts, .sh and .swift out),
 *   the files that shape the bundle itself (electron-builder.yml: what
 *   ships, the Info.plist keys, the fuses; the entitlements), and the
 *   package.json fields Electron itself reads (the name, the entry). Its
 *   version and its script table change with no release needed, and its
 *   dependencies are `lock`.
 * - `native`: the tc-computer Swift package and what builds it. The
 *   appshot-helper's source lies under resources/ and counts as `beside`.
 * - `boot`: the sources of out/main/boot.js, which only a full release
 *   replaces.
 *
 * Files are read as git tracks them, by path and bytes, so a Mac and the box
 * agree on one commit. A tree with no git has no stamp, and a build without
 * a stamp takes no code-only update.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CodeBase } from '../../src/main/codeChoice'

/** The files out/main/boot.js is made of. scripts/lib/codeBase.test.ts holds this list to boot.ts's own imports. */
export const BOOT_SOURCES = ['src/main/boot.ts', 'src/main/codeChoice.ts', 'src/main/compileCache.ts', 'src/main/dataMove.ts', 'src/main/freshMove.ts', 'src/main/serversBoot.ts'] as const

/** What shapes the signed bundle itself: the packer's rules (what ships, the Info.plist keys, the fuses) and the entitlements. */
export const BUNDLE_SHAPE = ['electron-builder.yml', 'build/entitlements.mac.plist'] as const

/** The package.json fields the stamp holds: what Electron reads to name the app and find its entry. */
const PACKAGE_FIELDS = ['name', 'productName', 'main', 'type'] as const

const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')

/** One hash for a list of files: each path with the hash of its bytes, in path order. */
export function hashFiles(root: string, paths: readonly string[], read: (path: string) => Buffer = readFileSync): string {
  const lines = [...paths].sort().map((path) => `${sha256(read(join(root, path)))}  ${path}`)
  return sha256(lines.join('\n'))
}

/** package.json as the stamp sees it: PACKAGE_FIELDS alone. */
export function stablePackage(text: string): string {
  const pkg = JSON.parse(text) as Record<string, unknown>
  return JSON.stringify(PACKAGE_FIELDS.map((field) => [field, pkg[field] ?? null]))
}

export const isBesideScript = (path: string): boolean => /^scripts\/.+\.(mjs|cjs)$/.test(path) && !path.startsWith('scripts/.out/')

function tracked(root: string, ...paths: string[]): string[] {
  const out = execFileSync('git', ['-C', root, 'ls-files', '-z', '--', ...paths], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return out.split('\0').filter(Boolean)
}

/** A tree to stamp: the files git lists under some paths, and a file's bytes by its path from the root. */
interface Tree {
  list(...paths: string[]): string[]
  read(path: string): Buffer
}

function stamp(tree: Tree, electron: string | undefined): CodeBase | null {
  const beside = [...tree.list('resources'), ...tree.list('scripts').filter(isBesideScript), ...BUNDLE_SHAPE]
  const native = [...tree.list('native/tc-computer'), 'scripts/lib/tcComputerBuild.ts']
  if (typeof electron !== 'string' || !electron || beside.length === 0 || native.length < 2) return null
  const read = (path: string): Buffer => tree.read(path)
  return {
    electron,
    lock: sha256(tree.read('bun.lock')),
    beside: sha256(`${hashFiles('', beside, read)}\n${sha256(stablePackage(tree.read('package.json').toString('utf8')))}`),
    native: hashFiles('', native, read),
    boot: hashFiles('', BOOT_SOURCES, read)
  }
}

/** The stamp of the tree at `root`, or null when it cannot be told (no git, no node_modules). */
export function codeBase(root: string): CodeBase | null {
  try {
    const electron = (JSON.parse(readFileSync(join(root, 'node_modules/electron/package.json'), 'utf8')) as { version: string }).version
    return stamp({ list: (...paths) => tracked(root, ...paths), read: (path) => readFileSync(join(root, path)) }, electron)
  } catch {
    return null
  }
}

/** The Electron version bun.lock pins, which is what node_modules/electron holds once installed from it. */
export function lockedElectron(lock: string): string | undefined {
  return /"electron": \["electron@([^"]+)"/.exec(lock)?.[1]
}

/** The stamp of a commit as git keeps it (a published release's tag, scripts/lib/releaseReach.ts): its files read from
 *  git in one `cat-file --batch`, and Electron as its bun.lock pins it. Null when it cannot be told. */
export function codeBaseAt(root: string, ref: string): CodeBase | null {
  try {
    const git = (args: string[], input?: string): Buffer =>
      execFileSync('git', ['-C', root, ...args], { maxBuffer: 512 * 1024 * 1024, timeout: 30_000, killSignal: 'SIGKILL', ...(input !== undefined ? { input } : {}), stdio: ['pipe', 'pipe', 'ignore'] })
    const list = (...paths: string[]): string[] => git(['ls-tree', '-r', '-z', '--name-only', ref, '--', ...paths]).toString('utf8').split('\0').filter(Boolean)
    const files = new Map<string, Buffer>()
    const want = [...new Set([...list('resources'), ...list('scripts'), ...list('native/tc-computer'), ...BUNDLE_SHAPE, ...BOOT_SOURCES, 'bun.lock', 'package.json'])]
    const out = git(['cat-file', '--batch'], want.map((path) => `${ref}:${path}\n`).join(''))
    // Each answer: "<sha> blob <size>\n<bytes>\n", or "<name> missing\n".
    let at = 0
    for (const path of want) {
      const end = out.indexOf(10, at)
      const header = out.subarray(at, end).toString('utf8')
      at = end + 1
      const size = /^\S+ blob (\d+)$/.exec(header)?.[1]
      if (size === undefined) continue
      files.set(path, out.subarray(at, at + Number(size)))
      at += Number(size) + 1
    }
    const read = (path: string): Buffer => {
      const bytes = files.get(path)
      if (!bytes) throw new Error(`${path} is not in ${ref}`)
      return bytes
    }
    return stamp({ list, read }, lockedElectron(read('bun.lock').toString('utf8')))
  } catch {
    return null
  }
}
