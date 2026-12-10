import type { MasterBriefs } from '@shared/contract-batch'
import { ackMaster, adoptBrief, dropDirect, foldMasterPush, foldOut, masterRows, nextExpiry, reconcileThreads, type MasterPush, type MasterRow, type MastersByHost } from '@shared/mastersMenu'
import type { MastersState } from '@shared/mastersRules'
import { hostState, hostWords } from '@shared/hostState'

/**
 * Every linked host's masters, held in the main process for the menu bar
 * item (src/main/tray.ts, docs/agents/menu-bar-masters.md) and for the
 * windows' Masters page (mastersFeed.ts). It runs while either holds it
 * (`hold`, `drop`). It asks a host
 * once, when its link comes up (`batch.masters`; this host's own from
 * mastersBrief.ts), and after that only folds the pushes the link already
 * carries: it never polls, never boots a harness, and holds no timer but
 * the one to the next needs-you expiry. It asks a host again only when the
 * host says so itself: a master it holds no brief of, or a `resync`. A
 * master's line its host could read only late comes as a push of its own
 * (`master-line`), here and over a link alike. Off (the setting, or no tray) it
 * holds nothing and every push is dropped at the first line.
 */
/** A down host's one state as a sentence: this computer's own link to it is all the main process knows of it. */
export const awaySaid = (host: WatchedHost): string =>
  hostWords(hostState({ id: host.id, name: host.name, link: { transport: host.refused ? 'unauthorized' : 'offline', downSince: host.downSince ?? null } })).sentence

export interface WatchedHost {
  id: string
  name: string
  /** its link is up now (this host's own row always is) */
  up: boolean
  /** its link was refused (the key), so it is signed out rather than offline */
  refused?: boolean
  /** when its link left open */
  downSince?: number | null
}

export interface MastersWatchDeps {
  /** this host's environment id */
  localId: string
  /** this host and every saved host the main process keeps a link to */
  hosts(): WatchedHost[]
  /** a host's briefs and its threads out of other hosts' batches, whole; null when it does not offer the read (an older app there); a rejection when its link is down */
  ask(hostId: string): Promise<MasterBriefs | null>
  /** this host's own changes, shaped as the pushes a link carries */
  onLocal(listener: (push: MasterPush) => void): () => void
  now?: () => number
  log?: (line: string) => void
}

const FOLDED = new Set(['session', 'sessions', 'notes', 'batch', 'master-eta', 'master-line', 'session-removed'])

/** An ask on its way, whether another was wanted meanwhile, and every push that landed since it left. */
type Ask = { again: boolean; missed: { from: string; push: MasterPush }[] }

export class MastersWatch {
  private readonly held: MastersByHost = new Map()
  private readonly listeners = new Set<() => void>()
  /** hosts with an ask in flight */
  private readonly asking = new Map<string, Ask>()
  private offLocal: (() => void) | null = null
  private expiry: ReturnType<typeof setTimeout> | null = null
  /** who needs the watch running: the menu bar item, the windows */
  private readonly holders = new Set<string>()
  /** hosts whose first ask has settled, answered or not: until every host in reach has, a reader is still loading */
  private readonly settled = new Set<string>()
  /** each host's word of its threads in other hosts' batches, as it last answered and pushed since: laid over the
   *  briefs of a host that answers after it, so the order the answers come in never hides a question (R1-S3) */
  private readonly outs = new Map<string, MasterBriefs['out']>()

