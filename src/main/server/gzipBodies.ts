import { promisify } from 'node:util'
import { gzip } from 'node:zlib'

const zip = promisify(gzip)
/** Below this a body is a few packets either way. */
const MIN_BYTES = 64 * 1024
const REPORT_EVERY_MS = 10 * 60_000
/** What a refusal of the encoding can come as. A call refused with one of these never ran, so it can go again. */
const REFUSALS = [400, 403, 415]
/** The API's own words that it could not take the encoding. The last is what a server says that read the bytes as they came:
 *  the CLI's plain body is always JSON. */
const REFUSED = /request_body_encoding_(unsupported|invalid)|not valid JSON/i

/**
 * Large bodies go to Claude's API as gzip. A call sends its whole history, 2 to 11 MB, 2 to 3 times smaller this way: on a
 * home's uplink that is most of the wait. Claude Code does it by itself on a direct connection and leaves it out behind a
 * proxy, which the gateway is. Compressed here, last, so the model scan, a replay under another account and every log keep
 * the plain bytes. Off the main thread, at the fastest level: the next ones cost twice the CPU for a tenth less.
 */
export class GzipBodies {
  private off = false
  /** The API has answered a gzip body with a 2xx: from then on its own words alone count as a refusal. */
  private proved = false
  private bodies = 0
  private before = 0
  private after = 0
  private reportedAt = -Infinity

  constructor(
    private readonly log: (line: string) => void = (line) => console.log(`[gateway] ${line}`),
    private readonly now: () => number = Date.now
  ) {}

  /**
   * `go` sends one request. It runs a second time, plain, when the API refused the encoding, as every one after it does.
   * Until a first gzip body is answered well, any 400, 403 or 415 may be that refusal, in words not known here.
   */
  async send(init: RequestInit | undefined, go: (init: RequestInit | undefined) => Promise<Response>): Promise<Response> {
    const plain = this.off ? null : plainBody(init)
    if (!plain) return go(init)
    const small = await zip(plain, { level: 1 }).catch(() => null)
    if (this.off || !small || small.byteLength >= plain.byteLength) return go(init)
    const headers = new Headers(init!.headers)
    headers.set('content-encoding', 'gzip')
    this.count(plain.byteLength, small.byteLength)
    const res = await go({ ...init, headers, body: small })
    if (res.ok) this.proved = true
    if (!REFUSALS.includes(res.status)) return res
    const words = await res.text()
    const said = res.status !== 403 && REFUSED.test(words)
    if (!said && this.proved) return new Response(words, { status: res.status, statusText: res.statusText, headers: res.headers })
    if (said) this.stop(res.status)
    const again = await go(init)
    // The same body passed plain, so the encoding was the fault. Where it fails too, the call itself was wrong.
    if (again.ok && !this.proved) this.stop(res.status)
    return again
  }

  private stop(status: number): void {
    if (!this.off) this.log(`gzip: the API refused it (${status}); bodies go plain until a restart`)
    this.off = true
  }

  /** The first body says so at once, then one line in ten minutes: sizes alone. */
  private count(before: number, after: number): void {
    this.bodies++
    this.before += before
    this.after += after
    if (this.now() - this.reportedAt < REPORT_EVERY_MS) return
    this.log(`gzip: ${this.bodies} bodies, ${mb(this.before)} -> ${mb(this.after)} MB`)
    this.reportedAt = this.now()
    this.bodies = this.before = this.after = 0
  }
}

const mb = (bytes: number): string => (bytes / 1e6).toFixed(1)

/** A body worth it: a POST's bytes, large, and in no encoding yet. */
function plainBody(init: RequestInit | undefined): Uint8Array | null {
  const body = init?.body
  if (init?.method !== 'POST' || !(body instanceof Uint8Array) || body.byteLength < MIN_BYTES) return null
  return new Headers(init.headers).has('content-encoding') ? null : body
}
