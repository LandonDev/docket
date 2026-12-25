import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { githubStandIn, type StandIn } from './lib/githubStandIn'
import { CLAIM_FILE, Claims } from './lib/releaseClaim'
import { uploadFiles } from './lib/releaseUpload'
import { winReleaseFiles } from './lib/winRelease'
import { blocksName, build, BUILD_MS, buildZip, changedBytes, relayedName, Release, runsOf, send, SendWhole, settle, sumsOf, whyWhole, writeBlocks, type BlockMap, type WholeUpload } from './release-relay'

// The zip sent as its changed blocks, against a stand-in for GitHub on loopback: nothing here leaves the machine.
const NAME = 'Docket-1.0.9-arm64.zip'
const LAST = 'Docket-1.0.8-arm64.zip'
const BLOCK = 1000

let dir = ''
let gh: StandIn | null = null
afterEach(async () => {
  await gh?.close()
  gh = null
  if (dir) rmSync(dir, { recursive: true, force: true })
  dir = ''
})

const mapOf = (bytes: Buffer): BlockMap => {
  const map: BlockMap = { offset: 0, sizes: [], checksums: [] }
  for (let at = 0; at < bytes.length; at += BLOCK) {
    const part = bytes.subarray(at, at + BLOCK)
    map.sizes.push(part.length)
    map.checksums.push(createHash('sha256').update(part).digest('base64'))
  }
  return map
}
const gz = (map: BlockMap): Buffer => gzipSync(JSON.stringify({ version: '2', files: [{ name: 'file', ...map }] }))

/** The last release out, the new zip signed here (blocks moved, two of twenty new), and a draft for it. */
async function world() {
  dir = mkdtempSync(join(tmpdir(), 'tc-relay-test-'))
  const parts = Array.from({ length: 20 }, () => randomBytes(BLOCK))
  const last = Buffer.concat(parts)
  const next = Buffer.concat([parts[1], parts[0], randomBytes(BLOCK), ...parts.slice(3, 19), randomBytes(BLOCK), randomBytes(17)])
  const zip = join(dir, NAME)
  writeFileSync(zip, next)
  writeFileSync(`${zip}.blockmap`, gz(mapOf(next)))
  const server = (gh = await githubStandIn({ tag: 'v1.0.9', draft: true, latest: 'v1.0.8' }))
  server.older.set(`v1.0.8/${LAST}`, last)
  server.older.set(`v1.0.8/${LAST}.blockmap`, gz(mapOf(last)))
  server.older.set('v1.0.8/latest-mac.yml', Buffer.from(`version: 1.0.8\nfiles:\n  - url: ${LAST}\npath: ${LAST}\n`))
  const log: string[] = []
  const stop = new AbortController()
  const release = (signal?: AbortSignal): Release => new Release('v1.0.9', { ...(signal ? { signal } : {}), api: server.url, web: server.url, token: 't', sleep: (ms) => new Promise((done) => setTimeout(done, ms === 1_000 ? 60 : 5)), log: (line) => log.push(line) })
  const scratch = join(dir, 'other')
  mkdirSync(scratch)
  return { server, zip, last, next, log, mac: release(), other: release(stop.signal), stop: () => stop.abort(new Error('stopped')), scratch }
}

/** gh's upload, ended by hand or by a stop; a stop leaves a half-sent file of the zip's name, as GitHub does. */
function whole(server: StandIn, bytes: Buffer) {
  let end!: (ok: boolean) => void
  const done = new Promise<boolean>((r) => (end = r))
  const held = (state: 'uploaded' | 'starter') => server.files.set(NAME, { id: 900, name: NAME, bytes, state, digest: true })
  const state = { started: false, stopped: false, finish: () => (held('uploaded'), end(true)) }
  const start = (): WholeUpload => {
    state.started = true
    held('starter')
    return { done, stop: () => ((state.stopped = true), end(false)) }
  }
  return { state, start }
}
const names = (server: StandIn): string[] => [...server.files.keys()]

