#!/usr/bin/env bun
/**
 * The Windows build's own steps around electron-builder (scripts/lib/winRelease.ts has the rules;
 * docs/agents/windows-build.md the whole account). Runs on the Mac or the box.
 *
 *   bun scripts/win-stage.ts stage                      fetch the win32 Claude CLI into artifacts/win-stage
 *   bun scripts/win-stage.ts check-app [dir]            judge a packed app (default dist/win-unpacked)
 *   bun scripts/win-stage.ts check-files <dist> <1.0.N> judge the installer, blockmap, zip and latest.yml
 *
 * `stage` reads the version the installed SDK asks for and the checksum bun.lock holds for it,
 * downloads that tarball from the npm registry, refuses it on a checksum mismatch and unpacks it.
 * A stage that already holds that version is left alone. Each check prints its reasons and exits 1.
 */
import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  asarEntry,
  asarIndex,
  asarIndexEnd,
  moduleDirsIn,
  packageName,
  packedAppProblems,
  binaryKind,
  lockIntegrity,
  RUN_FROM_DISK,
  SDK_PACKAGE,
  STAGE_DIR,
  tarballUrl,
  WIN_CLI_PACKAGE,
  winFilesProblems,
  winReleaseFiles,
  type PackedApp
} from './lib/winRelease'

const REPO = resolve(import.meta.dir, '..')

const readJson = <T>(file: string): T | null => {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return null
  }
}

function head(file: string, bytes = 4096): Uint8Array | null {
  try {
    const fd = openSync(file, 'r')
    try {
      const buffer = Buffer.alloc(bytes)
      return buffer.subarray(0, readSync(fd, buffer, 0, bytes, 0))
    } finally {
      closeSync(fd)
    }
  } catch {
    return null
  }
}

type Pkg = { version?: string; optionalDependencies?: Record<string, string>; bin?: unknown }

async function stage(): Promise<void> {
  const wants = readJson<Pkg>(join(REPO, 'node_modules', SDK_PACKAGE, 'package.json'))?.optionalDependencies?.[WIN_CLI_PACKAGE]
  if (!wants) throw new Error(`${SDK_PACKAGE} names no ${WIN_CLI_PACKAGE}: read its package.json and update scripts/lib/winRelease.ts`)
  const dir = join(REPO, STAGE_DIR, WIN_CLI_PACKAGE)
  const exe = join(dir, 'claude.exe')
  if (readJson<Pkg>(join(dir, 'package.json'))?.version === wants && existsSync(exe)) {
    console.log(`win-stage: ${WIN_CLI_PACKAGE} ${wants} is already staged`)
    return
  }
  const integrity = lockIntegrity(readFileSync(join(REPO, 'bun.lock'), 'utf8'), WIN_CLI_PACKAGE, wants)
  if (!integrity) throw new Error(`bun.lock holds no checksum for ${WIN_CLI_PACKAGE}@${wants}`)
  const url = tarballUrl(WIN_CLI_PACKAGE, wants)
  console.log(`win-stage: fetching ${url}`)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url} answered ${res.status}`)
  const tarball = Buffer.from(await res.arrayBuffer())
  const got = `sha512-${createHash('sha512').update(tarball).digest('base64')}`
  if (got !== integrity) throw new Error(`${WIN_CLI_PACKAGE}@${wants} does not match bun.lock's checksum; nothing staged`)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const tgz = join(REPO, STAGE_DIR, '.claude-cli.tgz')
  writeFileSync(tgz, tarball)
  try {
    const tar = Bun.spawnSync(['tar', '-xzf', tgz, '-C', dir, '--strip-components=1'])
    if (tar.exitCode !== 0) throw new Error(`tar failed: ${tar.stderr.toString().trim()}`)
  } finally {
    rmSync(tgz, { force: true })
  }
  const kind = binaryKind(head(exe) ?? new Uint8Array())
  if (kind !== 'pe-x64') throw new Error(`the staged claude.exe is ${kind}, not a 64-bit Windows executable`)
  console.log(`win-stage: staged ${WIN_CLI_PACKAGE} ${wants} (${Math.round(statSync(exe).size / 1e6)} MB)`)
}

/**
 * A packed app read one way whether it is app.asar with its `.unpacked` folder or the loose
 * `resources/app` of a build before it: paths are `/`-separated under the app's root, and
 * `onDisk` says a file the OS could start.
 */
interface AppTree {
  packed: boolean
  list(rel: string): string[]
  has(rel: string): boolean
  onDisk(rel: string): boolean
  bytes(rel: string, max?: number): Uint8Array | null
}

