import type { OfficeFace } from '@shared/contract-work-office'
import type { SectorKey } from '@shared/work'
import type { LifeosClient } from '../../lifeos/ctx'
import { noteRequest } from '../../../stalls'
import type { PhotoAnswer } from './carrier'

/**
 * Purdue senders' faces (docs/agents/work-mail.md "Faces"): directory photos read through his own signed-in Outlook on
 * the web in the box's browser (`OwaCarrier.photo`), kept in this process's memory alone, and handed to his Mail. Only
 * for a workspace whose sector's mailbox is the one Outlook on the box is signed in as, and only for an address that is
 * in that mailbox's own mail as LifeOS lists it for the sector: never a directory lookup for anyone else.
 *
 * Nothing is written to disk (so nothing reaches a backup), to LifeOS or to another host; a restart starts empty. A
 * face never starts the browser. His entering a Mail view (`open`) may, once: at most once in ten minutes per
 * workspace, and only when a face on his screen has no answer still holding (`FacesOpen`). Else a face asked while the
 * browser is stopped waits, and is filled the next time something else runs it.
 */

export const FACES_MAX = 20
/** how many faces are kept, the one asked longest ago going first */
export const FACES_KEPT = 500
/** how long "not now" holds in the window: the browser stopped, the session lapsed, or Outlook gave no plain answer */
export const RETRY_MS = 10 * 60_000
/** how long an address found in (or missing from) the mailbox stays found (or missing) */
const SEEN_MS = 24 * 3_600_000
const UNSEEN_MS = 3_600_000
const ACCOUNTS_MS = 10 * 60_000
/** how often his opening one workspace's Mail may start the browser */
export const START_EVERY_MS = 10 * 60_000
/** how many faces wait for the browser at most, and how often the wait is looked at */
const WANTED_MAX = 100
const WANTED_EVERY_MS = 60_000
const ADDRESS = /^[^\s@<>"]{1,200}@[^\s@<>"]{1,200}$/
/** A participant as LifeOS keeps it, mostly `Name <address>` and sometimes the bare address: its address, lower-cased. */
export const addressOf = (participant: string): string => (/<([^<>]+)>\s*$/.exec(participant)?.[1] ?? participant).trim().toLowerCase()

export const NOT_OUTLOOK = "This workspace's mail does not go through Outlook on the web on the box, so it has no faces from there."
export const NO_CARRIER = 'Faces from Outlook come only from the box, where Outlook on the web runs.'

/** The carrier as faces need it: who is signed in, whether a photo may be asked now, and the photo. */
export interface FacesCarrier {
  known(): string | null
  photosNow(): boolean
  /** `start`: the browser may be started for it (his opening Mail); else it is asked only while the browser runs */
  photo(address: string, opts?: { start?: boolean }): Promise<PhotoAnswer | null>
}

/** What an ask may do: `open`, his entering a Mail view, from a caller that may start the browser for it (`mayOpen`). */
export interface FacesOpen {
  open?: boolean
}

export interface FacesDeps {
  /** Outlook on the web here, or null where this host has none */
  carrier(): FacesCarrier | null
  lifeos(): LifeosClient
  /** a Work workspace's sector; throws for any other */
  sector(workspaceId: string): SectorKey
  now?: () => number
}

interface Kept {
  picture: { type: string; bytes: string } | null
  until: number
}
interface MailAccount {
  _id: string
  address?: string
  defaultSector?: string
  identities?: { address?: string }[]
}
interface FoundRow {
  sector?: string
  participants?: string[]
}

export class Faces {
  private account: string | null = null
  private readonly kept = new Map<string, Kept>()
  /** `<sector>|<address>` → whether it is in the mailbox's mail, and until when that holds */
  private readonly seen = new Map<string, { in: boolean; until: number }>()
  private readonly wanted = new Set<string>()
  private accounts: { at: number; list: MailAccount[] } | null = null
  /** when his opening each sector's Mail last started the browser */
  private readonly starts = new Map<string, number>()
  private timer: ReturnType<typeof setInterval> | null = null
  private draining = false

