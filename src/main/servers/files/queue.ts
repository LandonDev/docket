import type { ServerActor, ServerTransfer } from '@shared/contract-servers'
import { asServersError, ServersError, type ServersErrorCode } from '@shared/servers/words'
import type { PartHandlers, ServiceCtx } from '../parts'
import type { HostAsks } from './computerSide'
import { Clash, Copy, type Progress } from './copy'
import { Plans } from './plans'

/**
 * The copies under way (docs/agents/servers.md "5. Files engine"): a few at a time on each server, in the order they
 * were asked for, with nobody watching. A line that drops, or a Docket that restarts, is waited for; a service that
 * was restarted takes up what it had.
 */

const A_SERVER = 3
const IN_ALL = 8
/** Ended copies kept in the list; he clears them, or they go by themselves. */
const ENDED_KEPT = 200
const SAY_MS = 400
const CLEAR_MS = 3000
/** Speed is told over this long. */
const SPEED_MS = 4000
/** How long a copy waits for a server or a Docket with nothing moving: one that never moved, and one that did. */
const PATIENCE = { new: 2 * 60_000, moved: 24 * 60 * 60_000 }

/** Another try may end otherwise, with nobody's help. */
const AGAIN: ReadonlySet<ServersErrorCode> = new Set(['dropped', 'unreachable', 'timed-out', 'service-away'])
const ACTIVE: ReadonlySet<ServerTransfer['state']> = new Set(['queued', 'running'])
const OVER: ReadonlySet<ServerTransfer['state']> = new Set(['done', 'failed', 'stopped'])

const serversOf = (t: ServerTransfer): string[] => [...new Set([...t.from, t.to].flatMap((p) => (p.at === 'server' ? [p.serverId] : [])))]
const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const stop = (): void => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal.addEventListener('abort', stop, { once: true })
  })

export class Queue {
  private readonly plans: Plans
  private readonly going = new Map<string, { stop: AbortController; ended: Promise<void> }>()
  private stopped = false

  constructor(
    private readonly svc: ServiceCtx,
    private readonly asks: HostAsks,
    private readonly patience = PATIENCE
  ) {
    this.plans = new Plans(svc)
  }

  /** What was under way when the last service ended goes on. */
  begin(): void {
    const { transfers } = this.svc.state()
    this.plans.keepOnly(new Set(transfers.map((t) => t.id)))
    if (transfers.some((t) => t.state === 'running')) this.svc.change({ transfers: transfers.map((t) => (t.state === 'running' ? { ...t, state: 'queued', now: null, bytesPerSecond: null } : t)) })
    // the engine is still being put together
    setImmediate(() => this.pump())
  }
  async end(): Promise<void> {
    this.stopped = true
    const all = [...this.going.values()]
    for (const g of all) g.stop.abort(new ServersError('service-away'))
    await Promise.all(all.map((g) => g.ended))
  }

  start(p: Pick<ServerTransfer, 'from' | 'to'> & { clash?: ServerTransfer['clash'] }, by: ServerActor): ServerTransfer {
    const { servers, transfers } = this.svc.state()
    const t: ServerTransfer = {
      id: this.svc.id('transfer'), from: p.from, to: p.to, route: null, shape: null, state: 'queued', waitId: null, clash: p.clash ?? 'ask', clashes: [],
      bytes: 0, totalBytes: null, files: 0, totalFiles: null, now: null, bytesPerSecond: null, error: null, by, startedAt: this.svc.now(), endedAt: null
    }
    const mine = serversOf(t).map((id) => {
      const s = servers.find((x) => x.id === id)
      if (!s) throw new ServersError('not-found', { what: 'such server' })
      return s
    })
    if (!mine.length) throw new ServersError('bad-request', { detail: 'one end of a copy is a server' })
    this.plans.begin(t.id, mine)
    const old = new Set(transfers.filter((x) => OVER.has(x.state)).slice(0, -ENDED_KEPT).map((x) => x.id))
    for (const id of old) this.plans.drop(id)
    this.svc.change({ transfers: [...transfers.filter((x) => !old.has(x.id)), t] })
    this.pump()
    return this.row(t.id)!
  }

