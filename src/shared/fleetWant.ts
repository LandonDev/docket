import { z } from 'zod'
import type { AgentAppId } from './agentApps'
import { mayAct, type Caller, type HostKind, type Target, actingKind } from './computerKind'

/**
 * Update all (plan two's K3, docs/agents/releases.md "Update all"): what each computer should run, kept on the box as a
 * want, which each computer brings itself to and reports through its facts. A want names no version, only "the newest"
 * (Docket: the feed's, or master on the box; an app: the newest inside the range Docket supports), so no want can move
 * a computer back. Nothing writes one but his press: Update all…, a row's Update…, a cell.
 */

export const FLEET_APPS = ['claude', 'codex', 'muse', 'antigravity', 'cursor'] as const satisfies readonly AgentAppId[]
export type FleetItem = 'docket' | AgentAppId
/** When Docket installs: at the computer's next idle moment, or now. Agent apps always go at once (running threads keep
 *  their binary; on Windows they wait for the app's threads, `now` pauses them). */
export type FleetWhen = 'idle' | 'now'

/** Who pressed: the caller as `mayAct` reads it and the computer behind it, if any (Remove drops its wants). */
export interface WantAsker {
  caller: Caller
  env: string | null
}

/** One computer's want as the box keeps it. */
export interface Want {
  /** Each press makes a new id; a report names the want it is about, so a late report of an older press is ignored. */
  id: string
  docket?: { when: FleetWhen }
  apps?: AgentAppId[]
  asker: WantAsker
  at: number
}

/** A version that failed to install on one computer, held on every other until he presses again. */
export interface Hold {
  item: FleetItem
  version: string
  /** The computer it failed on, and its words. */
  failedOn: string
  why?: string
  at: number
}

/** A computer's want as `fleet.wants` answers it: `gated` while Docket waits for the computers before it in the order. */
export type WantView = Want & { gated?: true }

/** `fleet.wants`: the wants the caller may read and every hold. */
export interface FleetWants {
  wants: Record<string, WantView>
  holds: Hold[]
}

/** A press's target: a computer and what it should bring to the newest. No field can name a version. */
export const WantTargetSchema = z.strictObject({
  environmentId: z.string().min(1).max(128),
  docket: z.strictObject({ when: z.enum(['idle', 'now']) }).optional(),
  apps: z.array(z.enum(FLEET_APPS)).max(FLEET_APPS.length).optional()
})
export type WantTarget = z.infer<typeof WantTargetSchema>

export type FleetPush = { push: 'fleet.want' }

const request = <M extends string, P extends z.ZodType>(method: M, params: P) => z.object({ id: z.string(), method: z.literal(method), params })

export const FleetRequestSchemas = [
  /** → FleetWants. Kept on the box; another computer forwards its window's read. */
  request('fleet.wants', z.object({}).optional()),
  /** → FleetWants once written; each target a row of `mayAct`'s `want` (and `manage` for agent apps). A target named
   *  again replaces its want and lifts the holds on what it names (Try again). */
  request('fleet.update.run', z.strictObject({ targets: z.array(WantTargetSchema).min(1).max(64) })),
  /** → FleetWants: drops a computer's want, or one item of it. */
  request('fleet.update.cancel', z.strictObject({ environmentId: z.string().min(1).max(128), item: z.enum(['docket', ...FLEET_APPS]).optional() })),
  /** → { ok: true }: a computer says how one item of its own want ended, over its own link only. */
  request(
    'fleet.report',
    z.strictObject({
      wantId: z.string().min(1).max(64),
      item: z.enum(['docket', ...FLEET_APPS]),
      outcome: z.enum(['met', 'failed', 'skipped']),
      version: z.string().max(64).optional(),
      why: z.string().max(500).optional()
    })
  )
] as const

/**
 * The refusal of one target of a press, or null. A want for any computer from the giver's window or the phone; from an
 * `own` computer for itself and other `own` ones, never the box or the giver. Agent apps are its manage row as well: a
 * given or managed computer takes Docket alone.
 */
