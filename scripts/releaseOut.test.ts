import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { githubStandIn, type StandIn } from './lib/githubStandIn'
import { bringOut, outAsset } from './lib/releaseOut'

// The out/ a release's publish built, taken from the release: a stand-in for GitHub on loopback, nothing real read.
const TAG = 'v1.0.9'
const SHA = 'c0ffee'.padEnd(40, '0')
const NAME = outAsset('1.0.9')
const sha256 = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex')

let dir = ''
let root = ''
let gh: StandIn | null = null
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-out-test-'))
  root = join(dir, 'tree')
  mkdirSync(join(root, 'out'), { recursive: true })
  writeFileSync(join(root, 'out', 'old.js'), 'old')
  writeFileSync(join(root, 'bun.lock'), 'lock')
})
afterEach(async () => {
  await gh?.close()
  gh = null
  rmSync(dir, { recursive: true, force: true })
})

/** A tarball as release-pack-out.sh makes it. */
function pack(manifest: Record<string, unknown> = {}, change: (at: string) => void = () => {}): Buffer {
  const at = mkdtempSync(join(dir, 'pack-'))
  for (const file of ['main/index.js', 'main/boot.js', 'main/gateway.js', 'preload/index.js', 'renderer/index.html', 'hosted/a.js']) {
    mkdirSync(join(at, 'out', file, '..'), { recursive: true })
    writeFileSync(join(at, 'out', file), file)
  }
  writeFileSync(join(at, 'package.json'), '{}')
  writeFileSync(join(at, 'build-manifest.json'), JSON.stringify({ version: '1.0.9', sha: SHA, lockfile: { sha256: sha256('lock') }, ...manifest }))
  change(at)
  execFileSync('tar', ['-czf', `${at}.tgz`, '-C', at, '.'], { env: { ...process.env, COPYFILE_DISABLE: '1' } })
  return readFileSync(`${at}.tgz`)
}

const put = (server: StandIn, bytes: Buffer, sum = `${sha256(bytes)}  ${NAME}\n`): void => {
  let id = 50 + server.files.size
  for (const [name, data] of [[NAME, bytes], [`${NAME}.sha256`, Buffer.from(sum)]] as const) server.files.set(name, { id: id++, name, bytes: data, state: 'uploaded', digest: true })
}
const bring = (server: StandIn, waitMs = 0, sleep = async (): Promise<void> => {}): Promise<void> =>
  bringOut({ repo: 'LandonDev/docket', tag: TAG, sha: SHA, root, waitMs }, { api: server.url, token: 't', sleep })
const kept = (): boolean => existsSync(join(root, 'out', 'old.js')) && !existsSync(join(root, 'out', 'main'))

describe("a release's own out/", () => {
  it("is laid into the tree from a draft, in place of what was there, and nothing else of the tarball is", async () => {
    gh = await githubStandIn({ tag: TAG, draft: true })
    put(gh, pack())
    await bring(gh)
    expect(readFileSync(join(root, 'out/main/index.js'), 'utf8')).toBe('main/index.js')
    expect(existsSync(join(root, 'out/old.js'))).toBe(false)
    expect(existsSync(join(root, 'package.json'))).toBe(false)
  })

  it('is waited for: no release yet, then a draft without it, then half of it', async () => {
    const server = (gh = await githubStandIn({ tag: TAG, draft: true }))
    server.absent = true
    const bytes = pack()
    let looks = 0
    await bring(server, 60_000, async () => {
      looks++
      if (looks === 1) server.absent = false
      if (looks === 2) server.files.set(NAME, { id: 9, name: NAME, bytes: Buffer.alloc(0), state: 'starter', digest: false })
      if (looks === 3) put(server, bytes)
    })
    expect(looks).toBe(3)
    expect(existsSync(join(root, 'out/main/index.js'))).toBe(true)
  })

  it('is given up on at the end of the wait, and at once for a published release that never had it', async () => {
    gh = await githubStandIn({ tag: TAG, draft: true })
    await expect(bring(gh)).rejects.toThrow(`${TAG} holds no ${NAME}`)
    await gh.close()
    gh = await githubStandIn({ tag: TAG })
    await expect(bring(gh, 60_000, () => Promise.reject(new Error('waited')))).rejects.toThrow(`${TAG} is published without its ${NAME}`)
    expect(kept()).toBe(true)
  })

  it.each<[string, () => { bytes: Buffer; sum?: string }, string]>([
    ['another file than its .sha256 names', () => ({ bytes: pack(), sum: `${'0'.repeat(64)}  ${NAME}\n` }), 'not 000000000000'],
    ['another commit (the one before the bump)', () => ({ bytes: pack({ sha: 'beef'.repeat(10) }) }), 'it was built from beefbeefbe, not c0ffee0000'],
    ['another version', () => ({ bytes: pack({ version: '1.0.8' }) }), 'it is 1.0.8, not 1.0.9'],
    ['another bun.lock', () => ({ bytes: pack({ lockfile: { sha256: 'x' } }) }), 'built on another bun.lock'],
    ['a missing part', () => ({ bytes: pack({}, (at) => rmSync(join(at, 'out/hosted'), { recursive: true })) }), 'it holds no out/hosted'],
    ['a link', () => ({ bytes: pack({}, (at) => symlinkSync('/etc/hosts', join(at, 'out/main/link.js'))) }), 'out/main/link.js is not a plain file'],
    ['no tarball at all', () => ({ bytes: Buffer.from('nope') }), 'does not unpack']
  ])('is refused, and the tree left as it was: %s', async (_, make, why) => {
    gh = await githubStandIn({ tag: TAG, draft: true })
    const { bytes, sum } = make()
    put(gh, bytes, sum)
    await expect(bring(gh)).rejects.toThrow(why)
    expect(kept()).toBe(true)
  })
})
