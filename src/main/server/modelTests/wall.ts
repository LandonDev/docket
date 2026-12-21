import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { trialAttemptOf, trialWall } from './fence'

/**
 * The wall around a model-test attempt (docs/agents/model-tests.md "The wall"), in two layers of bubblewrap. Each
 * builds its root from nothing: the system folders read-only (/usr, /etc less its secrets, /opt, and /bin, /sbin,
 * /lib* as on the host), a /dev and /proc of its own, and empty /run, /var, /tmp and home. Nothing else of the host
 * is there (his home, /srv, the app's data, every repo, every attempt) unless the host binds it back, read-only, from
 * its own record: the harness's programs and the tool folders on its PATH, the clone's object store, the CA files.
 *
 *  - outer, around the harness process itself (the Claude Code or Codex CLI): its own folder and config writable.
 *    It shares the host's network: the CLI reaches the provider through the gateway; resolv.conf comes back as a file.
 *  - inner, around every shell command the attempt runs: Codex's own sandbox (workspace-write, no network, never
 *    asks), and for Claude a shell prefix (`CLAUDE_CODE_SHELL_PREFIX`) that runs each command in bubblewrap with no
 *    network, its own process space, and only its folder and /tmp writable. Claude's own sandbox needs socat, which
 *    a host may not have; this needs only bubblewrap.
 *
 * These walls are a fenced attempt's alone (his "Fence attempts"; an attempt with the fence off runs as any thread
 * does). With no bubblewrap on the host, a fenced attempt is refused there (`wallRefusal`), never run unwalled. No
 * fenced attempt has the network from its shell: egress without the host's loopback is not built.
 */

const real = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

const under = (root: string, path: string): boolean => path === root || path.startsWith(root.endsWith('/') ? root : root + '/')

/** bubblewrap: on PATH, else the one Codex ships beside its binary (`codex-resources/bwrap`). Null when neither runs, and on a Mac or a PC. */
export function findBwrap(codexBin: string | null, run: (bin: string) => boolean = (bin) => runs(bin), platform: NodeJS.Platform = process.platform): string | null {
  if (platform !== 'linux') return null
  const candidates: string[] = []
  for (const dir of (process.env.PATH ?? '').split(':')) if (dir) candidates.push(join(dir, 'bwrap'))
  if (codexBin) {
    const bin = real(codexBin)
    // The vendored layout: <vendor>/<triple>/bin/codex beside <vendor>/<triple>/codex-resources/bwrap.
    candidates.push(join(dirname(dirname(bin)), 'codex-resources', 'bwrap'))
    // The npm launcher: <pkg>/bin/codex.js, the binary under <pkg>/node_modules/@openai/codex-<platform>/vendor/<triple>/.
    const pkg = dirname(dirname(bin))
    try {
      for (const platform of readdirSync(join(pkg, 'node_modules', '@openai')))
        for (const triple of readdirSync(join(pkg, 'node_modules', '@openai', platform, 'vendor')))
          candidates.push(join(pkg, 'node_modules', '@openai', platform, 'vendor', triple, 'codex-resources', 'bwrap'))
    } catch {
      /* not that layout */
    }
  }
  return candidates.find((c) => existsSync(c) && run(c)) ?? null
}

