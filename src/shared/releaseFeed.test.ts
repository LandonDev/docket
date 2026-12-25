import { describe, expect, it } from 'vitest'
import { foundWords, halfOf, parseFeedFile, releaseState, servedVersion, shipped, superseded } from './releaseFeed'

const MAC_YML = (v: string, size = 1200) =>
  `version: ${v}\nfiles:\n  - url: Docket-${v}-arm64.zip\n    sha512: abc==\n    size: ${size}\npath: Docket-${v}-arm64.zip\nsha512: abc==\nreleaseDate: '2026-12-19T08:00:00.000Z'\n`
const WIN_YML = (v: string, size = 900) =>
  `version: ${v}\nfiles:\n  - url: temp-code-${v}-setup.exe\n    sha512: def==\n    size: ${size}\npath: temp-code-${v}-setup.exe\nsha512: def==\n`

/** A stand-in for the release site: each path answers with a body, a size, or a status. */
function site(files: Record<string, string | { size: number } | { status: number }>): { fetch: typeof fetch; asked: string[] } {
  const asked: string[] = []
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace('https://github.com/LandonDev/docket/releases/', '')
    asked.push(`${init?.method ?? 'GET'} ${path}`)
    const file = files[path]
    if (file === undefined) return new Response('Not Found', { status: 404 })
    if (typeof file === 'string') return new Response(file)
    if ('status' in file) return new Response('no', { status: file.status })
    return new Response(null, { headers: { 'content-length': String(file.size) } })
  }) as typeof fetch
  return { fetch: fetcher, asked }
}

describe('a feed file', () => {
  it('gives its version, the file it names and that file size', () => {
    expect(parseFeedFile(MAC_YML('1.0.537', 164_000_000))).toEqual({ version: '1.0.537', path: 'Docket-1.0.537-arm64.zip', size: 164_000_000, sha512: 'abc==' })
    expect(parseFeedFile('nothing here')).toEqual({ version: null, path: null, size: null, sha512: null })
    // No top-level path or sha512: both from the files: entry.
    expect(parseFeedFile('version: 1.0.537\nfiles:\n  - url: temp-code-1.0.537-setup.exe\n    sha512: def==\n    size: 900\n')).toEqual({ version: '1.0.537', path: 'temp-code-1.0.537-setup.exe', size: 900, sha512: 'def==' })
  })
})

