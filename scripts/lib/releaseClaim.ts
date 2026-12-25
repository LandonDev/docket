/**
 * Which pass owns a release's Windows files (docs/agents/windows-build.md "One pass owns the Windows files"). Two
 * computers can make them, the Mac that published and the box; on v1.0.567 both uploaded, and the release ended with
 * one build's installer beside the other's latest.yml, which every Windows install downloads and refuses.
 *
 * The owner is whoever holds `windows-claim.json`, a small file on the release itself. GitHub refuses a second file of
 * one name, so making it is the claim and only one pass can; it outlives either computer. Its label, which can be
 * changed where the file cannot, says who, when it was last alive and the sha512 of the installer it will upload:
 *
 *   Windows files: a Mac 3f9c1a · since 2026-12-24T12:00:00Z · alive 2026-12-24T12:04:00Z · sha512 <base64>
 *
 * The owner says it is alive each minute (`beat`), and before it removes or sends any file: its claim gone, it stops
 * there. A claim silent for five minutes is stale. Taking it over is removing it by its id, which GitHub answers to
 * one pass alone, then making one's own; the new owner replaces all four files. Times are GitHub's own (`Github.now`),
 * so two computers' clocks need not agree. The claim is removed once the files are checked, or the pass gives up.
 *
 * A pass that builds beside the publish (`release-publish-win.sh --ahead`) makes its claim on the draft and keeps it
 * until its files are up, so whoever began early owns the release from before it is out. A draft deleted, its publish
 * failed, takes the claim with it.
 */
import { randomBytes } from 'node:crypto'
import { Github, UploadError, type Asset, type Release, type UploadDeps } from './releaseUpload'

export const CLAIM_FILE = 'windows-claim.json'
/** How often an owner says it is alive. */
export const CLAIM_BEAT_MS = 60_000
/** Silent this long, a claim is stale: five beats missed. */
export const CLAIM_STALE_MS = 5 * 60_000

export interface Claim {
  /** the claim file's id on GitHub: what the owner's every beat names */
  asset: number
  who: string
  /** tells two passes on one computer apart */
  id: string
  /** ms, by GitHub's clock */
  since: number
  alive: number
  /** the installer it will upload, once built */
  sha512: string | null
}

/** Another pass took this one's claim over: this one touches nothing more. */
export class ClaimLost extends UploadError {}

const stamp = (ms: number): string => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z')

export const claimLabel = (c: Omit<Claim, 'asset'>): string =>
  `Windows files: ${c.who} ${c.id} · since ${stamp(c.since)} · alive ${stamp(c.alive)}${c.sha512 ? ` · sha512 ${c.sha512}` : ''}`

/** A claim file as a claim. One whose label cannot be read counts from when the file was made. */
export function claimOf(asset: Asset): Claim {
  const m = /^Windows files: (.+) ([0-9a-f]{6}) · since (\S+) · alive (\S+?)(?: · sha512 (\S+))?$/.exec(asset.label ?? '')
  const made = Date.parse(asset.created_at ?? '') || 0
  if (!m) return { asset: asset.id, who: 'another computer', id: '', since: made, alive: made, sha512: null }
  return { asset: asset.id, who: m[1], id: m[2], since: Date.parse(m[3]) || made, alive: Date.parse(m[4]) || made, sha512: m[5] ?? null }
}

export type Take = { got: 'mine'; claim: Claim; from: Claim | null } | { got: 'held'; by: Claim }

export class Claims {
  readonly gh: Github
  private release: Release | null = null

  constructor(
    repo: string,
    private readonly tag: string,
    private readonly deps: UploadDeps & { staleMs?: number } = {}
  ) {
    this.gh = new Github(repo, deps)
  }

