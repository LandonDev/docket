import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { halfOf, parseFeedFile } from '../src/shared/releaseFeed'
import { createHash } from 'node:crypto'
import { githubStandIn, type StandIn } from './lib/githubStandIn'
import { CLAIM_FILE, claimLabel, ClaimLost, claimOf, Claims, claimWords } from './lib/releaseClaim'
import { winReleaseFiles } from './lib/winRelease'

// Two passes at one release's Windows files, against a stand-in for GitHub on loopback: no request here leaves the
// machine, and no real release or tag is read or touched.
const VERSION = '1.0.9'
const TAG = `v${VERSION}`
const REPO = 'LandonDev/docket'
const names = winReleaseFiles(VERSION)
const set = Object.values(names)

let dir = ''
let gh: StandIn | null = null
const children: ChildProcess[] = []
const signal = (child: ChildProcess, sig: NodeJS.Signals): void => {
  try {
    process.kill(-child.pid!, sig)
  } catch {
    // gone already
  }
}
afterEach(async () => {
  for (const child of children.splice(0)) if (child.exitCode === null) signal(child, 'SIGKILL')
  await gh?.close()
  gh = null
  if (dir) rmSync(dir, { recursive: true, force: true })
  dir = ''
})

describe('a claim on a release', () => {
  const claims = (server: StandIn, staleMs = 60_000): Claims => new Claims(REPO, TAG, { api: server.url, token: 'stand-in', sleep: async () => {}, staleMs })

  it('says who, since when, last alive and the installer it will upload, in its label', () => {
    const at = Date.parse('2026-12-24T12:00:00Z')
    const claim = { who: 'a Mac', id: '3f9c1a', since: at, alive: at + 240_000, sha512: 'abc/+==' }
    const label = claimLabel(claim)
    expect(label).toBe('Windows files: a Mac 3f9c1a · since 2026-12-24T12:00:00Z · alive 2026-12-24T12:04:00Z · sha512 abc/+==')
    expect(claimOf({ id: 5, name: CLAIM_FILE, size: 1, label })).toEqual({ asset: 5, ...claim })
    expect(claimOf({ id: 5, name: CLAIM_FILE, size: 1, label: claimLabel({ ...claim, sha512: null }) }).sha512).toBeNull()
    expect(claimWords({ asset: 5, ...claim }, at + 260_000)).toBe('a Mac, since 12:00:00 UTC, last heard from 20s ago')
    // A label nobody can read counts from when the file was made, so it goes stale too.
    expect(claimOf({ id: 5, name: CLAIM_FILE, size: 1, label: null, created_at: '2026-12-24T12:00:00Z' })).toMatchObject({ who: 'another computer', alive: at })
  })

  it('goes to one of two passes that ask at once, and to the other when it is given up', async () => {
    gh = await githubStandIn({ tag: TAG })
    const [a, b] = await Promise.all([claims(gh).take('a Mac'), claims(gh).take('the box')])
    expect([a.got, b.got].sort()).toEqual(['held', 'mine'])
    const mine = a.got === 'mine' ? a.claim : b.got === 'mine' ? b.claim : null
    await claims(gh).drop(mine!.asset)
    expect((await claims(gh).take('the box')).got).toBe('mine')
  })

  it('is taken over by one pass when it goes silent, and its first owner stops at its next beat', async () => {
    gh = await githubStandIn({ tag: TAG })
    const first = await claims(gh).take('a Mac')
    if (first.got !== 'mine') throw new Error('not claimed')
    gh.files.get(CLAIM_FILE)!.label = claimLabel({ ...first.claim, alive: Date.now() - 61_000 })
    const both = await Promise.all([claims(gh).take('the box'), claims(gh).take('a PC')])
    expect(both.map((t) => t.got).sort()).toEqual(['held', 'mine'])
    await expect(claims(gh).beat(first.claim)).rejects.toBeInstanceOf(ClaimLost)
    await expect(claims(gh).open(first.claim.asset)).rejects.toBeInstanceOf(ClaimLost)
  })

  it('is one claim still when the send that made it seemed to fail, or left an empty file behind', async () => {
    gh = await githubStandIn({ tag: TAG })
    gh.faults.set(CLAIM_FILE, ['partial', 503])
    const took = await claims(gh).take('the box')
    expect(took).toMatchObject({ got: 'mine', from: null })
    expect(claimOf({ id: 1, name: CLAIM_FILE, size: 1, label: gh.files.get(CLAIM_FILE)!.label }).who).toBe('the box')
  })
})