  async act(id: string, act: 'pause' | 'resume' | 'stop' | 'clear' | 'answer' | 'tell', clash: 'replace' | 'skip' | 'both' | undefined, by: ServerActor): Promise<ServerTransfer | null> {
    const t = this.row(id)
    // a thread has a say in its own copies alone
    if (!t || (by.who === 'agent' && !(t.by.who === 'agent' && t.by.sessionId === by.sessionId))) throw new ServersError('not-found', { what: 'such transfer' })
    switch (act) {
      case 'tell':
        // the engine tells its thread when it stops (service.ts `change`); one that has is told by this answer
        if (by.who === 'agent' && !OVER.has(t.state) && t.state !== 'clash') this.put(id, { tell: true })
        return this.row(id)!
      case 'pause':
        if (!ACTIVE.has(t.state)) return t
        await this.halt(id, { state: 'paused', error: null })
        break
      case 'resume':
        if (t.state !== 'paused' && t.state !== 'failed') return t
        this.put(id, { state: 'queued', error: null, endedAt: null })
        break
      case 'answer':
        if (t.state !== 'clash') return t
        this.put(id, { state: 'queued', clash: clash ?? 'skip', clashes: [] })
        break
      case 'stop':
        if (OVER.has(t.state)) return t
        await this.halt(id, { state: 'stopped', endedAt: this.svc.now() })
        void this.clean(id)
        break
      case 'clear': {
        if (!OVER.has(t.state)) await this.halt(id, { state: 'stopped', endedAt: this.svc.now() })
        // its part goes while its row still says whose it is; one that is away does not hold him up
        const clean = this.clean(id)
        await Promise.race([clean, new Promise((r) => setTimeout(r, CLEAR_MS).unref())])
        this.svc.change({ transfers: this.svc.state().transfers.filter((x) => x.id !== id) })
      }
    }
    this.pump()
    return act === 'clear' ? null : this.row(id)!
  }

  // ── inside ──────────────────────────────────────────────────────────────

  private row(id: string): ServerTransfer | undefined {
    return this.svc.state().transfers.find((t) => t.id === id)
  }
  private put(id: string, patch: Partial<ServerTransfer>): void {
    if (this.row(id)) this.svc.change({ transfers: this.svc.state().transfers.map((t) => (t.id === id ? { ...t, ...patch } : t)) })
  }
  /** Ends its run, if it has one, and says what it is now. */
  private async halt(id: string, patch: Partial<ServerTransfer>): Promise<void> {
    const run = this.going.get(id)
    this.put(id, { ...patch, now: null, bytesPerSecond: null })
    run?.stop.abort(new ServersError('ended'))
    await run?.ended
  }
  private async clean(id: string, row = this.row(id)): Promise<void> {
    if (!row) return
    const signal = AbortSignal.timeout(10 * 60_000)
    try {
      // what cannot be reached keeps its part, which says by its name whose it was
      for (const s of serversOf(row)) await this.svc.connect(s, signal)
      await new Copy(row, { svc: this.svc, asks: this.asks, plans: this.plans, signal, say: () => {} }).clean()
    } catch {
      // nothing more to do here
    }
    this.plans.drop(id)
  }

  private pump(): void {
    if (this.stopped) return
    const running = this.svc.state().transfers.filter((t) => this.going.has(t.id))
    const load = new Map<string, number>()
    const add = (t: ServerTransfer): void => serversOf(t).forEach((s) => load.set(s, (load.get(s) ?? 0) + 1))
    running.forEach(add)
    let all = running.length
    for (const t of this.svc.state().transfers) {
      if (t.state !== 'queued' || this.going.has(t.id) || all >= IN_ALL || serversOf(t).some((s) => (load.get(s) ?? 0) >= A_SERVER)) continue
      add(t)
      all++
      const stop = new AbortController()
      const ended = this.run(t.id, stop.signal).finally(() => {
        this.going.delete(t.id)
        this.pump()
      })
      this.going.set(t.id, { stop, ended })
    }
  }

