import { keepsCheckouts } from '@shared/checkouts'
import { pickKey, pickRefusal, readPick } from '../checkouts'
import { actingKind, type Caller, type ComputerKind, type HostKind } from '@shared/computerKind'
import type { ServerPush } from '@shared/contract'
import {
  SYNC_POLICY,
  SYNC_POLICY_KINDS,
  SYNC_POLICY_VALUES,
  POLICY_WRITES,
  allowedFor,
  policyRefusal,
  policyRow,
  policySetRefusal,
  type PolicyComputer,
  type PolicyRow,
  type StoredRow,
  type SyncPolicyKind,
  type SyncPolicyPush,
  type SyncPolicyValue
} from '@shared/syncPolicy'

/**
 * Sync options (shared/syncPolicy.ts; docs/agents/several-computers.md "Sync options"). The box keeps every
 * computer's row in one setting with its own set call, never as a rules kind: a set is a row of `mayAct`, and the
 * box refuses a computer's write its row does not allow beside the key's capability check (`refusal`). Each computer
 * keeps its own row as the box last said it (`SyncPolicyHere`), read at link-up and when the box says it moved, and
 * each leg honours it: off takes nothing and sends nothing, follow takes and sends no write.
 */

export const POLICY_SETTING = 'sync.policy'
export const POLICY_HERE_SETTING = 'sync.policy.here'

interface Store {
  getSetting(key: string): string | null
  setSetting(key: string, value: string | null): void
}

const parse = <T>(raw: string | null, fallback: T): T => {
  if (!raw) return fallback
  try {
    const v = JSON.parse(raw) as unknown
    return v && typeof v === 'object' ? (v as T) : fallback
  } catch {
    return fallback
  }
}

export interface SyncPolicyBookDeps {
  store: Store
  /** The box's own id: its pick of projects is kept here too. */
  self: string
  /** Each computer the box knows with a kind (an old full key reads `admin`); null for one with none. */
  kindOf: (envId: string) => HostKind | null
  /** Every computer the box knows. */
  computers: () => string[]
  /** A frame down a computer's link, when it is up. */
  push: (envId: string, frame: ServerPush) => void
  log?: (line: string) => void
}

/** What the box knows of a socket's caller: its link's computer, the computer its key registered or is bound as, and
 *  the giver's key. */
export interface CallerSeen {
  local: boolean
  keyId: string | null
  linkEnv: string | null
  registeredEnv: string | null
  boundEnv: string | null
  giverKeyId: string | null
  /** What paired the key, when it said (`Principal.client`). */
  client?: 'desktop' | 'phone' | null
}

/**
 * Who asks, as `mayAct` reads callers, and the computer behind it: this host's own socket is null (the caller decides
 * what that means); a computer by its link, its live registration or its binding, read as its kind, else an old full
 * key (`admin`); else the giver's key; else his phone or a browser. A full key whose computer is down and unbound
 * reads as the phone, as `sync.now` has since L1a; `strict` (a sync option's set) takes only a key paired as his phone
 * for the phone, and any other unplaced key as an old full key, refused.
 */
export function callerOf(seen: CallerSeen, kindOf: (envId: string) => HostKind | null, strict = false): { caller: Caller | null; env: string | null } {
  if (seen.local) return { caller: null, env: null }
  const env = seen.linkEnv ?? seen.registeredEnv ?? seen.boundEnv
  if (env) return { caller: kindOf(env) ?? 'admin', env }
  if (seen.keyId !== null && seen.keyId === seen.giverKeyId) return { caller: 'giver', env: null }
  return { caller: !strict || seen.client === 'phone' ? 'phone' : 'admin', env: null }
}

/** A computer that is not the box forwards a sync option's set to the box with its own key, so only for its own window
 *  (`mine`: this host's socket, not a thread's): a remote caller or a thread would act there as this computer (the
 *  giver's, any row). The giver's pick of accounts holds to the same rule. Null when it may. */
export const forwardRefusal = (method: string, mine: boolean): string | null =>
  mine ? null : `forbidden: ${method} is his own press in this computer's window`

