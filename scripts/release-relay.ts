#!/usr/bin/env bun
/**
 * The Mac app's zip onto its draft release, sending only what changed (docs/agents/releases.md "The zip, in blocks").
 * About nine tenths of a release's zip is the last release's, byte for byte. So on a slow network the Mac sends the
 * blocks the last zip lacks, and the host that asked for the publish puts the whole zip together and uploads it.
 * Everything travels through the draft: no link between the two is opened, and each uses its own GitHub sign-in.
 *
 *   bun release-relay.ts send --tag v1.0.N --from 1.0.M --zip <file> [--rate <bytes a second>]
 *       the Mac. Uploads `<zip>.blocks` (the changed blocks after a line of JSON that says how to place them), then
 *       starts the whole upload anyway, with `gh`, and takes whichever is there first. Exit 0: the zip is on the
 *       draft and GitHub's sha256 is the file's. Exit 3: not worth it here (a fast network, no last zip, too much
 *       changed); nothing was sent. Exit 1: it failed. After 3 or 1 the caller uploads the zip whole.
 *   bun release-relay.ts build --tag v1.0.N --from 1.0.M --dir <scratch>
 *       the other host. Fetches the last zip and the blocks, builds the zip, holds it to its sha256 and sha512, and
 *       uploads it as `<zip>.relayed`. When it cannot, it removes the blocks, which tells the Mac so.
 *   bun release-relay.ts settle --tag v1.0.N --zip <file>
 *       before the draft goes live: both working files off the release, and the zip on it held to the file.
 *
 * Only the Mac ever gives a file the zip's own name (GitHub holds one file a name), and only after GitHub's digest of
 * it matched the zip it signed. `<zip>.blocks` on the draft means the Mac still wants the zip: the other host looks
 * before its upload and after it, and removes its copy when the blocks are gone.
 *
 * This file imports nothing of the repo: the other host runs it alone, out of the release's commit
 * (src/main/server/publishRelay.ts). The token is GH_TOKEN, else `gh auth token`. TEMP_CODE_RELEASE_API and
 * TEMP_CODE_RELEASE_WEB name a stand-in for GitHub (a test's).
 */
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, openAsBlob, readFileSync, statSync } from 'node:fs'
import { open, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { gunzipSync } from 'node:zlib'

/** What the other host needs from the blocks being up to its copy being up, in ms: measured, and rounded up. */
export const BUILD_MS = 45_000
/** Past this share of the zip changed, it goes up whole. */
export const MAX_CHANGED = 0.5
const POLL_MS = 2_000
/** How long the other host waits for the blocks. */
const BLOCKS_WAIT_MS = 20 * 60_000

export const blocksName = (zip: string): string => `${zip}.blocks`
export const relayedName = (zip: string): string => `${zip}.relayed`

// ── the blocks ──────────────────────────────────────────────────────────

/** One file of an electron-builder blockmap: consecutive blocks, each with its checksum. */
export interface BlockMap {
  offset: number
  sizes: number[]
  checksums: string[]
}

/** A run of bytes: `[offset, length]` of the last zip, or `[-1, length]` of the blocks that were sent. */
export type Run = [from: number, length: number]

export interface Recipe {
  from: string
  size: number
  sha256: string
  sha512: string
  runs: Run[]
}

export function readBlockMap(gz: Uint8Array): BlockMap {
  const file = (JSON.parse(gunzipSync(gz).toString('utf8')) as { files?: BlockMap[] }).files?.[0]
  if (!file || !Array.isArray(file.sizes) || file.sizes.length !== file.checksums?.length) throw new Error('not a blockmap')
  return file
}

/** The new zip as runs of the last one and runs that must be sent. */
export function runsOf(last: BlockMap, next: BlockMap): Run[] {
  const known = new Map<string, number>()
  let at = last.offset
  last.checksums.forEach((sum, i) => {
    known.set(`${sum}:${last.sizes[i]}`, at)
    at += last.sizes[i]
  })
  const runs: Run[] = next.offset ? [[-1, next.offset]] : []
  next.checksums.forEach((sum, i) => {
    const size = next.sizes[i]
    const from = known.get(`${sum}:${size}`) ?? -1
    const prev = runs.at(-1)
    if (prev && (from < 0 ? prev[0] < 0 : prev[0] >= 0 && prev[0] + prev[1] === from)) prev[1] += size
    else runs.push([from, size])
  })
  return runs
}

export const changedBytes = (runs: readonly Run[]): number => runs.reduce((n, [from, length]) => n + (from < 0 ? length : 0), 0)

/** Whether sending the blocks beats sending the zip: null when it does, else why not. */
export function whyWhole(size: number, changed: number, rate: number | null): string | null {
  if (changed > size * MAX_CHANGED) return `${mb(changed)} of ${mb(size)} changed`
  if (rate && ((size - changed) / rate) * 1000 < BUILD_MS) return `the network takes the whole zip in about ${Math.round(size / rate)}s`
  return null
}

const mb = (bytes: number): string => `${(bytes / 1e6).toFixed(1)} MB`

export async function sumsOf(file: string): Promise<{ sha256: string; sha512: string }> {
  const [a, b] = [createHash('sha256'), createHash('sha512')]
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 })) {
    a.update(chunk as Buffer)
    b.update(chunk as Buffer)
  }
  return { sha256: a.digest('hex'), sha512: b.digest('base64') }
}

