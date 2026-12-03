import { maskGuestAddresses } from '@shared/work/guestChip'
import { ROUTINE_UNKNOWN, routineRunUp } from '../provenance'
import { z } from 'zod'
import type { OutboxItem } from '@shared/contract-work-outbox'
import { errorText, needsHim, WORK_HOME, workspaceKindOf, type ActKind, type HeldItem, type LifeosOrigin } from '@shared/work'
import { configureLifeosRow } from '../../addonStore'
import { configureComputerHold, HELD_STALE, type HeldComputerCall } from '../../computer/run'
import type { ComputerToolOutcome } from '../../computer/result'
import type { CtxPart } from '../ctx'
import { lifeosAddress, lifeosSeamsFor } from '../lifeos/ctx'
import { WORK_MODULES, type ActKindDef, type WorkCtx } from '../modules'
import { scopeFactsOf, workAddonScope, WORK_ORPHAN } from '../scope'
import { rowOf } from '../sessionRow'
import { addonCallKind, makeAddonGate, sealAddonMatcher } from './catch'
import { ActKinds, ActStale } from './kinds'
import { calendarOpKind, LifeosHeldItems, mailSendKind } from './lifeosHeld'
import { EarnedStore } from './earned'
import { Outbox } from './outbox'
import { isLifeosRow, isLifeosSpec, type RuleAddons } from './rules'
import { addonTouch } from '../working'
import { HeldStore, HELD_TABLE, LIVE_LOST } from './store'
import { lostNote } from './words'
import { heldKey, syncTells, tellHeld, type TellsDeps } from './tells'
import { heldLine } from './words'
import { OutboxRequests } from './requests'
import { hisZone } from '../clock'

/**
 * `ctx.held`, and the hold's wiring into the host (docs/agents/work-outbox.md).
 * Made once at boot, Work on or off, since a Work row keeps its fence with
 * the switch off: the catch on every add-on call, the hold on a Work
 * thread's computer acts and the guard on the LifeOS add-on row are all
 * installed here and read the row, never the switch. Only the watch on
 * LifeOS's held items runs while Work is on.
 */

/** A computer act the host kept for the owner's press: what he is shown, and what must still hold when he presses. */
export const ComputerActPayloadSchema = z.object({
  tool: z.string(),
  /** the call as the model made it; carried out exactly */
  args: z.record(z.string(), z.unknown()),
  app: z.object({ name: z.string(), bundleId: z.string().nullable() }),
  window: z.string().nullable(),
  /** `screen`: the host read the act as outward; `flag`: the model flagged it */
  why: z.enum(['screen', 'flag']),
  /** the act's own word, as the control says it */
  label: z.string(),
  /** the whole call in his words */
  title: z.string(),
  /** what the host read: which step, and what it lands on */
  read: z.object({ step: z.number(), why: z.string(), label: z.string(), on: z.string(), grantable: z.literal(false).optional(), kind: z.enum(['send', 'access']).optional() }).nullable(),
  /** the window as it was read; the file stays on this host and a screen gets its bytes from `work.outbox.get` */
  picture: z.object({ path: z.string().optional(), mimeType: z.string(), width: z.number(), height: z.number(), data: z.string().optional() }).nullable(),
  mark: z.string(),
  targets: z.array(z.object({ step: z.number(), param: z.enum(['element', 'start_element', 'focus', 'point']), sig: z.string(), ordinal: z.number(), count: z.number() }))
})
export type ComputerActPayload = z.infer<typeof ComputerActPayloadSchema>

/** What the outbox module's handlers reach (work/outbox/index.ts). */
export interface OutboxHost {
  outbox: Outbox
  store: HeldStore
  earned: EarnedStore
  addons: RuleAddons | null
  setForWork(addonId: string, forWork: boolean): boolean
  mcpUrl(): string
  isWorkScope(workspaceId: string): boolean
  /** drop what the hold keeps in memory for threads that are gone */
  forget(sessionIds: readonly string[]): void
  /** a thread's requests for his press (requests.ts) */
  requests: OutboxRequests
}
const hosts = new WeakMap<WorkCtx, OutboxHost>()
export const outboxHostOf = (ctx: WorkCtx): OutboxHost | undefined => hosts.get(ctx)

