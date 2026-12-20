import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { halfOf } from '../src/shared/releaseFeed'
import { githubStandIn, type StandIn } from './lib/githubStandIn'
import { keepLatest, latestRelease, publishedRelease, retriable, sha256Of, uploadFiles, UploadError } from './lib/releaseUpload'
import { winReleaseFiles } from './lib/winRelease'

// The upload of a release's Windows files, against a stand-in for GitHub on loopback: no request here leaves the
// machine, and no real release is read or touched.
const VERSION = '1.0.9'
const TAG = `v${VERSION}`
const REPO = 'LandonDev/docket'
const names = winReleaseFiles(VERSION)

let dir = ''
let gh: StandIn | null = null
afterEach(async () => {
  await gh?.close()
  gh = null
  if (dir) rmSync(dir, { recursive: true, force: true })
  dir = ''
})

/** A dist/ with the four files, latest.yml naming the installer as electron-builder writes it. */
function dist(): { dir: string; installer: string; blockmap: string; zip: string; feed: string } {
  dir = mkdtempSync(join(tmpdir(), 'tc-upload-test-'))
  const at = (name: string): string => join(dir, name)
  const installer = Buffer.from('MZ'.repeat(4000))
  writeFileSync(at(names.installer), installer)
  writeFileSync(at(names.blockmap), 'blockmap')
  writeFileSync(at(names.zip), 'PK'.repeat(3000))
  const sha512 = createHash('sha512').update(installer).digest('base64')
  writeFileSync(at(names.feed), `version: ${VERSION}\nfiles:\n  - url: ${names.installer}\n    sha512: ${sha512}\n    size: ${installer.length}\npath: ${names.installer}\nsha512: ${sha512}\nreleaseDate: '2026-12-19T08:00:00.000Z'\n`)
  return { dir, installer: at(names.installer), blockmap: at(names.blockmap), zip: at(names.zip), feed: at(names.feed) }
}

async function standIn(opts: { draft?: boolean; latest?: string } = {}): Promise<StandIn> {
  gh = await githubStandIn({ tag: TAG, ...opts })
  return gh
}

const quick = (server: StandIn, waits: number[] = []) => ({
  api: server.url,
  token: 'stand-in',
  sleep: async (ms: number) => void waits.push(ms)
})
const uploads = (server: StandIn): string[] => server.asked.filter((line) => line.startsWith('POST upload ')).map((line) => line.slice('POST upload '.length))

