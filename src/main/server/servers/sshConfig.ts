import { execFile } from 'node:child_process'
import { createHmac, createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ServerHostSchema, ServerUserSchema, type ImportList } from '@shared/contract-servers'
import { asServersError, ServersError } from '@shared/servers/words'
import { expand, ownKeys, patternsMatch, readConfig, resolveHost, sshDir, sshHome, type ConfigLine, type OwnKeys, type Resolved, type SshHome } from '../../servers/openssh/config'

/**
 * What this computer's own `~/.ssh/config` names (docs/agents/servers.md "13. OpenSSH fallback and import"), read by
 * the host, which runs as him; the service may not. `ssh -G` says what each host comes to, so Include, Match and every
 * pattern mean here what they mean to ssh. What Docket will not do of it is answered line by line, never dropped.
 */
type Host = ImportList['hosts'][number]
type Line = NonNullable<ImportList['lines']>[number]
type Known = NonNullable<Host['known']>

const MOST = 500
/** How many `ssh -G` run at once. */
const AT_ONCE = 8
const KEY_MOST = 50_000

/** Options Docket does itself or leaves out, and what stands in for them. `no` and the like ask for nothing. */
const UNDONE: Record<string, (args: string[]) => string | null> = {
  remotecommand: ([a]) => (a?.toLowerCase() === 'none' ? null : 'A terminal opens a shell'),
  localforward: () => 'Docket opens ports from a server’s settings',
  remoteforward: () => 'Docket opens no port on a server',
  dynamicforward: () => 'Docket is no proxy',
  forwardagent: ([a]) => (a?.toLowerCase() === 'no' ? null : 'Docket lends no keys but through a link between servers'),
  forwardx11: ([a]) => (a?.toLowerCase() === 'no' ? null : 'Docket shows no windows of a server'),
  forwardx11trusted: ([a]) => (a?.toLowerCase() === 'no' ? null : 'Docket shows no windows of a server'),
  localcommand: () => 'Docket runs nothing here when it connects',
  tunnel: ([a]) => (a?.toLowerCase() === 'no' ? null : 'Docket makes no network tunnel'),
  sendenv: () => 'Docket sends its own few variables',
  setenv: () => 'Docket sends its own few variables',
  stricthostkeychecking: ([a]) => (['no', 'off'].includes(a?.toLowerCase() ?? '') ? 'Docket always stops at a changed identity' : null)
}

const short = (file: string, home: SshHome): string => (file.startsWith(home.dir) ? `~${file.slice(home.dir.length)}` : file)
const first = (r: Resolved, name: string): string | null => {
  const v = r.get(name)?.[0]
  return v && v.toLowerCase() !== 'none' ? v : null
}

/** One jump of a ProxyJump: a login and a port only where it says so. */
export function jumpOf(text: string): { user: string | null; host: string; port: number | null } | null {
  const m = /^(?:ssh:\/\/)?(?:([^@]+)@)?(\[[^\]]+\]|[^:]+)(?::(\d+))?\/?$/.exec(text.trim())
  return m ? { user: m[1] ?? null, host: m[2].replace(/^\[(.*)\]$/, '$1'), port: m[3] ? Number(m[3]) : null } : null
}

async function inTurns<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  let next = 0
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await run(items[i])
    }
  }))
  return out
}

interface Found {
  hosts: Host[]
  lines: Line[]
  /** of each host, the key files it would sign in with, whole paths by the name the config has */
  keys: Map<string, OwnKeys>
  home: SshHome
}

