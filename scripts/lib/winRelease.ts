/**
 * The Windows release, as rules (scripts/win-stage.ts runs them; docs/agents/windows-build.md).
 *
 * The Claude Agent SDK ships its CLI as one optional package per platform
 * (`@anthropic-ai/claude-agent-sdk-<os>-<cpu>`), and a package manager installs
 * only the builder's own. With `npmRebuild: false` a Windows build made on a
 * Mac or the box would carry that machine's `claude` and no `claude.exe`. So the win32 package is fetched by the version and checksum
 * bun.lock already holds, laid into the Windows pack by build/electron-builder.win.yml,
 * and the packed app is checked before anything is uploaded.
 */

/** The platform package the Windows build needs. */
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export const WIN_CLI_PACKAGE = '@anthropic-ai/claude-agent-sdk-win32-x64'
export const SDK_PACKAGE = '@anthropic-ai/claude-agent-sdk'
/** Where scripts/win-stage.ts lays it; build/electron-builder.win.yml maps this folder onto node_modules. */
export const WIN_CONFIG = 'build/electron-builder.win.yml'
export const STAGE_DIR = 'artifacts/win-stage/node_modules'

/** A name like `@scope/pkg-darwin-arm64`: the platform it was built for, null for an ordinary package. */
export function platformOfPackage(name: string): 'darwin' | 'linux' | 'win32' | null {
  const m = /-(darwin|linux|win32)-(?:x64|arm64|ia32)(?:-(?:musl|gnu|msvc))?$/.exec(name)
  return m ? (m[1] as 'darwin' | 'linux' | 'win32') : null
}

/** The npm registry's tarball of a package version. */
export function tarballUrl(name: string, version: string): string {
  return `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-${version}.tgz`
}

/** bun.lock's `sha512-…` for one package version; null when the lock does not name it. */
export function lockIntegrity(lockText: string, name: string, version: string): string | null {
  const at = lockText.indexOf(`"${name}@${version}"`)
  if (at < 0) return null
  const line = lockText.slice(at, lockText.indexOf('\n', at) < 0 ? undefined : lockText.indexOf('\n', at))
  return /"(sha512-[A-Za-z0-9+/=]+)"/.exec(line)?.[1] ?? null
}

export type Binary = 'pe-x64' | 'pe-arm64' | 'pe-other' | 'mach-o' | 'elf' | 'other'

/** What kind of executable a file's first bytes say it is. A PE's machine sits behind the offset at 0x3c. */
export function binaryKind(head: Uint8Array): Binary {
  const u32 = (at: number): number => (head[at] | (head[at + 1] << 8) | (head[at + 2] << 16) | (head[at + 3] << 24)) >>> 0
  if (head.length >= 4) {
    if (head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46) return 'elf'
    const magic = u32(0)
    // thin Mach-O (either byte order, 32 and 64 bit) and the fat header
    if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca].includes(magic)) return 'mach-o'
  }
  if (head.length >= 0x40 && head[0] === 0x4d && head[1] === 0x5a) {
    const pe = u32(0x3c)
    if (head.length >= pe + 6 && head[pe] === 0x50 && head[pe + 1] === 0x45 && head[pe + 2] === 0 && head[pe + 3] === 0) {
      const machine = head[pe + 4] | (head[pe + 5] << 8)
      return machine === 0x8664 ? 'pe-x64' : machine === 0xaa64 ? 'pe-arm64' : 'pe-other'
    }
    return 'pe-other'
  }
  return 'other'
}

/**
 * What the OS itself starts or loads from the app, so each must be a real file in app.asar.unpacked,
 * never only inside the archive (build/electron-builder.win.yml asarUnpack; unpacked() in
 * src/main/server/appRoot.ts). A folder counts as one when the files of it must sit together.
 */