/** The blocks file: the recipe on one line, then the changed bytes in order. */
export async function writeBlocks(zip: string, recipe: Recipe, out: string): Promise<void> {
  const from = await open(zip, 'r')
  const to = await open(out, 'w')
  try {
    await to.write(`${JSON.stringify(recipe)}\n`)
    let at = 0
    for (const [source, length] of recipe.runs) {
      if (source < 0) await copy(from, at, length, async (part) => void (await to.write(part)))
      at += length
    }
  } finally {
    await from.close()
    await to.close()
  }
}

type Handle = Awaited<ReturnType<typeof open>>
async function copy(from: Handle, at: number, length: number, take: (part: Buffer) => Promise<void>): Promise<void> {
  for (let done = 0; done < length; ) {
    const part = Buffer.allocUnsafe(Math.min(1 << 20, length - done))
    const { bytesRead } = await from.read(part, 0, part.length, at + done)
    if (!bytesRead) throw new Error('a file ended early')
    await take(part.subarray(0, bytesRead))
    done += bytesRead
  }
}

/** The new zip out of the last one and the blocks, held to the recipe's size and both its hashes. */
export async function buildZip(last: string, blocks: string, out: string): Promise<Recipe> {
  const sent = await open(blocks, 'r')
  const old = await open(last, 'r')
  const to = await open(out, 'w')
  try {
    const head = Buffer.alloc(Math.min(16 << 20, statSync(blocks).size))
    await sent.read(head, 0, head.length, 0)
    const line = head.indexOf(10)
    if (line < 0) throw new Error('the blocks have no recipe')
    const recipe = JSON.parse(head.toString('utf8', 0, line)) as Recipe
    const [a, b] = [createHash('sha256'), createHash('sha512')]
    let next = line + 1
    let size = 0
    for (const [source, length] of recipe.runs) {
      if (!Number.isSafeInteger(source) || !Number.isSafeInteger(length) || length <= 0 || (size += length) > recipe.size) throw new Error('the recipe does not add up')
      await copy(source < 0 ? sent : old, source < 0 ? next : source, length, async (part) => {
        a.update(part)
        b.update(part)
        await to.write(part)
      })
      if (source < 0) next += length
    }
    if (size !== recipe.size) throw new Error('the recipe does not add up')
    if (a.digest('hex') !== recipe.sha256 || b.digest('base64') !== recipe.sha512) throw new Error('the zip built here is not the one that was signed')
    return recipe
  } finally {
    await Promise.all([sent.close(), old.close(), to.close()])
  }
}

