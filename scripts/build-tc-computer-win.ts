/**
 * Builds tc-computer.exe, the Windows computer-use service (native/tc-computer-win,
 * docs/computer-protocol.md §29), for x64 with the MSVC target through cargo-xwin, on
 * any host that has them (the box: ~/.cargo/bin, the SDK cached under ~/.cache/cargo-xwin).
 * The Windows pack takes it from target/x86_64-pc-windows-msvc/release
 * (build/electron-builder.win.yml). With `--into DIR` the exe is also copied into DIR: the
 * box's deploy build puts it in its own resources/native, where the Windows VM's keeper finds
 * it (src/main/server/work/winvm/serviceBin.ts). Exits with cargo's code.
 *
 *   bun scripts/build-tc-computer-win.ts [--into DIR]
 *
 * Most releases ship an unchanged crate and a clean tree has no target/, so the exe is kept outside the tree
 * under a hash of everything that makes it (`exeKey`): the crate's files, the toolchain and the SDK,
 * the cargo configs and variables cargo reads, and this file. The same key again copies the kept exe
 * in; anything unread, a kept file that is not whole, or a key that moved during the build means a
 * full build. TEMP_CODE_TC_COMPUTER_CACHE names another folder; `0` keeps and takes nothing.
 *
 * This file stands alone: the box's deploy lays in it and the crate, and nothing else of scripts/.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'

export const WIN_TARGET = 'x86_64-pc-windows-msvc'
export const crate = resolve(import.meta.dirname, '..', 'native', 'tc-computer-win')
export const builtExe = join(crate, 'target', WIN_TARGET, 'release', 'tc-computer.exe')

/** How many exes are kept: a release line and the branches beside it. */
export const EXES_KEPT = 5

/**
 * The command, so a test can read it without running cargo. XWIN_ACCEPT_LICENSE: cargo-xwin's first
 * run downloads Microsoft's CRT and SDK and asks to accept their license; the owner accepted it
 * (2026-11-23), and a publish has no one to answer the question.
 */
export function buildCommand(): { cmd: string; args: string[]; env: NodeJS.ProcessEnv } {
  const path = [join(homedir(), '.cargo', 'bin'), process.env.PATH ?? ''].join(delimiter)
  return { cmd: 'cargo', args: ['xwin', 'build', '--release', '--target', WIN_TARGET], env: { ...process.env, PATH: path, XWIN_ACCEPT_LICENSE: '1' } }
}

/** Copies the exe into `dir` under its own name, whole or not at all (a copy beside it, then a rename). */
export function place(exe: string, dir: string): string {
  mkdirSync(dir, { recursive: true })
  const to = join(dir, 'tc-computer.exe')
  copyFileSync(exe, `${to}.part`)
  renameSync(`${to}.part`, to)
  return to
}

const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')

/** Every file of the crate but cargo's own output, with a hash of its bytes. Throws on what it cannot read as a plain file. */
export function crateFiles(root: string): string[] {
  const out: string[] = []
  const walk = (dir: string, rel: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if ((!rel && entry.name === 'target') || entry.name === '.DS_Store') continue
      const path = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(join(dir, entry.name), path)
      else if (entry.isFile()) out.push(`${path} ${sha256(readFileSync(join(dir, entry.name)))}`)
      else throw new Error(`${path} is not a plain file`)
    }
  }
  walk(root, '')
  return out
}

/** The variables that reach cargo, rustc, the linker or cargo-xwin. */
const BUILD_ENV = /^(CARGO|RUST|XWIN_|(HOST_|TARGET_)?(CC|CXX|AR|CFLAGS|CXXFLAGS)(_|$)|LDFLAGS$|_?LINK_?$|_?CL_?$|LIB$|LIBPATH$|INCLUDE$)/

/** Runs a tool and answers what it said; null when it is not there or failed. */
export type Ask = (cmd: string, args: string[]) => string | null

/** What builds the exe, in words that change when it does. Throws when cargo, rustc or cargo-xwin does not say. */
export function toolchainFacts(root: string, env: NodeJS.ProcessEnv, ask: Ask, caches = userCaches()): string[] {
  const facts: string[] = []
  for (const [cmd, ...args] of [['rustc', '-vV'], ['cargo', '-vV'], ['cargo', 'xwin', '--version']]) {
    const said = ask(cmd, args)
    if (!said) throw new Error(`${[cmd, ...args].join(' ')} said nothing`)
    facts.push(said)
  }
  // On a Mac the linker is Homebrew's; elsewhere cargo-xwin uses the toolchain's own.
  facts.push(`lld-link ${ask('lld-link', ['--version']) ?? 'none'}`)
  // The CRT and the SDK cargo-xwin downloaded: it lists the packages in DONE. Not there yet, the build brings them
  // and the key moves, so that build is not kept.
  const done = join(env.XWIN_CACHE_DIR ?? join(caches, 'cargo-xwin'), 'xwin', 'DONE')
  facts.push(`sdk ${existsSync(done) ? sha256(readFileSync(done)) : 'none'}`)
  const configs = [env.CARGO_HOME ?? join(homedir(), '.cargo')]
  for (let dir = dirname(root); ; dir = dirname(dir)) {
    configs.push(join(dir, '.cargo'))
    if (dirname(dir) === dir) break
  }
  for (const file of new Set(configs.flatMap((dir) => [join(dir, 'config.toml'), join(dir, 'config')]))) if (existsSync(file)) facts.push(`config ${sha256(readFileSync(file))}`)
  for (const name of Object.keys(env).sort()) if (BUILD_ENV.test(name)) facts.push(`${name}=${env[name]}`)
  return facts
}