describe('the blocks of a release zip', () => {
  it('finds the moved and the new blocks, joins neighbours into runs, and builds the very same bytes', async () => {
    const w = await world()
    const runs = runsOf(mapOf(w.last), mapOf(w.next))
    expect(runs).toEqual([[1000, 1000], [0, 1000], [-1, 1000], [3000, 16000], [-1, 1017]])
    expect(changedBytes(runs)).toBe(2017)
    const [last, blocks, out] = ['last', 'blocks', 'out'].map((f) => join(dir, f))
    writeFileSync(last, w.last)
    await writeBlocks(w.zip, { from: '1.0.8', size: w.next.length, ...(await sumsOf(w.zip)), runs }, blocks)
    await buildZip(last, blocks, out)
    expect(readFileSync(out).equals(w.next)).toBe(true)
    // one byte of the last zip wrong: refused
    w.last[3500] ^= 1
    writeFileSync(last, w.last)
    await expect(buildZip(last, blocks, out)).rejects.toThrow('the zip built here is not the one that was signed')
  })

  it('goes whole on a fast network, or when too much changed; an unread network takes the blocks', () => {
    expect(whyWhole(300e6, 29e6, 0.7e6)).toBeNull()
    expect(whyWhole(300e6, 29e6, null)).toBeNull()
    expect(whyWhole(300e6, 29e6, 15e6)).toBe('the network takes the whole zip in about 20s')
    expect(whyWhole(300e6, 151e6, 0.7e6)).toBe('151.0 MB of 300.0 MB changed')
    // the line between them: what is saved on the wire against the other host's own time
    const even = 271e6 / (BUILD_MS / 1000)
    expect(whyWhole(300e6, 29e6, even * 0.99)).toBeNull()
    expect(whyWhole(300e6, 29e6, even * 1.01)).not.toBeNull()
  })
})