  private async claims(): Promise<Asset[]> {
    // A draft too: a pass that builds beside the publish claims the files before the release is out.
    this.release ??= (await this.gh.named(this.tag))[0] ?? (await this.gh.release(this.tag))
    return (await this.gh.assets(this.release)).filter((a) => a.name === CLAIM_FILE).sort((a, b) => a.id - b.id)
  }

  async read(): Promise<Claim | null> {
    const [first] = await this.claims()
    return first ? claimOf(first) : null
  }

  stale(claim: Claim): boolean {
    return this.gh.now() - claim.alive >= (this.deps.staleMs ?? CLAIM_STALE_MS)
  }

  /** The claim made, a stale one taken over, or who holds it. */
  async take(who: string): Promise<Take> {
    const id = randomBytes(3).toString('hex')
    let from: Claim | null = null
    const tries = this.deps.tries ?? 6
    for (let n = 1; ; n++) {
      const [first] = await this.claims()
      const there = first ? claimOf(first) : null
      // A send that seemed to fail and got through: the claim is this pass's own.
      if (there?.id === id) return { got: 'mine', claim: there, from }
      // A send of this pass's that failed can leave an empty file of the name, with nobody's words on it.
      const husk = n > 1 && first?.state === 'starter' && !there?.id
      if (there && !husk && !this.stale(there)) return { got: 'held', by: there }
      // Removed by its id: of two passes that find it stale, GitHub answers one that it removed it.
      if (there && (await this.gh.remove({ id: there.asset, name: CLAIM_FILE })) && !husk) from = there
      const now = this.gh.now()
      const mine = { who, id, since: now, alive: now, sha512: null }
      const body = new Blob([`${JSON.stringify({ who, id, since: stamp(now), for: `the Windows files of ${this.tag}` })}\n`])
      const sent = await this.gh.send(this.release!, CLAIM_FILE, body, claimLabel(mine))
      if ('id' in sent) {
        // Read back: the oldest claim file owns the release, should GitHub ever hold two.
        const [oldest] = await this.claims()
        if (oldest?.id === sent.id) return { got: 'mine', claim: { ...mine, asset: sent.id }, from }
        await this.gh.remove(sent)
        if (oldest) return { got: 'held', by: claimOf(oldest) }
      } else if (!/already_exists/.test(sent.why)) {
        if (sent.status !== 0 && sent.status < 500 && sent.status !== 408 && sent.status !== 429) throw new UploadError(`the release's Windows files could not be claimed: ${sent.why}`)
        await this.gh.wait(n)
      }
      if (n >= tries) throw new UploadError(`the release's Windows files could not be claimed in ${tries} tries`)
    }
  }

  /** The owner is alive, and still the owner: ClaimLost when its claim is gone. */
  async beat(claim: Claim): Promise<void> {
    claim.alive = this.gh.now()
    const res = await this.gh.call('PATCH', `/releases/assets/${claim.asset}`, { label: claimLabel(claim) })
    if (res.status === 404) throw new ClaimLost(`another pass took the release's Windows files over; this one stopped there`)
    if (!res.ok) throw new UploadError(`the claim on the release's Windows files could not be renewed: GitHub answered ${res.status}`)
  }

  /** The claim with this id, to go on with in another process; ClaimLost when it is gone. */
  async open(asset: number): Promise<Claim> {
    const claim = (await this.claims()).find((a) => a.id === asset)
    if (!claim) throw new ClaimLost(`another pass took the release's Windows files over; this one stopped there`)
    return claimOf(claim)
  }

  async drop(asset: number): Promise<void> {
    await this.gh.remove({ id: asset, name: CLAIM_FILE })
  }
}

/** "a Mac, since 12:00:00 UTC, last heard from 12s ago" */
export function claimWords(claim: Claim, now: number): string {
  const ago = Math.max(0, Math.round((now - claim.alive) / 1000))
  return `${claim.who}, since ${stamp(claim.since).slice(11, 19)} UTC, last heard from ${ago < 120 ? `${ago}s` : `${Math.round(ago / 60)}m`} ago`
}
