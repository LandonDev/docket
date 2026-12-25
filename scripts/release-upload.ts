#!/usr/bin/env bun
/**
 * The GitHub half of scripts/release-publish-win.sh: is the release published, which pass owns its Windows files
 * (scripts/lib/releaseClaim.ts), and the upload itself (scripts/lib/releaseUpload.ts: the four files as one set, one at
 * a time, tried again on a 408 or a 5xx, each checked by size and sha256, the feed file last).
 *
 *   bun scripts/release-upload.ts check --tag v1.0.N [--until SECONDS]  exit 0 when v1.0.N is a published release; with
 *       --until, looked at again while it is still a draft
 *   bun scripts/release-upload.ts out   --tag v1.0.N --sha SHA [--until SECONDS]
 *       the release's own out/ laid into the tree it is run in (scripts/lib/releaseOut.ts), a draft's too; with
 *       --until, looked for again while the draft does not hold it yet
 *   bun scripts/release-upload.ts live  --tag v1.0.N --feed latest.yml  exit 0 when that half is already live (its
 *       installer read whole and held to the feed's sha512), 1 when it is not, 2 when it cannot be read
 *   bun scripts/release-upload.ts take  --tag v1.0.N --out FILE [--wait]
 *       claim the release's Windows files, a draft's too: exit 0 with the claim's id in FILE, 3 when they are live already, 4 when
 *       another pass owns them (FILE says who). With --wait, 4 never comes: it watches until that pass's files are
 *       live, or its claim is given up or goes silent and is taken over
 *   bun scripts/release-upload.ts hold  --tag v1.0.N --claim ID --pid PID
 *       keep that claim alive while the process PID lives (45 minutes at most: a hung build is let go)
 *   bun scripts/release-upload.ts put   --tag v1.0.N --claim ID [--relieve PID] --feed <dist>/latest.yml <file>...
 *       the claim kept alive here from now on (the `hold` process PID is ended); the files, then the feed file; then the release read back as an install reads it, the installer whole: its size
 *       and sha512 must be the feed's. A mismatch is repaired here, all four files again. Then Latest put back if
 *       adding files moved it. Exit 5 when another pass took the claim over
 *   bun scripts/release-upload.ts drop  --tag v1.0.N --claim ID         give the claim up
 *
 * The token is GH_TOKEN. TEMP_CODE_RELEASE_API and TEMP_CODE_RELEASE_WEB name a stand-in for api.github.com and
 * github.com (a proof's local server); there alone, TEMP_CODE_UPLOAD_BACKOFF_MS, TEMP_CODE_CLAIM_BEAT_MS,
 * TEMP_CODE_CLAIM_STALE_MS and TEMP_CODE_CLAIM_WHO shorten the waits and name the pass.
 * Exits 1 with its last stderr line saying why, in one line.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { parseFeedFile, readHalf, RELEASE_REPO, servedVersion } from '../src/shared/releaseFeed'
import { CLAIM_BEAT_MS, ClaimLost, Claims, claimWords, type Claim } from './lib/releaseClaim'
import { bringOut } from './lib/releaseOut'
import { keepLatest, latestRelease, publishedRelease, setProblems, uploadFiles, UploadError, type UploadDeps } from './lib/releaseUpload'

const [command, ...rest] = process.argv.slice(2)
const FLAGS = ['--wait']
const flag = (name: string): string | undefined => {
  const at = rest.indexOf(name)
  return at >= 0 ? rest[at + 1] : undefined
}
const files = rest.filter((arg, i) => !arg.startsWith('--') && (!rest[i - 1]?.startsWith('--') || FLAGS.includes(rest[i - 1])))
const tag = flag('--tag') ?? ''
const version = tag.replace(/^v/, '')
const feedFile = flag('--feed')
const api = process.env.TEMP_CODE_RELEASE_API
const web = process.env.TEMP_CODE_RELEASE_WEB
/** A proof's own number: read only where a stand-in answers for GitHub, so two computers' bounds are always the same. */
const proofMs = (name: string): number | null => {
  const n = Number(process.env[name])
  return api && process.env[name] && Number.isFinite(n) && n >= 0 ? n : null
}
const firstWait = proofMs('TEMP_CODE_UPLOAD_BACKOFF_MS')
const staleMs = proofMs('TEMP_CODE_CLAIM_STALE_MS')
const beatMs = proofMs('TEMP_CODE_CLAIM_BEAT_MS') ?? CLAIM_BEAT_MS
/** Between two looks at another pass's claim. */
const pollMs = api ? Math.min(1_000, beatMs / 4) : 15_000
const say = (line: string): void => console.log(`windows: ${line}`)
const deps: UploadDeps & { staleMs?: number } = {
  ...(api ? { api } : {}),
  token: process.env.GH_TOKEN ?? null,
  log: say,
  ...(firstWait !== null ? { backoffMs: (n: number) => firstWait * 2 ** (n - 1) } : {}),
  ...(staleMs !== null ? { staleMs } : {})
}
const feedDeps = web ? { web } : {}
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))
/** Who this pass is, as a public release may say it: never the computer's own name. */
const WHO = (api && process.env.TEMP_CODE_CLAIM_WHO) || (process.platform === 'darwin' ? 'a Mac' : process.platform === 'win32' ? 'a PC' : 'the box')
/** GitHub's public side lagged its API by over a minute for 1.0.485: this long, by the clock, before that is a fault. */
const SERVED_MS = 10 * 60_000
/** How many times one pass puts the whole set up before it says what is wrong. */
const ROUNDS = 3
/** The longest a build is kept a claim alive for. */
const HOLD_MS = 45 * 60_000