/** The box's side: every computer's row. */
export class SyncPolicyBook {
  /** Each computer's kind as last known: the giver's and an old full key's come from a live registration alone, so a
   *  computer asleep keeps the row it had. */
  private readonly lastKind = new Map<string, ComputerKind>()

  constructor(private readonly deps: SyncPolicyBookDeps) {}

  /** Every row as stored, read once and replaced on each write here: `refusal` runs on every frame (index.ts
   *  `callerRefusal`). Read only; a write starts from a copy. */
  private held: Readonly<Record<string, StoredRow>> | null = null

  private stored(): Readonly<Record<string, StoredRow>> {
    return (this.held ??= parse<Record<string, StoredRow>>(this.deps.store.getSetting(POLICY_SETTING), {}))
  }

  private write(all: Record<string, StoredRow>): void {
    for (const [id, row] of Object.entries(all)) if (!Object.keys(row).length) delete all[id]
    this.held = null
    this.deps.store.setSetting(POLICY_SETTING, Object.keys(all).length ? JSON.stringify(all) : null)
  }

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[sync-policy] ${l}`)))(line)
  }

  /**
   * His pick of projects whose checkouts `envId` keeps, null for every linked project. A pick L4 kept in its own
   * setting (`sync.checkouts.<envId>`) is read while the row holds none, and moves into the row at the next set, when
   * that setting goes (an older build on the same data reads it until then).
   */
  pickOf(envId: string): string[] | null {
    return this.stored()[envId]?.checkouts ?? readPick(this.deps.store.getSetting(pickKey(envId)))
  }

  /** His pick of projects for one computer, or the box's own (`self`), set by a caller the `syncPolicy` row lets;
   *  null goes back to every linked project. Throws the refusal. */
  setPick(caller: Caller | null, envId: string, projects: readonly string[] | null): void {
    const target = envId === this.deps.self ? 'box' : (this.deps.kindOf(envId) ?? this.lastKind.get(envId) ?? null)
    // pickRefusal reads an old full key as keeping no checkouts.
    const refused = pickRefusal(caller, target)
    if (refused) throw new Error(refused)
    const all = { ...this.stored() }
    const row: StoredRow = { ...all[envId] }
    if (projects === null) delete row.checkouts
    else row.checkouts = [...new Set(projects)]
    all[envId] = row
    this.write(all)
    this.deps.store.setSetting(pickKey(envId), null)
    this.log(`${envId}: ${projects === null ? 'every project' : `${row.checkouts!.length} picked projects`}`)
    if (envId !== this.deps.self) this.deps.push(envId, { push: 'sync.policy' } satisfies SyncPolicyPush)
  }

  /** A computer's kind for its row. An old full key (`admin`, the Purdue PC until lane G2b binds it) has no row: its
   *  window edits the box's settings daily, and nothing here takes that away before he swaps its key. */
  private kind(envId: string): ComputerKind | null {
    const k = this.deps.kindOf(envId)
    if (k === 'admin') return null
    if (!k) return this.lastKind.get(envId) ?? null
    const kind = actingKind(k)
    this.lastKind.set(envId, kind)
    return kind
  }

  /** A computer's row, or null for one with no kind (his phone, the box's own socket). */
  rowFor(envId: string | null): PolicyRow | null {
    const kind = envId ? this.kind(envId) : null
    return kind && envId ? policyRow(kind, this.stored()[envId]) : null
  }

  /** The box's refusal of a write by `envId`'s link or window that its row does not allow. Every frame asks, so it
   *  reads memory alone: the kind (which keeps `lastKind`), then the row only for a sync write. */
  refusal(envId: string | null, method: string): string | null {
    const kind = envId ? this.kind(envId) : null
    if (!kind || !envId || !Object.hasOwn(POLICY_WRITES, method)) return null
    return policyRefusal(method, policyRow(kind, this.stored()[envId]))
  }

  private entry(envId: string): PolicyComputer | null {
    const kind = this.kind(envId)
    if (!kind) return null
    return {
      environmentId: envId,
      kind,
      row: policyRow(kind, this.stored()[envId]),
      allowed: allowedFor(kind),
      ...(keepsCheckouts(kind) ? { checkouts: this.pickOf(envId) } : {})
    }
  }

  /**
   * The rows a caller may read: the giver's window and his phone every row; one of his own computers its own and the
   * other `own` rows (the ones it may set); any other computer its own row alone.
   */
  list(caller: Caller, callerEnv: string | null): PolicyComputer[] {
    const all = this.deps.computers().flatMap((id) => this.entry(id) ?? [])
    if (caller === 'giver' || caller === 'phone') return all
    return all.filter((c) => c.environmentId === callerEnv || (caller === 'own' && c.kind === 'own'))
  }

  /** One value of one computer's row, set by a caller `mayAct` lets; the computer hears its row moved. Throws the refusal. */
  set(caller: Caller, callerEnv: string | null, envId: string, kind: SyncPolicyKind, value: SyncPolicyValue): PolicyComputer[] {
    const target = this.kind(envId)
    if (!target) throw new Error(`sync.policy.set: ${envId} is not a computer the box knows`)
    const refused = policySetRefusal(caller, target, kind, value)
    if (refused) throw new Error(refused)
    const all = { ...this.stored() }
    const row: StoredRow = { ...all[envId] }
    if (value === SYNC_POLICY[kind][target].default) delete row[kind]
    else row[kind] = value
    all[envId] = row
    this.write(all)
    this.log(`${envId}: ${kind} ${value}`)
    const frame: SyncPolicyPush = { push: 'sync.policy' }
    this.deps.push(envId, frame)
    return this.list(caller, callerEnv)
  }
}

export interface SyncPolicyHereDeps {
  store: Store
  environmentId: string
  /** The kind whose defaults it reads before the box first answers: a managed computer's for a given or managed one
   *  (the stricter: nothing copied there for that round), else the giver's (all edit). */
  defaultKind?: () => ComputerKind
  /** A peer link's request, when it is up. */
  link: (id: string) => { request<T>(method: string, params?: unknown): Promise<T> } | null
  /** Its row moved: this computer's facts read the sync part again. */
  moved?: () => void
  log?: (line: string) => void
}

/** A computer's side: its own row as the box last said it. Before the box first answers, each kind reads a default
 *  (a given or managed computer the managed one's; his own computers edit); the box still refuses a write its row does
 *  not allow. */
export class SyncPolicyHere {
  constructor(private readonly deps: SyncPolicyHereDeps) {}

  private row(): Partial<PolicyRow> {
    return parse<Partial<PolicyRow>>(this.deps.store.getSetting(POLICY_HERE_SETTING), {})
  }

  value(kind: SyncPolicyKind): SyncPolicyValue {
    return this.row()[kind] ?? policyRow(this.deps.defaultKind?.() ?? 'giver')[kind]
  }

  /** Reads this computer's row from a link; a host that keeps none for it (not the box, or one release behind) leaves
   *  the row as it was. */
  async refresh(id: string): Promise<void> {
    const link = this.deps.link(id)
    if (!link) return
    let answer: { computers?: PolicyComputer[] }
    try {
      answer = await link.request<{ computers?: PolicyComputer[] }>('sync.policy.get', {})
    } catch (err) {
      ;(this.deps.log ?? ((l: string) => console.log(`[sync-policy] ${l}`)))(`not read from ${id} (${(err as Error).message})`)
      return
    }
    const mine = answer.computers?.find((c) => c.environmentId === this.deps.environmentId)
    if (!mine) return
    // Only values the table knows; anything else is left to the kind's default.
    const row = Object.fromEntries(SYNC_POLICY_KINDS.flatMap((k) => ((SYNC_POLICY_VALUES as readonly string[]).includes(mine.row?.[k]) ? [[k, mine.row[k]]] : [])))
    const raw = JSON.stringify(row)
    if (raw === this.deps.store.getSetting(POLICY_HERE_SETTING)) return
    this.deps.store.setSetting(POLICY_HERE_SETTING, raw)
    this.deps.moved?.()
  }

  /** The box's word that this computer's row moved. */
  onPeerPush(from: string, push: ServerPush): boolean {
    if (push.push !== 'sync.policy') return false
    void this.refresh(from)
    return true
  }
}