  constructor(private readonly d: FacesDeps) {}

  private get now(): number {
    return (this.d.now ?? Date.now)()
  }

  /** Everything known goes when the Outlook sign-in changes or ends: a face read as one person is never shown to another. */
  private signedAs(carrier: FacesCarrier): string | null {
    const account = carrier.known()?.trim().toLowerCase() || null
    if (account !== this.account) {
      this.kept.clear()
      this.seen.clear()
      this.wanted.clear()
      this.accounts = null
      this.starts.clear()
      this.account = account
    }
    return account
  }

  /** The faces of up to 20 addresses for a workspace's Mail: each a picture or none, with how long the answer holds. */
  /** The faces for a workspace of this host, or for a sector (a window whose workspace is on another host of his). */
  async faces(of: string | { sector: string }, asked: readonly string[], opts: FacesOpen = {}): Promise<Record<string, OfficeFace>> {
    if (asked.length > FACES_MAX) throw new Error(`At most ${FACES_MAX} faces are asked at once.`)
    const carrier = this.d.carrier()
    if (!carrier) throw new Error(NO_CARRIER)
    const sector = typeof of === 'string' ? this.d.sector(of) : (of.sector as SectorKey)
    const addresses = [...new Set(asked.map((a) => a.trim().toLowerCase()).filter((a) => ADDRESS.test(a)))]
    const account = this.signedAs(carrier)
    const later = (): OfficeFace => ({ until: this.now + RETRY_MS, later: true })
    // Signed out: no faces and no word of it here; Connections' Outlook row is what says so.
    if (!account) return Object.fromEntries(addresses.map((a) => [a, later()]))
    const mailbox = await this.mailboxOf(account, sector)
    if (!mailbox) throw new Error(NOT_OUTLOOK)
    const out: Record<string, OfficeFace> = {}
    const open: string[] = []
    for (const a of addresses) {
      const kept = this.kept.get(a)
      if (kept && kept.until > this.now) {
        this.touch(a, kept)
        out[a] = { ...kept.picture, until: kept.until, kept: true }
      } else open.push(a)
    }
    const found = await Promise.all(open.map((a) => this.inMailbox(mailbox, sector, a)))
    let started = false
    for (const [i, a] of open.entries()) {
      if (!found[i]) {
        out[a] = { until: this.now + UNSEEN_MS, refused: true }
        continue
      }
      // The browser stopped: his opening Mail starts it once for the first face that needs Outlook; the rest then ride it.
      const start = !carrier.photosNow() && opts.open === true && this.mayStart(sector)
      started ||= start
      const got = carrier.photosNow() || start ? await carrier.photo(a, start ? { start: true } : {}) : null
      if (got) out[a] = this.keep(a, got)
      else {
        this.want(a)
        out[a] = later()
      }
    }
    // Counts on the request's stall line (never an address): what this ask got, so "why no pictures" takes one look.
    const v = Object.values(out)
    const n = (f: (x: OfficeFace) => boolean) => v.filter(f).length
    // asked/photo/none/later/refused/kept, and s when it started the browser: `faces=20/p3/n5/l2/r10/k0/s`
    noteRequest('faces', `${v.length}/p${n((x) => !!x.bytes)}/n${n((x) => !x.bytes && !x.later && !x.refused)}/l${n((x) => !!x.later)}/r${n((x) => !!x.refused)}/k${n((x) => !!x.kept)}${started ? '/s' : ''}`)
    return out
  }

  /** One start per sector in START_EVERY_MS (whichever of his windows or hosts opened its Mail), counted when it is tried. */
  private mayStart(sector: string): boolean {
    const last = this.starts.get(sector)
    if (last !== undefined && this.now - last < START_EVERY_MS) return false
    this.starts.set(sector, this.now)
    return true
  }