export function wantRefusal(caller: Caller | null, target: Target | null, t: Pick<WantTarget, 'docket' | 'apps'>): string | null {
  if (!caller) return 'forbidden: an update is his press, from his own computers or his phone'
  if (!target) return 'forbidden: an update reaches only a computer the box knows'
  if (!t.docket && !t.apps?.length) return 'fleet.update.run: name Docket or an agent app'
  if (!mayAct(caller, target, 'want')) {
    if (target === 'box' || target === 'giver') return `forbidden: the ${target === 'box' ? "box's" : "giver's"} updates are pressed from the giver or the phone`
    return 'forbidden: that computer is not one of his own'
  }
  if (t.apps?.length && target !== 'box' && !mayAct(caller, target, 'manage', { turnedOn: true })) return "forbidden: that computer's agent apps are not updated from afar"
  return null
}

/** The target a host kind is as a want's: the box is its own. */
export const targetOf = (kind: HostKind | 'box'): Target => (kind === 'box' ? 'box' : actingKind(kind))

// ── the plan the dialog shows ────────────────────────────────────────────

/** One agent app on a computer, as its Doctor row says (doctor.get with `updates`). */
export interface PlanApp {
  id: AgentAppId
  name: string
  version: string | null
  newest?: string
  behind: boolean
  canUpdate: boolean
  /** the command to copy where Docket will not run it */
  command?: string
  /** why Docket will not (past the range, no installer it owns) */
  why?: string
}

/** One computer as the view reads it. */
export interface PlanComputer {
  environmentId: string
  name: string
  kind: HostKind | 'box'
  /** It answers now; an offline computer takes its want when it is back. */
  online: boolean
  /** The computer this window runs on: last in the order, so the view lasts. */
  here: boolean
  /** Docket there: the version it runs and the newer one known (a release waiting or downloading, the box's master),
   *  `canUpdate` false where it cannot update itself (a dev build, the phone). `behind` on the box: releases behind. */
  docket: { version: string; newer?: string; canUpdate: boolean; behind?: number }
  /** null while its rows are not read (offline, or not yet). */
  apps: PlanApp[] | null
  /** Threads running there now: a Docket install pauses them and they resume after it. */
  running: number
}

export interface PlanChange {
  item: FleetItem
  from: string | null
  /** The newer version when known; absent means "the newest" (an offline computer, a release not yet read). */
  to?: string
}

export interface PlanSkip {
  item: FleetItem
  why: string
  /** The command to copy for a manual install. */
  command?: string
}

export interface PlanRow {
  environmentId: string
  name: string
  changes: PlanChange[]
  skipped: PlanSkip[]
  /** Threads that pause while Docket installs there. */
  pauses: number
  /** It is offline: the want waits there until it is back. */
  later: boolean
}

export interface UpdatePlan {
  /** In the order they act: the other computers, then the box, then this window's. */
  rows: PlanRow[]
  /** What the press sends: one target a computer with something to change. */
  targets: WantTarget[]
  /** Threads that pause, all computers. */
  pauses: number
}

/** The skip words for a computer the caller may not update, by kind. */
function kindSkip(caller: Caller, c: PlanComputer): string | null {
  const refused = wantRefusal(caller, targetOf(c.kind), { docket: { when: 'idle' } })
  if (!refused) return null
  if (c.kind === 'box' || c.kind === 'giver') return 'Pressed from the giver or the phone'
  return 'Not one of his own computers'
}

const held = (holds: readonly Hold[], item: FleetItem, version: string | undefined, names: (env: string) => string): string | null => {
  const h = version ? holds.find((x) => x.item === item && x.version === version) : undefined
  return h ? `Held: ${h.version} failed on ${names(h.failedOn)}` : null
}

/**
 * What one press does on each computer: what changes, what is skipped and why (offline: "when it is back"; manual: the
 * command; past what Docket supports; a held version; a managed or given computer's agent apps), how many running
 * threads pause and where, and the order. `only`: one computer (a row's Update…). Pure: the dialog and its tests read it.
 */
