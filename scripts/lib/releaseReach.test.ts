import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BOOT_SOURCES, BUNDLE_SHAPE, codeBase, codeBaseAt } from './codeBase'
import { boxLine, feedVersion, hostChangedSince, partOf, reachLine, reachOf } from './releaseReach'

describe('what a release takes to reach him: the line', () => {
  it('says a quick update or a full release with the file that made it one', () => {
    // The quick line names the version it was held to: a Mac still on an older bundle may need that one first.
    expect(reachLine('release-477', { kind: 'quick', on: '1.0.476' })).toBe('release-477: a quick update for the Mac on 1.0.476 (Restart to update)')
    expect(reachLine('release-477', { kind: 'full', parts: ['beside'], files: ['scripts/app-mcp-bridge.mjs'] })).toBe(
      'release-477: needs a full release (Publish): scripts/app-mcp-bridge.mjs changed'
    )
    expect(reachLine('release-477', { kind: 'full', parts: ['lock', 'beside'], files: ['bun.lock', 'resources/a.png', 'resources/b.png'] })).toBe(
      'release-477: needs a full release (Publish): bun.lock and 2 more changed'
    )
    // A new Electron changes bun.lock too, and is named first.
    expect(reachLine('release-477', { kind: 'full', parts: ['electron', 'lock'], files: ['bun.lock'], electron: { from: '39.8.10', to: '40.0.1' } })).toBe(
      'release-477: needs a full release (Publish): Electron changed (39.8.10 to 40.0.1)'
    )
    expect(reachLine('release-477', { kind: 'full', parts: ['native'], files: [] })).toBe('release-477: needs a full release (Publish): native changed')
  })

  it('says when the pack was not offered, and when it cannot tell', () => {
    expect(reachLine('release-477', { kind: 'unoffered', why: 'no host runs here (/x); not packed' })).toBe(
      'release-477: not offered to the Mac as a quick update (no host runs here (/x); not packed): Publish brings it'
    )
    expect(reachLine('release-477', { kind: 'unknown', why: 'the build wrote no base stamp' })).toBe(
      'release-477: cannot tell whether the Mac takes it as a quick update (the build wrote no base stamp)'
    )
  })

  it("says the box's Update only when the box runs an older version and the host's code changed since", () => {
    const changed = (since: number) => since === 473
    expect(boxLine('1.0.473', 477, changed)).toBe('the box runs 1.0.473: Update it for the host half')
    expect(boxLine('1.0.474', 477, changed)).toBeNull()
    expect(boxLine('1.0.477', 477, () => true)).toBeNull()
    expect(boxLine('1.0.478', 477, () => true)).toBeNull()
    expect(boxLine(undefined, 477, () => true)).toBeNull()
    expect(boxLine('dev', 477, () => true)).toBeNull()
  })

  it('puts each changed file in the part of the stamp that holds it', () => {
    expect(partOf('bun.lock')).toBe('lock')
    expect(partOf('scripts/app-mcp-bridge.mjs')).toBe('beside')
    expect(partOf('resources/icon.png')).toBe('beside')
    expect(partOf('electron-builder.yml')).toBe('beside')
    expect(partOf('package.json')).toBe('beside')
    expect(partOf('native/tc-computer/Sources/A.swift')).toBe('native')
    expect(partOf('scripts/lib/tcComputerBuild.ts')).toBe('native')
    expect(partOf('src/main/boot.ts')).toBe('boot')
    expect(partOf('src/main/index.ts')).toBeNull()
    expect(partOf('scripts/release.ts')).toBeNull()
  })

  it("reads the feed's version, and nothing from a feed that does not answer", async () => {
    const answer = (body: string, ok = true) => (async () => new Response(body, { status: ok ? 200 : 404 })) as unknown as typeof fetch
    expect(await feedVersion(answer('version: 1.0.469\nfiles:\n  - url: Docket.zip\n'))).toBe('1.0.469')
    expect(await feedVersion(answer('not found', false))).toBeNull()
    expect(await feedVersion((async () => Promise.reject(new Error('offline'))) as unknown as typeof fetch)).toBeNull()
  })
})