  /** The mail account of this sector that Outlook on the box is signed in as, or null when the sector's mail goes elsewhere. */
  private async mailboxOf(account: string, sector: SectorKey): Promise<string | null> {
    if (!this.accounts || this.now - this.accounts.at > ACCOUNTS_MS) this.accounts = { at: this.now, list: (await this.d.lifeos().query<MailAccount[]>('mail:accounts', {})) ?? [] }
    const own = (m: MailAccount) => [m.address, ...(m.identities ?? []).map((i) => i.address)].some((x) => x?.trim().toLowerCase() === account)
    return this.accounts.list.find((m) => m.defaultSector === sector && own(m))?._id ?? null
  }

  /**
   * Whether the address is in this mailbox's mail as LifeOS lists it for the sector: one search of that account for the
   * address, then of all his mail, a thread of the sector naming it among its participants. Kept a day when found and
   * an hour when not.
   */
  private async inMailbox(accountId: string, sector: SectorKey, address: string): Promise<boolean> {
    const key = `${sector}|${address}`
    const seen = this.seen.get(key)
    if (seen && seen.until > this.now) return seen.in
    let hit = false
    const names = (rows: FoundRow[] | undefined) => (rows ?? []).some((r) => r.sector === sector && (r.participants ?? []).some((p) => addressOf(p) === address))
    try {
      hit = names((await this.d.lifeos().query<{ rows: FoundRow[] }>('mail:find', { text: address, accountId })).rows)
      // A thread of the sector from another of his accounts (a mail he moved into Purdue): the sector's mail as a whole.
      if (!hit) hit = names((await this.d.lifeos().query<{ rows: FoundRow[] }>('mail:find', { text: address })).rows)
    } catch {
      return false
    }
    this.seen.delete(key)
    this.seen.set(key, { in: hit, until: this.now + (hit ? SEEN_MS : UNSEEN_MS) })
    while (this.seen.size > FACES_KEPT * 4) this.seen.delete(this.seen.keys().next().value!)
    return hit
  }

  private keep(address: string, got: PhotoAnswer): OfficeFace {
    const kept: Kept = { picture: got.picture ? { type: got.picture.type, bytes: got.picture.bytes.toString('base64') } : null, until: got.until }
    this.touch(address, kept)
    while (this.kept.size > FACES_KEPT) this.kept.delete(this.kept.keys().next().value!)
    this.wanted.delete(address)
    return { ...kept.picture, until: kept.until }
  }

  private touch(address: string, kept: Kept): void {
    this.kept.delete(address)
    this.kept.set(address, kept)
  }

  /** A face asked while it could not be read waits for the browser to run for something else; never starts it. */
  private want(address: string): void {
    if (this.wanted.size >= WANTED_MAX && !this.wanted.has(address)) return
    this.wanted.add(address)
    if (this.timer) return
    this.timer = setInterval(() => void this.drain(), WANTED_EVERY_MS)
    this.timer.unref?.()
  }

  /** Reads the waiting faces while the browser runs; one Outlook did not answer is let go, and asked again by the window later. */
  async drain(): Promise<void> {
    const carrier = this.d.carrier()
    if (this.draining || !carrier) return
    this.draining = true
    try {
      if (!this.signedAs(carrier)) return
      for (const a of [...this.wanted]) {
        if (!carrier.photosNow()) return
        const got = await carrier.photo(a)
        this.wanted.delete(a)
        if (got) this.keep(a, got)
      }
    } finally {
      this.draining = false
      if (!this.wanted.size && this.timer) {
        clearInterval(this.timer)
        this.timer = null
      }
    }
  }

  /** Tests: how many faces are kept and wait. */
  sizes(): { kept: number; wanted: number } {
    return { kept: this.kept.size, wanted: this.wanted.size }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}

/**
 * Who may start the browser by opening Mail: this computer's own window, or one of his desktops' windows through a key
 * of theirs. Never a thread (refused before this), another host over the peer link, an MCP client or his phone.
 */
export const mayOpen = (by: { kind: string; peer?: string; audience?: string; client?: string }): boolean =>
  by.kind === 'local' || (by.kind === 'remote' && !by.peer && by.audience === 'client' && by.client !== 'phone')
