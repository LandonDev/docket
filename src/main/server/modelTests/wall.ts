import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { trialAttemptOf, trialNetwork, trialWall } from './fence'

/**
 * The wall around a model-test attempt (docs/agents/model-tests.md "The wall"), in two layers of bubblewrap:
 *
 *  - outer, around the harness process itself (the Claude Code or Codex CLI): his credentials, the app's data, every
 *    workspace of his, every other attempt and the app's own folders are hidden (a tmpfs over a folder, an empty
 *    file over a file); only the attempt's own folder, its harness config and the clone's object store come back.
 *    It shares the host's network: the CLI reaches the provider through the gateway.
 *  - inner, around every shell command the attempt runs: Codex's own sandbox (workspace-write, no network, never
 *    asks), and for Claude a shell prefix (`CLAUDE_CODE_SHELL_PREFIX`) that runs each command in bubblewrap with no
 *    network, the root read-only, and its own folder and /tmp writable. Claude's own sandbox needs socat, which a
 *    host may not have; this needs only bubblewrap.
 *
 * With no bubblewrap on the host, an attempt is refused there (`wallRefusal`), never run unwalled.
 */

const real = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** bubblewrap: on PATH, else the one Codex ships beside its binary (`codex-resources/bwrap`). Null when neither runs. */
export function findBwrap(codexBin: string | null, run: (bin: string) => boolean = (bin) => runs(bin)): string | null {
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
    execFileSync(bin, ['--die-with-parent', '--dev-bind', '/', '/', '--', '/bin/true'], { timeout: 5_000, stdio: 'ignore' })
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
  /** His workspaces' folders on this host: hidden, the clone's object store excepted. */
  workspaces: readonly string[]
  /** The harness's environment: its PATH folders under the home and the CA files it names come back read-only. */
  env: NodeJS.ProcessEnv
  /** The host may show the harness its own sign-in file (a host with no gateway, the proof's): it stays readable. */
  signInVisible?: boolean
  /** Files that come back read-only: the shell prefix the inner wall runs through. */
  readOnly?: readonly string[]
  /** The harness's own program and script: their folders come back read-only (a CLI under the home, or inside a hidden repo's node_modules). */
  programs?: readonly string[]
}

/**
 * Folders of his an attempt never sees, outside the home (the home is hidden whole): the app's data, every repo,
 * every attempt. Each is a tmpfs in every wall.
 */
export function hiddenDirs(p: Pick<WallPlace, 'home' | 'dataDir' | 'trialsRoot' | 'workspaces'>): string[] {
  const home = real(p.home ?? homedir())
  const dirs = [p.dataDir, p.trialsRoot, ...p.workspaces].map(real).filter((d) => d !== home && !d.startsWith(home + '/'))
  return [...new Set(dirs)]
}

/** Sign-in files inside a harness config folder the wall binds back: blanked, unless this host keeps them in view (no gateway). */
export function hiddenFiles(p: Pick<WallPlace, 'config' | 'signInVisible'>): string[] {
  return !p.signInVisible && p.config ? [join(p.config, '.credentials.json'), join(p.config, 'auth.json')] : []
}