export function planUpdate(
  computers: readonly PlanComputer[],
  opts: { caller: Caller; when: FleetWhen; holds?: readonly Hold[]; only?: string; apps?: readonly AgentAppId[] }
): UpdatePlan {
  const holds = opts.holds ?? []
  const names = (env: string): string => computers.find((c) => c.environmentId === env)?.name ?? 'another computer'
  const rank = (c: PlanComputer): number => (c.here ? 2 : c.kind === 'box' ? 1 : 0)
  const ordered = computers
    .filter((c) => !opts.only || c.environmentId === opts.only)
    .map((c, i) => ({ c, i }))
    .sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i)
    .map(({ c }) => c)
  const rows: PlanRow[] = []
  const targets: WantTarget[] = []
  for (const c of ordered) {
    const row: PlanRow = { environmentId: c.environmentId, name: c.name, changes: [], skipped: [], pauses: 0, later: !c.online }
    rows.push(row)
    const refused = kindSkip(opts.caller, c)
    if (refused) {
      row.skipped.push({ item: 'docket', why: refused })
      continue
    }
    const target: WantTarget = { environmentId: c.environmentId }
    // Docket: the newest. A computer that says it runs the newest has nothing to do; an offline one takes it on return.
    const docketHeld = held(holds, 'docket', c.docket.newer, names)
    if (!c.docket.canUpdate) row.skipped.push({ item: 'docket', why: c.kind === 'box' ? 'The box cannot deploy itself' : 'This build cannot update itself' })
    else if (docketHeld) row.skipped.push({ item: 'docket', why: docketHeld })
    else if (!c.online || c.docket.newer || (c.kind === 'box' && (c.docket.behind ?? 0) > 0)) {
      row.changes.push({ item: 'docket', from: c.docket.version, ...(c.docket.newer ? { to: c.docket.newer } : {}) })
      target.docket = { when: opts.when }
      // A release installs by restarting Docket there; the box's deploy restarts it too.
      row.pauses = c.online ? c.running : 0
    }
    // Agent apps: only through the installer that owns each, inside the range; a given or managed computer takes none.
    const appsMay = !wantRefusal(opts.caller, targetOf(c.kind), { apps: ['claude'] })
    const wanted = (id: AgentAppId): boolean => !opts.apps || opts.apps.includes(id)
    if (!c.online) {
      // Its rows are unknown: each app it has goes to the newest on its return, as its own rows then allow.
      if (appsMay) target.apps = [...(opts.apps ?? FLEET_APPS)]
    } else {
      for (const app of c.apps ?? []) {
        if (!wanted(app.id) || !app.version || !app.behind) continue
        const appHeld = held(holds, app.id, app.newest, names)
        if (!appsMay) row.skipped.push({ item: app.id, why: c.kind === 'managed' ? 'Agent apps stay as its admins keep them' : 'Not one of his own computers' })
        else if (appHeld) row.skipped.push({ item: app.id, why: appHeld })
        else if (!app.canUpdate) row.skipped.push({ item: app.id, why: app.why ?? 'Updated by hand', ...(app.command ? { command: app.command } : {}) })
        else {
          row.changes.push({ item: app.id, from: app.version, ...(app.newest ? { to: app.newest } : {}) })
          ;(target.apps ??= []).push(app.id)
        }
      }
    }
    if (target.docket || target.apps?.length) targets.push(target)
  }
  return { rows, targets, pauses: rows.reduce((n, r) => n + r.pauses, 0) }
}

/** The order the box lets Docket go in: every other computer first, then the box, then the one the press came from.
 *  Returns the env ids whose Docket must settle before `env`'s does. */
export function docketBefore(env: string, wants: Readonly<Record<string, Pick<Want, 'docket' | 'asker'>>>, box: string): string[] {
  const w = wants[env]
  if (!w?.docket) return []
  const pressedFrom = w.asker.env
  const rank = (id: string): number => (id === pressedFrom ? 2 : id === box ? 1 : 0)
  const mine = rank(env)
  return Object.keys(wants).filter((id) => id !== env && wants[id]?.docket && rank(id) < mine)
}
