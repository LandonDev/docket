import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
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
  /** The harness's own config folder, bound back writable (Claude Code's CLAUDE_CONFIG_DIR, a Codex attempt's own CODEX_HOME). */
  config: string | null
  home?: string
  dataDir: string
  /** The root of every attempt's scratch folder and harness home. */
  trialsRoot: string
  /** His workspaces' folders on this host: hidden, the clone's object store excepted. */
  workspaces: readonly string[]
  /** The harness's environment: a CA file it names comes back read-only. */
  env: NodeJS.ProcessEnv
  /** The host may show the harness its own sign-in file (a host with no gateway, the proof's): it stays readable. */
  signInVisible?: boolean
  /** Files that come back read-only: the shell prefix the inner wall runs through. */
  readOnly?: readonly string[]
  /** The harness's own program and script: their folders come back read-only (a CLI inside a hidden repo's node_modules). */
  programs?: readonly string[]
}

/** Folders of his an attempt never sees: credentials, the app's data and folders, every repo. */
export function hiddenDirs(p: Pick<WallPlace, 'home' | 'dataDir' | 'trialsRoot' | 'workspaces'>): string[] {
  const home = p.home ?? homedir()
  const dirs = [
    join(home, '.config', 'gh'),
    join(home, '.ssh'),
    join(home, '.gnupg'),
    join(home, '.aws'),
    join(home, '.codex'),
    join(home, '.config', 'aliax'),
    join(home, '.local', 'share', 'aliax'),
    join(home, '.docket'),
    join(home, '.temp-code'),
    join(home, '.config', 'op'),
    p.dataDir,
    p.trialsRoot,
    ...p.workspaces
  ]
  return [...new Set(dirs.map(real))]
}