  constructor(private readonly deps: MastersWatchDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  get running(): boolean {
    return this.offLocal !== null
  }

  /** `who` needs the masters: the watch runs from the first holder to the last. */
  hold(who: string): void {
    this.holders.add(who)
    this.start()
  }

  drop(who: string): void {
    if (this.holders.delete(who) && this.holders.size === 0) this.stop()
  }

  /** Begin: this host's own listeners, and one ask of every host whose link is up. */
  start(): void {
    if (this.offLocal) return
    this.offLocal = this.deps.onLocal((push) => this.fold(this.deps.localId, push))
    for (const host of this.deps.hosts()) if (host.up) this.fill(host.id)
  }

  stop(): void {
    this.offLocal?.()
    this.offLocal = null
    if (this.expiry) clearTimeout(this.expiry)
    this.expiry = null
    this.held.clear()
    this.asking.clear()
    this.settled.clear()
    this.outs.clear()
    this.holders.clear()
  }

  /** A saved host's link came up: its masters are asked for once. */
  linkUp(hostId: string): void {
    if (!this.offLocal) return
    // What it said of a finish is from before the drop: none is held until this link's own answer says one.
    const held = this.held.get(hostId)
    if (held) for (const [id, brief] of held) if (brief.eta) held.set(id, (({ eta: _eta, ...rest }) => rest)(brief))
    this.fill(hostId)
  }

  /** A link went down (its rows stay as last heard, and the menu says so) or a host left the saved list: its rows go, and its word of threads in other hosts' batches. */
  hostsMoved(): void {
    if (!this.offLocal) return
    const saved = new Set(this.deps.hosts().map((h) => h.id))
    for (const id of [...this.held.keys()]) {
      if (saved.has(id)) continue
      this.held.delete(id)
      dropDirect(this.held, id)
    }
    for (const id of [...this.outs.keys()]) if (!saved.has(id)) this.outs.delete(id)
    this.emit()
  }

  /** A push off a saved host's link. Never consumes it: the other readers see it too. */
  onPeerPush(from: string, push: { push: string }): void {
    if (!this.offLocal) return
    // The host shed pushes this socket was too slow for (wire.ts SocketBudget): what it holds is asked for once
    // more; the answer is its whole word of its masters and of its threads in other hosts' batches.
    if (push.push === 'resync') {
      // What this host pushed before it said so is no longer its newest word: an answer on its way must not replay it.
      for (const ask of this.asking.values()) ask.missed = ask.missed.filter((m) => m.from !== from)
      return this.fill(from)
    }
    if (FOLDED.has(push.push)) this.fold(from, push as MasterPush)
  }

  /** He pressed the master's row: a failure it holds is seen, and stops calling him. */
  ack(hostId: string, id: string, only?: 'step'): void {
    if (ackMaster(this.held, hostId, id, only)) this.emit()
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** The rows now, and for each host whose link is down that holds some, its one state's sentence ("The box is offline",
   *  "Mac mini no longer lets this computer in"; src/shared/hostState.ts). A read: it changes nothing. */
  snapshot(now = this.now()): { rows: MasterRow[]; away: string[] } {
    // A host whose link is down keeps its rows as last heard, without a finish: that time is from when it was heard.
    const away = this.deps.hosts().filter((h) => !h.up)
    return { rows: masterRows(this.held, now, undefined, new Set(away.map((h) => h.id))), away: away.filter((h) => (this.held.get(h.id)?.size ?? 0) > 0).map(awaySaid) }
  }

  /**
   * What is held, whole, for a reader that lays its own rule over it (the Masters page, src/shared/mastersPage.ts):
   * every host with whether its link is up, every brief, and whether each host in reach has answered once. A read.
   */
  state(): MastersState {
    const hosts = this.deps.hosts()
    return {
      hosts: hosts.map((h) => ({ id: h.id, name: h.name, up: h.up })),
      masters: [...this.held].flatMap(([hostId, masters]) => [...masters.values()].map((brief) => ({ hostId, brief }))),
      ready: this.running && hosts.every((h) => !h.up || this.settled.has(h.id))
    }
  }

  private fold(from: string, push: MasterPush): void {
    // What arrives while an answer is on its way is folded again over the answer: the asked host's own pushes, and
    // another host's word of a thread whose master the answer brings.
    for (const ask of this.asking.values()) ask.missed.push({ from, push })
    const out = this.outs.get(from)
    if (out) this.outs.set(from, foldOut(out, push))
    const result = foldMasterPush(this.held, from, push, this.now())
    if (result === 'unknown') this.fill(from)
    if (result !== 'none') this.emit()
  }

  private fill(hostId: string): void {
    const flying = this.asking.get(hostId)
    if (flying) {
      flying.again = true
      return
    }
    const ask: Ask = { again: false, missed: [] }
    this.asking.set(hostId, ask)
    void this.deps
      .ask(hostId)
      .then((answer) => {
        if (this.asking.get(hostId) !== ask) return
        if (answer === null) {
          this.held.delete(hostId)
          return
        }
        const prev = this.held.get(hostId)
        // A finish from a host that does not push its moves is as of this ask alone: it is not kept, since nothing
        // would ever correct it.
        const briefs = answer.etaLive ? answer.masters : answer.masters.map(({ eta: _eta, ...b }) => b)
        const fresh = new Map(briefs.map((b) => [b.id, adoptBrief(b, prev?.get(b.id))]))
        this.held.set(hostId, fresh)
        reconcileThreads(this.held, hostId, answer.out)
        // The pushes that landed since the ask left are folded again over the answer: this host's own over what it
        // just said (its masters, and its threads in other hosts' batches), and another host's word of a thread
        // over this host's fresh rows alone, so an older answer never rewinds another host's rows.
        const own: MastersByHost = new Map([[hostId, fresh]])
        // Another host's word of its threads in these masters' batches, heard before this answer (its own answer came
        // first): a thread's own host knows it better than the master's record, while its link is up (a word from
        // before a drop is no newer than the record).
        const up = new Set(this.deps.hosts().filter((h) => h.up).map((h) => h.id))
        for (const [from, out] of this.outs) if (from !== hostId && up.has(from)) reconcileThreads(own, from, out)
        this.outs.set(hostId, answer.out)
        for (const missed of ask.missed) if (foldMasterPush(missed.from === hostId ? this.held : own, missed.from, missed.push, this.now()) === 'unknown') ask.again = true
      })
      .catch((err: unknown) => this.deps.log?.(`${hostId}: masters not read (${err instanceof Error ? err.message : String(err)})`))
      .finally(() => {
        if (this.asking.get(hostId) !== ask) return
        this.asking.delete(hostId)
        this.settled.add(hostId)
        if (ask.again) this.fill(hostId)
        this.emit()
      })
  }

  private emit(): void {
    this.armExpiry()
    for (const listener of [...this.listeners]) listener()
  }

  /** A needs-you item that expires changes the glyph with no push: one timer to the soonest. */
  private armExpiry(): void {
    if (this.expiry) clearTimeout(this.expiry)
    this.expiry = null
    const next = nextExpiry(this.held, this.now())
    if (next === null) return
    this.expiry = setTimeout(() => this.emit(), Math.min(next - this.now() + 50, 2 ** 31 - 1))
    this.expiry.unref?.()
  }
}
