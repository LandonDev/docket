import { Readable } from 'node:stream'
import type { ClientRequest, ClientRequestConstructorOptions } from 'electron'

/**
 * A call with a body so large that it takes long to leave, over Electron's `net.request`. It is what `net.fetch` is made of
 * (lib/common/api/net-fetch.ts), and the steps here are that file's; only `net.request` says how much of the body has left.
 * Chromium counts what its socket has taken, so an upload that stands still stops counting too.
 */
export type ChromiumRequest = (options: ClientRequestConstructorOptions) => ClientRequest

/** How often the count is read. */
export const LEFT_EVERY_MS = 1_000

/** Statuses whose answer has no body (the fetch standard's null body status). */
const NO_BODY = [101, 204, 205, 304]

export function longUpload(request: ChromiumRequest, url: string, init: Omit<RequestInit, 'body'> & { body: Uint8Array }, left: () => void): Promise<Response> {
  // A signal that has already fired never tells its listener.
  if (init.signal?.aborted) return Promise.reject(init.signal.reason)
  const { body, ...rest } = init
  // Read for what fetch makes of the options, its lower-case headers included; the body goes to the request as it is.
  const req = new Request(url, rest)
  const origin = req.headers.get('origin') ?? undefined
  return new Promise((resolve, reject) => {
    const out = request({
      method: req.method,
      url: req.url,
      origin,
      // Electron takes `same-origin` only beside an origin.
      credentials: req.credentials === 'same-origin' && !origin ? 'include' : req.credentials,
      cache: req.cache,
      referrerPolicy: req.referrerPolicy,
      redirect: req.redirect
    } as ClientRequestConstructorOptions)
    if (req.mode !== 'cors' || origin) out.setHeader('Sec-Fetch-Mode', req.mode)
    for (const [name, value] of req.headers) out.setHeader(name, value)
    let seen = 0
    const watch = setInterval(() => {
      const { current } = out.getUploadProgress()
      // Another number, not a larger one: a redirect that sends the body again counts from 0.
      if (current !== seen) left()
      seen = current
    }, LEFT_EVERY_MS)
    watch.unref()
    const fail = (error: unknown): void => {
      clearInterval(watch)
      reject(error)
    }
    init.signal?.addEventListener('abort', () => {
      fail(init.signal!.reason)
      out.abort()
    }, { once: true })
    out.on('response', (answer) => {
      clearInterval(watch)
      if (init.signal?.aborted) return
      const headers = new Headers()
      for (const [name, value] of Object.entries(answer.headers)) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
      resolve(new Response(NO_BODY.includes(answer.statusCode) ? null : (Readable.toWeb(answer as unknown as Readable) as unknown as ReadableStream), { headers, status: answer.statusCode, statusText: answer.statusMessage }))
    })
    out.on('error', fail)
    out.end(Buffer.from(body.buffer, body.byteOffset, body.byteLength))
  })
}