/** The name the exe is kept under: the same key is the same source, tools and build script. Throws when any cannot be read. */
export function exeKey(root: string, env: NodeJS.ProcessEnv, ask: Ask, caches?: string): string {
  return sha256(JSON.stringify([sha256(readFileSync(import.meta.filename)), crateFiles(root), toolchainFacts(root, env, ask, caches)]))
}

function userCaches(): string {
  return process.platform === 'darwin' ? join(homedir(), 'Library', 'Caches') : (process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'))
}

/** Where the exes are kept, outside every tree; null when keeping is off. */
export function exeStore(env: NodeJS.ProcessEnv = process.env): string | null {
  const named = env.TEMP_CODE_TC_COMPUTER_CACHE?.trim()
  if (named === '0') return null
  return named || join(userCaches(), 'temp-code-release', 'tc-computer-win')
}

/** Copies the exe kept under `key` to `to`; false when there is none, or it is not the file that was kept. */
export function takeKept(store: string, key: string, to: string): boolean {
  const dir = join(store, key)
  try {
    const exe = join(dir, 'tc-computer.exe')
    if (sha256(readFileSync(exe)) !== readFileSync(join(dir, 'sha256'), 'utf8').trim()) {
      rmSync(dir, { recursive: true, force: true })
      return false
    }
    place(exe, dirname(to))
    const now = new Date()
    utimesSync(dir, now, now)
    return true
  } catch {
    return false
  }
}

/** Keeps the exe under `key`, whole or not at all, and lets the least used go past `EXES_KEPT`. */
export function keep(store: string, key: string, exe: string): void {
  mkdirSync(store, { recursive: true })
  const part = mkdtempSync(join(store, '.part-'))
  try {
    place(exe, part)
    writeFileSync(join(part, 'sha256'), `${sha256(readFileSync(join(part, 'tc-computer.exe')))}\n`)
    if (!existsSync(join(store, key))) renameSync(part, join(store, key))
  } finally {
    rmSync(part, { recursive: true, force: true })
  }
  const kept = readdirSync(store)
    .filter((name) => /^[0-9a-f]{64}$/.test(name))
    .map((name) => ({ name, at: statSync(join(store, name)).mtimeMs }))
    .sort((a, b) => b.at - a.at)
  for (const { name } of kept.slice(EXES_KEPT)) rmSync(join(store, name), { recursive: true, force: true })
}

if (import.meta.main) {
  const at = process.argv.indexOf('--into')
  const into = at >= 0 ? process.argv[at + 1] : undefined
  if (at >= 0 && !into) {
    console.error('usage: bun scripts/build-tc-computer-win.ts [--into DIR]')
    process.exit(64)
  }
  const { cmd, args, env } = buildCommand()
  const ask: Ask = (tool, toolArgs) => {
    const r = spawnSync(tool, toolArgs, { cwd: crate, env, encoding: 'utf8' })
    return r.status === 0 ? r.stdout.trim() || null : null
  }
  const store = exeStore()
  const key = (): string | null => {
    if (!store) return null
    try {
      return exeKey(crate, env, ask)
    } catch (err) {
      console.log(`tc-computer.exe: built whole, not kept (${err instanceof Error ? err.message : String(err)})`)
      return null
    }
  }
  const before = key()
  let status: number | null = 0
  if (store && before && takeKept(store, before, builtExe)) console.log(`tc-computer.exe: nothing that makes it changed, taken from ${join(store, before)}`)
  else {
    status = spawnSync(cmd, args, { cwd: crate, env, stdio: 'inherit' }).status
    // A key that moved while cargo ran (a file edited, the SDK's first download) names no one build.
    if (status === 0 && store && before && key() === before) {
      try {
        keep(store, before, builtExe)
      } catch (err) {
        console.log(`tc-computer.exe: not kept (${err instanceof Error ? err.message : String(err)})`)
      }
    }
  }
  if (status === 0) console.log(into ? place(builtExe, resolve(into)) : builtExe)
  process.exit(status ?? 1)
}
