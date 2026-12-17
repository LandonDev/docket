/**
 * A link's first steps refused, said once (docs/agents/several-computers.md "A registration the host refuses").
 *
 * A computer whose `devices.challenge` or `peer.register` the host turns away stays connected and syncs nothing. On
 * 2026-12-17 two Macs sat so for an hour, refused as a bad request, and neither end kept a line that said why: the
 * host answered the frame and logged nothing, and the Mac's one line went to a console no file holds. Each end now
 * writes the refusal the first time a link hears it, to the console and to the stall log (`logs/stalls.log`, the one
 * log a thread on the box or a helper on a Mac can read):
 *
 *   link-refused key=E0R2CQFZ8S name="16 Inch MacBook Pro" peer.register: bad request: params.offers: Too big: …
 *   link-refused host=env_AXPf… peer.register: bad request: …
 *
 * The words are the refusal's own (a method, a reason, ids): never a request's bytes, a key's secret or a proof.
 */

/** The two calls a link makes before anything else: a refusal of either leaves it open and useless. */
export const LINK_STEPS: ReadonlySet<string> = new Set(['devices.challenge', 'peer.register'])
export const REFUSAL_MAX = 300
/** Lines one link may write before it is quiet: a client that names a new method each time fills no log. */
export const REFUSALS_PER_LINK = 16

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** A request's method as a log may carry it: a contract name, or `?` for anything else a client sent in its place. */
export const methodWord = (method: unknown): string => (typeof method === 'string' && /^[\w.-]{1,80}$/.test(method) ? method : '?')

/** A bad request in one line: where each issue is and what the schema says of it, never the value sent. */
export function badRequestWords(issues: readonly { path: readonly PropertyKey[]; message: string }[]): string {
  const said = issues.slice(0, 3).map((issue) => `${issue.path.map(String).join('.') || 'request'}: ${oneLine(issue.message)}`)
  return `bad request: ${said.join('; ')}${issues.length > 3 ? `; and ${issues.length - 3} more` : ''}`
}

export class LinkRefusals {
  private readonly said = new Map<string | number, Set<string>>()

  constructor(private readonly sink: (line: string) => void) {}

  /** One line the first time `link` hears this refusal of `method`; true when it wrote one. */
  note(link: string | number, who: string, method: string, why: string): boolean {
    const words = oneLine(why).slice(0, REFUSAL_MAX)
    const key = `${method}\0${words}`
    const said = this.said.get(link) ?? new Set<string>()
    if (said.has(key) || said.size >= REFUSALS_PER_LINK) return false
    said.add(key)
    this.said.set(link, said)
    this.sink(`${oneLine(who)} ${method}: ${words}`)
    return true
  }

  /** The link closed, or its registration was taken: the next refusal on it is said again. */
  clear(link: string | number): void {
    this.said.delete(link)
  }
}