/** The object stores a `--shared` clone reads through (`.git/objects/info/alternates`): back, read-only. */
export function alternatesOf(own: string): string[] {
  try {
    return readFileSync(join(own, '.git', 'objects', 'info', 'alternates'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
  } catch {
    return []
  }
}

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

const CA_KEYS = ['CODEX_CA_CERTIFICATE', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'REQUESTS_CA_BUNDLE']

/** A program's folder to bind back: its own, and its package's when it sits in a `bin` (Codex keeps its sandbox's bubblewrap beside it). */
function programDirs(program: string): string[] {
  const dir = dirname(real(program))
  return basename(dir) === 'bin' ? [dirname(dir)] : [dir]
}

/**
 * What every wall hides and gives back, in order: the home whole, the runtime folders (the systemd user bus and
 * D-Bus under /run, docker's socket, shared memory), every other folder of his; then, read-only, what the harness
 * and its commands need (DNS, the tool folders on its PATH under the home, the programs, the clone's object store,
 * the CA files, the shell prefix). Its own folder and config come back after, each wall with its own access.
 */
function hideAndGiveBack(p: WallPlace, exists: (path: string) => boolean, tmp: readonly string[], others = true): string[] {
  const home = p.home ?? homedir()
  const args = ['--tmpfs', home, '--tmpfs', '/run', '--tmpfs', '/dev/shm']
  // The inner wall stands inside the outer one, where these are hidden already (and may not exist to mount over).
  if (others) for (const dir of hiddenDirs(p)) if (exists(dir)) args.push('--tmpfs', dir)
  // Its /tmp, before anything comes back: a path bound back under /tmp stays in view.
  args.push(...tmp)
  const back = new Set<string>()
  if (exists('/run/systemd/resolve')) back.add('/run/systemd/resolve')
  for (const dir of (p.env.PATH ?? '').split(':')) if (dir && (dir === home || dir.startsWith(home + '/')) && exists(dir)) back.add(dir)
  for (const program of p.programs ?? []) if (program.startsWith('/') && exists(program) && isFile(program)) for (const dir of programDirs(program)) back.add(dir)
  for (const alt of alternatesOf(p.own)) if (exists(alt)) back.add(alt)
  for (const file of p.readOnly ?? []) if (exists(file)) back.add(file)
  for (const key of CA_KEYS) if (p.env[key] && exists(p.env[key]!)) back.add(p.env[key]!)
  for (const path of back) args.push('--ro-bind', path, path)
  return args
}

/** The outer wall's arguments, before `--` and the harness's own command line: it keeps the host's network for the CLI, and a /tmp of its own. */
export function outerWallArgs(p: WallPlace, exists: (path: string) => boolean = existsSync): string[] {
  const args = ['--die-with-parent', '--dev-bind', '/', '/', ...hideAndGiveBack(p, exists, ['--tmpfs', '/tmp'])]
  args.push('--bind', p.own, p.own)
  if (p.config && exists(p.config)) args.push('--bind', p.config, p.config)
  for (const file of hiddenFiles(p)) if (exists(file)) args.push('--ro-bind', '/dev/null', file)
  args.push('--chdir', p.own)
  return args
}

/**
 * The inner wall around one shell command: no network unless his task allows it, its own process, IPC and session
 * space, the root read-only, the home and runtime folders hidden, its folder writable, and the outer wall's own /tmp
 * (Claude Code reads a command's working folder back from it).
 */
export function innerWallArgs(p: WallPlace, network: boolean, exists: (path: string) => boolean = existsSync, tmp: readonly string[] = ['--bind', '/tmp', '/tmp'], standsAlone = false): string[] {
  const args = ['--die-with-parent', '--new-session', '--unshare-pid', '--unshare-ipc', ...(network ? [] : ['--unshare-net']), '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', ...hideAndGiveBack(p, exists, tmp, standsAlone)]
  args.push('--bind', p.own, p.own)
  if (p.config && exists(p.config)) args.push('--ro-bind', p.config, p.config)
  for (const file of hiddenFiles(p)) if (exists(file)) args.push('--ro-bind', '/dev/null', file)
  args.push('--chdir', p.own)
  return args
}

const shellQuote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

/**
 * Claude Code's shell prefix for one attempt: a script that runs the command line it is given (one argument) inside
 * the inner wall. Written where the outer wall shows it read-only (`prefixDir`), named by the attempt.
 */
export function writeShellPrefix(prefixDir: string, attemptId: string, bwrap: string, place: WallPlace, network: boolean): string {
  mkdirSync(prefixDir, { recursive: true })
  const path = join(prefixDir, `${attemptId.replace(/[^A-Za-z0-9_-]/g, '')}.sh`)
  const argv = [bwrap, ...innerWallArgs({ ...place, readOnly: [...(place.readOnly ?? []), path] }, network), '--', '/bin/bash', '-c'].map(shellQuote).join(' ')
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
  network: boolean
}

/** Where an attempt's wall stands: its folder, its harness config and what the host knows of his folders. */
function placeOf(host: NonNullable<ReturnType<typeof trialWall>>, o: { cwd: string; env: NodeJS.ProcessEnv; config: string | null; programs?: readonly string[] }): WallPlace {
  return {
    own: o.cwd,
    config: o.config,
    dataDir: host.dataDir,
    trialsRoot: host.trialsRoot,
    workspaces: host.workspaces(),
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
  const network = trialNetwork(o.sessionId)
  // The program, and the script a runtime starts (node <cli.js>): never another argument, which may name a folder.
  // Bubblewrap too: the inner wall starts it from inside the outer one.
  const programs = [o.command, ...(o.args[0] && /\.[cm]?js$/.test(o.args[0]) ? [o.args[0]] : []), host.bwrap]
  const place = placeOf(host, { cwd: o.cwd, env: o.env, config: o.config, programs })
  const prefix = o.harness === 'claude' ? writeShellPrefix(join(host.trialsRoot, '.walls'), attempt, host.bwrap, place, network) : null
  // Where its transcript goes, kept beside the walls so Remove takes it (`dropAttemptTraces`).
  if (o.harness === 'claude' && o.config) noteConfig(host.trialsRoot, attempt, o.config)
  const outer = outerWallArgs({ ...place, readOnly: prefix ? [prefix] : [] })
  // By its real path: a link under the hidden home (an npm launcher) would not be there.
  return { command: host.bwrap, args: [...outer, '--', real(o.command), ...o.args], prefix, network }
}

/** The inner wall's shell prefix for a Claude attempt or its helper (written again at each spawn, the same each time). */
export function trialShellPrefix(sessionId: string, cwd: string, env: NodeJS.ProcessEnv, config: string | null): string {
  const host = trialWall()
  const attempt = trialAttemptOf(sessionId)
  if (!host?.bwrap || !attempt) throw new Error('refused: a model-test attempt runs only inside a sandbox, and this computer has none (no bubblewrap).')
  return writeShellPrefix(join(host.trialsRoot, '.walls'), attempt, host.bwrap, placeOf(host, { cwd, env, config }), trialNetwork(sessionId))
}

/**
 * The wall a task's check runs in: it runs code the model wrote, on the host, after the attempt. The inner wall with
 * no network whatever the task says, a /tmp of its own, and no outer wall around it.
 */
export function checkWall(p: Omit<WallPlace, 'config' | 'env'> & { bwrap: string; env?: NodeJS.ProcessEnv }, exists: (path: string) => boolean = existsSync): string[] {
  const place: WallPlace = { ...p, config: null, env: p.env ?? { PATH: process.env.PATH } }
  // Its own /tmp: no outer wall gave it one to share.
  return [p.bwrap, ...innerWallArgs(place, false, exists, ['--tmpfs', '/tmp'], true), '--']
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

/** What an attempt left beside its results: its transcripts in each Claude config it ran under, its Codex home, its shell prefix and git config copy. */
export function dropAttemptTraces(root: string, attemptId: string, cwd: string): void {
  const id = attemptId.replace(/[^A-Za-z0-9_-]/g, '')
  for (const config of readLines(configsFile(root, attemptId))) rmSync(join(config, 'projects', claudeProjectSlug(cwd)), { recursive: true, force: true })
  for (const path of [join(root, 'homes', id), join(root, 'homes', `${id}-claude`), join(root, '.walls', `${id}.sh`), configsFile(root, attemptId), join(root, '.configs', `${id}.gitconfig`)]) rmSync(path, { recursive: true, force: true })
}