function openApp(resources: string): AppTree {
  const archive = join(resources, 'app.asar')
  if (!existsSync(archive)) {
    const root = join(resources, 'app')
    return {
      packed: false,
      list: (rel) => (existsSync(join(root, rel)) && statSync(join(root, rel)).isDirectory() ? readdirSync(join(root, rel)) : []),
      has: (rel) => existsSync(join(root, rel)),
      onDisk: (rel) => existsSync(join(root, rel)),
      bytes: (rel, max) => (max ? head(join(root, rel), max) : existsSync(join(root, rel)) ? readFileSync(join(root, rel)) : null)
    }
  }
  const beside = `${archive}.unpacked`
  const fd = openSync(archive, 'r')
  const first8 = Buffer.alloc(8)
  readSync(fd, first8, 0, 8, 0)
  const end = asarIndexEnd(first8)
  const index = Buffer.alloc(end)
  readSync(fd, index, 0, end, 0)
  const root = asarIndex(index)
  const onDisk = (rel: string): boolean => existsSync(join(beside, rel))
  return {
    packed: true,
    list: (rel) => Object.keys(asarEntry(root, rel)?.files ?? {}),
    has: (rel) => asarEntry(root, rel) !== null,
    onDisk,
    bytes: (rel, max) => {
      if (onDisk(rel)) return max ? head(join(beside, rel), max) : readFileSync(join(beside, rel))
      const entry = asarEntry(root, rel)
      if (!entry || entry.offset === undefined || entry.size === undefined) return null
      const out = Buffer.alloc(Math.min(entry.size, max ?? entry.size))
      readSync(fd, out, 0, out.length, end + Number(entry.offset))
      return out
    }
  }
}

function readPackedApp(app: AppTree): PackedApp {
  const json = <T>(rel: string): T | null => {
    try {
      const bytes = app.bytes(rel)
      return bytes ? (JSON.parse(Buffer.from(bytes).toString('utf8')) as T) : null
    } catch {
      return null
    }
  }
  const sdk = json<Pkg>(`node_modules/${SDK_PACKAGE}/package.json`)
  const native = 'resources/native'
  const dirs = moduleDirsIn('node_modules', app.list)
  return {
    packed: app.packed,
    archivedOnly: RUN_FROM_DISK.filter((rel) => app.has(rel) && !app.onDisk(rel)),
    modules: dirs.map((dir) => {
      const pkg = json<Pkg & { dependencies?: Record<string, string> }>(`${dir}/package.json`)
      return { dir, unpacked: app.onDisk(`${dir}/package.json`), deps: Object.keys({ ...pkg?.dependencies, ...pkg?.optionalDependencies }) }
    }),
    packages: dirs.map(packageName),
    cliHead: app.bytes(`node_modules/${WIN_CLI_PACKAGE}/claude.exe`, 4096),
    cliVersion: json<Pkg>(`node_modules/${WIN_CLI_PACKAGE}/package.json`)?.version ?? null,
    sdkVersion: sdk?.version ?? null,
    sdkWants: sdk?.optionalDependencies?.[WIN_CLI_PACKAGE] ?? null,
    muse: json<Pkg>('node_modules/@muse-code/sdk/package.json'),
    ptyPrebuild: app.has('node_modules/node-pty/prebuilds/win32-x64'),
    foreignBinaries: app
      .list(native)
      .map((name) => `${native}/${name}`)
      .filter((rel) => !app.list(rel).length && ['mach-o', 'elf'].includes(binaryKind(app.bytes(rel, 4096) ?? new Uint8Array()))),
    serviceHead: app.bytes(`${native}/tc-computer.exe`, 4096)
  }
}

function report(what: string, problems: string[]): never {
  if (problems.length === 0) {
    console.log(`win-stage: ${what} passes`)
    process.exit(0)
  }
  for (const problem of problems) console.error(`win-stage: ${problem}`)
  process.exit(1)
}

const sha512 = (file: string): string => createHash('sha512').update(readFileSync(file)).digest('base64')

const [command, ...args] = process.argv.slice(2)
if (command === 'stage') {
  await stage()
} else if (command === 'check-app') {
  const dir = resolve(args[0] ?? join(REPO, 'dist', 'win-unpacked'))
  report(`the packed app at ${dir}`, packedAppProblems(readPackedApp(openApp(join(dir, 'resources')))))
} else if (command === 'check-files' && args.length === 2) {
  const [dist, version] = [resolve(args[0]), args[1]]
  const files = winReleaseFiles(version)
  const present: Parameters<typeof winFilesProblems>[1] = {}
  for (const name of Object.values(files)) {
    const file = join(dist, name)
    if (existsSync(file)) present[name] = { size: statSync(file).size, ...(name === files.installer ? { sha512: sha512(file) } : {}) }
  }
  const feed = join(dist, files.feed)
  report(`the Windows files of ${version}`, winFilesProblems(version, present, existsSync(feed) ? readFileSync(feed, 'utf8') : null))
} else {
  console.error('usage: win-stage.ts stage | check-app [dir] | check-files <dist> <1.0.N>')
  process.exit(2)
}