describe('the upload of a release file', () => {
  it('tries a 408 on the installer again after a wait, and the file is then there, whole', async () => {
    const d = dist()
    const server = await standIn()
    server.faults.set(names.installer, [408])
    const waits: number[] = []
    const lines: string[] = []
    const done = await uploadFiles({ repo: REPO, tag: TAG, files: [d.installer, d.blockmap, d.zip], last: [d.feed] }, { ...quick(server, waits), log: (line) => lines.push(line) })
    expect(done.map((f) => [f.name, f.tries])).toEqual([
      [names.installer, 2],
      [names.blockmap, 1],
      [names.zip, 1],
      [names.feed, 1]
    ])
    expect(waits).toEqual([2000])
    expect(uploads(server)).toEqual([names.installer, names.installer, names.blockmap, names.zip, names.feed])
    expect(server.files.get(names.installer)!.bytes.equals(readFileSync(d.installer))).toBe(true)
    expect(lines[0]).toBe(`${names.installer}: GitHub answered 408: Request Timeout; trying again (try 2 of 6)`)
    expect(lines[1]).toMatch(new RegExp(`^${names.installer.replaceAll('.', '\\.')}: uploaded and checked \\(8000 bytes, sha256 [0-9a-f]{12}, try 2\\)$`))
  })

  it('tries a 503, a 429 and a dropped connection too, the wait doubling each time', async () => {
    const d = dist()
    const server = await standIn()
    server.faults.set(names.zip, [503, 429, 'drop'])
    const waits: number[] = []
    const [zip] = await uploadFiles({ repo: REPO, tag: TAG, files: [d.zip] }, quick(server, waits))
    expect(zip.tries).toBe(4)
    expect(waits).toEqual([2000, 4000, 8000])
    expect([408, 429, 500, 502, 503, 504].every(retriable)).toBe(true)
    expect([400, 401, 403, 404, 422].some(retriable)).toBe(false)
  })

  it('sends the feed file last, and never when a file it names did not get there', async () => {
    const d = dist()
    const server = await standIn()
    // The caller's order is kept, and `last` goes after all of it.
    await uploadFiles({ repo: REPO, tag: TAG, files: [d.zip, d.installer, d.blockmap], last: [d.feed] }, quick(server))
    expect(uploads(server)).toEqual([names.zip, names.installer, names.blockmap, names.feed])

    await gh!.close()
    const broken = await standIn()
    broken.faults.set(names.installer, [503, 503, 503, 503, 503, 503])
    await expect(uploadFiles({ repo: REPO, tag: TAG, files: [d.installer, d.blockmap, d.zip], last: [d.feed] }, quick(broken))).rejects.toThrow(
      `the upload of ${names.installer} failed 6 times: GitHub answered 503: Server Error`
    )
    expect(uploads(broken)).toEqual(Array(6).fill(names.installer))
    expect(broken.files.has(names.feed)).toBe(false)
    // So the Windows half reads as not there: no install is offered a feed whose installer is missing.
    expect(await halfOf(VERSION, 'latest.yml', { web: broken.url })).toBe('absent')
  })

  it('removes a half-sent file a timed-out try left behind before it sends again', async () => {
    const d = dist()
    const server = await standIn()
    server.faults.set(names.installer, ['partial'])
    const [installer] = await uploadFiles({ repo: REPO, tag: TAG, files: [d.installer] }, quick(server))
    expect(installer.tries).toBe(2)
    expect(server.asked.filter((line) => /^(POST upload|DELETE) /.test(line))).toEqual([`POST upload ${names.installer}`, `DELETE ${names.installer}`, `POST upload ${names.installer}`])
    expect(server.files.get(names.installer)!.state).toBe('uploaded')
  })

  it('checks the size and the sha256 GitHub holds, and sends a short file again', async () => {
    const d = dist()
    const server = await standIn()
    server.faults.set(names.installer, ['short'])
    const lines: string[] = []
    const [installer] = await uploadFiles({ repo: REPO, tag: TAG, files: [d.installer] }, { ...quick(server), log: (line) => lines.push(line) })
    expect(installer).toEqual({ name: names.installer, size: 8000, sha256: await sha256Of(d.installer), tries: 2 })
    expect(lines[0]).toBe(`${names.installer}: GitHub holds 4000 bytes of 8000; trying again (try 2 of 6)`)
    expect(server.files.get(names.installer)!.bytes.length).toBe(8000)
  })

  it('reads the file back and hashes it when GitHub gives no digest', async () => {
    const d = dist()
    const server = await standIn()
    server.faults.set(names.zip, ['no-digest'])
    const [zip] = await uploadFiles({ repo: REPO, tag: TAG, files: [d.zip] }, quick(server))
    expect(zip.tries).toBe(1)
    expect(server.asked).toContain(`GET bytes ${names.zip}`)
  })

  it('leaves a file the release already holds whole, and replaces one that differs', async () => {
    const d = dist()
    const server = await standIn()
    await uploadFiles({ repo: REPO, tag: TAG, files: [d.installer, d.zip] }, quick(server))
    writeFileSync(d.zip, 'PK'.repeat(3001))
    server.asked.length = 0
    const again = await uploadFiles({ repo: REPO, tag: TAG, files: [d.installer, d.zip] }, quick(server))
    expect(again.map((f) => f.tries)).toEqual([0, 1])
    expect(server.asked.filter((line) => /^(POST upload|DELETE) /.test(line))).toEqual([`DELETE ${names.zip}`, `POST upload ${names.zip}`])
  })

  it("fails at once on an answer another try would not change, with GitHub's words", async () => {
    const d = dist()
    const server = await standIn()
    server.faults.set(names.installer, [403])
    const waits: number[] = []
    const failed = uploadFiles({ repo: REPO, tag: TAG, files: [d.installer], last: [d.feed] }, quick(server, waits))
    await expect(failed).rejects.toBeInstanceOf(UploadError)
    await expect(failed).rejects.toThrow(`the upload of ${names.installer} failed: GitHub answered 403: Forbidden`)
    expect(uploads(server)).toEqual([names.installer])
    expect(waits).toEqual([])
  })

  it('adds files only to a published release', async () => {
    const draft = await standIn({ draft: true })
    await expect(publishedRelease(REPO, TAG, quick(draft))).rejects.toThrow(`${TAG} is not a published release`)
    await expect(uploadFiles({ repo: REPO, tag: TAG, files: [] }, quick(draft))).rejects.toThrow(`${TAG} is not a published release`)
  })

  it('removes a feed file already on the release first when a file it names is sent again, and sends it last', async () => {
    const d = dist()
    const server = await standIn()
    await uploadFiles({ repo: REPO, tag: TAG, files: [d.installer, d.blockmap, d.zip], last: [d.feed] }, quick(server))
    // Another build's installer: the feed on the release names the old one until it is gone.
    writeFileSync(d.installer, Buffer.from('MZ'.repeat(4001)))
    server.asked.length = 0
    const lines: string[] = []
    await uploadFiles({ repo: REPO, tag: TAG, files: [d.installer, d.blockmap, d.zip], last: [d.feed] }, { ...quick(server), log: (l) => lines.push(l) })
    const acts = server.asked.filter((line) => /^(POST upload|DELETE) /.test(line))
    expect(acts).toEqual([`DELETE ${names.feed}`, `DELETE ${names.installer}`, `POST upload ${names.installer}`, `POST upload ${names.feed}`])
    expect(lines[0]).toBe(`${names.feed}: removed first, since a file it names is sent again; it goes up last`)

    // Every file it names already there and whole: the feed stays.
    server.asked.length = 0
    await uploadFiles({ repo: REPO, tag: TAG, files: [d.installer, d.blockmap, d.zip], last: [d.feed] }, quick(server))
    expect(server.asked.filter((line) => /^(POST upload|DELETE) /.test(line))).toEqual([])
  })

  it("stops, removing nothing, when another pass's file appears on the release while this one uploads", async () => {
    const d = dist()
    const server = await standIn()
    // The Mac's own pass puts its zip up just after this run's installer.
    server.afterUpload = (name) => {
      if (name !== names.installer) return
      server.files.set(names.zip, { id: 950, name: names.zip, bytes: Buffer.from('PK another build'), state: 'uploaded', digest: true, at: Date.now() })
    }
    await expect(uploadFiles({ repo: REPO, tag: TAG, files: [d.installer, d.blockmap, d.zip], last: [d.feed] }, { ...quick(server) }).then(() => 'went on')).resolves.toBe('went on')
    // Without the guard it replaced that zip; with it, the run stops and the zip stays the other pass's.
    await gh!.close()
    const guarded = await standIn()
    guarded.afterUpload = (name) => {
      if (name !== names.installer) return
      guarded.files.set(names.zip, { id: 950, name: names.zip, bytes: Buffer.from('PK another build'), state: 'uploaded', digest: true, at: Date.now() })
    }
    await expect(uploadFiles({ repo: REPO, tag: TAG, files: [d.installer, d.blockmap, d.zip], last: [d.feed], recentMs: 600_000 }, quick(guarded))).rejects.toThrow(
      new RegExp(`^${names.zip.replaceAll('.', '\\.')} was added to the release \\d+ s ago by another pass, which may still be uploading: stopped, and nothing of that pass removed$`)
    )
    expect(guarded.asked.filter((line) => line.startsWith('DELETE '))).toEqual([])
    expect(guarded.files.get(names.zip)!.bytes.toString()).toBe('PK another build')
    expect(guarded.files.has(names.feed)).toBe(false)
  })

  it('still removes its own half-sent part, and an old file of another pass, under the guard', async () => {
    const d = dist()
    const server = await standIn()
    server.faults.set(names.installer, ['partial'])
    server.files.set(names.zip, { id: 960, name: names.zip, bytes: Buffer.from('PK old'), state: 'uploaded', digest: true, at: Date.now() - 3_600_000 })
    const done = await uploadFiles({ repo: REPO, tag: TAG, files: [d.installer, d.zip], recentMs: 600_000 }, quick(server))
    expect(done.map((f) => f.tries)).toEqual([2, 1])
    expect(server.asked.filter((line) => line.startsWith('DELETE '))).toEqual([`DELETE ${names.installer}`, `DELETE ${names.zip}`])
  })

  it('puts Latest back when adding files moved it', async () => {
    const d = dist()
    const server = await standIn({ latest: 'v1.0.10' })
    server.movesLatestOn = names.feed
    const before = await latestRelease(REPO, quick(server))
    expect(before?.tag_name).toBe('v1.0.10')
    await uploadFiles({ repo: REPO, tag: TAG, files: [d.installer], last: [d.feed] }, quick(server))
    expect(server.latest).toBe(TAG)
    expect(await keepLatest(REPO, before, quick(server))).toBe(`Latest moved to ${TAG}; put back on v1.0.10`)
    expect(server.madeLatest).toEqual(['v1.0.10'])
    expect(await keepLatest(REPO, before, quick(server))).toBeNull()
  })
})