/** A burst of Outbox changes brings what it tells up to date once. */
export const TELL_SYNC_MS = 250

/** The run a thread acts for when this host cannot follow its line to the end: no routine has it, so no grant fits it. */
export { ROUTINE_UNKNOWN }

const outcomeText = (out: ComputerToolOutcome): string => [...out.steps, ...(out.body ? [out.body] : [])].join('\n')

export const heldPart: CtxPart<'held'> = (ctx, deps) => {
  const facts = scopeFactsOf(deps.registry)
  const store = new HeldStore(deps.db)
  const earned = new EarnedStore(deps.db)
  const kinds = new ActKinds(() => WORK_MODULES)
  const mcpUrl = (): string => lifeosSeamsFor.current?.address?.mcpUrl ?? lifeosAddress().mcpUrl
  const isWorkScope = (workspaceId: string): boolean =>
    workspaceId === WORK_HOME || workspaceId === WORK_ORPHAN || facts.workspaces().some((w) => w.id === workspaceId && workspaceKindOf(w) === 'work')
  const rootOf = (sessionId: string): string => {
    // Undecorated: this runs inside Outbox reads, and a Work root's decoration reads the Outbox.
    let at = rowOf(deps.registry, sessionId)
    for (let hops = 0; at?.parentId && hops < 32; hops++) at = rowOf(deps.registry, at.parentId)
    return at?.id ?? sessionId
  }
  /**
   * The routine run a thread acts for: its own, or the nearest above it by
   * parent or starter. A run's subagent acts for the run. A thread whose line
   * this host cannot follow to its end (a parent on another host, or more than
   * 32 links) acts for an unknown run, which takes no grant (milestone 50's
   * hold review, finding 5).
   */
  // (a thread this host has no row of acts for no run, as before: the shared walk says unknown for it)
  const routineRunOf = (sessionId: string): string | null => (deps.registry.get(sessionId) ? routineRunUp((id) => deps.registry.get(id), sessionId) : null)

  // What a stop left behind: a row that was being sent is never sent again by the host, and a live act's screen went with the process.
  try {
    if (deps.db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(HELD_TABLE)) {
      const { interrupted, lost, missed, lostRows } = store.recover()
      if (interrupted || lost || missed) ctx.log(`outbox: ${interrupted} send(s) were cut off by a stop and wait on the owner; ${lost} live act(s) went stale; ${missed} scheduled send(s) missed their time`)
      // A live act's screen went with the stop: its thread is told at once, once for all of its steps, so it does them
      // again and brings up the card by itself. After the boot's turn, once the threads can be reached.
      const byThread = new Map<string, { n: number; summary: string }[]>()
      for (const r of lostRows) if (r.sessionId) byThread.set(r.sessionId, [...(byThread.get(r.sessionId) ?? []), r])
      if (byThread.size)
        setTimeout(() => {
          for (const [sessionId, rows] of byThread) {
            const note = lostNote(rows)
            void ctx.threads.resume(sessionId, note).catch(() => deps.registry.whisper(sessionId, note))
          }
        }, 0)
    }
  } catch (err) {
    ctx.log(`outbox: could not put right what a stop left: ${errorText(err)}`)
  }

  // What the Outbox tells him goes through `ctx.tell` (tells.ts): the digest's rule decides whether a held item
  // interrupts (it has a clock) or waits. The thread's notifier is no longer called from here.
  const tells: TellsDeps = { ctx, kindOf: (kind) => kinds.get(kind as ActKind) ?? undefined, workspaces: () => facts.workspaces() }
  const notify = (item: OutboxItem): void => {
    try {
      tellHeld(tells, item)
    } catch (err) {
      ctx.log(`outbox: the held item was not told: ${errorText(err)}`)
    }
  }
  const outbox = new Outbox({
    ctx,
    store,
    kinds,
    scopeKeyOf(sessionId) {
      const session = deps.registry.get(sessionId)
      const key = session ? workAddonScope(facts, session) : null
      return key && key !== WORK_ORPHAN ? key : null
    },
    // The routines pillar keeps its runs (milestone 32); until it does, no run is known and a routine's act takes no grant.
    routineOf(runId) {
      try {
        const row = deps.db.prepare(`SELECT routine_id FROM work_routine_runs WHERE id = ?`).get(runId) as { routine_id?: string } | undefined
        return row?.routine_id ?? null
      } catch {
        return null
      }
    },
    rootOf,
    routineRunOf,
    whisper: (sessionId, text) => deps.registry.whisper(sessionId, maskGuestAddresses(text)),
    notify,
    earned
  })
  outbox.seals.set('addon.call', sealAddonMatcher as never)
  // An item that reached its end is no longer waiting: its row goes at once. Whatever else moved (a failed send, an
  // offer, an item decided on another device) is brought up to date a moment later, once for a burst of changes.
  outbox.onDecided((item) => {
    // One that still waits on him (a failed send, one out of date) is told again as it stands by the sync below.
    if (!needsHim(item)) ctx.tell.done(heldKey(item.ref))
  })
  let syncing: ReturnType<typeof setTimeout> | null = null
  outbox.onChange(() => {
    if (syncing) return
    syncing = setTimeout(() => {
      syncing = null
      syncTells(tells, {
        waiting: () => outbox.list({ show: 'waiting', limit: 500 }).items,
        offers: () => outbox.offers(),
        lifeosLoaded: () => outbox.lifeos?.loadedTables?.() ?? null
      })
    }, TELL_SYNC_MS)
    syncing.unref?.()
  })

  // ── the catch on every add-on call ──────────────────────────────────
  const addons: RuleAddons | null = deps.addons ?? null
  if (addons && deps.addonHost) {
    // An unknown run is stamped as it is, so a LifeOS draft from such a thread takes no grant either (milestone 50's hold re-review, 13).
    const origin = (sessionId: string): LifeosOrigin | null => {
      const root = deps.registry.get(rootOf(sessionId))
      if (!root) return null
      const scope = ctx.scopeOf(root.id)
      const workspaceId = scope?.workspaceId ?? (root.projectId ? deps.registry.getProject(root.projectId)?.workspaceId : null) ?? root.workspaceId ?? null
      return { app: 'tempcode', threadId: root.id, host: ctx.host, ...(workspaceId ? { workspaceId } : {}), ...(routineRunOf(sessionId) ? { routineRunId: routineRunOf(sessionId)! } : {}) }
    }
    const gate = makeAddonGate({ outbox, store, addons, sessions: deps.registry, mcpUrl, isWorkScope, originOf: origin, modules: () => WORK_MODULES, ctx, log: ctx.log })
    const door = deps.addonHost.setGate(gate)
    // What a Work subagent's LifeOS write made, read from LifeOS's own answer, kept by the subagent (work/working.ts).
    deps.addonHost.observe((call, result) => {
      if (!call.work || !call.sessionId || !isLifeosRow(addons, call.row, mcpUrl())) return
      const report = addonTouch(call.tool, result)
      if (report) ctx.working.touch(call.sessionId, report)
    })
    kinds.register(addonCallKind({ addons, ungated: (addonId, tool, args) => door.ungated(addonId, tool, args) }))
  }
  // The row that holds a LifeOS key keeps LifeOS's address, whoever writes it.
  configureLifeosRow((spec) => isLifeosSpec(spec, mcpUrl()))

  // ── the hold on a Work thread's computer acts ───────────────────────
  /** How to carry out each live act, by its row: the thread's own computer session, which a restart does not keep. */
  const carries = new Map<string, HeldComputerCall['carryOut']>()
  const computerAct: ActKindDef<ComputerActPayload, never> = {
    kind: 'computer.act',
    store: 'host',
    payload: ComputerActPayloadSchema,
    words: (p) => ({ summary: p.title, verb: p.label }),
    async execute(_p, act) {
      const id = act.item.ref.at === 'host' ? act.item.ref.id : ''
      const carry = carries.get(id)
      if (!carry) throw new ActStale(LIVE_LOST)
      const out = await carry()
      if (out.stale) throw new ActStale(`${HELD_STALE}. Nothing was sent.`)
      if (out.isError) throw new Error(out.body ?? 'the computer call failed')
      return { summary: act.item.summary, ref: { text: outcomeText(out) } }
    },
    wayBack: () => null
  }
  kinds.register(computerAct)
  kinds.register(mailSendKind)
  kinds.register(calendarOpKind)
  configureComputerHold({
    hold(call) {
      const payload: ComputerActPayload = {
        tool: call.tool,
        args: call.args,
        app: call.app,
        window: call.window,
        why: call.why,
        label: call.label,
        title: call.title,
        read: call.read,
        picture: call.picture,
        mark: call.mark,
        targets: call.targets
      }
      // Its way to run is kept before anything may run it: approved automatically, it goes as it is held.
      const { row } = outbox.hold({ kind: 'computer.act', sessionId: call.threadId, payload, why: call.why, origin: 'computer', state: 'live', onRow: (made) => carries.set(made.id, call.carryOut) })
      return heldLine(row)
    }
  })
  // A row that reached its end keeps no way to run again.
  store.onChange((row) => {
    if (row.state === 'sent' || row.state === 'discarded' || row.state === 'stale') carries.delete(row.id)
  })

  // ── LifeOS's own held items, while Work is on ───────────────────────
  const lifeos = new LifeosHeldItems({ ctx, outbox, session: (id) => deps.registry.get(id) ?? null })
  // A cancel LifeOS still has to hear goes out with Work off too, and its drain runs from boot.
  outbox.cancelAnyway = (id) => lifeos.cancelMail(id)
  outbox.startDrain()
  deps.whileOn(() => {
    outbox.lifeos = lifeos
    const stop = lifeos.start()
    const stopSchedules = outbox.startSchedules()
    // Tasks a send owed while LifeOS was out of reach.
    void outbox.completeTasks()
    return () => {
      stop()
      stopSchedules()
      outbox.lifeos = null
    }
  })

  const requests = new OutboxRequests({
    ctx,
    outbox,
    store,
    rootOf,
    whisper: (sessionId, text) => deps.registry.whisper(sessionId, maskGuestAddresses(text)),
    zone: () => hisZone(ctx),
    // Its undecorated row (work/sessionRow.ts): `get` decorates a Work root, whose outcome reads the open requests, so a
    // request's placement read through it began the records' read again down to the stack's end (J82, 2026-12-03).
    alive: (sessionId) => {
      const s = rowOf(deps.registry, sessionId)
      return !!s && !s.archived
    }
  })
  // A request whose items were all decided elsewhere ends at once.
  outbox.onDecided(() => requests.sweep())
  hosts.set(ctx, {
    requests,
    outbox,
    store,
    earned,
    addons,
    setForWork: (addonId, forWork) => deps.addons?.setWorkMarks(addonId, { forWork }) ?? false,
    mcpUrl,
    isWorkScope,
    forget(sessionIds) {
      for (const id of sessionIds) for (const row of store.liveOf(id)) carries.delete(row.id)
    }
  })

  return {
    held: {
      // Holds the act, or carries it out now when a standing grant of the owner's fits; the item says which by its state.
      create: (act): HeldItem => outbox.wire(outbox.hold({ kind: act.kind, sessionId: act.sessionId, payload: act.payload, account: act.account ?? null }).row),
      onDecided: (fn) => outbox.onDecided(fn)
    }
  }
}
