/**
 * A stand-in for GitHub's releases, on loopback, for the proofs of the upload (scripts/releaseUpload.test.ts) and
 * of scripts/release-publish-win.sh's own path: the API calls scripts/lib/releaseUpload.ts makes, the upload host,
 * and the public download paths src/shared/releaseFeed.ts reads. It holds one published release, keeps what is
 * uploaded in memory, and answers a file's upload with whatever its `faults` say first (a 408, a 503, a half-sent
 * file left behind), then as GitHub does. Nothing here reaches the network.
 */
import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export type Fault =
  /** answer this status and keep nothing */
  | number
  /** answer 408 and leave a half-sent file of that name behind, as GitHub does */
  | 'partial'
  /** answer 201 and hold half the bytes */
  | 'short'
  /** answer 201 with the file whole, but no digest: the caller must read it back */
  | 'no-digest'
  /** close the connection with no answer */
  | 'drop'

interface Held {
  id: number
  name: string
  label?: string | null
  bytes: Buffer
  state: 'uploaded' | 'starter'
  digest: boolean
  /** when it was added (ms); now, unless a proof sets it */
  at?: number
}

export interface StandIn {
  /** `TEMP_CODE_RELEASE_API` and `TEMP_CODE_RELEASE_WEB` */
  url: string
  /** every request, in order: "POST upload temp-code-1.0.9-setup.exe" */
  asked: string[]
  /** what a file's next uploads answer, first to last */
  faults: Map<string, Fault[]>
  files: Map<string, Held>
  /** the files of releases already out, by "<tag>/<name>" */
  older: Map<string, Buffer>
  /** the tag GitHub calls Latest */
  latest: string
  /** each tag Latest was put back on */
  madeLatest: string[]
  /** move Latest when a file named this is uploaded (the 2026-11-23 fault) */
  movesLatestOn?: string
  /** told each file's upload once it is answered: a proof acts between two uploads */
  afterUpload?: (name: string) => void
  /** told each public read once it is answered ("GET download latest.yml"): a proof acts between two reads */
  afterPublic?: (line: string) => void
  /** how long a file's upload takes, ms: a proof's slow line */
  slow?: (name: string) => number
  /** the release is not out yet: a proof publishes it by clearing this */
  draft: boolean
  /** the release is not there yet, not even as a draft */
  absent?: boolean
  /** the public side answers 503: the release cannot be read */
  down?: boolean
  close(): Promise<void>
}

const SAID: Record<number, string> = { 403: 'Forbidden', 408: 'Request Timeout', 429: 'Too Many Requests' }
const REPO = '/repos/LandonDev/docket'
const WEB = '/LandonDev/docket/releases'

