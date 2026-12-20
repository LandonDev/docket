#!/usr/bin/env bun
/**
 * The GitHub half of scripts/release-publish-win.sh: is the release published, does it already have its Windows
 * files, and the upload itself (scripts/lib/releaseUpload.ts: one file at a time, tried again on a 408 or a 5xx,
 * each checked by size and sha256, the feed file last).
 *
 *   bun scripts/release-upload.ts check --tag v1.0.N                    exit 0 when v1.0.N is a published release
 *   bun scripts/release-upload.ts live  --tag v1.0.N --feed latest.yml  exit 0 when that half is already live (its
 *       installer read whole and held to the feed's sha512), 1 when it is not there, 2 when it cannot be read
 *   bun scripts/release-upload.ts put   --tag v1.0.N --feed <dist>/latest.yml <file>...
 *       the files, then the feed file; then the feed read back until it serves the version (five minutes by the
 *       clock); Latest put back if adding files moved it
 *
 * The token is GH_TOKEN. TEMP_CODE_RELEASE_API and TEMP_CODE_RELEASE_WEB name a stand-in for api.github.com and
 * github.com (a proof's local server); TEMP_CODE_UPLOAD_BACKOFF_MS shortens the first wait between tries there.
 * Exits 1 with its last stderr line saying why, in one line.
 */
import { basename } from 'node:path'
import { halfOf, RELEASE_REPO, servedVersion } from '../src/shared/releaseFeed'
import { keepLatest, latestRelease, publishedRelease, uploadFiles, UploadError, type UploadDeps } from './lib/releaseUpload'

const [command, ...rest] = process.argv.slice(2)
const flag = (name: string): string | undefined => {
  const at = rest.indexOf(name)
  return at >= 0 ? rest[at + 1] : undefined
}
const files = rest.filter((arg, i) => !arg.startsWith('--') && !rest[i - 1]?.startsWith('--'))
const tag = flag('--tag') ?? ''
const version = tag.replace(/^v/, '')
const feedFile = flag('--feed')
const api = process.env.TEMP_CODE_RELEASE_API
const web = process.env.TEMP_CODE_RELEASE_WEB
const firstWait = Number(process.env.TEMP_CODE_UPLOAD_BACKOFF_MS)
const deps: UploadDeps = {
  ...(api ? { api } : {}),
  token: process.env.GH_TOKEN ?? null,
  log: (line) => console.log(`windows: ${line}`),
  ...(Number.isFinite(firstWait) && firstWait >= 0 && process.env.TEMP_CODE_UPLOAD_BACKOFF_MS ? { backoffMs: (n: number) => firstWait * 2 ** (n - 1) } : {})
}
const feedDeps = web ? { web } : {}
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))
/** Another pass's file this young stops the upload rather than being replaced (uploadFiles `recentMs`). */
const RECENT_MS = 10 * 60_000

async function main(): Promise<void> {
  if (!/^v1\.0\.\d+$/.test(tag)) throw new UploadError('usage: release-upload.ts check|live|put --tag v1.0.N [--feed FILE] [file...]')
  if (command === 'check') {
    await publishedRelease(RELEASE_REPO, tag, deps)
    return
  }
  if (command === 'live') {
    const name = basename(feedFile ?? '')
    if (name !== 'latest.yml' && name !== 'latest-mac.yml') throw new UploadError('live needs --feed latest.yml or latest-mac.yml')
    // The installer read whole and held to the feed's sha512: a feed naming another build's installer is not live.
    const half = await halfOf(version, name, { ...feedDeps, verify: true })
    if (half === 'live') return
    console.error(`${name} of ${tag} is ${half === 'absent' ? 'not there, or names a file that does not match it' : 'out of reach'}`)
    // 1: not there (build and upload); 2: unread (stop: nothing is built or uploaded on a guess)
    process.exit(half === 'absent' ? 1 : 2)
  }
  if (command !== 'put' || !feedFile || !files.length) throw new UploadError('put needs --feed <file> and the files it names')
  const before = await latestRelease(RELEASE_REPO, deps)
  // A file another pass put up in the last ten minutes is never removed: that pass may still be uploading.
  await uploadFiles({ repo: RELEASE_REPO, tag, files, last: [feedFile], recentMs: RECENT_MS }, deps)
  // What an install will fetch, read back: the release's own feed and the file it names, and when this release is
  // Latest, the feed every install reads.
  const name = basename(feedFile) as 'latest.yml' | 'latest-mac.yml'
  const everyMs = web ? 100 : 1_000
  // Five minutes by the clock: one read may itself take seconds.
  const until = Date.now() + 5 * 60_000
  for (;;) {
    const half = await halfOf(version, name, feedDeps)
    const served = before?.tag_name === tag && name === 'latest-mac.yml' ? await servedVersion(feedDeps) : version
    if (half === 'live' && served === version) break
    if (Date.now() >= until) throw new UploadError(`${name} of ${tag} is ${half === 'live' ? `live, but the feed serves ${served ?? 'nothing'}` : half === 'absent' ? 'not served yet' : 'out of reach'} after the upload`)
    await sleep(everyMs)
  }
  const moved = await keepLatest(RELEASE_REPO, before, deps)
  if (moved) console.log(`windows: ${moved}`)
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