// release-publish-win.sh itself, on its upload-only path, in a scratch repo at a scratch tag, against the stand-in.
const bunDir = [join(homedir(), '.bun', 'bin'), ...(process.env.PATH ?? '').split(delimiter)].find((p) => p && existsSync(join(p, 'bun')))
describe.skipIf(!bunDir)('release-publish-win.sh --upload-only', () => {
  /** A repo of one commit tagged v1.0.9 whose scripts/ and src/ are this checkout's. */
  function scratchRepo(): string {
    const repo = join(dir, 'repo')
    mkdirSync(repo)
    writeFileSync(join(repo, 'package.json'), `{\n  "name": "docket",\n  "version": "${VERSION}",\n  "private": true\n}\n`)
    for (const linked of ['scripts', 'src', 'node_modules']) symlinkSync(resolve(__dirname, '..', linked), join(repo, linked))
    const git = (...args: string[]): void => void execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' })
    git('init', '-q')
    git('add', 'package.json')
    git('commit', '-q', '--no-verify', '-m', 'release: v9')
    git('tag', TAG)
    return repo
  }
  // Not spawnSync: the stand-in answers from this process, so its loop must stay free while the script runs.
  const run = (repo: string, server: StandIn, args: string[]): Promise<{ status: number | null; out: string }> => {
    const env: NodeJS.ProcessEnv = { PATH: `${bunDir}${delimiter}/usr/bin${delimiter}/bin`, HOME: dir, TMPDIR: dir, TEMP_CODE_RELEASE_API: server.url, TEMP_CODE_RELEASE_WEB: server.url, TEMP_CODE_UPLOAD_BACKOFF_MS: '1' }
    return new Promise((done) => {
      const child = spawn('sh', [join(repo, 'scripts', 'release-publish-win.sh'), ...args], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] })
      let out = ''
      child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()))
      child.stderr.on('data', (chunk: Buffer) => (out += chunk.toString()))
      child.on('close', (status) => done({ status, out }))
    })
  }

  it('uploads the four files through a 408, the feed file last, and says so in its phase lines', { timeout: 150_000 }, async () => {
    const d = dist()
    const server = await standIn()
    server.faults.set(names.installer, [408])
    const repo = scratchRepo()
    const { status, out } = await run(repo, server, ['--upload-only', '--dist', d.dir])
    expect(out).toContain('phase › windows')
    expect(out).toContain(`windows: ${names.installer}: GitHub answered 408: Request Timeout; trying again (try 2 of 6)`)
    expect(out).toContain('phase ✓ windows')
    expect(status).toBe(0)
    expect(uploads(server)).toEqual([names.installer, names.installer, names.blockmap, names.zip, names.feed])
    expect(await halfOf(VERSION, 'latest.yml', { web: server.url })).toBe('live')

    // A second run finds the Windows files there: nothing is uploaded twice.
    server.asked.length = 0
    const again = await run(repo, server, ['--upload-only', '--dist', d.dir])
    expect(again.status).toBe(0)
    expect(again.out).toContain(`windows: ${TAG} already has its Windows files; nothing built or uploaded`)
    expect(uploads(server)).toEqual([])
  })

  it('says a failed upload in one proof line and exits 1, the feed file never sent', { timeout: 150_000 }, async () => {
    const d = dist()
    const server = await standIn()
    server.faults.set(names.zip, [403])
    const repo = scratchRepo()
    const { status, out } = await run(repo, server, ['--upload-only', '--dist', d.dir])
    expect(status).toBe(1)
    expect(out).toContain('phase ✗ windows')
    expect(out).toMatch(new RegExp(`proof ✗ windows the upload of ${names.zip.replaceAll('.', '\\.')} failed: GitHub answered 403: Forbidden, log .*windows\\.log`))
    expect(server.files.has(names.feed)).toBe(false)
  })

  it("uploads nothing when the Mac's own pass adds the files while this one builds", { timeout: 150_000 }, async () => {
    const d = dist()
    const server = await standIn()
    const repo = scratchRepo()
    // The first read finds no Windows half; the Mac's pass then puts its four files up, as it would mid-build.
    let reads = 0
    server.afterPublic = (line) => {
      if (line !== `GET download ${names.feed}` || ++reads !== 1) return
      for (const [file, name] of [[d.installer, names.installer], [d.blockmap, names.blockmap], [d.zip, names.zip], [d.feed, names.feed]] as const)
        server.files.set(name, { id: 900 + server.files.size, name, bytes: readFileSync(file), state: 'uploaded', digest: true })
    }
    const { status, out } = await run(repo, server, ['--upload-only', '--dist', d.dir])
    expect(status).toBe(0)
    expect(out).toContain(`windows: ${TAG} already has its Windows files; another pass added them while this one built; nothing uploaded`)
    expect(uploads(server)).toEqual([])
    expect(server.asked.filter((line) => line.startsWith('DELETE '))).toEqual([])
  })

  it('stops, building and uploading nothing, when the release cannot be read', { timeout: 150_000 }, async () => {
    const d = dist()
    const server = await standIn()
    server.down = true
    const repo = scratchRepo()
    const { status, out } = await run(repo, server, ['--upload-only', '--dist', d.dir])
    expect(status).toBe(1)
    expect(out).toMatch(/proof ✗ windows the release's Windows files could not be read \(latest\.yml of v1\.0\.9 is out of reach\); nothing built or uploaded, log /)
    expect(uploads(server)).toEqual([])
  })

  it('refuses a release still in draft, and a dist that does not hold the four files', { timeout: 150_000 }, async () => {
    const d = dist()
    const draft = await standIn({ draft: true })
    const repo = scratchRepo()
    const first = await run(repo, draft, ['--upload-only', '--dist', d.dir])
    expect(first.status).toBe(1)
    expect(first.out).toContain(`proof ✗ windows ${TAG} is not a published release`)
    await gh!.close()
    const server = await standIn()
    rmSync(d.zip)
    const second = await run(repo, server, ['--upload-only', '--dist', d.dir])
    expect(second.status).toBe(1)
    expect(second.out).toContain(`proof ✗ windows --upload-only: ${d.dir} does not hold ${VERSION}'s four files as latest.yml names them`)
    expect(uploads(server)).toEqual([])
  })
})
