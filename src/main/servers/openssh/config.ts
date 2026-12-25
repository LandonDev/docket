import { execFile } from 'node:child_process'
import { existsSync, globSync, openSync, closeSync, readFileSync, readSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { isAbsolute, join, resolve, sep } from 'node:path'
import { ServersError } from '@shared/servers/words'

/**
 * The computer's own ssh setup, as its `ssh` reads it (docs/agents/servers.md "13. OpenSSH fallback and import"): where
 * it is, which program, the lines of `~/.ssh/config` with every Include followed, and what a host resolves to by
 * `ssh -G`. The host's import and the service's fallback read it here. It opens config, known hosts and public halves;
 * a private key only as far as its first bytes, to tell what kind it is.
 *
 * OpenSSH takes the home from the system's user entry, whatever $HOME says. So a proof names a made-up home in
 * `DOCKET_SSH_HOME`, and gets a config rewritten to it; a test without one is refused, and never reads the real one. An
 * isolated instance (`TEMP_CODE_USER_DATA`) has the home its $HOME names, or none where that is the real one.
 */
export const SSH_HOME_ENV = 'DOCKET_SSH_HOME'
/** A proof's own ssh agent, its security-key library, and its `ssh`: the real ones are not used beside a made-up home. */
export const SSH_AGENT_ENV = 'DOCKET_SSH_AGENT'
export const SSH_PROGRAM_ENV = 'DOCKET_SSH_PROGRAM'

export interface SshHome {
  /** the home whose `.ssh` counts */
  dir: string
  /** a proof's, not the system's */
  made: boolean
}

const real = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}
const inside = (path: string, dir: string): boolean => real(path) === real(dir) || real(path).startsWith(real(dir) + sep)
/** The homes that are his: the one ssh would take, and the one this process was given. */
const realHomes = (): string[] => [userInfo().homedir, homedir()]
const isReal = (dir: string): boolean => real(dir) === real(userInfo().homedir)
/** In place of a home: this process reads nobody's. */
const NO_HOME = 'none'

/** The home an instance names for its ssh; undefined where that is the system's own. `child`: for the service it starts, which on a host with no window has none, as the box's own unit has none. */
export function namedHome(env: NodeJS.ProcessEnv, child = false): string | undefined {
  if (env[SSH_HOME_ENV] || !env.TEMP_CODE_USER_DATA) return env[SSH_HOME_ENV]
  if (env.HOME && !isReal(env.HOME)) return env.HOME
  return child || env.TEMP_CODE_HEADLESS !== '1' ? NO_HOME : undefined
}

