import { SERVERS_PORTS_MAX, type ServerPort } from '@shared/contract-servers'
import { frameworkOf, serverWords } from '@shared/devServerWords'
import { isPagePort, knownPort } from '@shared/servers/web'
import type { FarShell } from '../engine/connection'
import type { ServerConnection } from '../parts'

/**
 * What listens on a server (docs/agents/servers.md "12. Web apps through a server"): one command, run when he asks. It
 * asks `ss`, `netstat` or `lsof`, whichever is there, then what the programs are, then Docker which container holds a
 * port. A command line may hold a password: it is read here for the program's name and goes no further.
 */

const MARKS = { ports: 'docket-ports', programs: 'docket-programs', containers: 'docket-containers' }
/** Single quotes only round the whole, so sh, bash, zsh, fish and csh pass it on alike (engine/facts.ts). */
const ASK_POSIX = `sh -c 'PATH=$PATH:/usr/sbin:/sbin; echo ${MARKS.ports}; if command -v ss >/dev/null 2>&1; then ss -ltnp 2>/dev/null; elif [ "$(uname -s)" = Linux ]; then netstat -ltnp 2>/dev/null; elif command -v lsof >/dev/null 2>&1; then lsof -nP -iTCP -sTCP:LISTEN 2>/dev/null; else netstat -an -p tcp 2>/dev/null; fi; echo ${MARKS.programs}; ps -axo pid=,args= 2>/dev/null | cut -c1-300; echo ${MARKS.containers}; command -v docker >/dev/null 2>&1 && docker ps --format "{{.Names}} {{.Ports}}" 2>/dev/null; exit 0'`
/**
 * `netstat`, for Windows answers `Get-NetTCPConnection` to an administrator alone when it is asked over SSH. A line that
 * listens has no far port; its word for it is in the system's language.
 */
const WINDOWS = `netstat -ano | ForEach-Object { $f = -split $_; if ($f[0] -eq 'TCP' -and $f[2] -match ':0$' -and $f[1] -match '^(.*):(\\d+)$') { $at = $Matches; '{0}|{1}|{2}' -f $at[2], $at[1].Trim('[', ']'), (Get-Process -Id $f[-1] -ErrorAction SilentlyContinue).ProcessName } }`
/** Encoded, so neither cmd nor PowerShell reads a word of it on the way. */
const ASK_WINDOWS = `powershell -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(WINDOWS, 'utf16le').toString('base64')}`
const ASK_MS = 20_000
const ASK_MOST = 2 * 1024 * 1024

export async function readPorts(conn: ServerConnection, shell: FarShell, signal: AbortSignal, but: number): Promise<ServerPort[]> {
  const ch = await conn.exec({ command: shell === 'posix' ? ASK_POSIX : ASK_WINDOWS, signal: AbortSignal.any([signal, AbortSignal.timeout(ASK_MS)]) })
  ch.stdin.end()
  const pieces: Buffer[] = []
  let size = 0
  ch.stdout.on('data', (d: Buffer) => void ((size += d.length) <= ASK_MOST && pieces.push(d)))
  ch.stderr.resume()
  await ch.ended
  signal.throwIfAborted()
  const out = Buffer.concat(pieces).toString('utf8')
  return (shell === 'posix' ? portsOfPosix(out) : portsOfWindows(out)).filter((p) => p.port !== but).slice(0, SERVERS_PORTS_MAX)
}

/** Programs with a name people know; what runs under a language's own name is told by its framework instead. */
const PROGRAMS: Record<string, string> = {
  nginx: 'nginx', apache2: 'Apache', httpd: 'Apache', caddy: 'Caddy', traefik: 'Traefik', haproxy: 'HAProxy', postgres: 'PostgreSQL', postmaster: 'PostgreSQL', mysqld: 'MySQL', mariadbd: 'MariaDB',
  'redis-server': 'Redis', mongod: 'MongoDB', memcached: 'Memcached', grafana: 'Grafana', 'grafana-server': 'Grafana', prometheus: 'Prometheus', influxd: 'InfluxDB', dockerd: 'Docker', containerd: 'containerd', cupsd: 'Printing', sshd: 'SSH', master: 'Mail', 'systemd-resolved': 'DNS', 'systemd-resolve': 'DNS', dnsmasq: 'DNS', rpcbind: 'RPC'
}
const NO_PAGE = new Set(['PostgreSQL', 'MySQL', 'MariaDB', 'Redis', 'MongoDB', 'Memcached', 'SSH', 'Mail', 'DNS', 'RPC', 'containerd'])
/** Names that say only what carries a program. */
const CARRIERS = /^(node|bun|deno|python[\d.]*|ruby|java|php[\d.]*|perl|sh|bash|docker-proxy|rootlesskit|dotnet|MainThread)$/

interface Heard {
  address: string
  port: number
  pid: number | null
  program: string | null
}

const SPLIT = /^(?:\[([^\]]+)\]|(\*)|([0-9a-fA-F.:%\w]*?))[:.](\d{1,5})$/
function place(word: string): { address: string; port: number } | null {
  const m = SPLIT.exec(word)
  const port = Number(m?.[4])
  return m && port > 0 && port < 65536 ? { address: (m[1] ?? m[2] ?? m[3] ?? '').replace(/%.*$/, '').replace(/^::ffff:/i, ''), port } : null
}