  private async run(id: string, signal: AbortSignal): Promise<void> {
    this.put(id, { state: 'running', error: null })
    const { now } = this.svc
    let held: Partial<ServerTransfer> = {}
    let saidAt = 0
    let most = this.row(id)!.bytes
    let movedAt = Date.now()
    let moved = most > 0
    const seen: { at: number; bytes: number }[] = []
    const say = (p: Progress, force = false): void => {
      held = { ...held, ...p }
      const at = Date.now()
      if (p.bytes !== undefined && p.bytes > most) {
        most = p.bytes
        movedAt = at
        moved = true
      }
      if (signal.aborted || (!force && at - saidAt < SAY_MS)) return
      saidAt = at
      const bytes = held.bytes ?? this.row(id)?.bytes ?? 0
      seen.push({ at, bytes })
      while (seen.length > 2 && at - seen[0].at > SPEED_MS) seen.shift()
      const [first] = seen
      this.put(id, { ...held, bytesPerSecond: at - first.at > SAY_MS ? Math.max(0, Math.round(((bytes - first.bytes) / (at - first.at)) * 1000)) : null, error: null })
      held = {}
    }
    const over = (patch: Partial<ServerTransfer>): void => {
      if (signal.aborted) return
      this.put(id, { ...held, now: null, bytesPerSecond: null, endedAt: patch.state === 'clash' || patch.state === 'paused' ? null : now(), ...patch })
      const t = this.row(id)
      if (t && patch.state !== 'clash' && patch.state !== 'paused') this.svc.note({ by: t.by, act: 'transfer', serverId: serversOf(t)[0] ?? null, what: `${t.from.length === 1 ? t.from[0].file : `${t.from.length} items`} to ${t.to.file}`, outcome: patch.state === 'done' ? 'ok' : 'failed' })
    }
    for (;;) {
      try {
        signal.throwIfAborted()
        const left = await new Copy(this.row(id)!, { svc: this.svc, asks: this.asks, plans: this.plans, signal, say }).run()
        return over({ state: 'done', error: left })
      } catch (err) {
        if (signal.aborted) return
        if (err instanceof Clash) {
          // names are chosen again by what he says; a part that is there stays
          this.plans.unname(id)
          return over({ state: 'clash', clashes: err.names.slice(0, 100).map((n) => n.slice(0, 1024)) })
        }
        const e = asServersError(err)
        const words = e.words.slice(0, 500)
        // he ended the connection himself
        if (e.code === 'ended') return over({ state: 'paused', error: words })
        const waited = Date.now() - movedAt
        if (!AGAIN.has(e.code) || waited > (moved ? this.patience.moved : this.patience.new)) return over({ state: 'failed', error: words })
        this.put(id, { now: null, bytesPerSecond: null, error: words })
        seen.length = 0
        try {
          await this.back(id, e, AbortSignal.any([signal, AbortSignal.timeout((moved ? this.patience.moved : this.patience.new) - waited + 1000)]))
        } catch (no) {
          if (signal.aborted) return
          const why = asServersError(no)
          return over({ state: 'failed', error: AGAIN.has(why.code) || (no as Error).name === 'TimeoutError' ? words : why.words.slice(0, 500) })
        }
      }
    }
  }

  /** Until every server of it answers again. */
  private async back(id: string, e: ServersError, signal: AbortSignal): Promise<void> {
    await pause(e.code === 'service-away' ? 2000 : 250, signal)
    for (const s of serversOf(this.row(id)!)) await (this.svc.reconnect ?? this.svc.connect)(s, signal)
  }
}

export const transferHandlers = (queue: (svc: ServiceCtx) => Queue): PartHandlers => ({
  'servers.transfers.start': (p, { by }, svc) => queue(svc).start(p, by),
  'servers.transfers.act': ({ id, act, clash }, { by }, svc) => queue(svc).act(id, act, clash, by)
})