async function find(home: SshHome): Promise<Found> {
  const dir = mkdtempSync(join(tmpdir(), 'dkt-'))
  try {
    const config = readConfig(home)
    const lines: Line[] = []
    const tell = (l: ConfigLine, why: string, hosts: string[]): void => {
      if (lines.length < MOST && !lines.some((x) => x.line === l.line && x.file === short(l.file, home) && x.why === why)) lines.push({ file: short(l.file, home).slice(-4096), line: l.line, text: l.text.slice(0, 300), why, hosts: hosts.slice(0, MOST) })
    }
    for (const f of config.faults) tell(f.line, f.why, [])

    const names: string[] = []
    for (const l of config.lines.filter((x) => x.word === 'host'))
      for (const name of l.args) {
        if (/[*?!]/.test(name) || names.some((n) => n.toLowerCase() === name.toLowerCase())) continue
        if (!ServerHostSchema.safeParse(name).success) tell(l, `Docket cannot take the name ${name.slice(0, 60)}`, [])
        else if (names.length >= MOST) tell(l, `Docket reads the first ${MOST} hosts`, [])
        else names.push(name)
      }

    const known = readKnown(home)
    const keys = new Map<string, OwnKeys>()
    const lineOf = (host: string, word: string): ConfigLine | undefined => config.lines.find((l) => l.word === word && Array.isArray(l.under) && patternsMatch(l.under, host))
    const ways = new Map<string, string[]>()
    const read = async (name: string, args: string[] = []): Promise<Host | null> => {
      const r = await resolveHost(name, home, dir, args)
      const host = (first(r, 'hostname') ?? name).replace(/^\[(.*)\]$/, '$1')
      const at = config.lines.find((l) => l.word === 'host' && l.args.includes(name))
      if (!ServerHostSchema.safeParse(host).success) {
        if (at) tell(at, `Docket cannot take the address ${host.slice(0, 60)}`, [name])
        return null
      }
      const port = Number(first(r, 'port')) || 22
      const user = ServerUserSchema.safeParse(first(r, 'user'))
      const own = ownKeys(r, home)
      keys.set(name, own)
      const jump = first(r, 'proxyjump')
      if (jump) ways.set(name, jump.split(','))
      return {
        configHost: name, host, port, user: user.success ? user.data : null, via: null,
        keyFiles: own.files.map((f) => short(f.file, home)).slice(0, 20),
        needsOpenssh: own.certificate || own.device || !!first(r, 'proxycommand') || (own.files.length > 0 && own.files.every((f) => f.kind === 'security-key')),
        have: null,
        known: known(first(r, 'hostkeyalias') ?? host, first(r, 'hostkeyalias') ? 22 : port)
      }
    }
    // one that ssh cannot read stops it all: a config with a fault in it is refused by ssh whole, and its words say which line
    const hosts = (await inTurns(names, (n) => read(n))).filter((h) => h !== null)

    // the ways through: a jump that is a host of the list is it, else it joins the list as one
    for (const name of [...ways.keys()]) {
      const host = hosts.find((h) => h.configHost === name)
      let before: string | null = null
      for (const said of ways.get(name)!) {
        const jump = jumpOf(said)
        let hop = jump && !jump.user && !jump.port ? hosts.find((h) => h.configHost.toLowerCase() === jump.host.toLowerCase()) : undefined
        if (jump && !hop) {
          const args = [...(jump.user ? ['-l', jump.user] : []), ...(jump.port ? ['-p', String(jump.port)] : [])]
          const made: Host | null = ServerHostSchema.safeParse(jump.host).success ? await read(jump.host, args) : null
          hop = made ? hosts.find((h) => h.host === made.host && h.port === made.port && h.user === made.user) : undefined
          if (made && !hop && hosts.length < MOST) {
            // two logins of one machine are two hosts
            if (hosts.some((h) => h.configHost === made.configHost)) made.configHost = `${made.host}-${made.user ?? made.port}`
            hosts.push((hop = { ...made, via: before }))
          }
        }
        const line = lineOf(name, 'proxyjump')
        if (!hop || hop.configHost === name) {
          if (line) tell(line, `Docket cannot go through ${said.slice(0, 60)}`, [name])
          before = null
          break
        }
        if (before && hop.via !== before && line) tell(line, `${hop.configHost} is reached by its own way, not through ${before}`, [name])
        before = hop.configHost
      }
      if (host) host.via = before
    }
    // a ring of jumps is no way at all
    for (const h of hosts) {
      const seen = new Set([h.configHost])
      for (let at: Host | undefined = h; at?.via; at = hosts.find((x) => x.configHost === at!.via)) {
        if (!seen.has(at.via)) seen.add(at.via)
        else {
          at.via = null
          break
        }
      }
    }

    const under = (l: ConfigLine): string[] => (l.under === 'match' ? [] : hosts.filter((h) => l.under === null || patternsMatch(l.under as string[], h.configHost)).map((h) => h.configHost))
    for (const l of config.lines) {
      const why = UNDONE[l.word]?.(l.args) ?? null
      if (why && (l.under === 'match' || under(l).length)) tell(l, why, under(l))
      // a group by pattern with no name in it: its hosts are typed, not listed
      if (l.word === 'host' && !l.args.includes('*') && l.args.every((a) => /[*?!]/.test(a)) && !hosts.some((h) => patternsMatch(l.args, h.configHost))) tell(l, 'A pattern names no host', [])
    }
    return { hosts, lines, keys, home }
  } catch (err) {
    // the made-up copy's own path says nothing to him
    const e = asServersError(err)
    throw new ServersError(e.code, {}, e.words.replaceAll(join(dir, 'config'), '~/.ssh/config'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The list, with nothing of a key but its file's name. `own`: the service here runs as him. */
export async function readSshConfig(own: boolean): Promise<ImportList> {
  const { hosts, lines } = await find(sshHome())
  return { hosts, lines, own }
}

// ── known hosts ──────────────────────────────────────────────────────────

const KIND_ORDER = ['ssh-ed25519', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521', 'ssh-rsa']

/** What his known hosts hold for a name: plain names, patterns, `[host]:port` and hashed ones. */
export function readKnown(home: SshHome): (host: string, port: number) => Known {
  const rows: { names: string; type: string; fingerprint: string }[] = []
  const revoked = new Set<string>()
  for (const file of [join(sshDir(home), 'known_hosts'), join(sshDir(home), 'known_hosts2'), ...(home.made ? [] : ['/etc/ssh/ssh_known_hosts'])]) {
    let text: string
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    for (const line of text.split(/\r?\n/)) {
      const words = line.trim().split(/\s+/)
      const mark = words[0]?.startsWith('@') ? words.shift() : null
      const [names, type, body] = words
      if (!names || names.startsWith('#') || !body) continue
      const bytes = Buffer.from(body, 'base64')
      const fingerprint = `SHA256:${createHash('sha256').update(bytes).digest('base64').replace(/=+$/, '')}`
      // an authority vouches for keys it signed, which ssh checks and Docket cannot: the first sign-in asks as for any
      if (mark === '@revoked') revoked.add(fingerprint)
      else if (!mark) rows.push({ names, type, fingerprint })
    }
  }
  return (host, port) => {
    const name = (port === 22 ? host : `[${host}]:${port}`).toLowerCase()
    const is = (names: string): boolean => {
      const hashed = /^\|1\|([^|]+)\|(.+)$/.exec(names)
      if (hashed) return createHmac('sha1', Buffer.from(hashed[1], 'base64')).update(name).digest('base64') === hashed[2]
      return patternsMatch(names.toLowerCase().split(','), name)
    }
    return rows
      .filter((r) => !revoked.has(r.fingerprint) && r.type.length <= 60 && is(r.names))
      .sort((a, b) => (KIND_ORDER.indexOf(a.type) + 9) % 9 - (KIND_ORDER.indexOf(b.type) + 9) % 9)
      .slice(0, 10)
      .map(({ type, fingerprint }) => ({ type, fingerprint }))
  }
}

// ── keys ─────────────────────────────────────────────────────────────────

/** A private key of his, read on his press alone: only a file the config names for a host, as the list wrote it. */
export async function readOwnKeys(files: readonly string[]): Promise<{ file: string; text: string | null; fingerprint: string | null; words: string | null }[]> {
  const { keys, home } = await find(sshHome())
  const named = new Map([...keys.values()].flatMap((k) => k.files.map((f) => [short(f.file, home), f] as const)))
  return Promise.all(
    files.map(async (file) => {
      const no = (words: string): { file: string; text: null; fingerprint: null; words: string } => ({ file, text: null, fingerprint: null, words })
      const f = named.get(file)
      if (!f) return no('The ssh config names no such key')
      if (f.kind === 'security-key') return no('It is on a security key')
      const path = expand(f.file, home)
      try {
        if (statSync(path).size > KEY_MOST) return no('It is no key')
        return { file, text: readFileSync(path, 'utf8'), fingerprint: await fingerprintOf(path), words: null }
      } catch {
        return no('It cannot be read')
      }
    })
  )
}
const fingerprintOf = (path: string): Promise<string | null> =>
  new Promise((resolve) => execFile('ssh-keygen', ['-lf', path], { timeout: 5_000, cwd: tmpdir(), env: { ...process.env, LC_ALL: 'C' }, windowsHide: true }, (_err, out) => resolve(/SHA256:\S+/.exec(out ?? '')?.[0] ?? null)))