/** Throws where a proof would touch the real home. */
export function sshHome(env: NodeJS.ProcessEnv = process.env): SshHome {
  const testing = !!env.VITEST || env.NODE_ENV === 'test'
  const named = testing ? env[SSH_HOME_ENV] : namedHome(env)
  if (named === NO_HOME) throw new Error('this instance names no ssh home of its own')
  if (named) {
    if (isReal(named) || realHomes().some((h) => inside(named, join(h, '.ssh')) || (!isSame(h, named) && inside(join(named, '.ssh'), join(h, '.ssh'))))) throw new Error(`${SSH_HOME_ENV} is the real home`)
    return { dir: named, made: true }
  }
  if (testing) throw new Error(`a test names a made-up home in ${SSH_HOME_ENV}: the real ~/.ssh is his`)
  return { dir: userInfo().homedir || homedir(), made: false }
}
const isSame = (a: string, b: string): boolean => real(a) === real(b)
/** Throws where a made-up setup points into the real home: by the path as it stands, so nothing there is opened to find out. */
function keepOut(path: string, home: SshHome): void {
  if (home.made && !inside(path, home.dir) && realHomes().some((h) => inside(path, h))) throw new Error('a made-up ssh config names a file of the real home')
}
/** The same for a word that ssh reads by itself: a path into the real `.ssh` anywhere in it, or a `~` that ssh would open to the real home. */
function keepWordOut(word: string, home: SshHome): void {
  if (!home.made) return
  const there = realHomes().filter((h) => !isSame(h, home.dir)).some((h) => word.includes(join(h, '.ssh')))
  if (there || /(^|[\s=:'"])~/.test(word)) throw new Error('a made-up ssh config names a file of the real home')
}
/** Whether this process has an ssh setup to speak of: a test with no home of its own has none, nor has the box's service user. */
export function hasSshHome(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.DOCKET_SERVERS_KEPT === '1') return false
  try {
    return !!sshHome(env)
  } catch {
    return false
  }
}

export const sshDir = (home: SshHome): string => join(home.dir, '.ssh')
/** A path of a config, whole: `~/`, `%d` and `${HOME}` are the home. */
export const expand = (path: string, home: SshHome): string => path.replace(/^~(?=[/\\]|$)/, () => home.dir).replace(/%d|\$\{HOME\}/g, () => home.dir)

// ── the lines ────────────────────────────────────────────────────────────

export interface ConfigLine {
  file: string
  line: number
  /** as it stands there, without its comment's spaces */
  text: string
  /** lower case */
  word: string
  args: string[]
  /** the patterns of the `Host` it stands under; null before the first; `match` under a `Match` */
  under: string[] | null | 'match'
}
export interface ConfigRead {
  lines: ConfigLine[]
  /** lines that could not be followed: an Include with nothing there, or one too deep */
  faults: { line: ConfigLine; why: string }[]
}

/** One line's words: the first may end in `=`, and quotes hold spaces together. */
export function wordsOf(text: string): string[] {
  const out: string[] = []
  const first = /^\s*([^\s="#]+)\s*=?\s*(.*)$/s.exec(text)
  if (!first) return out
  out.push(first[1])
  const rest = /"((?:\\.|[^"\\])*)"|((?:\\.|[^\s"])+)/g
  for (let m; (m = rest.exec(first[2])); ) {
    // a # starts a comment only where a word would
    if (m[2]?.startsWith('#')) break
    out.push((m[1] ?? m[2]).replace(/\\(["\\])/g, '$1'))
  }
  return out
}

/** ssh follows sixteen Includes one inside another. */
const DEEP = 16
const FILE_MOST = 1024 * 1024

export function readConfig(home: SshHome, start = join(sshDir(home), 'config')): ConfigRead {
  const out: ConfigRead = { lines: [], faults: [] }
  // files that include each other's folder would be read three, nine, twenty-seven times: ssh stops at the first too deep, and so does this
  let deep = false
  const read = (file: string, under: ConfigLine['under'], depth: number): void => {
    let text: string
    try {
      text = readFileSync(file, 'utf8').slice(0, FILE_MOST)
    } catch {
      return
    }
    let now = under
    text.split(/\r?\n/).forEach((raw, i) => {
      const [word, ...args] = wordsOf(raw)
      if (!word) return
      const line: ConfigLine = { file, line: i + 1, text: raw.trim(), word: word.toLowerCase(), args, under: now }
      if (line.word === 'host') now = line.under = args
      else if (line.word === 'match') now = line.under = 'match'
      out.lines.push(line)
      if (line.word !== 'include' || deep) return
      for (const arg of args) {
        const at = expand(arg, home)
        const path = isAbsolute(at) ? at : join(sshDir(home), at)
        keepOut(path, home)
        const files = /[*?[]/.test(path) ? globSync(path).sort() : existsSync(path) ? [path] : []
        if (!files.length && !/[*?[]/.test(path)) out.faults.push({ line, why: 'That file is not there' })
        if (depth >= DEEP) {
          if (!deep) out.faults.push({ line, why: 'Too many files inside one another' })
          deep = true
        } else
          for (const f of files) {
            if (deep) return
            keepOut(f, home)
            read(f, now, depth + 1)
          }
      }
    })
  }
  read(start, null, 0)
  return out
}

/** One pattern against one name, in steps no more than their lengths times each other: `*a*a*a*a…` would hold a regular expression for hours. */
function fits(pattern: string, name: string): boolean {
  let [p, n] = [0, 0]
  let star = -1
  let from = 0
  while (n < name.length) {
    if (pattern[p] === '*') {
      star = p++
      from = n
    } else if (p < pattern.length && (pattern[p] === '?' || pattern[p] === name[n])) {
      p++
      n++
    } else if (star >= 0) {
      p = star + 1
      n = ++from
    } else return false
  }
  while (pattern[p] === '*') p++
  return p === pattern.length
}
/** Whether a `Host` line's patterns name this host: `*` and `?` stand for anything, `!` takes one out. */
export function patternsMatch(patterns: readonly string[], host: string): boolean {
  const is = (p: string): boolean => fits(p.toLowerCase(), host.toLowerCase())
  return !patterns.some((p) => p.startsWith('!') && is(p.slice(1))) && patterns.some((p) => !p.startsWith('!') && is(p))
}

// ── what ssh makes of it ─────────────────────────────────────────────────

const APPLE = '/usr/bin/ssh'
const BREW = ['/opt/homebrew/bin/ssh', '/usr/local/bin/ssh']
/**
 * The `ssh` of this computer. On a Mac Apple's own, which knows the Keychain, but for a USB security key: Apple's has
 * no library for one, and Homebrew's has.
 */
export function sshProgram(o: { securityKey?: boolean; platform?: NodeJS.Platform } = {}): string {
  const named = process.env[SSH_PROGRAM_ENV]
  if (named) return named
  const platform = o.platform ?? process.platform
  if (platform === 'win32') {
    const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32\\OpenSSH\\ssh.exe')
    return existsSync(system) ? system : 'ssh.exe'
  }
  if (platform === 'darwin' && o.securityKey) return BREW.find((p) => existsSync(p)) ?? APPLE
  return existsSync(APPLE) ? APPLE : 'ssh'
}

/** The names ssh tries where a config names no key. */
const DEFAULT_KEYS = ['id_rsa', 'id_ecdsa', 'id_ecdsa_sk', 'id_ed25519', 'id_ed25519_sk', 'id_mldsa44_ed25519']

/**
 * The arguments that make `ssh` read this home's config. None for the real one: ssh finds it, and the system's beside
 * it. A made-up home's is written out in `dir` as one file, its Includes in place and its `~` the made-up one, since
 * ssh would look both up in the real home.
 */
export function configArgs(home: SshHome, dir: string, program = sshProgram()): string[] {
  const unknown = program === APPLE || process.platform !== 'darwin' ? [] : ['-o', `IgnoreUnknown=${['UseKeychain', ...ignored(home)].join(',')}`]
  if (!home.made) return unknown
  const out: string[] = []
  const quote = (a: string): string => (/[\s"#]/.test(a) || a === '' ? `"${a.replace(/(["\\])/g, '\\$1')}"` : a)
  let was: string | null = null
  for (const l of readConfig(home).lines) {
    // a file included under a Host ends with that Host still standing
    const under = l.under === null ? null : l.under === 'match' ? was : `Host ${l.under.map(quote).join(' ')}`
    if (l.word === 'include') continue
    if (l.word !== 'host' && l.word !== 'match' && under && under !== was) out.push(under)
    const args = l.args.map((a) => expand(a, home))
    for (const a of args) keepWordOut(a, home)
    out.push([l.word, ...args.map(quote)].join(' '))
    was = l.word === 'match' ? out.at(-1)! : under
  }
  const file = join(dir, 'config')
  // what ssh would look for by itself, it would look for in the real home; a jump's own ssh reads this file too
  const ends = [`UserKnownHostsFile ${quote(join(sshDir(home), 'known_hosts'))}`, 'GlobalKnownHostsFile /dev/null']
  const text = [...out, 'Host *', ...ends, ...DEFAULT_KEYS.map((k) => `IdentityFile ${quote(join(sshDir(home), k))}`), ''].join('\n')
  // several hosts are read at once: an ssh may have the file open, and must not find it empty
  if (!existsSync(file) || readFileSync(file, 'utf8') !== text) writeFileSync(file, text, { mode: 0o600 })
  return ['-F', file, ...unknown]
}
const ignored = (home: SshHome): string[] => {
  try {
    return readConfig(home).lines.find((l) => l.word === 'ignoreunknown')?.args ?? []
  } catch {
    return []
  }
}

/** What ssh itself is given of the environment. */
export function sshEnv(home: SshHome, more: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, LC_ALL: 'C', ...more }
  if (home.made) {
    env.HOME = home.dir
    delete env.SSH_AUTH_SOCK
    if (process.env[SSH_AGENT_ENV]) env.SSH_AUTH_SOCK = process.env[SSH_AGENT_ENV]
  }
  return env
}

/** `ssh -G`: every option by its lower-case name, in the order ssh would use them. */
export type Resolved = ReadonlyMap<string, readonly string[]>
export function resolveHost(host: string, home: SshHome, dir: string, args: readonly string[] = []): Promise<Resolved> {
  const program = sshProgram()
  // the options of the config's own file decide; `--` ends ours, so no name is read as one
  const all = [...configArgs(home, dir, program), ...args, '-G', '--', host]
  return new Promise((resolved, reject) =>
    execFile(program, all, { env: sshEnv(home), timeout: 10_000, maxBuffer: 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) return reject(new ServersError('failed', { what: 'Reading the ssh config', detail: lastWords(stderr) || err.message }))
      const out = new Map<string, string[]>()
      for (const line of stdout.split(/\r?\n/)) {
        const at = line.indexOf(' ')
        if (at < 0) continue
        const name = line.slice(0, at)
        out.set(name, [...(out.get(name) ?? []), line.slice(at + 1)])
      }
      resolved(out)
    })
  )
}
/** The last thing ssh said that is no debug line. */
export const lastWords = (stderr: string): string => stderr.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^debug\d:|^OpenSSH_|^Authenticated to |^Warning: |terminating, \d+ bad/.test(l)).at(-1) ?? ''

export interface OwnKeys {
  /** the key files that are there, `~` as the config has it */
  files: { file: string; kind: 'plain' | 'security-key' }[]
  certificate: boolean
  /** a smart card, or a library other than ssh's own for security keys */
  device: boolean
}

/** The keys ssh would sign in with, by a look at the files: nothing of a private half is kept. */
export function ownKeys(resolved: Resolved, home: SshHome): OwnKeys {
  const files: OwnKeys['files'] = []
  let certificate = (resolved.get('certificatefile') ?? []).some((f) => existsSync(expand(f, home)))
  for (const said of resolved.get('identityfile') ?? []) {
    const file = expand(said, home)
    if (home.made && !inside(file, home.dir)) continue
    const half = headOf(`${file}.pub`)
    if (existsSync(`${file}-cert.pub`)) certificate = true
    if (!existsSync(file)) continue
    files.push({ file: said, kind: /^sk-/.test(half) || /^sk-/.test(kindOf(file)) ? 'security-key' : 'plain' })
  }
  const set = (name: string, plain: readonly string[]): boolean => (resolved.get(name) ?? []).some((v) => !plain.includes(v))
  return { files, certificate, device: set('pkcs11provider', ['none']) || set('securitykeyprovider', ['internal', 'none', '$SSH_SK_PROVIDER']) }
}
const headOf = (file: string): string => {
  try {
    const fd = openSync(file, 'r')
    try {
      const b = Buffer.alloc(300)
      return b.subarray(0, readSync(fd, b, 0, b.length, 0)).toString('latin1')
    } finally {
      closeSync(fd)
    }
  } catch {
    return ''
  }
}
/** The kind an OpenSSH private file names in its public head: nothing of the private part is read. */
function kindOf(file: string): string {
  const body = /-----BEGIN OPENSSH PRIVATE KEY-----\s+([A-Za-z0-9+/=\s]+)/.exec(headOf(file))?.[1]
  const bytes = body ? Buffer.from(body, 'base64') : Buffer.alloc(0)
  const at = bytes.indexOf('sk-')
  return at > 0 ? bytes.subarray(at, at + 30).toString('latin1') : ''
}