export const RUN_FROM_DISK = [
  `node_modules/${WIN_CLI_PACKAGE}/claude.exe`,
  'resources/native/tc-computer.exe',
  'scripts/app-mcp-bridge.mjs',
  'node_modules/node-pty/prebuilds/win32-x64',
  'node_modules/@vtsls/language-server/bin/vtsls.js'
] as const

/** A Windows install's files the OS reads directly (RUN_FROM_DISK, its package.json): beside app.asar. */
export const winAppFiles = (dir: string): string => `${dir}\\resources\\app.asar.unpacked`

/** PowerShell that prints a Windows install's version: its package.json beside app.asar, or in the loose resources\app an older install has. */
export const installedVersionPs = (dir: string): string =>
  `$p = '${winAppFiles(dir)}\\package.json'; if (!(Test-Path $p)) { $p = '${dir}\\resources\\app\\package.json' }; (Get-Content -Raw $p | ConvertFrom-Json).version`

/** One package of the packed app: its folder under the app, whether it was left out of the archive, what it requires. */
export interface PackedModule {
  dir: string
  unpacked: boolean
  deps: string[]
}

/**
 * An unpacked package runs under a plain node (vtsls, the app bridge), which resolves what it
 * requires on disk alone: each package it reaches that sits only in the archive, as
 * `<package> requires <dependency>`. Resolution is node's: the nearest `node_modules` up from it.
 */
export function strandedModules(modules: PackedModule[]): string[] {
  const byDir = new Map(modules.map((m) => [m.dir, m]))
  const find = (from: string, dep: string): PackedModule | undefined => {
    for (let dir = from; ; ) {
      const hit = byDir.get(`${dir}/node_modules/${dep}`)
      if (hit) return hit
      const up = dir.lastIndexOf('/node_modules/')
      if (up < 0) return byDir.get(`node_modules/${dep}`)
      dir = dir.slice(0, up)
    }
  }
  const out: string[] = []
  for (const m of modules) {
    if (!m.unpacked) continue
    for (const dep of m.deps) {
      const got = find(m.dir, dep)
      if (got && !got.unpacked) out.push(`${packageName(m.dir)} requires ${packageName(got.dir)}`)
    }
  }
  return out
}

/** One entry of an asar archive's index. */
export interface AsarEntry {
  files?: Record<string, AsarEntry>
  size?: number
  offset?: string
  unpacked?: boolean
  link?: string
}

/** Where an asar archive's index ends and its files' bytes begin, from the archive's first 8 bytes. */
export const asarIndexEnd = (first8: Uint8Array): number => 8 + new DataView(first8.buffer, first8.byteOffset, 8).getUint32(4, true)

/** The archive's index, from its first `asarIndexEnd` bytes: a pickled JSON string after a 16-byte head. */
export function asarIndex(head: Uint8Array): AsarEntry {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
  const length = view.getUint32(12, true)
  return JSON.parse(new TextDecoder().decode(head.subarray(16, 16 + length))) as AsarEntry
}

/** The entry at a `/`-separated path under the archive's root, or null. */
export function asarEntry(index: AsarEntry, path: string): AsarEntry | null {
  let at: AsarEntry | undefined = index
  for (const part of path.split('/').filter(Boolean)) at = at?.files?.[part]
  return at ?? null
}

/** What the check reads of a packed Windows app (`dist/win-unpacked/resources/app.asar` and its `.unpacked` folder). */
export interface PackedApp {
  /** the app is one app.asar, not ~3,500 loose files Defender scans at every cold start */
  packed: boolean
  /** RUN_FROM_DISK entries that are in the app but only inside the archive */
  archivedOnly: string[]
  /** every package under node_modules (strandedModules) */
  modules: PackedModule[]
  /** package names under node_modules (`@scope/name` or `name`) */
  packages: string[]
  /** the staged CLI's first bytes, null when the file is missing */
  cliHead: Uint8Array | null
  /** the staged package's version, null when it has no package.json */
  cliVersion: string | null
  /** the SDK's own version and the win32 package version it asks for */
  sdkVersion: string | null
  sdkWants: string | null
  /** `@muse-code/sdk`'s package.json, null when the app does not carry it */
  muse: { optionalDependencies?: Record<string, string>; bin?: unknown } | null
  /** node-pty's win32-x64 prebuild is there */
  ptyPrebuild: boolean
  /** Mach-O or ELF helpers under resources/native (the Mac's own), as paths */
  foreignBinaries: string[]
  /** resources/native/tc-computer.exe's first bytes (the computer-use service, §29), null when it is missing */
  serviceHead: Uint8Array | null
}