export async function githubStandIn(opts: { tag: string; draft?: boolean; latest?: string }): Promise<StandIn> {
  let nextId = 100
  const ids = new Map<string, number>([[opts.tag, 7]])
  const idOf = (tag: string): number => ids.get(tag) ?? (ids.set(tag, ids.size + 7), ids.get(tag)!)
  const state: StandIn = { url: '', draft: !!opts.draft, asked: [], faults: new Map(), files: new Map(), older: new Map(), latest: opts.latest ?? opts.tag, madeLatest: [], close: async () => {} }
  const asset = (held: Held): Record<string, unknown> => ({
    id: held.id,
    name: held.name,
    label: held.label ?? null,
    size: held.bytes.length,
    state: held.state,
    created_at: new Date(held.at ?? Date.now()).toISOString(),
    ...(held.digest ? { digest: `sha256:${createHash('sha256').update(held.bytes).digest('hex')}` } : {})
  })
  const body = (req: IncomingMessage): Promise<Buffer> =>
    new Promise((done) => {
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c)).on('end', () => done(Buffer.concat(chunks)))
    })
  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://x')
      const path = url.pathname
      const method = req.method ?? 'GET'
      const json = (status: number, value: unknown): void => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(value))
      }
      const release = { id: 7, tag_name: opts.tag, draft: state.draft, upload_url: `${state.url}/upload/releases/7/assets{?name,label}`, assets: [] }
      if (method === 'GET' && path === `${REPO}/releases/tags/${opts.tag}`) {
        state.asked.push(`GET release ${opts.tag}`)
        return state.draft ? json(404, { message: 'Not Found' }) : json(200, release)
      }
      if (method === 'GET' && path === `${REPO}/releases`) {
        state.asked.push('GET releases')
        return json(200, state.absent ? [] : [release])
      }
      if (method === 'GET' && path === `${REPO}/releases/7/assets`) return json(200, [...state.files.values()].map(asset))
      if (method === 'GET' && path === `${REPO}/releases/latest`) {
        state.asked.push('GET latest')
        return json(200, { id: idOf(state.latest), tag_name: state.latest })
      }
      const patched = /^\/repos\/LandonDev\/docket\/releases\/(\d+)$/.exec(path)
      if (method === 'PATCH' && patched) {
        const wants = JSON.parse((await body(req)).toString()) as { make_latest?: string }
        const tag = [...ids].find(([, id]) => id === Number(patched[1]))?.[0]
        if (wants.make_latest === 'true' && tag) {
          state.latest = tag
          state.madeLatest.push(tag)
        }
        return json(200, {})
      }
      const one = /^\/repos\/LandonDev\/docket\/releases\/assets\/(\d+)$/.exec(path)
      if (one) {
        const held = [...state.files.values()].find((f) => f.id === Number(one[1]))
        if (!held) return json(404, { message: 'Not Found' })
        if (method === 'PATCH') {
          const wants = JSON.parse((await body(req)).toString()) as { label?: string; name?: string }
          if (wants.name && state.files.has(wants.name)) return json(422, { message: 'Validation Failed', errors: [{ code: 'already_exists' }] })
          if (wants.label !== undefined) held.label = wants.label
          if (wants.name) {
            state.asked.push(`RENAME ${held.name} ${wants.name}`)
            state.files.delete(held.name)
            held.name = wants.name
            state.files.set(held.name, held)
          }
          return json(200, asset(held))
        }
        if (method === 'DELETE') {
          state.asked.push(`DELETE ${held.name}`)
          state.files.delete(held.name)
          res.writeHead(204)
          return res.end()
        }
        if (String(req.headers.accept).includes('octet-stream')) {
          state.asked.push(`GET bytes ${held.name}`)
          res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': held.bytes.length })
          return res.end(held.bytes)
        }
        return json(200, asset(held))
      }
      if (method === 'POST' && path === '/upload/releases/7/assets') {
        const name = url.searchParams.get('name') ?? ''
        const bytes = await body(req)
        const ms = state.slow?.(name) ?? 0
        if (ms) await new Promise((done) => setTimeout(done, ms))
        state.asked.push(`POST upload ${name}`)
        const fault = state.faults.get(name)?.shift()
        if (fault === 'drop') return void req.socket.destroy()
        if (typeof fault === 'number') return json(fault, { message: SAID[fault] ?? 'Server Error' })
        if (fault === 'partial') {
          state.files.set(name, { id: nextId++, name, bytes: Buffer.alloc(0), state: 'starter', digest: false, at: Date.now() })
          return json(408, { message: 'Request Timeout' })
        }
        if (state.files.has(name)) return json(422, { message: 'Validation Failed', errors: [{ resource: 'ReleaseAsset', code: 'already_exists', field: 'name' }] })
        const held: Held = { id: nextId++, name, label: url.searchParams.get('label'), bytes: fault === 'short' ? bytes.subarray(0, bytes.length >> 1) : bytes, state: 'uploaded', digest: fault !== 'no-digest' }
        held.at = Date.now()
        state.files.set(name, held)
        if (state.movesLatestOn === name) state.latest = opts.tag
        json(201, asset(held))
        return void state.afterUpload?.(name)
      }
      // The public side: what an install, and the publish step, read.
      const own = new RegExp(`^${WEB}/download/([^/]+)/(.+)$`).exec(path)
      const newest = new RegExp(`^${WEB}/latest/download/(.+)$`).exec(path)
      const old = own && method === 'GET' ? state.older.get(`${own[1]}/${decodeURIComponent(own[2])}`) : undefined
      if (old) {
        res.writeHead(200, { 'content-length': old.length })
        return void res.end(old)
      }
      const wanted = own ? (own[1] === opts.tag ? own[2] : null) : newest && state.latest === opts.tag ? newest[1] : null
      const held = wanted && !state.draft ? state.files.get(decodeURIComponent(wanted)) : undefined
      if ((own || newest) && (method === 'GET' || method === 'HEAD')) {
        const line = `${method} ${own ? 'download' : 'feed'} ${decodeURIComponent((own?.[2] ?? newest?.[1])!)}`
        state.asked.push(line)
        if (state.down) res.writeHead(503)
        else if (!held || held.state !== 'uploaded') res.writeHead(404)
        else {
          res.writeHead(200, { 'content-length': held.bytes.length })
          res.end(method === 'HEAD' ? undefined : held.bytes)
          return void state.afterPublic?.(line)
        }
        res.end()
        return void state.afterPublic?.(line)
      }
      json(404, { message: `the stand-in has no ${method} ${path}` })
    })()
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  state.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  state.close = () =>
    new Promise<void>((done) => {
      server.closeAllConnections()
      server.close(() => done())
    })
  return state
}
