import { spawnClean as spawn } from '../../childPriority'

/**
 * Setup over SSH (docs/agents/pc-setup.md "From nothing"): the adder's own `ssh` runs the one-line installer on a Mac
 * or Linux computer with Remote Login on, and the installer opens Docket there with the setup link. Batch mode alone:
 * the adder's keys and agent, never a password asked or kept. The link goes on ssh's stdin into a file only its
 * user can read, which install.sh reads and deletes; it is in no command line, environment or log, here or there.
 */

export const INSTALL_SH_URL = 'https://github.com/LandonDev/docket/releases/latest/download/install.sh'
/** A Linux install runs bun and fetches Electron: minutes, not seconds. */
export const SSH_TIMEOUT_MS = 15 * 60_000

/** `host`, `user@host`, an ssh config alias. No option, space or shell character can ride in. */
const TARGET = /^(?:[A-Za-z0-9._-]{1,64}@)?[A-Za-z0-9][A-Za-z0-9.:_-]{0,252}$/

export function sshTarget(raw: string): string | null {
  const target = String(raw).trim()
  return TARGET.test(target) ? target : null
}

/** What the far shell runs: the link from stdin into a private file, then the installer from the release. */
export function remoteCommand(url = INSTALL_SH_URL): string {
  return `umask 077; f=$(mktemp) && head -n 1 > "$f" && curl -fsSL '${url}' | DOCKET_SETUP_LINK_FILE="$f" sh; s=$?; rm -f "$f"; exit $s`
}

export function sshArgs(target: string, url?: string): string[] {
  return ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', '-o', 'StrictHostKeyChecking=accept-new', '-T', target, remoteCommand(url)]
}

export type OverSshAnswer = { ok: true; lines: string[] } | { ok: false; reason: string; lines: string[] }

export interface OverSshDeps {
  /** The ssh binary (a test's fake). */
  ssh?: string
  /** The installer's address (a proof's feed). */
  url?: string
  timeoutMs?: number
  env?: NodeJS.ProcessEnv
}

/** The last lines the installer said, each line cut, with anything shaped like a setup link blanked as a last guard. */
export function tailLines(text: string, keep = 8): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/https?:\/\/\S*\/setup#\S*/g, '(the setup link)').trim())
    .filter(Boolean)
    .slice(-keep)
    .map((l) => (l.length > 300 ? `${l.slice(0, 300)}…` : l))
}

/** ssh's own failures in his words: the installer speaks for itself. */
function reasonOf(code: number | null, lines: string[]): string {
  const said = lines.join('\n')
  if (/has no ssh/.test(said)) return 'This Mac has no ssh.'
  if (/Permission denied|publickey/i.test(said)) return 'SSH refused the key. Add this Mac’s key to that computer first (ssh-copy-id).'
  if (/Could not resolve hostname|Name or service not known/i.test(said)) return 'No computer answers to that name.'
  if (/Connection refused|timed out|No route to host/i.test(said)) return 'That computer did not answer on SSH. Is Remote Login on?'
  if (/Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(said)) return 'That computer’s SSH key changed since this Mac last saw it.'
  const installer = lines.findLast((l) => l.startsWith('Docket was not installed'))
  if (installer) return installer
  return code === null ? 'The install took too long and was stopped.' : `The install ended with code ${code}.`
}

/** Run the installer there with the link. Resolves with what it said; never throws. */
export function installOverSsh(rawTarget: string, link: string, deps: OverSshDeps = {}): Promise<OverSshAnswer> {
  const target = sshTarget(rawTarget)
  if (!target) return Promise.resolve({ ok: false, reason: 'Name the computer as host or user@host.', lines: [] })
  return new Promise((resolve) => {
    let out = ''
    let done = false
    const child = spawn(deps.ssh ?? 'ssh', sshArgs(target, deps.url), { stdio: ['pipe', 'pipe', 'pipe'], env: deps.env ?? process.env })
    const finish = (code: number | null): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      const lines = tailLines(out)
      resolve(code === 0 ? { ok: true, lines } : { ok: false, reason: reasonOf(code, lines), lines })
    }
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      finish(null)
    }, deps.timeoutMs ?? SSH_TIMEOUT_MS)
    child.stdout.on('data', (b: Buffer) => (out += b.toString('utf8')))
    child.stderr.on('data', (b: Buffer) => (out += b.toString('utf8')))
    child.on('error', () => {
      out += '\nThis Mac has no ssh.'
      finish(-1)
    })
    child.on('close', (code) => finish(code))
    child.stdin.on('error', () => {})
    child.stdin.end(`${link}\n`)
  })
}