function runs(bin: string): boolean {
  try {
    execFileSync(bin, ['--die-with-parent', ...systemRoot(existsSync, homedir()), '--', '/bin/true'], { timeout: 5_000, stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

export interface WallPlace {
  /** The attempt's own folder: the only place its shell may write, and the only trial folder it sees. */
  own: string
  /** The harness's own config folder (a Claude attempt's own CLAUDE_CONFIG_DIR, a Codex attempt's own CODEX_HOME): writable to the CLI, read-only to its shell. */
  config: string | null
  home?: string
  dataDir: string
  /** The root of every attempt's scratch folder and harness home. */
  trialsRoot: string
  /** The object stores the clone reads through, from the host's own record (`storeRecordOf`), never the attempt's alternates file. */
  store?: readonly string[]
  /** The harness's environment: its PATH folders under the home and the CA files it names come back read-only. */
  env: NodeJS.ProcessEnv
  /** The host may show the harness its own sign-in file (a host with no gateway, the proof's): readable to the CLI, never to its shell. */
  signInVisible?: boolean
  /** Files that come back read-only: the shell prefix the inner wall runs through. */
  readOnly?: readonly string[]
  /** The harness's own program and script: their folders come back read-only (a CLI under the home, or inside a repo's node_modules). */
  programs?: readonly string[]
}

/** Sign-in files inside a harness config folder: blanked in every shell, and in the CLI's wall unless this host keeps them in view (no gateway). */
export function hiddenFiles(p: Pick<WallPlace, 'config' | 'signInVisible'>, shell = false): string[] {
  return (shell || !p.signInVisible) && p.config ? [join(p.config, '.credentials.json'), join(p.config, 'auth.json')] : []
}

/** Where the host records the object stores it cloned an attempt from (scratch.ts `makeScratch`), out of the attempt's reach. */
export const storeRecordOf = (trialsRoot: string, attemptId: string): string => join(trialsRoot, '.configs', `${attemptId.replace(/[^A-Za-z0-9_-]/g, '')}.objects`)

/** The object stores the host recorded for an attempt: what the walls bind back, and what capture puts back as its alternates. */
export function storeOf(trialsRoot: string, attemptId: string): string[] {
  return readLines(storeRecordOf(trialsRoot, attemptId))
}

/**
 * Why an object store may not come back into a wall, or null: never under /run, the home, the app's data or the
 * trials root. A clone whose store sits there is a full copy instead (scratch.ts `makeScratch`).
 */
export function storeRefusal(path: string, p: Pick<WallPlace, 'home' | 'dataDir' | 'trialsRoot'>): string | null {
  const at = real(path)
  if (!at.startsWith('/')) return `${path} is not an absolute path`
  for (const root of ['/run', real(p.home ?? homedir()), real(p.dataDir), real(p.trialsRoot)]) if (under(root, at)) return `${path} is under ${root}`
  return null
}

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

const isDir = (path: string): boolean => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

const linkOf = (path: string): string | null => {
  try {
    return lstatSync(path).isSymbolicLink() ? readlinkSync(path) : null
  } catch {
    return null
  }
}

/** The folders a wall's root holds, read-only. */
const SYSTEM_DIRS = ['/usr', '/etc', '/opt']
/** The merged-usr links (`/bin -> usr/bin`), made links again; a real folder on an older host, bound read-only. */
const SYSTEM_LINKS = ['/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32']
/** What of /etc an attempt never reads: host keys and private keys, the tunnel's and the backups' keys, and the app's own (every `temp-code*` and `docket*`). */
const ETC_SECRETS = ['/etc/ssh', '/etc/ssl/private', '/etc/cloudflared', '/etc/restic', '/etc/wireguard']

function etcSecrets(exists: (path: string) => boolean): string[] {
  let names: string[] = []
  try {
    names = readdirSync('/etc').filter((n) => /^(temp-code|docket)/i.test(n))
  } catch {
    /* no /etc to list */
  }
  return [...ETC_SECRETS, ...names.map((n) => join('/etc', n))].filter(exists)
}

/**
 * Every wall's root, built from nothing: the system folders read-only with /etc's secrets blanked, a /dev and /proc
 * of its own, and empty /run, /var and home (the CLI and its tools write their caches there, gone with the wall).
 */
function systemRoot(exists: (path: string) => boolean, home: string): string[] {
  const args: string[] = []
  for (const dir of SYSTEM_DIRS) if (exists(dir)) args.push('--ro-bind', dir, dir)
  for (const path of SYSTEM_LINKS) {
    if (!exists(path)) continue
    const link = linkOf(path)
    args.push(...(link ? ['--symlink', link, path] : ['--ro-bind', path, path]))
  }
  for (const secret of etcSecrets(exists)) args.push(...(isDir(secret) ? ['--tmpfs', secret] : ['--ro-bind', '/dev/null', secret]))
  args.push('--dev', '/dev', '--proc', '/proc', '--tmpfs', '/run', '--tmpfs', '/var', '--tmpfs', home)
  return args
}

const CA_KEYS = ['CODEX_CA_CERTIFICATE', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'REQUESTS_CA_BUNDLE']

/**
 * Whether binding `path` back would show more than it should: the root, the home, the app's data or the trials root,
 * or a folder holding any of them (a program in `~/bin` must not bring the home back whole).
 */
export function bindsTooMuch(path: string, p: Pick<WallPlace, 'home' | 'dataDir' | 'trialsRoot'>): boolean {
  const at = real(path)
  return [real(p.home ?? homedir()), real(p.dataDir), real(p.trialsRoot)].some((kept) => under(at, kept))
}

/**
 * A program's folder to bind back: its package's when it sits in a `bin` (Codex keeps its sandbox's bubblewrap
 * beside it), else its own, and neither when that would show too much (`bindsTooMuch`).
 */
function programDirs(program: string, p: WallPlace): string[] {
  const dir = dirname(real(program))
  const tried = basename(dir) === 'bin' ? [dirname(dir), dir] : [dir]
  const fits = tried.find((d) => !bindsTooMuch(d, p))
  return fits ? [fits] : []
}

/** The resolver file /etc/resolv.conf points to under /run (systemd-resolved's stub): for the CLI's wall alone, as a file, never the folder with its socket. */
function resolverFile(): string | null {
  const file = real('/etc/resolv.conf')
  return under('/run', file) && isFile(file) ? file : null
}

/**
 * What every wall holds, in order: its root (`systemRoot`), its /tmp, then read-only what the harness and its
 * commands need, each from the host's own record: the tool folders on its PATH under the home, the programs, the
 * clone's object store, the CA files, the shell prefix. Nothing under /run, but the resolver file for a wall with the
 * network. Its own folder and config come back after, each wall with its own access.
 */
function rootAndGiveBack(p: WallPlace, exists: (path: string) => boolean, tmp: readonly string[], network: boolean): string[] {
  const home = p.home ?? homedir()
  const args = [...systemRoot(exists, home), ...tmp]
  const back = new Set<string>()
  for (const dir of (p.env.PATH ?? '').split(':')) if (dir && under(home, dir) && exists(dir)) back.add(dir)
  for (const program of p.programs ?? []) if (program.startsWith('/') && exists(program) && isFile(program)) for (const dir of programDirs(program, p)) back.add(dir)
  for (const store of p.store ?? []) if (!storeRefusal(store, p) && exists(store)) back.add(real(store))
  for (const file of p.readOnly ?? []) if (exists(file)) back.add(file)
  for (const key of CA_KEYS) if (p.env[key] && exists(p.env[key]!)) back.add(p.env[key]!)
  for (const path of back) if (!under('/run', real(path)) && !bindsTooMuch(path, p)) args.push('--ro-bind', path, path)
  const resolver = network ? resolverFile() : null
  if (resolver) args.push('--ro-bind', resolver, resolver)
  return args
}

/** The outer wall's arguments, before `--` and the harness's own command line: it keeps the host's network for the CLI, and a /tmp of its own. */
export function outerWallArgs(p: WallPlace, exists: (path: string) => boolean = existsSync): string[] {
  const args = ['--die-with-parent', '--unshare-pid', ...rootAndGiveBack(p, exists, ['--tmpfs', '/tmp'], true)]
  args.push('--bind', p.own, p.own)
  if (p.config && exists(p.config)) args.push('--bind', p.config, p.config)
  for (const file of hiddenFiles(p)) if (exists(file)) args.push('--ro-bind', '/dev/null', file)
  args.push('--remount-ro', '/', '--chdir', p.own)
  return args
}

/**
 * The inner wall around one shell command: no network, its own process, IPC and session space, the same root, its
 * folder writable, and the outer wall's own /tmp (Claude Code reads a command's working folder back from it).
 */
export function innerWallArgs(p: WallPlace, exists: (path: string) => boolean = existsSync, tmp: readonly string[] = ['--bind', '/tmp', '/tmp']): string[] {
  const args = ['--die-with-parent', '--new-session', '--unshare-pid', '--unshare-ipc', '--unshare-net', ...rootAndGiveBack(p, exists, tmp, false)]
  args.push('--bind', p.own, p.own)
  if (p.config && exists(p.config)) args.push('--ro-bind', p.config, p.config)
  for (const file of hiddenFiles(p, true)) if (exists(file)) args.push('--ro-bind', '/dev/null', file)
  args.push('--remount-ro', '/', '--chdir', p.own)
  return args
}

const shellQuote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

/**
 * Claude Code's shell prefix for one attempt: a script that runs the command line it is given (one argument) inside
 * the inner wall. Written where the outer wall shows it read-only (`prefixDir`), named by the attempt.
 */
export function writeShellPrefix(prefixDir: string, attemptId: string, bwrap: string, place: WallPlace): string {
  mkdirSync(prefixDir, { recursive: true })
  const path = join(prefixDir, `${attemptId.replace(/[^A-Za-z0-9_-]/g, '')}.sh`)
  const argv = [bwrap, ...innerWallArgs({ ...place, readOnly: [...(place.readOnly ?? []), path] }), '--', '/bin/bash', '-c'].map(shellQuote).join(' ')
  // Written beside and moved in place: the script is read-only, and a spawn again (a resume) writes it anew.
  const next = `${path}.${process.pid}.${Date.now()}`
  writeFileSync(next, `#!/bin/sh\n# A model-test attempt's shell command, walled (src/main/server/modelTests/wall.ts).\nexec ${argv} "$1"\n`)
  chmodSync(next, 0o555)
  renameSync(next, path)
  return path
}

export interface TrialLaunch {
  /** The command and arguments the harness is started with, inside the outer wall. */
  command: string
  args: string[]
  /** Claude Code's shell prefix (the inner wall), for its env and flag settings. */
  prefix: string | null
}

/** Where an attempt's wall stands: its folder, its harness config, and the object store the host cloned it from. */
function placeOf(host: NonNullable<ReturnType<typeof trialWall>>, attempt: string, o: { cwd: string; env: NodeJS.ProcessEnv; config: string | null; programs?: readonly string[] }): WallPlace {
  return {
    own: o.cwd,
    config: o.config,
    dataDir: host.dataDir,
    trialsRoot: host.trialsRoot,
    store: storeOf(host.trialsRoot, attempt),
    env: o.env,
    signInVisible: host.signInVisible,
    programs: o.programs ?? []
  }
}

/**
 * How a trial's harness starts: `command args…` inside the outer wall, and for Claude the inner wall as a shell
 * prefix. Throws with words when this host has no wall (`wallRefusal`): an attempt never starts unwalled.
 */
export function trialLaunch(o: { sessionId: string; cwd: string; harness: 'claude' | 'codex'; command: string; args: readonly string[]; env: NodeJS.ProcessEnv; config: string | null }): TrialLaunch {
  const host = trialWall()
  const attempt = trialAttemptOf(o.sessionId)
  if (!host?.bwrap || !attempt) throw new Error('refused: a model-test attempt runs only inside a sandbox, and this computer has none (no bubblewrap).')
  // The program, and the script a runtime starts (node <cli.js>): never another argument, which may name a folder.
  // Bubblewrap too: the inner wall starts it from inside the outer one.
  const programs = [o.command, ...(o.args[0] && /\.[cm]?js$/.test(o.args[0]) ? [o.args[0]] : []), host.bwrap]
  const place = placeOf(host, attempt, { cwd: o.cwd, env: o.env, config: o.config, programs })
  const prefix = o.harness === 'claude' ? writeShellPrefix(join(host.trialsRoot, '.walls'), attempt, host.bwrap, place) : null
  // Where its transcript goes, kept beside the walls so Remove takes it (`dropAttemptTraces`).
  if (o.harness === 'claude' && o.config) noteConfig(host.trialsRoot, attempt, o.config)
  const outer = outerWallArgs({ ...place, readOnly: prefix ? [prefix] : [] })
  // By its real path: a link under the hidden home (an npm launcher) would not be there.
  return { command: host.bwrap, args: [...outer, '--', real(o.command), ...o.args], prefix }
}

/** The inner wall's shell prefix for a Claude attempt or its helper (written again at each spawn, the same each time). */
export function trialShellPrefix(sessionId: string, cwd: string, env: NodeJS.ProcessEnv, config: string | null): string {
  const host = trialWall()
  const attempt = trialAttemptOf(sessionId)
  if (!host?.bwrap || !attempt) throw new Error('refused: a model-test attempt runs only inside a sandbox, and this computer has none (no bubblewrap).')
  return writeShellPrefix(join(host.trialsRoot, '.walls'), attempt, host.bwrap, placeOf(host, attempt, { cwd, env, config }))
}

/**
 * The wall a task's check runs in: it runs code the model wrote, on the host, after the attempt. The inner wall, with
 * a /tmp of its own and no outer wall around it.
 */
export function checkWall(p: Omit<WallPlace, 'config' | 'env'> & { bwrap: string; env?: NodeJS.ProcessEnv }, exists: (path: string) => boolean = existsSync): string[] {
  const place: WallPlace = { ...p, config: null, env: p.env ?? { PATH: process.env.PATH } }
  // Its own /tmp: no outer wall gave it one to share.
  return [p.bwrap, ...innerWallArgs(place, exists, ['--tmpfs', '/tmp']), '--']
}

const configsFile = (root: string, attemptId: string): string => join(root, '.walls', `${attemptId.replace(/[^A-Za-z0-9_-]/g, '')}.claude-configs`)

function noteConfig(root: string, attemptId: string, config: string): void {
  const file = configsFile(root, attemptId)
  mkdirSync(dirname(file), { recursive: true })
  const known = new Set(readLines(file))
  if (!known.has(config)) writeFileSync(file, [...known, config].join('\n'))
}

const readLines = (file: string): string[] => {
  try {
    return readFileSync(file, 'utf8').split('\n').filter(Boolean)
  } catch {
    return []
  }
}

/** Claude Code's folder for a working directory's transcripts: the path with every character but a letter or digit made a dash. */
export const claudeProjectSlug = (cwd: string): string => cwd.replace(/[^A-Za-z0-9]/g, '-')

/** What an attempt left beside its results: its transcripts in each Claude config it ran under, its Codex home, its shell prefix, and the host's records of its clone. */
export function dropAttemptTraces(root: string, attemptId: string, cwd: string): void {
  const id = attemptId.replace(/[^A-Za-z0-9_-]/g, '')
  for (const config of readLines(configsFile(root, attemptId))) rmSync(join(config, 'projects', claudeProjectSlug(cwd)), { recursive: true, force: true })
  for (const path of [join(root, 'homes', id), join(root, 'homes', `${id}-claude`), join(root, '.walls', `${id}.sh`), configsFile(root, attemptId), join(root, '.configs', `${id}.gitconfig`), storeRecordOf(root, attemptId)]) rmSync(path, { recursive: true, force: true })
}