describe('the zip through the draft', () => {
  it("takes the other host's copy once GitHub's digest is the signed zip's, and stops its own upload", async () => {
    const w = await world()
    const own = whole(w.server, w.next)
    let other: Promise<string> | null = null
    const how = await send(w.mac, { from: '1.0.8', zip: w.zip, rate: 1, pollMs: 5, whole: own.start, ask: () => (other = build(w.other, { from: '1.0.8', dir: w.scratch, pollMs: 5 })) })
    expect(how).toBe('relayed')
    expect(own.state).toMatchObject({ started: true, stopped: true })
    expect(names(w.server)).toEqual([NAME])
    expect(w.server.files.get(NAME)!.bytes.equals(w.next)).toBe(true)
    // The Mac sent the two new blocks and their recipe; only it gave a file the zip's own name.
    expect(w.server.asked.filter((l) => /^(POST|RENAME)/.test(l))).toEqual([`POST upload ${blocksName(NAME)}`, `POST upload ${relayedName(NAME)}`, `RENAME ${relayedName(NAME)} ${NAME}`])
    await expect(other).resolves.toBe('uploaded')
    await expect(settle(w.mac, w.zip)).resolves.toBeUndefined()
  })

  it('goes up whole when the other host cannot build it, and that host says so by removing the blocks', async () => {
    const w = await world()
    w.last[3500] ^= 1
    const own = whole(w.server, w.next)
    let other!: Promise<unknown>
    const how = send(w.mac, { from: '1.0.8', zip: w.zip, rate: 1, pollMs: 5, whole: own.start, ask: () => (other = build(w.other, { from: '1.0.8', dir: w.scratch, pollMs: 5 }).catch((e: Error) => e.message)) })
    await until(() => w.log.some((l) => l.includes('could not build the zip')))
    expect(await other).toBe('the zip built here is not the one that was signed')
    own.state.finish()
    expect(await how).toBe('whole')
    expect(names(w.server)).toEqual([NAME])
  })

  it('goes up whole when nobody answers, and never takes a copy with other bytes', async () => {
    const w = await world()
    const own = whole(w.server, w.next)
    const how = send(w.mac, { from: '1.0.8', zip: w.zip, rate: 1, pollMs: 5, whole: own.start, ask: () => {} })
    await until(() => own.state.started)
    w.server.files.set(relayedName(NAME), { id: 901, name: relayedName(NAME), bytes: Buffer.alloc(w.next.length), state: 'uploaded', digest: true })
    await new Promise((r) => setTimeout(r, 60))
    expect(own.state.stopped).toBe(false)
    own.state.finish()
    expect(await how).toBe('whole')
    expect(names(w.server)).toEqual([NAME])
    expect(w.server.asked.some((l) => l.startsWith('RENAME'))).toBe(false)
  })

  it('fails when the whole upload fails, so the caller sends it again; the blocks are gone', async () => {
    const w = await world()
    const how = send(w.mac, { from: '1.0.8', zip: w.zip, rate: 1, pollMs: 5, ask: () => {}, whole: () => ({ done: Promise.resolve(false), stop: () => {} }) })
    await expect(how).rejects.toThrow('the whole upload failed')
    expect(names(w.server)).toEqual([])
  })

  it('sends nothing on a fast network or without the last blockmap', async () => {
    const w = await world()
    const never = { ask: () => expect.unreachable(), whole: () => expect.unreachable() }
    await expect(send(w.mac, { from: '1.0.8', zip: w.zip, rate: 50e6, ...never })).rejects.toBeInstanceOf(SendWhole)
    await expect(send(w.mac, { from: '1.0.7', zip: w.zip, rate: 1, ...never })).rejects.toBeInstanceOf(SendWhole)
    expect(w.server.asked.some((l) => l.startsWith('POST'))).toBe(false)
  })

  it("removes the other host's copy when the Mac stopped wanting it while it went up", async () => {
    const w = await world()
    const blocks = join(dir, 'b')
    const runs = runsOf(mapOf(w.last), mapOf(w.next))
    await writeBlocks(w.zip, { from: '1.0.8', size: w.next.length, ...(await sumsOf(w.zip)), runs }, blocks)
    w.server.files.set(blocksName(NAME), { id: 902, name: blocksName(NAME), bytes: readFileSync(blocks), state: 'uploaded', digest: true })
    w.server.afterUpload = () => void w.server.files.delete(blocksName(NAME))
    expect(await build(w.other, { from: '1.0.8', dir: w.scratch, pollMs: 5 })).toBe('not wanted')
    expect(names(w.server)).toEqual([])
  })

  it('stopped, it leaves nothing on the draft: not its copy, nor one that shows up late, nor the blocks', async () => {
    const w = await world()
    const blocks = join(dir, 'b')
    await writeBlocks(w.zip, { from: '1.0.8', size: w.next.length, ...(await sumsOf(w.zip)), runs: runsOf(mapOf(w.last), mapOf(w.next)) }, blocks)
    w.server.files.set(blocksName(NAME), { id: 902, name: blocksName(NAME), bytes: readFileSync(blocks), state: 'uploaded', digest: true })
    // Its upload is under way when the stop comes; the stand-in, as GitHub may, keeps the file all the same.
    w.server.slow = (name) => (name === relayedName(NAME) ? (setTimeout(w.stop, 5), 12) : 0)
    await expect(build(w.other, { from: '1.0.8', dir: w.scratch, pollMs: 5 })).rejects.toThrow()
    await new Promise((r) => setTimeout(r, 40))
    expect(names(w.server)).toEqual([])
    // Stopped while it waits for the blocks: over at once.
    await expect(build(w.other, { from: '1.0.8', dir: w.scratch, pollMs: 60_000 })).rejects.toThrow('stopped')
  })

  it("shares the draft with the Windows files' claim: neither pass touches the other's files, and the last look removes only this one's", async () => {
    const w = await world()
    const deps = { api: w.server.url, token: 't', sleep: async () => {} }
    const claims = new Claims('LandonDev/docket', 'v1.0.9', deps)
    const took = await claims.take('the box')
    if (took.got !== 'mine') throw new Error('not claimed')
    const label = (): string | null | undefined => w.server.files.get(CLAIM_FILE)?.label
    const before = label()
    const tar = { id: 940, name: 'temp-code-out-1.0.9.tar.gz', bytes: Buffer.from('out'), state: 'uploaded' as const, digest: true }
    w.server.files.set(tar.name, tar)

    // The whole relay, with the claim there from first to last.
    const own = whole(w.server, w.next)
    await send(w.mac, { from: '1.0.8', zip: w.zip, rate: 1, pollMs: 5, whole: own.start, ask: () => void build(w.other, { from: '1.0.8', dir: w.scratch, pollMs: 5 }) })
    // A late copy of this pass's: the last look takes it, and nothing else.
    w.server.files.set(relayedName(NAME), { id: 941, name: relayedName(NAME), bytes: w.next, state: 'uploaded', digest: true })
    await settle(w.mac, w.zip)
    expect(names(w.server).sort()).toEqual([NAME, tar.name, CLAIM_FILE].sort())
    expect(label()).toBe(before)
    expect(w.server.files.get(CLAIM_FILE)!.id).toBe(took.claim.asset)
    await expect(claims.beat(took.claim)).resolves.toBeUndefined()

    // The Windows pass, with this one's working files there: it uploads its four and gives its claim up.
    w.server.files.set(blocksName(NAME), { id: 942, name: blocksName(NAME), bytes: Buffer.from('b'), state: 'uploaded', digest: true })
    w.server.files.set(relayedName(NAME), { id: 943, name: relayedName(NAME), bytes: w.next, state: 'uploaded', digest: true })
    w.server.draft = false
    const win = winReleaseFiles('1.0.9')
    const files = [win.installer, win.blockmap, win.zip, win.feed].map((name) => (writeFileSync(join(dir, name), name), join(dir, name)))
    await uploadFiles({ repo: 'LandonDev/docket', tag: 'v1.0.9', files: files.slice(0, 3), last: [files[3]], guard: () => claims.beat(took.claim) }, deps)
    await claims.drop(took.claim.asset)
    expect(names(w.server).sort()).toEqual([NAME, tar.name, blocksName(NAME), relayedName(NAME), win.installer, win.blockmap, win.zip, win.feed].sort())
  })

  it('settle clears both working files and refuses a zip that is not the signed one', async () => {
    const w = await world()
    const put = (name: string, bytes: Buffer) => w.server.files.set(name, { id: w.server.files.size + 950, name, bytes, state: 'uploaded', digest: true })
    put(blocksName(NAME), Buffer.from('b'))
    put(relayedName(NAME), w.next)
    await expect(settle(w.mac, w.zip)).rejects.toThrow(`the draft's ${NAME} is missing`)
    expect(names(w.server)).toEqual([])
    put(NAME, Buffer.alloc(w.next.length))
    await expect(settle(w.mac, w.zip)).rejects.toThrow('not the signed zip')
  })

  it('runs alone: it imports nothing of the repo', () => {
    const imports = [...readFileSync(resolve(__dirname, 'release-relay.ts'), 'utf8').matchAll(/^import .* from '([^']+)'$/gm)].map((m) => m[1])
    expect(imports.length).toBeGreaterThan(5)
    expect(imports.filter((i) => !i.startsWith('node:'))).toEqual([])
  })
})

async function until(ok: () => boolean): Promise<void> {
  for (let n = 0; !ok(); n++) {
    if (n > 400) throw new Error('it never happened')
    await new Promise((r) => setTimeout(r, 5))
  }
}