describe('what a release has live', () => {
  it('reads both halves and the feed', async () => {
    const { fetch } = site({
      'latest/download/latest-mac.yml': MAC_YML('1.0.537'),
      'download/v1.0.537/latest-mac.yml': MAC_YML('1.0.537'),
      'download/v1.0.537/Docket-1.0.537-arm64.zip': { size: 1200 },
      'download/v1.0.537/latest.yml': WIN_YML('1.0.537'),
      'download/v1.0.537/temp-code-1.0.537-setup.exe': { size: 900 }
    })
    const state = await releaseState('1.0.537', { fetch })
    expect(state).toEqual({ version: '1.0.537', feed: '1.0.537', mac: 'live', windows: 'live' })
    expect(shipped(state)).toBe(true)
    expect(superseded(state)).toBeNull()
  })

  it('says the Windows half is not there when only the Mac went out', async () => {
    const { fetch } = site({
      'latest/download/latest-mac.yml': MAC_YML('1.0.536'),
      'download/v1.0.536/latest-mac.yml': MAC_YML('1.0.536'),
      'download/v1.0.536/Docket-1.0.536-arm64.zip': { size: 1200 }
    })
    const state = await releaseState('1.0.536', { fetch })
    expect(state.mac).toBe('live')
    expect(state.windows).toBe('absent')
    expect(foundWords(state)).toBe('Mac files live, Windows files not there; the feed serves v1.0.536')
  })

  it('calls a half whose file is missing or the wrong size broken, and says what does not match', async () => {
    const missing = site({ 'download/v1.0.537/latest.yml': WIN_YML('1.0.537') })
    expect(await halfOf('1.0.537', 'latest.yml', { fetch: missing.fetch })).toBe('broken')
    expect(missing.asked).toEqual(['GET download/v1.0.537/latest.yml', 'HEAD download/v1.0.537/temp-code-1.0.537-setup.exe'])
    const short = site({ 'download/v1.0.537/latest.yml': WIN_YML('1.0.537', 900), 'download/v1.0.537/temp-code-1.0.537-setup.exe': { size: 512 } })
    expect(await halfOf('1.0.537', 'latest.yml', { fetch: short.fetch })).toBe('broken')
    const mixed = await releaseState('1.0.537', { fetch: short.fetch })
    expect(mixed).toMatchObject({ windows: 'broken', windowsWhy: 'temp-code-1.0.537-setup.exe is 512 bytes and latest.yml says 900' })
    expect(foundWords(mixed)).toBe('Mac files not there, Windows files there but not matching; the feed could not be read')
  })

  it("with verify, reads the installer whole and holds it to the feed's sha512", async () => {
    const { createHash } = await import('node:crypto')
    const bytes = Buffer.from('MZ installer bytes')
    const sha = createHash('sha512').update(bytes).digest('base64')
    const yml = `version: 1.0.537\nfiles:\n  - url: temp-code-1.0.537-setup.exe\n    sha512: ${sha}\n    size: ${bytes.length}\npath: temp-code-1.0.537-setup.exe\nsha512: ${sha}\n`
    const serve = (body: Buffer) =>
      (async (input: RequestInfo | URL) => {
        const path = String(input).replace('https://github.com/LandonDev/docket/releases/', '')
        if (path === 'download/v1.0.537/latest.yml') return new Response(yml)
        if (path === 'download/v1.0.537/temp-code-1.0.537-setup.exe') return new Response(new Uint8Array(body))
        return new Response('Not Found', { status: 404 })
      }) as typeof fetch
    expect(await halfOf('1.0.537', 'latest.yml', { fetch: serve(bytes), verify: true })).toBe('live')
    // Another build's installer of the same size: the size passes it, the hash does not.
    const other = Buffer.from('MZ installer byteZ')
    expect(other.length).toBe(bytes.length)
    expect(await halfOf('1.0.537', 'latest.yml', { fetch: serve(other) })).toBe('live')
    expect(await halfOf('1.0.537', 'latest.yml', { fetch: serve(other), verify: true })).toBe('broken')
  })

  it('calls a half whose feed file names another version broken', async () => {
    const { fetch } = site({ 'download/v1.0.537/latest-mac.yml': MAC_YML('1.0.536') })
    expect(await halfOf('1.0.537', 'latest-mac.yml', { fetch })).toBe('broken')
  })

  it('never calls an unread release absent or live: a 503 and a dead network are unknown', async () => {
    const down = site({ 'download/v1.0.537/latest-mac.yml': { status: 503 }, 'latest/download/latest-mac.yml': { status: 503 } })
    expect(await halfOf('1.0.537', 'latest-mac.yml', { fetch: down.fetch })).toBe('unknown')
    expect(await servedVersion({ fetch: down.fetch })).toBeNull()
    const dead = (async () => {
      throw new Error('getaddrinfo ENOTFOUND github.com')
    }) as unknown as typeof fetch
    const state = await releaseState('1.0.537', { fetch: dead })
    expect(state).toEqual({ version: '1.0.537', feed: null, mac: 'unknown', windows: 'unknown' })
    expect(shipped(state)).toBe(false)
  })

  it('counts a release shipped only when the feed names it or a later one', () => {
    expect(shipped({ version: '1.0.485', feed: '1.0.484', mac: 'live', windows: 'absent' })).toBe(false)
    expect(shipped({ version: '1.0.485', feed: '1.0.486', mac: 'live', windows: 'absent' })).toBe(true)
    expect(shipped({ version: '1.0.485', feed: '1.0.485', mac: 'absent', windows: 'absent' })).toBe(false)
  })

  it('names the later release that an older publish would take Latest from', () => {
    expect(superseded({ version: '1.0.534', feed: '1.0.535', mac: 'absent', windows: 'absent' })).toBe('1.0.535')
    expect(superseded({ version: '1.0.535', feed: '1.0.535', mac: 'live', windows: 'live' })).toBeNull()
    expect(superseded({ version: '1.0.535', feed: null, mac: 'unknown', windows: 'unknown' })).toBeNull()
  })
})