/**
 * Every reason a packed Windows app must not be released; empty when it may.
 * The app: one app.asar, with what the OS starts beside it in app.asar.unpacked,
 * and every package an unpacked one requires unpacked too. The CLI: there, a 64-bit Windows executable, the version the SDK's own
 * package.json asks for. No other platform's package of any family. Muse: the
 * SDK is plain JavaScript today (the `muse` binary is the person's own install)
 * and the check fails the day it gains a platform package, so someone stages it.
 */
export function packedAppProblems(app: PackedApp): string[] {
  const problems: string[] = []
  if (!app.packed) problems.push(`the app is not packed as app.asar: set \`asar: true\` in ${WIN_CONFIG}`)
  for (const path of app.archivedOnly) problems.push(`${path} is only inside app.asar, where no process can start it: add it to asarUnpack in ${WIN_CONFIG}`)
  for (const line of strandedModules(app.modules)) problems.push(`${line}, which is only inside app.asar: add it to asarUnpack in ${WIN_CONFIG}`)
  if (!app.cliHead) problems.push(`${WIN_CLI_PACKAGE}/claude.exe is missing: run \`bun scripts/win-stage.ts stage\` before the Windows pack`)
  else if (binaryKind(app.cliHead) !== 'pe-x64') problems.push(`${WIN_CLI_PACKAGE}/claude.exe is not a 64-bit Windows executable (${binaryKind(app.cliHead)})`)
  if (app.cliHead && (!app.cliVersion || !app.sdkWants || app.cliVersion !== app.sdkWants)) {
    problems.push(`the staged Claude CLI is ${app.cliVersion ?? 'unversioned'}; ${SDK_PACKAGE} ${app.sdkVersion ?? '(missing)'} wants ${app.sdkWants ?? 'none'}`)
  }
  for (const name of app.packages) {
    const platform = platformOfPackage(name)
    if (platform && platform !== 'win32') problems.push(`${name} is a ${platform} package in a Windows build`)
  }
  if (app.muse && (Object.keys(app.muse.optionalDependencies ?? {}).length > 0 || app.muse.bin)) {
    problems.push('@muse-code/sdk now ships platform packages or a binary: stage its win32 one as the Claude CLI is staged')
  }
  if (!app.ptyPrebuild) problems.push('node-pty has no win32-x64 prebuild in the app')
  for (const file of app.foreignBinaries) problems.push(`${file} is not a Windows binary`)
  if (!app.serviceHead) problems.push('resources/native/tc-computer.exe is missing: run `bun scripts/build-tc-computer-win.ts` before the Windows pack')
  else if (binaryKind(app.serviceHead) !== 'pe-x64') problems.push(`resources/native/tc-computer.exe is not a 64-bit Windows executable (${binaryKind(app.serviceHead)})`)
  return problems
}

/** The files a Windows release adds to the GitHub release, by name. The feed (`latest.yml`) names the installer. */
export function winReleaseFiles(version: string): { installer: string; blockmap: string; zip: string; feed: string } {
  const installer = `temp-code-${version}-setup.exe`
  return { installer, blockmap: `${installer}.blockmap`, zip: `Docket-${version}-win-x64.zip`, feed: 'latest.yml' }
}