// ── the release ─────────────────────────────────────────────────────────

export interface Asset {
  id: number
  name: string
  size: number
  state?: string
  digest?: string | null
}

export interface RelayDeps {
  repo?: string
  token?: string | null
  api?: string
  web?: string
  sleep?: (ms: number) => Promise<void>
  log?: (line: string) => void
  /** aborted, this host's work ends: a wait, a download or an upload stops where it is */
  signal?: AbortSignal
}

const whole = (asset: Asset | undefined, size: number, sha256: string): boolean =>
  !!asset && asset.state !== 'starter' && asset.size === size && asset.digest === `sha256:${sha256}`

export class Release {
  readonly repo: string
  private found: { id: number; upload: string } | null = null

  constructor(
    readonly tag: string,
    private readonly deps: RelayDeps = {}
  ) {
    this.repo = deps.repo ?? 'LandonDev/docket'
  }

  log(line: string): void {
    this.deps.log?.(line)
  }

  get stopped(): boolean {
    return !!this.deps.signal?.aborted
  }

  /** A pause no stop cuts short. */
  rest(ms: number): Promise<void> {
    return (this.deps.sleep ?? ((t) => new Promise<void>((done) => setTimeout(done, t))))(ms)
  }

  async sleep(ms: number): Promise<void> {
    const { signal } = this.deps
    signal?.throwIfAborted()
    if (!signal) return this.rest(ms)
    let end!: () => void
    const cut = new Promise<void>((done) => signal.addEventListener('abort', (end = done), { once: true }))
    await Promise.race([this.rest(ms), cut])
    signal.removeEventListener('abort', end)
    signal.throwIfAborted()
  }

  /** So long at most, and no longer than this host's work is wanted. */
  private within(ms: number): AbortSignal {
    const limit = AbortSignal.timeout(ms)
    return this.deps.signal ? AbortSignal.any([limit, this.deps.signal]) : limit
  }

  /** One API call; a dropped connection, a 408, a 429 or a 5xx is asked again, four times in all. */
  private async call(method: string, path: string, body?: unknown): Promise<Response> {
    for (let n = 1; ; n++) {
      const res = await fetch(`${this.deps.api ?? 'https://api.github.com'}/repos/${this.repo}${path}`, {
        method,
        headers: this.headers('application/vnd.github+json'),
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(20_000)
      }).catch((err: unknown) => (err instanceof Error ? err.message : String(err)))
      if (typeof res !== 'string' && (res.ok || (method === 'DELETE' && res.status === 404))) return res
      const retry = typeof res === 'string' || res.status === 408 || res.status === 429 || res.status >= 500
      if (!retry || n >= 4) throw new Error(`GitHub ${method} ${path}: ${typeof res === 'string' ? res : res.status}`)
      await this.rest(1_000 * n)
    }
  }

  private headers(accept: string): Record<string, string> {
    return { accept, 'user-agent': 'release-relay', ...(this.deps.token ? { authorization: `Bearer ${this.deps.token}` } : {}) }
  }

