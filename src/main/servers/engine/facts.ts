import type { ServerFacts } from '@shared/contract-servers'
import type { ServerConnection } from '../parts'
import type { FarFacts } from './connection'

/**
 * What a server is: its system, and whether it has `tar` and `tmux` (docs/agents/servers.md "The engine"). One command
 * read by any shell a login may have, then one more for Windows, whose two shells tell themselves apart.
 */

const MARK = 'docket-facts'
/** Single quotes only, so sh, bash, zsh, fish and csh pass it on alike. Homebrew's folders are not on a command's PATH. */
export const ASK_POSIX = `sh -c 'echo ${MARK}; uname -sr; if [ -r /etc/os-release ]; then . /etc/os-release; echo "os $PRETTY_NAME"; elif command -v sw_vers >/dev/null; then echo "os macOS $(sw_vers -productVersion)"; fi; PATH=$PATH:/opt/homebrew/bin:/usr/local/bin; command -v tar >/dev/null && echo has tar; command -v tmux >/dev/null && echo has tmux; exit 0'`
export const ASK_WINDOWS = `echo ${MARK} "%OS%" "$env:OS"`

const ASK_MS = 15_000
const ASK_MOST = 64 * 1024

/** What a short command of the service's own printed; empty when the server would not run it. */
export async function ask(conn: ServerConnection, command: string, ms = ASK_MS): Promise<string> {
  const ch = await conn.exec({ command, signal: AbortSignal.timeout(ms) })
  ch.stdin.end()
  let out = ''
  ch.stdout.on('data', (d: Buffer) => void (out.length < ASK_MOST && (out += d.toString('utf8'))))
  ch.stderr.resume()
  await ch.ended
  return out
}

export function readPosix(out: string, at: number): ServerFacts | null {
  const lines = out.split(/\r?\n/)
  // a login that prints on every start says its piece first
  const from = lines.indexOf(MARK)
  if (from < 0 || !lines[from + 1]) return null
  const rest = lines.slice(from + 1)
  const os = rest.find((l) => l.startsWith('os '))?.slice(3).trim() || rest[0].trim()
  return { os: os.slice(0, 200), tar: rest.includes('has tar'), tmux: rest.includes('has tmux'), readAt: at }
}

export async function readFacts(conn: ServerConnection, now: () => number): Promise<FarFacts> {
  const posix = readPosix(await ask(conn, ASK_POSIX), now())
  // PowerShell with Git's own sh beside it answers too, and is still PowerShell to a command
  if (posix && !/^(MINGW|MSYS)/.test(posix.os ?? '')) return { facts: posix, shell: 'posix' }
  const said = await ask(conn, ASK_WINDOWS)
  // Windows has had tar.exe since 2018; it has no tmux
  if (said.includes('"Windows_NT" "$env:OS"')) return { facts: { os: 'Windows', tar: true, tmux: false, readAt: now() }, shell: 'cmd' }
  if (/"?%OS%"?\s+"?Windows_NT/.test(said)) return { facts: { os: 'Windows', tar: true, tmux: false, readAt: now() }, shell: 'powershell' }
  // a login that runs one fixed command, a switch, a router: nothing is known of it, and nothing is tried
  return { facts: { os: null, tar: false, tmux: false, readAt: now() }, shell: 'posix' }
}