/** What `latest.yml` says: its version and the installer it names with its checksum and size. */
export function parseFeed(yml: string): { version: string | null; path: string | null; sha512: string | null; size: number | null } {
  const top = (key: string): string | null => new RegExp(`^${key}:\\s*(.+?)\\s*$`, 'm').exec(yml)?.[1]?.replace(/^['"]|['"]$/g, '') ?? null
  const size = /^\s+size:\s*(\d+)\s*$/m.exec(yml)?.[1]
  return { version: top('version'), path: top('path'), sha512: top('sha512'), size: size ? Number(size) : null }
}

/** Every reason the Windows files in `dist/` must not be uploaded; empty when they may. */
export function winFilesProblems(
  version: string,
  present: Record<string, { size: number; sha512?: string } | undefined>,
  feedYml: string | null
): string[] {
  const files = winReleaseFiles(version)
  const problems: string[] = []
  for (const name of Object.values(files)) {
    if (!present[name]) problems.push(`${name} is missing`)
    else if (present[name]!.size === 0) problems.push(`${name} is empty`)
  }
  if (feedYml !== null) {
    const feed = parseFeed(feedYml)
    if (feed.version !== version) problems.push(`latest.yml says version ${feed.version ?? '(none)'}, not ${version}`)
    if (feed.path !== files.installer) problems.push(`latest.yml names ${feed.path ?? '(nothing)'}, not ${files.installer}`)
    const installer = present[files.installer]
    if (installer && feed.size !== null && feed.size !== installer.size) problems.push(`latest.yml gives the installer ${feed.size} bytes; it has ${installer.size}`)
    if (installer?.sha512 && feed.sha512 !== installer.sha512) problems.push('latest.yml carries another checksum than the installer has')
  }
  return problems
}

const listDir = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir) : [])

/** Every package folder under a node_modules, nested ones included (a darwin binary can hide a level down), as `<nodeModules>/…/<name>`. */
export function moduleDirsIn(nodeModules: string, list: (dir: string) => string[] = listDir): string[] {
  const dirs: string[] = []
  const add = (dir: string): void => {
    dirs.push(dir, ...moduleDirsIn(`${dir}/node_modules`, list))
  }
  for (const entry of list(nodeModules)) {
    if (entry.startsWith('.')) continue
    if (entry.startsWith('@')) for (const inner of list(`${nodeModules}/${entry}`)) add(`${nodeModules}/${entry}/${inner}`)
    else add(`${nodeModules}/${entry}`)
  }
  return dirs
}

/** A package folder's name: `node_modules/a/node_modules/@s/b` is `@s/b`. */
export const packageName = (dir: string): string => dir.split('node_modules/').at(-1) ?? dir

/** Every package name under a node_modules, nested ones included. */
export const packagesIn = (nodeModules: string, list?: (dir: string) => string[]): string[] =>
  moduleDirsIn(nodeModules, list).map((dir) => packageName(dir.slice(nodeModules.length + 1)))

/**
 * The Windows pack's own config (scripts/release-win.ts): the Windows config, the output folder
 * and the commit the build came from (`tempcodeBuild.sha`, src/main/buildInfo.ts), in one file
 * the log keeps, so the box and the Mac pack from the same words.
 */
export function winBuilderConfig(winConfig: string, output: string, sha: string): Record<string, unknown> {
  return {
    extends: winConfig,
    directories: { buildResources: 'build', output },
    extraMetadata: { tempcodeBuild: { sha } }
  }
}

/** Every reason a packed app's `resources/app-update.yml` would not reach this repo's feed; empty when it does. */
export function winFeedProblems(yml: string | null): string[] {
  if (yml === null) return ['missing: electron-builder writes it only when the targets include nsis or zip']
  const lines = yml.split(/\r?\n/).map((l) => l.trim())
  return ['provider: github', 'owner: LandonDev', 'repo: docket'].filter((want) => !lines.includes(want)).map((want) => `does not say '${want}'`)
}