/** Files of his an attempt never reads: sign-ins and tokens kept in single files. */
export function hiddenFiles(p: Pick<WallPlace, 'home' | 'config' | 'signInVisible'>): string[] {
  const home = p.home ?? homedir()
  const files = [join(home, '.git-credentials'), join(home, '.netrc'), join(home, '.npmrc'), join(home, '.pypirc'), join(home, '.docker', 'config.json')]
  if (!p.signInVisible) files.push(join(home, '.claude', '.credentials.json'), ...(p.config ? [join(p.config, '.credentials.json'), join(p.config, 'auth.json')] : []))
  return [...new Set(files)]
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

/** The outer wall's arguments, before `--` and the harness's own command line. */
export function outerWallArgs(p: WallPlace, exists: (path: string) => boolean = existsSync): string[] {
  const args = ['--die-with-parent', '--dev-bind', '/', '/']
  for (const dir of hiddenDirs(p)) if (exists(dir)) args.push('--tmpfs', dir)
  for (const file of hiddenFiles(p)) if (exists(file)) args.push('--ro-bind', '/dev/null', file)
  // Back, after every hide: its own folder and harness config writable, the object store and CA files read-only.
  args.push('--bind', p.own, p.own)
  if (p.config && exists(p.config)) args.push('--bind', p.config, p.config)
  for (const alt of alternatesOf(p.own)) if (exists(alt)) args.push('--ro-bind', alt, alt)
  for (const file of p.readOnly ?? []) if (exists(file)) args.push('--ro-bind', file, file)
  for (const program of p.programs ?? []) {
    if (!program.startsWith('/') || !exists(program) || !isFile(program)) continue
    const dir = dirname(real(program))
    args.push('--ro-bind', dir, dir)
  }
  for (const key of CA_KEYS) {
    const file = p.env[key]
    if (file && exists(file)) args.push('--ro-bind', file, file)
  }
  // The sign-in hides go again over a config folder bound back above.
  if (p.config) for (const file of hiddenFiles(p)) if (file.startsWith(p.config) && exists(file)) args.push('--ro-bind', '/dev/null', file)
  args.push('--chdir', p.own)
  return args
}

/** The inner wall around one shell command: no network unless his task allows it, the root read-only, its folder and /tmp writable. */
export function innerWallArgs(own: string, network: boolean): string[] {
  return ['--die-with-parent', ...(network ? [] : ['--unshare-net']), '--ro-bind', '/', '/', '--dev-bind', '/dev', '/dev', '--bind', '/tmp', '/tmp', '--bind', own, own]
}

const shellQuote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

/**
 * Claude Code's shell prefix for one attempt: a script that runs the command line it is given (one argument) inside
 * the inner wall. Written where the outer wall shows it read-only (`prefixDir`), named by the attempt.
 */
export function writeShellPrefix(prefixDir: string, attemptId: string, bwrap: string, own: string, network: boolean): string {
  mkdirSync(prefixDir, { recursive: true })
  const path = join(prefixDir, `${attemptId.replace(/[^A-Za-z0-9_-]/g, '')}.sh`)
  const argv = [bwrap, ...innerWallArgs(own, network), '--', '/bin/bash', '-c'].map(shellQuote).join(' ')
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

/**
 * How a trial's harness starts: `command args…` inside the outer wall, and for Claude the inner wall as a shell
 * prefix. Throws with words when this host has no wall (`wallRefusal`): an attempt never starts unwalled.
 */
export function trialLaunch(o: { sessionId: string; cwd: string; harness: 'claude' | 'codex'; command: string; args: readonly string[]; env: NodeJS.ProcessEnv; config: string | null }): TrialLaunch {
  const host = trialWall()
  const attempt = trialAttemptOf(o.sessionId)
  if (!host?.bwrap || !attempt) throw new Error('refused: a model-test attempt runs only inside a sandbox, and this computer has none (no bubblewrap).')
  const network = trialNetwork(o.sessionId)
  const prefix = o.harness === 'claude' ? writeShellPrefix(join(host.trialsRoot, '.walls'), attempt, host.bwrap, o.cwd, network) : null
  // Where its transcript goes, kept beside the walls so Remove takes it (`dropAttemptTraces`).
  if (o.harness === 'claude' && o.config) noteConfig(host.trialsRoot, attempt, o.config)
  const outer = outerWallArgs({
    own: o.cwd,
    config: o.config,
    dataDir: host.dataDir,
    trialsRoot: host.trialsRoot,
    workspaces: host.workspaces(),
    env: o.env,
    signInVisible: host.signInVisible,
    readOnly: prefix ? [prefix] : [],
    // The program, and the script a runtime starts (node <cli.js>): never another argument, which may name a folder.
    programs: [o.command, ...(o.args[0] && /\.[cm]?js$/.test(o.args[0]) ? [o.args[0]] : [])]
  })
  return { command: host.bwrap, args: [...outer, '--', o.command, ...o.args], prefix, network }
}

/** The inner wall's shell prefix for a Claude attempt or its helper (written again at each spawn, the same each time). */
export function trialShellPrefix(sessionId: string, cwd: string): string {
  const host = trialWall()
  const attempt = trialAttemptOf(sessionId)
  if (!host?.bwrap || !attempt) throw new Error('refused: a model-test attempt runs only inside a sandbox, and this computer has none (no bubblewrap).')
  return writeShellPrefix(join(host.trialsRoot, '.walls'), attempt, host.bwrap, cwd, trialNetwork(sessionId))
}

/**
 * The wall a task's check runs in: it runs code the model wrote, on the host, after the attempt. One bubblewrap with
 * both layers: no network, the root read-only, everything of his hidden, its folder writable.
 */
export function checkWall(p: Omit<WallPlace, 'config' | 'env'> & { bwrap: string }, exists: (path: string) => boolean = existsSync): string[] {
  const args = [p.bwrap, '--die-with-parent', '--unshare-net', '--ro-bind', '/', '/', '--dev-bind', '/dev', '/dev', '--bind', '/tmp', '/tmp']
  for (const dir of hiddenDirs(p)) if (exists(dir)) args.push('--tmpfs', dir)
  for (const file of hiddenFiles({ ...p, config: null })) if (exists(file)) args.push('--ro-bind', '/dev/null', file)
  args.push('--bind', p.own, p.own)
  for (const alt of alternatesOf(p.own)) if (exists(alt)) args.push('--ro-bind', alt, alt)
  args.push('--chdir', p.own, '--')
  return args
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
  for (const path of [join(root, 'homes', id), join(root, '.walls', `${id}.sh`), configsFile(root, attemptId), join(root, '.configs', `${id}.gitconfig`)]) rmSync(path, { recursive: true, force: true })
}