const windowsLive = (): ReturnType<typeof readHalf> => readHalf(version, 'latest.yml', { ...feedDeps, verify: true })

/** The Windows files claimed, or how it stands with them. */
async function take(claims: Claims, wait: boolean): Promise<{ code: 0; claim: Claim } | { code: 3 } | { code: 4; by: Claim }> {
  let told = ''
  let unread = 0
  for (;;) {
    const by = await claims.read()
    const held = by && !claims.stale(by) ? by : null
    if (!held) {
      const found = await windowsLive()
      if (found.half === 'unknown') {
        // Never built or uploaded on a guess: read again, then stopped.
        if (++unread >= 4) throw new UploadError(`the release's Windows files could not be read (${found.why}); nothing built or uploaded`)
        await sleep(pollMs)
        continue
      }
      if (found.half === 'live') {
        // Whole, and the pass that made them died before it gave its claim up.
        if (by) await claims.drop(by.asset)
        return { code: 3 }
      }
      const took = await claims.take(WHO)
      if (took.got === 'mine') {
        if (took.from) say(`${claimWords(took.from, claims.gh.now())}, did not finish: taken over here, and all four files go up from this build`)
        if (found.half === 'broken') say(`the Windows files on ${tag} do not match (${found.why}): all four are replaced`)
        // They may have become whole between the read and the claim.
        if ((await windowsLive()).half !== 'live') return { code: 0, claim: took.claim }
        await claims.drop(took.claim.asset)
        return { code: 3 }
      }
      if (!wait) return { code: 4, by: took.by }
    } else {
      if (!wait) return { code: 4, by: held }
      if (told !== held.id) say(`${claimWords(held, claims.gh.now())}, is making them: waiting for that pass, and nothing is built here meanwhile`)
      told = held.id
    }
    await sleep(pollMs)
  }
}

/** The release read back as an install reads it until it serves this very set; else what is wrong, and whether another
 *  upload would mend it. */
async function served(set: readonly string[], latest: boolean): Promise<{ ok: true } | { ok: false; mend: boolean; why: string }> {
  const until = Date.now() + SERVED_MS
  for (;;) {
    const quick = await readHalf(version, basename(feedFile!) as 'latest.yml', feedDeps)
    const now = quick.half === 'live' ? await readHalf(version, basename(feedFile!) as 'latest.yml', { ...feedDeps, verify: true }) : quick
    const problems = await setProblems({ repo: RELEASE_REPO, tag, files: set }, deps)
    if (problems.length) return { ok: false, mend: true, why: problems.join('; ') }
    const feed = latest ? await servedVersion(feedDeps) : version
    if (now.half === 'live' && feed === version) return { ok: true }
    if (Date.now() >= until)
      return { ok: false, mend: false, why: `the four files are on ${tag} and match each other, but after ${SERVED_MS / 60_000} minutes github.com does not serve them so: ${now.why || `the feed serves ${feed ?? 'nothing'}`}` }
    await sleep(web ? 100 : 2_000)
  }
}