/** One line of `ss`, `netstat` or `lsof`: they agree on nothing but that the first address on it is the one listened on. */
function heard(line: string): Heard | null {
  if (!/\bLISTEN\b/.test(line)) return null
  const at = line.split(/\s+/).map(place).find((p) => p !== null)
  if (!at) return null
  const ss = /users:\(\("([^"]+)",pid=(\d+)/.exec(line)
  const net = /\sLISTEN\s+(\d+)\/(\S+)/.exec(line)
  const lsof = /^(\S+)\s+(\d+)\s.*\(LISTEN\)\s*$/.exec(line)
  const [program, pid] = ss ? [ss[1], ss[2]] : net ? [net[2].replace(/:$/, ''), net[1]] : lsof ? [lsof[1], lsof[2]] : [null, null]
  return { ...at, program, pid: pid === null ? null : Number(pid) }
}

export function portsOfPosix(out: string): ServerPort[] {
  const lines = out.split(/\r?\n/)
  // a login that prints on every start says its piece first
  const from = (mark: string): number => lines.indexOf(mark)
  const [ports, programs, containers] = [from(MARKS.ports), from(MARKS.programs), from(MARKS.containers)]
  if (ports < 0) return []
  const args = new Map(lines.slice(programs + 1, containers).flatMap((l) => {
    const m = /^\s*(\d+)\s+(.+)$/.exec(l)
    return m ? [[Number(m[1]), m[2]] as const] : []
  }))
  const held = new Map<number, string>()
  for (const l of containers < 0 ? [] : lines.slice(containers + 1)) {
    const [name, ...rest] = l.split(' ')
    for (const m of rest.join(' ').matchAll(/:(\d+)->/g)) held.set(Number(m[1]), name)
  }
  return listed(lines.slice(ports + 1, programs).flatMap((l) => heard(l) ?? []), (h) => held.get(h.port) ?? nameOf(h.program, h.pid === null ? null : (args.get(h.pid) ?? null)))
}

export function portsOfWindows(out: string): ServerPort[] {
  const rows = out.split(/\r?\n/).flatMap((l): Heard[] => {
    const m = /^(\d{1,5})\|([^|]+)\|(.*)$/.exec(l.trim())
    return m ? [{ port: Number(m[1]), address: m[2].replace(/%.*$/, ''), program: m[3] || null, pid: null }] : []
  })
  // Windows' own services listen on every machine and are nobody's app. What IIS and .NET's listener serve is held by the
  // system itself, so of that only the ports every machine has are left out
  const own = (r: Heard): boolean => /^(svchost|lsass|services|wininit|spoolsv)$/i.test(r.program ?? '') || (/^System$/i.test(r.program ?? '') && SYSTEM_PORTS.has(r.port))
  return listed(rows.filter((r) => r.port > 0 && r.port < 65536 && !own(r)), (h) => (/^System$/i.test(h.program ?? '') ? null : nameOf(h.program, null)))
}

/** Shared files, printers, devices nearby, and Windows' remote management. */
const SYSTEM_PORTS = new Set([139, 445, 5357, 5358, 5985, 5986, 47001])

function nameOf(program: string | null, args: string | null): string | null {
  const known = program && PROGRAMS[program]
  if (known) return known
  // `postgres: writer`, `/usr/bin/python3 -m http.server`: the first word of the line is the program, whole
  const first = args?.split(/\s+/)[0]?.split('/').pop()?.replace(/:$/, '')
  if (first && PROGRAMS[first]) return PROGRAMS[first]
  const framework = frameworkOf(args ?? program ?? '')
  if (framework) return serverWords(framework)
  const plain = program && !CARRIERS.test(program) ? program : null
  return plain && /^[\w.@+-]{2,40}$/.test(plain) ? plain : null
}

const ANY = new Set(['', '*', '0.0.0.0', '::'])
function listed(rows: readonly Heard[], name: (h: Heard) => string | null): ServerPort[] {
  const out = new Map<string, ServerPort>()
  for (const r of rows) {
    const near = ANY.has(r.address) || r.address.startsWith('127.') || r.address === '::1'
    // ::1 alone is a name's to find: 127.0.0.1 would be refused there
    const host = ANY.has(r.address) || r.address === '127.0.0.1' ? '127.0.0.1' : r.address
    const key = near ? `${r.port}` : `${host} ${r.port}`
    const was = out.get(key) ?? out.get(`${r.port}`)
    const said = name(r) ?? was?.name ?? null
    if (was) {
      // listened on twice, on both kinds of loopback say: the one that answers 127.0.0.1 is named
      if (near && was.host !== '127.0.0.1' && host === '127.0.0.1') was.host = host
      was.name = said
      continue
    }
    out.set(key, { port: r.port, host, name: said, page: true })
  }
  return [...out.values()]
    .map((p) => {
      const known = knownPort(p.port)
      const said = p.name ?? known
      return { ...p, name: said, page: p.name ? !NO_PAGE.has(p.name) && (isPagePort(p.port) || p.name !== known) : isPagePort(p.port) }
    })
    .sort((a, b) => a.port - b.port || a.host.localeCompare(b.host))
}