  /** The release by its tag, a draft too: a draft is only in the list. */
  private async at(): Promise<{ id: number; upload: string }> {
    if (this.found) return this.found
    const list = (await (await this.call('GET', '/releases?per_page=30')).json()) as { id: number; tag_name: string; upload_url: string }[]
    const release = list.find((r) => r.tag_name === this.tag)
    if (!release) throw new Error(`there is no release ${this.tag}`)
    return (this.found = { id: release.id, upload: release.upload_url.replace(/\{.*$/, '') })
  }

  async assets(): Promise<Asset[]> {
    return (await (await this.call('GET', `/releases/${(await this.at()).id}/assets?per_page=100`)).json()) as Asset[]
  }

  async asset(name: string): Promise<Asset | undefined> {
    return (await this.assets()).find((a) => a.name === name)
  }

  async remove(...names: string[]): Promise<void> {
    for (const asset of await this.assets()) if (names.includes(asset.name)) await this.call('DELETE', `/releases/assets/${asset.id}`)
  }

  async rename(asset: Asset, name: string): Promise<void> {
    await this.call('PATCH', `/releases/assets/${asset.id}`, { name })
  }

  async upload(name: string, file: string, ms: number): Promise<Asset> {
    const res = await fetch(`${(await this.at()).upload}?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { ...this.headers('application/vnd.github+json'), 'content-type': 'application/octet-stream' },
      body: await openAsBlob(file),
      signal: this.within(ms)
    })
    if (res.status !== 201) throw new Error(`the upload of ${name}: GitHub answered ${res.status}`)
    return (await res.json()) as Asset
  }

  async download(asset: Asset, file: string): Promise<void> {
    await save(await fetch(`${this.deps.api ?? 'https://api.github.com'}/repos/${this.repo}/releases/assets/${asset.id}`, { headers: this.headers('application/octet-stream'), signal: this.within(5 * 60_000) }), file)
  }

  /** A file of a release that is out, as anyone reads it. */
  published(version: string, name: string, ms: number): Promise<Response> {
    return fetch(`${this.deps.web ?? 'https://github.com'}/${this.repo}/releases/download/v${version}/${encodeURIComponent(name)}`, { signal: this.within(ms) })
  }
}

async function save(res: Response, file: string): Promise<void> {
  if (!res.ok || !res.body) throw new Error(`${basename(file)}: GitHub answered ${res.status}`)
  await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(file))
}

// ── the Mac ─────────────────────────────────────────────────────────────

/** The whole zip going up by the old way. */
export interface WholeUpload {
  /** true: gh said it is there */
  done: Promise<boolean>
  stop: () => void
}

/** Why the zip goes up whole, with nothing sent. */
export class SendWhole extends Error {}

export async function send(
  release: Release,
  opts: { from: string; zip: string; rate: number | null; ask: () => void; whole: () => WholeUpload; pollMs?: number }
): Promise<'relayed' | 'whole'> {
  const name = basename(opts.zip)
  const version = release.tag.replace(/^v/, '')
  const res = await release.published(opts.from, `${name.replace(version, opts.from)}.blockmap`, 30_000).catch(() => null)
  if (!res?.ok) throw new SendWhole(`the blockmap of ${opts.from} could not be read`)
  const runs = runsOf(readBlockMap(new Uint8Array(await res.arrayBuffer())), readBlockMap(readFileSync(`${opts.zip}.blockmap`)))
  const size = statSync(opts.zip).size
  if (runs.reduce((n, [, length]) => n + length, 0) !== size) throw new SendWhole('the blockmap does not cover the zip')
  const changed = changedBytes(runs)
  const why = whyWhole(size, changed, opts.rate)
  if (why) throw new SendWhole(why)

  const sums = await sumsOf(opts.zip)
  const blocks = `${opts.zip}.blocks`
  let upload: WholeUpload | null = null
  try {
    await writeBlocks(opts.zip, { from: opts.from, size, ...sums, runs }, blocks)
    opts.ask()
    release.log(`sending ${mb(changed)} of ${mb(size)}: the rest is in ${opts.from}`)
    const t0 = Date.now()
    // Three times what the measured network needs, so a stalled send does not hold the release.
    await release.upload(blocksName(name), blocks, opts.rate ? Math.max(60_000, (3_000 * changed) / opts.rate) : 5 * 60_000)
    release.log(`the blocks are up in ${Math.round((Date.now() - t0) / 1000)}s; the whole zip follows until the other host's copy is there`)

    // The line out is idle while the other host works, so the whole zip starts now: if no copy comes, only the
    // blocks' own time was lost.
    upload = opts.whole()
    let ended = null as boolean | null
    void upload.done.then((ok) => (ended = ok))
    for (let asked = true; ended === null; ) {
      await Promise.race([upload.done, release.sleep(opts.pollMs ?? POLL_MS)])
      if (ended !== null || !asked) continue
      const assets = await release.assets().catch(() => null)
      if (!assets) continue
      const copy = assets.find((a) => a.name === relayedName(name))
      if (whole(copy, size, sums.sha256)) {
        upload.stop()
        await upload.done
        // What the stopped upload left under the zip's name goes, and the proved copy takes the name.
        await release.remove(name)
        await release.rename(copy!, name)
        if (!whole(await release.asset(name), size, sums.sha256)) throw new Error('GitHub does not hold the zip that was signed')
        release.log(`the other host's copy is on the draft, sha256 ${sums.sha256.slice(0, 12)}, ${Math.round((Date.now() - t0) / 1000)}s after the first byte`)
        return 'relayed'
      }
      if (!assets.some((a) => a.name === blocksName(name))) {
        asked = false
        release.log('the other host could not build the zip: it goes up whole')
      }
    }
    if (!ended) throw new Error('the whole upload failed')
    if (!whole(await release.asset(name), size, sums.sha256)) throw new Error('GitHub does not hold the zip that was signed')
    release.log('the whole zip was there first')
    return 'whole'
  } finally {
    upload?.stop()
    await rm(blocks, { force: true })
    // The blocks first: gone, they tell the other host its copy is not wanted.
    await release.remove(blocksName(name)).catch(() => undefined)
    await release.remove(relayedName(name)).catch(() => undefined)
  }
}

/** The last look before the draft goes live: no working file on it, and the zip on it is the signed one. */
export async function settle(release: Release, zip: string): Promise<void> {
  const name = basename(zip)
  await release.remove(blocksName(name), relayedName(name))
  const { sha256 } = await sumsOf(zip)
  const held = await release.asset(name)
  if (!whole(held, statSync(zip).size, sha256)) throw new Error(`the draft's ${name} is ${held ? `${held.size} bytes, ${held.digest ?? 'with no digest'}` : 'missing'}, not the signed zip (sha256 ${sha256})`)
}

// ── the other host ──────────────────────────────────────────────────────

export async function build(release: Release, opts: { from: string; dir: string; pollMs?: number; waitMs?: number }): Promise<'uploaded' | 'not wanted'> {
  const isBlocks = (a: Asset): boolean => a.name.endsWith('.zip.blocks')
  const version = release.tag.replace(/^v/, '')
  const t0 = Date.now()
  const since = (): string => `${((Date.now() - t0) / 1000).toFixed(1)}s`
  const [last, blocks, out] = ['last.zip', 'blocks', 'next.zip'].map((f) => join(opts.dir, f))
  let asset: Asset | undefined
  try {
    // The product's name is the Mac's to say: read off the last release's own feed file.
    const fetchLast = (async () => {
      const feed = await (await release.published(opts.from, 'latest-mac.yml', 30_000)).text()
      const name = /^path: ([\w.-]+\.zip)$/m.exec(feed)?.[1]
      if (!name) throw new Error(`the feed file of ${opts.from} names no zip`)
      await save(await release.published(opts.from, name, 10 * 60_000), last)
      release.log(`the zip of ${opts.from} is here, ${since()}`)
    })()
    fetchLast.catch(() => undefined)
    const until = Date.now() + (opts.waitMs ?? BLOCKS_WAIT_MS)
    while (!(asset = (await release.assets()).find((a) => isBlocks(a) && a.state !== 'starter'))) {
      if (Date.now() > until) throw new Error('the blocks never came')
      await release.sleep(opts.pollMs ?? POLL_MS)
    }
    await Promise.all([fetchLast, release.download(asset, blocks)])
    release.log(`the blocks are here, ${mb(asset.size)}, ${since()}`)
    const recipe = await buildZip(last, blocks, out)
    if (recipe.from !== opts.from) throw new Error(`the blocks are against ${recipe.from}, not ${opts.from}`)
    release.log(`the zip of ${version} is built and both hashes match, ${since()}`)

    const mine = asset.name.replace(/\.blocks$/, '.relayed')
    for (let n = 1; ; n++) {
      const now = await release.assets()
      if (!now.some(isBlocks)) return 'not wanted'
      if (now.some((a) => a.name === mine)) await release.remove(mine)
      try {
        const sent = await release.upload(mine, out, 10 * 60_000)
        if (!whole(sent, recipe.size, recipe.sha256)) throw new Error('GitHub holds other bytes than were sent')
        break
      } catch (err) {
        if (n >= 3 || release.stopped) throw err
        release.log(`${err instanceof Error ? err.message : String(err)}; trying again`)
        await release.sleep(2_000 * n)
      }
    }
    release.log(`the zip is on the draft, ${since()}`)
    // Taken, the copy has the zip's own name by the time the blocks go: one still under this name is not wanted.
    const after = await release.assets()
    if (!after.some(isBlocks) && after.some((a) => a.name === mine)) {
      await release.remove(mine)
      return 'not wanted'
    }
    return 'uploaded'
  } catch (err) {
    if (asset) {
      const mine = asset.name.replace(/\.blocks$/, '.relayed')
      await release.remove(asset.name, mine).catch(() => undefined)
      // An upload cut short may show on the draft some seconds after it ended.
      for (const ms of release.stopped ? [1_000, 2_000, 4_000] : []) {
        await release.rest(ms)
        await release.remove(mine).catch(() => undefined)
      }
    }
    throw err
  }
}

// ── the commands ────────────────────────────────────────────────────────

/** `gh`'s own upload, as a publish without this script makes it. */
function ghUpload(repo: string, tag: string, zip: string): WholeUpload {
  const child = spawn('gh', ['release', 'upload', tag, '--repo', repo, '--clobber', zip], { stdio: ['ignore', 2, 2] })
  const stop = (): void => void child.kill('SIGTERM')
  process.once('SIGTERM', () => (stop(), process.exit(143)))
  return {
    stop,
    done: new Promise((resolve) => {
      child.once('error', () => resolve(false))
      child.once('close', (code) => resolve(code === 0))
    })
  }
}

async function main(argv: string[]): Promise<number> {
  const flag = (name: string): string => argv[argv.indexOf(name) + 1 || argv.length] ?? ''
  const [tag, from, zip] = [flag('--tag'), flag('--from'), flag('--zip')]
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error('--tag v1.0.N')
  // Stopped (his Stop, a publish that ended, a host going down), `build` takes its files off the draft first.
  const stop = new AbortController()
  if (argv[0] === 'build') for (const name of ['SIGTERM', 'SIGINT'] as const) process.once(name, () => stop.abort(new Error('stopped')))
  const release = new Release(tag, {
    signal: stop.signal,
    repo: flag('--repo') || undefined,
    token: process.env.GH_TOKEN || execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim(),
    api: process.env.TEMP_CODE_RELEASE_API,
    web: process.env.TEMP_CODE_RELEASE_WEB,
    log: (line) => console.error(`relay: ${line}`)
  })
  if (argv[0] === 'settle') {
    await settle(release, zip)
    return 0
  }
  if (!/^\d+\.\d+\.\d+$/.test(from)) throw new Error('--from 1.0.M')
  if (argv[0] === 'build') {
    release.log(await build(release, { from, dir: flag('--dir') }))
    return 0
  }
  if (argv[0] !== 'send') throw new Error('send, build or settle')
  try {
    await send(release, {
      from,
      zip,
      rate: Number(flag('--rate')) || null,
      // The line the other host waits for (src/shared/releasePhases.ts `readRelayAsk`), on stdout alone.
      ask: () => console.log(`relay › ${tag.slice(1)} from ${from}`),
      whole: () => ghUpload(release.repo, tag, zip)
    })
    return 0
  } catch (err) {
    if (!(err instanceof SendWhole)) throw err
    release.log(`the zip goes up whole: ${err.message}`)
    return 3
  }
}

if (process.argv[1] && /release-relay\.ts$/.test(process.argv[1]))
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(`relay: ${err instanceof Error ? err.message : String(err)}`)
      process.exit(1)
    }
  )