async function main(): Promise<void> {
  if (!/^v1\.0\.\d+$/.test(tag)) throw new UploadError('usage: release-upload.ts check|out|live|take|hold|put|drop --tag v1.0.N [--until SECONDS] [--sha SHA] [--claim ID] [--feed FILE] [file...]')
  const until = Date.now() + Number(flag('--until') ?? 0) * 1_000
  const everyMs = api ? 100 : 10_000
  if (command === 'check') {
    for (;;) {
      try {
        await publishedRelease(RELEASE_REPO, tag, deps)
        return
      } catch (err) {
        if (Date.now() >= until) throw err
      }
      await sleep(everyMs)
    }
  }
  if (command === 'out') {
    await bringOut({ repo: RELEASE_REPO, tag, sha: flag('--sha') ?? '', root: process.cwd(), waitMs: until - Date.now(), everyMs }, deps)
    return
  }
  if (command === 'live') {
    const name = basename(feedFile ?? '')
    if (name !== 'latest.yml' && name !== 'latest-mac.yml') throw new UploadError('live needs --feed latest.yml or latest-mac.yml')
    const found = await readHalf(version, name, { ...feedDeps, verify: true })
    if (found.half === 'live') return
    console.error(found.why)
    process.exit(found.half === 'unknown' ? 2 : 1)
  }
  const claims = new Claims(RELEASE_REPO, tag, deps)
  if (command === 'take') {
    const out = flag('--out')
    if (!out) throw new UploadError('take needs --out FILE')
    const took = await take(claims, rest.includes('--wait'))
    if (took.code === 0) writeFileSync(out, String(took.claim.asset))
    if (took.code === 4) writeFileSync(out, claimWords(took.by, claims.gh.now()))
    process.exit(took.code)
  }
  const id = Number(flag('--claim'))
  if (!Number.isInteger(id) || id <= 0) throw new UploadError(`${command} needs --claim ID, the claim take wrote`)
  if (command === 'drop') {
    await claims.drop(id)
    return
  }
  const claim = await claims.open(id)
  if (command === 'hold') {
    const pid = Number(flag('--pid'))
    const until = Date.now() + HOLD_MS
    for (let next = 0; Date.now() < until; await sleep(Math.min(2_000, beatMs))) {
      try {
        process.kill(pid, 0)
      } catch {
        return
      }
      if (Date.now() < next) continue
      next = Date.now() + beatMs
      // GitHub out of reach for a while is not the end of the claim: only its loss is.
      await claims.beat(claim).catch((err: unknown) => {
        if (err instanceof ClaimLost) throw err
      })
    }
    return
  }
  if (command !== 'put' || !feedFile || !files.length) throw new UploadError('put needs --claim ID, --feed <file> and the files it names')
  claim.sha512 = parseFeedFile(readFileSync(feedFile, 'utf8')).sha512
  await claims.beat(claim)
  const relieved = Number(flag('--relieve'))
  try {
    if (relieved > 0) process.kill(relieved)
  } catch {
    // ended already
  }
  // Alive through a long upload too; whether the claim is still this pass's is asked before each file (`guard`).
  const alive = setInterval(() => void claims.beat(claim).catch(() => undefined), beatMs)
  try {
    const before = await latestRelease(RELEASE_REPO, deps)
    for (let round = 1; ; round++) {
      await uploadFiles({ repo: RELEASE_REPO, tag, files, last: [feedFile], guard: () => claims.beat(claim) }, deps)
      const now = await served([...files, feedFile], before?.tag_name === tag && basename(feedFile) === 'latest-mac.yml')
      if (now.ok) break
      if (!now.mend || round >= ROUNDS) throw new UploadError(now.why)
      say(`the release does not hold this build's set (${now.why}): repairing it now, round ${round + 1} of ${ROUNDS}`)
    }
    say(`${tag}'s four files are live, and the installer is the one latest.yml names (size and sha512 read back)`)
    const moved = await keepLatest(RELEASE_REPO, before, deps)
    if (moved) say(moved)
  } finally {
    clearInterval(alive)
  }
}

main().then(
  () => process.exit(0),
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(err instanceof ClaimLost ? 5 : 1)
  }
)
