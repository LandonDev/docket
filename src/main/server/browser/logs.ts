/**
 * A page's console lines, errors and requests for `browser_logs` (docs/agents/browser.md): a ring of the newest, each
 * line cut, so a page cannot make the app's memory or a thread's context large. The requests come from the session's
 * own hook (session.ts), never the debugger's network domain, which costs a page hundreds of megabytes; no header and
 * no body is ever kept.
 */

export type LogKind = 'console' | 'errors' | 'network'
export const LOG_KINDS: readonly LogKind[] = ['console', 'errors', 'network']

/** `keptChars`: what a line keeps until it is masked; `lineChars`: what an answer gives of it after. */
export const LOG_LIMITS = { lines: 300, keptChars: 2_000, lineChars: 300, answerBytes: 2_000 } as const

interface Line {
  n: number
  kind: LogKind
  text: string
  /** a request that failed, or answered 400 or more: listed with the errors too */
  bad: boolean
}

const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}…` : s)

/** A request's address as a log line holds it: origin and path, never its query or fragment (tokens ride there). */
export function originAndPath(url: string): string {
  try {
    const u = new URL(url)
    return u.origin === 'null' ? `${u.protocol}…` : `${u.origin}${u.pathname}`
  } catch {
    return url.split(/[?#]/)[0]!.slice(0, 200)
  }
}

export class PageLog {
  private lines: Line[] = []
  private n = 0
  /** the last line a `since: 'last'` answer gave */
  private seen = 0

  push(kind: LogKind, text: string, bad = false): void {
    this.lines.push({ n: ++this.n, kind, text: cut(text.replace(/\s+/g, ' ').trim(), LOG_LIMITS.keptChars), bad })
    if (this.lines.length > LOG_LIMITS.lines) this.lines.splice(0, this.lines.length - LOG_LIMITS.lines)
  }

  request(line: { method: string; url: string; status: number; error?: string }): void {
    // a request the page itself stopped is no failure
    if (line.error === 'net::ERR_ABORTED') return
    const bad = line.status === 0 || line.status >= 400
    this.push('network', `${line.method} ${line.status || line.error || 'failed'} ${originAndPath(line.url)}`, bad)
  }

  /**
   * The lines of these kinds since the last answer (or since the page opened), newest kept when they pass the size:
   * errors always include failed requests.
   */
  take(kinds: readonly LogKind[], since: 'last' | 'open', maxBytes: number = LOG_LIMITS.answerBytes, mask: (line: string) => string = (line) => line): { text: string; left: number } {
    const want = new Set(kinds)
    const from = since === 'last' ? this.seen : 0
    const fit = this.lines.filter((l) => l.n > from && (want.has(l.kind) || (l.bad && want.has('errors'))))
    this.seen = this.n
    const out: string[] = []
    let bytes = 0
    for (let i = fit.length - 1; i >= 0; i--) {
      // masked before it is cut, so no cut leaves part of a hidden value
      const line = `${fit[i]!.kind === 'network' ? 'request' : fit[i]!.kind === 'errors' ? 'error' : 'console'}: ${cut(mask(fit[i]!.text), LOG_LIMITS.lineChars)}`
      bytes += Buffer.byteLength(line) + 1
      if (bytes > maxBytes) break
      out.unshift(line)
    }
    return { text: out.join('\n'), left: fit.length - out.length }
  }
}

interface RemoteObject {
  type?: string
  value?: unknown
  description?: string
}

/** A console call's arguments as one line: values as they print, objects by their description. */
export function consoleText(args: readonly RemoteObject[] | undefined): string {
  return (args ?? [])
    .slice(0, 8)
    .map((a) => (a.value !== undefined ? (typeof a.value === 'string' ? a.value : JSON.stringify(a.value)) : (a.description ?? a.type ?? '')))
    .join(' ')
}