// release-publish-win.sh itself, twice, each in a clone of its own that "builds" files no other build makes.
const bunDir = [join(homedir(), '.bun', 'bin'), ...(process.env.PATH ?? '').split(delimiter)].find((p) => p && existsSync(join(p, 'bun')))
/** By hand: TEMP_CODE_CLAIM_PROOF=all runs every order; =real too, at the app's own bounds, a pass of ten minutes and
 *  starts 0 s, 30 s and 9 min apart (one `-t` name a process, side by side: each is ten to twenty minutes). */
const ALL = !!process.env.TEMP_CODE_CLAIM_PROOF
const REAL = process.env.TEMP_CODE_CLAIM_PROOF === 'real'
const T = REAL ? { build: 420_000, upload: 90_000, late: 30_000, later: 540_000, stale: 300_000, limit: 40 * 60_000 } : { build: 1_500, upload: 400, late: 1_000, later: 4_000, stale: 8_000, limit: 90_000 }

describe.skipIf(!bunDir)("two passes at one release's Windows files", () => {
  /** The stand-in with a slow upload, and a watch on it: no moment may offer an install a feed whose installer is another's. */
  async function release(): Promise<{ server: StandIn; mixed: string[] }> {
    dir = mkdtempSync(join(tmpdir(), 'tc-claim-test-'))
    const server = (gh = await githubStandIn({ tag: TAG }))
    server.slow = (name) => (name === names.installer || name === names.zip ? T.upload : name === CLAIM_FILE ? 0 : T.upload / 10)
    const mixed: string[] = []
    server.afterUpload = (name) => {
      const feed = server.files.get(names.feed)
      if (feed && whole(server) !== 'whole') mixed.push(name)
    }
    return { server, mixed }
  }
  /** Which build each file came from: "whole" when all four are one build's and the feed names that installer. */
  function whole(server: StandIn): string {
    const files = set.map((name) => server.files.get(name)?.bytes)
    if (files.some((b) => !b)) return `missing ${set.filter((n) => !server.files.has(n)).join(', ')}`
    const builds = files.map((b) => /build:(\S+)/.exec(b!.toString())?.[1])
    const installer = server.files.get(names.installer)!.bytes
    const feed = parseFeedFile(server.files.get(names.feed)!.bytes.toString())
    if (feed.size !== installer.length || feed.sha512 !== createHash('sha512').update(installer).digest('base64')) return 'latest.yml names another installer'
    return new Set(builds).size === 1 ? 'whole' : `mixed: ${builds.join(', ')}`
  }
  const from = (server: StandIn, name: string): string | undefined => /build:(\w+)-/.exec(server.files.get(name)?.bytes.toString() ?? '')?.[1]
  function clone(who: string): string {
    const repo = join(dir, who)
    mkdirSync(join(repo, 'scripts'), { recursive: true })
    writeFileSync(join(repo, 'package.json'), `{\n  "name": "docket",\n  "version": "${VERSION}",\n  "private": true\n}\n`)
    for (const linked of ['src', 'node_modules']) symlinkSync(resolve(__dirname, '..', linked), join(repo, linked))
    for (const entry of readdirSync(__dirname)) if (entry !== 'release-win.ts') symlinkSync(join(__dirname, entry), join(repo, 'scripts', entry))
    // The build's stand-in: it takes its time, and no two builds make the same installer, nor one of the same size.
    writeFileSync(
      join(repo, 'scripts', 'release-win.ts'),
      `import { createHash, randomBytes } from 'node:crypto'
import { appendFileSync, writeFileSync } from 'node:fs'
const dist = process.argv[process.argv.indexOf('--dist') + 1]
const id = '${who}-' + randomBytes(4).toString('hex')
appendFileSync(${JSON.stringify(join(dir, 'builds'))}, id + '\\n')
await new Promise((done) => setTimeout(done, ${T.build}))
const exe = Buffer.concat([Buffer.from('MZ build:' + id + ' '), randomBytes(20000 + randomBytes(1)[0])])
const sha = createHash('sha512').update(exe).digest('base64')
writeFileSync(dist + '/${names.installer}', exe)
writeFileSync(dist + '/${names.blockmap}', 'build:' + id)
writeFileSync(dist + '/${names.zip}', Buffer.concat([Buffer.from('PK build:' + id + ' '), randomBytes(9000)]))
writeFileSync(dist + '/${names.feed}', 'version: ${VERSION}\\nfiles:\\n  - url: ${names.installer}\\n    sha512: ' + sha + '\\n    size: ' + exe.length + '\\npath: ${names.installer}\\nsha512: ' + sha + '\\n# build:' + id + '\\n')
`
    )
    const git = (...args: string[]): void => void execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' })
    git('init', '-q')
    git('add', 'package.json')
    git('commit', '-q', '--no-verify', '-m', 'release: v9')
    git('tag', TAG)
    return repo
  }
  interface Pass {
    child: ChildProcess
    out: () => string
    done: Promise<number | null>
  }
  function pass(server: StandIn, who: 'mac' | 'box', args: string[] = []): Pass {
    const repo = existsSync(join(dir, who)) ? join(dir, who) : clone(who)
    const env: NodeJS.ProcessEnv = {
      PATH: `${bunDir}${delimiter}/usr/bin${delimiter}/bin`,
      HOME: dir,
      TMPDIR: dir,
      TEMP_CODE_RELEASE_API: server.url,
      TEMP_CODE_RELEASE_WEB: server.url,
      TEMP_CODE_CLAIM_WHO: who === 'mac' ? 'a Mac' : 'the box',
      ...(REAL ? {} : { TEMP_CODE_UPLOAD_BACKOFF_MS: '50', TEMP_CODE_CLAIM_BEAT_MS: '500', TEMP_CODE_CLAIM_STALE_MS: String(T.stale) })
    }
    const child = spawn('sh', [join(repo, 'scripts', 'release-publish-win.sh'), '--built', ...args], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
    children.push(child)
    let out = ''
    child.stdout!.on('data', (chunk: Buffer) => (out += chunk.toString()))
    child.stderr!.on('data', (chunk: Buffer) => (out += chunk.toString()))
    return { child, out: () => out, done: new Promise((done) => child.on('close', (code) => done(code))) }
  }
  const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))
  const builds = (): string[] => readFileSync(join(dir, 'builds'), 'utf8').trim().split('\n').map((l) => l.split('-')[0])
  async function until(what: () => boolean, ms = T.limit): Promise<void> {
    for (const end = Date.now() + ms; !what(); await pause(20)) if (Date.now() > end) throw new Error('never came')
  }
  async function good(server: StandIn, mixed: string[]): Promise<void> {
    expect(whole(server)).toBe('whole')
    expect(await halfOf(VERSION, 'latest.yml', { web: server.url, verify: true })).toBe('live')
    expect(mixed).toEqual([])
    // The claim is gone with the pass that held it.
    expect([...server.files.keys()].sort()).toEqual([...set].sort())
  }

  const STARTS = [0, T.late, T.later]
  for (const [first, second] of [['mac', 'box'], ['box', 'mac']] as const)
    for (const gap of STARTS)
      it.skipIf(!ALL && (first === 'mac') === (gap === T.late))(`${first} first, ${second} ${Math.round(gap / 1000)}s after: one build, one matching set`, { timeout: T.limit }, async () => {
        const { server, mixed } = await release()
        // As they run: the Mac's steps aside (release-publish.sh), the box's waits.
        const args = (who: string): string[] => (who === 'mac' ? ['--step-aside'] : [])
        clone('mac')
        clone('box')
        const a = pass(server, first, args(first))
        await pause(gap)
        const b = pass(server, second, args(second))
        expect(await Promise.all([a.done, b.done])).toEqual([0, 0])
        await good(server, mixed)
        expect(builds(), a.out() + b.out()).toHaveLength(1)
        const lines = a.out() + b.out()
        expect(lines.match(/^windows: v1\.0\.9's four files are live, and the installer is the one latest\.yml names/gm)).toHaveLength(1)
        expect(lines).toMatch(/^windows: v1\.0\.9 already has its Windows files; |^phase – windows left to the box, since /m)
      })

  for (const [when, reached] of [
    ['while it builds', (s: StandIn) => existsSync(join(dir, 'builds')) && s.files.has(CLAIM_FILE)],
    ['with its installer up', (s: StandIn) => s.files.has(names.installer)],
    ['as it sends latest.yml', (s: StandIn) => s.asked.includes(`POST upload ${names.feed}`)]
  ] as const)
    it.skipIf(!ALL && when === 'while it builds')(`a pass killed ${when}: the other takes its claim over once it is silent, and all four files are its own`, { timeout: T.limit }, async () => {
      const { server, mixed } = await release()
      clone('box')
      // Its latest.yml never gets there, whenever the kill lands.
      server.faults.set(names.feed, ['drop'])
      const mac = pass(server, 'mac', ['--step-aside'])
      await until(() => reached(server))
      if (!server.asked.includes(`POST upload ${names.feed}`)) server.faults.delete(names.feed)
      signal(mac.child, 'SIGKILL')
      await mac.done
      expect(server.files.has(CLAIM_FILE)).toBe(true)
      const box = pass(server, 'box')
      expect(await box.done).toBe(0)
      await good(server, mixed)
      expect(from(server, names.zip)).toBe('box')
      expect(box.out()).toMatch(/windows: a Mac, since \S+ UTC, last heard from \d+s ago, is making them: waiting for that pass/)
      expect(box.out()).toMatch(/windows: a Mac, since .* ago, did not finish: taken over here, and all four files go up from this build/)
    })

  it('a pass frozen in its upload and taken over touches nothing more when it wakes', { timeout: T.limit }, async () => {
    const { server, mixed } = await release()
    clone('box')
    const mac = pass(server, 'mac', ['--step-aside'])
    await until(() => server.files.has(names.installer))
    signal(mac.child, 'SIGSTOP')
    const box = pass(server, 'box')
    await until(() => /taken over here/.test(box.out()) && from(server, names.installer) === 'box')
    signal(mac.child, 'SIGCONT')
    expect(await Promise.all([mac.done, box.done])).toEqual([0, 0])
    await good(server, mixed)
    expect(from(server, names.installer)).toBe('box')
    expect(mac.out()).toContain("windows: another pass took the release's Windows files over; this one stopped there")
    expect(mac.out()).toMatch(/phase – windows left to the box, since |already has its Windows files; the pass that took them over added them/)
  })

  it('a pass killed after its latest.yml got there leaves a whole release: nothing is built again, and its claim is cleared', { timeout: T.limit }, async () => {
    const { server, mixed } = await release()
    clone('box')
    const mac = pass(server, 'mac', ['--step-aside'])
    await until(() => server.asked.includes(`POST upload ${names.feed}`))
    signal(mac.child, 'SIGKILL')
    await mac.done
    const box = pass(server, 'box')
    expect(await box.done).toBe(0)
    expect(box.out()).toContain(`windows: ${TAG} already has its Windows files; nothing built or uploaded`)
    await good(server, mixed)
    expect(builds()).toEqual(['mac'])
  })

  it('a pass told to stop gives its claim up, and the next one starts at once', { timeout: T.limit }, async () => {
    const { server, mixed } = await release()
    const mac = pass(server, 'mac', ['--step-aside'])
    await until(() => server.files.has(CLAIM_FILE) && existsSync(join(dir, 'builds')))
    signal(mac.child, 'SIGTERM')
    await mac.done
    expect(server.files.has(CLAIM_FILE)).toBe(false)
    const box = pass(server, 'box')
    expect(await box.done).toBe(0)
    expect(box.out()).not.toContain('waiting for that pass')
    await good(server, mixed)
  })

  it('one that builds beside the publish owns the draft: another waits, and nothing goes up before the release is live', { timeout: T.limit }, async () => {
    const { server, mixed } = await release()
    server.draft = true
    // The box's clone has no tag yet, as at a release still being cut: it is fetched once the release is live.
    const box = clone('box')
    execFileSync('git', ['clone', '-q', '--bare', box, join(dir, 'origin.git')], { stdio: 'ignore' })
    execFileSync('git', ['-C', box, 'tag', '-d', TAG], { stdio: 'ignore' })
    execFileSync('git', ['-C', box, 'remote', 'add', 'origin', join(dir, 'origin.git')], { stdio: 'ignore' })
    const early = pass(server, 'box', ['--ahead'])
    await until(() => /1\.0\.9's files are made; they go up once the release is live/.test(early.out()))
    await pause(300)
    expect([...server.files.keys()]).toEqual([CLAIM_FILE])
    server.draft = false
    const mac = pass(server, 'mac', ['--step-aside'])
    expect(await Promise.all([early.done, mac.done])).toEqual([0, 0])
    await good(server, mixed)
    expect(builds()).toEqual(['box'])
    expect(mac.out()).toMatch(/^phase – windows left to the box, since |already has its Windows files; /m)
  })

  it('one stopped before the release is live gives the draft its claim back, and puts nothing up', { timeout: T.limit }, async () => {
    const { server } = await release()
    server.draft = true
    const box = pass(server, 'box', ['--ahead'])
    await until(() => /files are made; they go up once/.test(box.out()))
    expect([...server.files.keys()]).toEqual([CLAIM_FILE])
    signal(box.child, 'SIGTERM')
    await box.done
    expect(server.files.size).toBe(0)
  })

  it('one a restart killed outright leaves its claim on the draft: the next run takes it over, and all four files are its own', { timeout: T.limit }, async () => {
    const { server, mixed } = await release()
    server.draft = true
    const cut = pass(server, 'box', ['--ahead'])
    await until(() => /files are made; they go up once/.test(cut.out()))
    signal(cut.child, 'SIGKILL')
    await cut.done
    expect([...server.files.keys()]).toEqual([CLAIM_FILE])
    server.draft = false
    const next = pass(server, 'box')
    expect(await next.done).toBe(0)
    await good(server, mixed)
    expect(next.out()).toMatch(/windows: the box, since .* ago, did not finish: taken over here, and all four files go up from this build/)
    expect(next.out().match(/^windows: v1\.0\.9's four files are live/gm)).toHaveLength(1)
  })

  it("v1.0.567's state, one build's installer beside another's latest.yml, is replaced whole at the next run", { timeout: T.limit }, async () => {
    const { server } = await release()
    const put = (name: string, text: string): void => void server.files.set(name, { id: 900 + server.files.size, name, bytes: Buffer.from(text), state: 'uploaded', digest: true })
    put(names.installer, 'MZ build:box-old '.padEnd(500, 'x'))
    put(names.blockmap, 'build:mac-old')
    put(names.zip, 'PK build:box-old')
    put(names.feed, `version: ${VERSION}\nfiles:\n  - url: ${names.installer}\n    sha512: abc==\n    size: 400\npath: ${names.installer}\nsha512: abc==\n# build:mac-old\n`)
    const box = pass(server, 'box')
    expect(await box.done).toBe(0)
    expect(box.out()).toContain(`the Windows files on ${TAG} do not match (${names.installer} is 500 bytes and latest.yml says 400): all four are replaced`)
    await good(server, [])
  })

  it('files changed under it after the upload are put right in the same run', { timeout: T.limit }, async () => {
    const { server } = await release()
    let once = false
    server.afterUpload = (name) => {
      if (name !== names.feed || once) return
      once = true
      const held = server.files.get(names.installer)!
      server.files.set(names.installer, { ...held, id: 990, bytes: Buffer.from('MZ build:other') })
    }
    const box = pass(server, 'box')
    expect(await box.done).toBe(0)
    expect(box.out()).toMatch(/windows: the release does not hold this build's set \(temp-code-1\.0\.9-setup\.exe on the release is 14 bytes, not this build's \d+\): repairing it now, round 2 of 3/)
    await good(server, [])
  })
})