describe('what a release takes to reach him: held to the published tree in git', () => {
  let root: string
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  const commit = (message: string, ...tags: string[]) => {
    git('add', '-A')
    git('commit', '-q', '-m', message)
    for (const tag of tags) git('tag', tag)
    return git('rev-parse', 'HEAD')
  }
  const pkg = (version: string) => JSON.stringify({ name: 'docket', version, main: './out/main/boot.js' })

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'tc-release-reach-'))
    git('init', '-q', '-b', 'master')
    git('config', 'user.email', 't@t')
    git('config', 'user.name', 't')
    put('resources/icon.txt', 'icon')
    put('scripts/app-mcp-bridge.mjs', 'bridge 1')
    put('native/tc-computer/Package.swift', 'swift')
    put('scripts/lib/tcComputerBuild.ts', 'build')
    for (const file of [...BUNDLE_SHAPE, ...BOOT_SOURCES]) put(file, file)
    put('bun.lock', '{ "packages": { "electron": ["electron@39.8.10", ""] } }')
    put('package.json', pkg('1.0.469'))
    put('src/main/index.ts', 'host 1')
    // As installed from that lock: codeBase reads Electron from node_modules, codeBaseAt from the lock.
    put('node_modules/electron/package.json', JSON.stringify({ version: '39.8.10' }))
    put('.gitignore', 'node_modules\n')
    commit('469', 'release-469', 'v1.0.469')
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it("stamps a commit from git as the build stamps its tree", () => {
    expect(codeBaseAt(root, 'HEAD')).toEqual(codeBase(root))
    expect(codeBaseAt(root, 'no-such-ref')).toBeNull()
  })

  it('a release on the published base is a quick update; a changed bridge needs a full release, named', async () => {
    put('src/main/index.ts', 'host 2')
    put('package.json', pkg('1.0.470'))
    const quick = commit('470', 'release-470')
    expect(await reachOf({ root, built: quick, base: codeBase(root), feed: async () => '1.0.469' })).toEqual({
      reach: { kind: 'quick', on: '1.0.469' },
      against: 'v1.0.469, the version the feed serves'
    })
    put('scripts/app-mcp-bridge.mjs', 'bridge 2')
    put('package.json', pkg('1.0.475'))
    const full = commit('475', 'release-475')
    const { reach } = await reachOf({ root, built: full, base: codeBase(root), feed: async () => '1.0.469' })
    // package.json's version changed too, which the stamp does not hold: only the bridge is named.
    expect(reach).toEqual({ kind: 'full', parts: ['beside'], files: ['scripts/app-mcp-bridge.mjs'] })
    expect(reachLine('release-475', reach)).toBe('release-475: needs a full release (Publish): scripts/app-mcp-bridge.mjs changed')
  })

  it('names a new Electron by its versions', async () => {
    put('bun.lock', '{ "packages": { "electron": ["electron@40.0.1", ""] } }')
    put('node_modules/electron/package.json', JSON.stringify({ version: '40.0.1' }))
    const built = commit('470')
    const { reach } = await reachOf({ root, built, base: codeBase(root), feed: async () => '1.0.469' })
    expect(reach).toEqual({ kind: 'full', parts: ['electron', 'lock'], files: ['bun.lock'], electron: { from: '39.8.10', to: '40.0.1' } })
  })

  it('cannot tell with the feed out of reach, whatever tags are here: a tag is pushed before its publish builds', async () => {
    put('scripts/app-mcp-bridge.mjs', 'bridge 2')
    const built = commit('470')
    expect(await reachOf({ root, built, base: codeBase(root), feed: async () => null })).toEqual({
      reach: { kind: 'unknown', why: 'the feed was out of reach' },
      against: 'nothing'
    })
    // The feed names a version whose tag is nowhere (no origin to fetch it from).
    expect((await reachOf({ root, built, base: codeBase(root), feed: async () => '1.0.480' })).reach).toEqual({ kind: 'unknown', why: 'origin is out of reach and the tag v1.0.480 is not here' })
    expect((await reachOf({ root, built, base: null, feed: async () => '1.0.469' })).reach).toEqual({ kind: 'unknown', why: 'the build wrote no base stamp' })
  })

  it("takes the published tag as origin has it now: a publish tried again moves its tag", async () => {
    const origin = mkdtempSync(join(tmpdir(), 'tc-release-reach-origin-'))
    try {
      execFileSync('git', ['clone', '-q', '--bare', root, origin])
      git('remote', 'add', 'origin', origin)
      // The publish was tried again on a commit with a new bridge, and pushed its tag with -f; the tag here is the old one.
      put('scripts/app-mcp-bridge.mjs', 'bridge 2')
      const retried = commit('469 again')
      git('push', '-q', 'origin', 'HEAD:refs/heads/master')
      execFileSync('git', ['--git-dir', origin, 'tag', '-f', 'v1.0.469', retried], { stdio: 'ignore' })
      git('tag', '-f', 'v1.0.469', 'release-469')
      expect(await reachOf({ root, built: retried, base: codeBase(root), feed: async () => '1.0.469' })).toEqual({
        reach: { kind: 'quick', on: '1.0.469' },
        against: 'v1.0.469, the version the feed serves'
      })
      expect(git('rev-parse', 'v1.0.469^{commit}')).toBe(retried)
      // An origin that answers without the tag: no published tree, whatever copy is here.
      execFileSync('git', ['--git-dir', origin, 'tag', '-d', 'v1.0.469'], { stdio: 'ignore' })
      expect((await reachOf({ root, built: retried, base: codeBase(root), feed: async () => '1.0.469' })).reach).toEqual({ kind: 'unknown', why: 'the tag v1.0.469 is not on origin' })
    } finally {
      rmSync(origin, { recursive: true, force: true })
    }
  })

  it("tells whether the host's code changed since the box's release", () => {
    put('scripts/app-mcp-bridge.mjs', 'bridge 2')
    commit('470', 'release-470')
    put('src/main/index.ts', 'host 2')
    const head = commit('471', 'release-471')
    expect(hostChangedSince(root, 470, head)).toBe(true)
    expect(hostChangedSince(root, 471, head)).toBe(false)
    // A release this checkout has no tag for: said, rather than kept quiet.
    expect(hostChangedSince(root, 300, head)).toBe(true)
  })
})
