import { z } from 'zod'
import { mayAct, type Caller, type ComputerKind } from './computerKind'

/**
 * Sync options (plan two, "One click sync, with options"; docs/agents/several-computers.md "Sync options"): what each
 * computer takes of what the box holds, one value a kind of state, kept on the box as `sync.policy` and enforced
 * there beside the key's capability check, and honoured by each leg on the computer. Every computer's only peer is
 * the box, so a value is a direction with the box: `off` (nothing copied here, nothing sent), `follow` (the box's copy
 * here, no write goes up) or `edit` (follow and edit). Defaults and the values each kind of computer may hold are one
 * table; a stored value a kind may not hold (a computer moved from own to given) reads as that kind's default.
 *
 * The row also holds his pick of projects whose checkouts the computer keeps (lane L4, shared/checkouts.ts): set by
 * `sync.policy.set {checkouts}` or `checkouts.pick.set`, under the same `mayAct` row; a given or managed computer keeps
 * none, fixed.
 *
 * Never in the policy, whatever the row: Remove, Stop, revocations and withdrawals owed to other computers, a given
 * computer's lease, identity, the giver, Away, release offers and code-only updates, the box's deploy. Accounts are
 * not a value: the giver gives a computer the accounts he picked for it (devices/giverDevices.ts `grantsFor`), and a
 * dropped account leaves at the next letter; withdrawals still go.
 */

export const SYNC_POLICY_VALUES = ['off', 'follow', 'edit'] as const
export type SyncPolicyValue = (typeof SYNC_POLICY_VALUES)[number]

/** The kinds of state a value is kept for. `shared` is skills, add-on rows, rules and defaults, and project settings. */
export const SYNC_POLICY_KINDS = ['shared', 'harness', 'memory', 'looks'] as const
export type SyncPolicyKind = (typeof SYNC_POLICY_KINDS)[number]

export interface PolicyLimit {
  default: SyncPolicyValue
  allowed: readonly SyncPolicyValue[]
}

const ALL: readonly SyncPolicyValue[] = SYNC_POLICY_VALUES
const lim = (d: SyncPolicyValue, allowed: readonly SyncPolicyValue[]): PolicyLimit => ({ default: d, allowed })

/**
 * The table. Agent settings go both ways through the box since lane C3, so follow takes the box's and sends none;
 * memory has no take-only merge, so it has no `follow`. Neither reaches a given or managed computer. A managed computer
 * keeps nothing of his at rest: its window reads skills and rules live from the box.
 */
export const SYNC_POLICY: Record<SyncPolicyKind, Record<ComputerKind, PolicyLimit>> = {
  shared: { giver: lim('edit', ALL), own: lim('edit', ALL), given: lim('follow', ['off', 'follow']), managed: lim('off', ['off']) },
  harness: { giver: lim('edit', ALL), own: lim('edit', ALL), given: lim('off', ['off']), managed: lim('off', ['off']) },
  memory: { giver: lim('edit', ['off', 'edit']), own: lim('edit', ['off', 'edit']), given: lim('off', ['off']), managed: lim('off', ['off']) },
  looks: { giver: lim('edit', ALL), own: lim('edit', ALL), given: lim('follow', ['off', 'follow']), managed: lim('follow', ['off', 'follow']) }
}

/** Accounts by kind: the giver holds all its own, `own` and `given` hold the giver's by his pick, `managed` none (lane
 *  G2a's fence: its manifest is empty, devices/giverDevices.ts). */
export const ACCOUNT_PICK: Record<ComputerKind, 'all' | 'pick' | 'none'> = { giver: 'all', own: 'pick', given: 'pick', managed: 'none' }

/** One computer's row. */
export type PolicyRow = Record<SyncPolicyKind, SyncPolicyValue>
/** What the box keeps for a computer: only the values he moved from the default, and his pick of projects whose
 *  checkouts it keeps (shared/checkouts.ts; absent: every linked project). */
export type StoredRow = Partial<Record<SyncPolicyKind, SyncPolicyValue>> & { checkouts?: string[] }

/** A computer's row: each stored value its kind may hold, else the kind's default. */
export function policyRow(kind: ComputerKind, stored: StoredRow = {}): PolicyRow {
  const out = {} as PolicyRow
  for (const k of SYNC_POLICY_KINDS) {
    const limit = SYNC_POLICY[k][kind]
    const v = stored[k]
    out[k] = v && limit.allowed.includes(v) ? v : limit.default
  }
  return out
}

/** The policy kind a sync record's kind falls under; null for one outside the values (accounts and checkouts are picks;
 *  links, Away and code are never switchable). */
export function policyKindOf(syncKind: string): SyncPolicyKind | null {
  switch (syncKind) {
    case 'skills':
    case 'addons':
    case 'rules':
    case 'projects':
      return 'shared'
    case 'harness':
    case 'memory':
      return syncKind
    default:
      return null
  }
}

/**
 * The box's methods a computer's link or window writes with, by the kind they write: each needs `edit` in that
 * computer's row. Reads (a window's live read of rules on the box) are never refused by the policy, nor are a
 * project's or workspace's rename and archive, which are its life and not its settings.
 */
export const POLICY_WRITES: Readonly<Record<string, SyncPolicyKind>> = {
  'skills.set': 'shared',
  'skills.remove': 'shared',
  'addons.set': 'shared',
  'addons.remove': 'shared',
  'rules.set': 'shared',
  'playbook.set': 'shared',
  'playbook.addLine': 'shared',
  'playbook.suggestions.accept': 'shared',
  'playbook.suggestions.dismiss': 'shared',
  'defaults.set': 'shared',
  'plans.set': 'shared',
  'review.set': 'shared',
  'hosts.set': 'shared',
  'reviewRecipes.set': 'shared',
  'turnpass.set': 'shared',
  'build.set': 'shared',
  'project.setAccounts': 'shared',
  'project.setStartOn': 'shared',
  'project.setPreamble': 'shared',
  'project.settings.set': 'shared',
  'workspace.setPreamble': 'shared',
  'workspace.setDesignSystem': 'shared',
  'harness.manifest': 'harness',
  'harness.file': 'harness',
  'harness.commit': 'harness',
  'memory.exchange': 'memory',
  'memory.files': 'memory',
  'appearance.set': 'looks',
  'workspaceLayout.set': 'looks',
  'askList.set': 'shared'
}

/** The kinds in his words. */
export function policyKindWords(kind: SyncPolicyKind): string {
  switch (kind) {
    case 'shared':
      return 'Skills, add-ons, rules and project settings'
    case 'harness':
      return 'Agent settings'
    case 'memory':
      return "Agents' memory"
    case 'looks':
      return 'Themes and models'
  }
}

export function policyValueWords(value: SyncPolicyValue): string {
  return value === 'off' ? 'Off' : value === 'follow' ? 'Follow' : 'Follow and edit'
}

/** The box's refusal of a write by a computer whose row does not hold `edit` for its kind; null when it may. */
export function policyRefusal(method: string, row: PolicyRow | null): string | null {
  const kind = Object.hasOwn(POLICY_WRITES, method) ? POLICY_WRITES[method] : undefined
  if (!kind || !row || row[kind] === 'edit') return null
  return `forbidden: ${method} is ${row[kind] === 'off' ? 'off' : 'follow only'} in this computer's sync options`
}

/** A computer's own refusal of a sync call another host drives into it while its row has that kind off: memory and
 *  agent settings files, and themes from a linked computer. Null when it may. */
export function hereRefusal(method: string, value: (kind: SyncPolicyKind) => SyncPolicyValue, fromComputer: boolean): string | null {
  const kind = Object.hasOwn(POLICY_WRITES, method) ? POLICY_WRITES[method] : undefined
  if (kind !== 'memory' && kind !== 'harness' && !(kind === 'looks' && fromComputer)) return null
  return value(kind) === 'off' ? `forbidden: ${method} is off in this computer's sync options` : null
}

/** The words a leg throws when it will not send a write up: this computer follows that kind, or has it off. */
export const followRefusal = (kind: SyncPolicyKind, value: SyncPolicyValue): string =>
  `${policyKindWords(kind)} ${value === 'off' ? 'are off' : 'follow the box'} on this computer: change it in its sync options`

/**
 * Who may set a row: `mayAct`'s `syncPolicy` row (the giver's window or his phone any row; an `own` computer its own
 * and other `own` computers'), then the values the target's kind may hold. Null when it may.
 */
export function policySetRefusal(caller: Caller, target: ComputerKind, kind: SyncPolicyKind, value: SyncPolicyValue): string | null {
  if (!mayAct(caller, target, 'syncPolicy')) return "forbidden: sync.policy.set is not this caller's for that computer"
  const limit = SYNC_POLICY[kind][target]
  if (!limit.allowed.includes(value)) return `${policyKindWords(kind)} cannot be ${policyValueWords(value).toLowerCase()} on a ${target === 'giver' ? 'giving' : target} computer`
  return null
}

/** One computer's options as `sync.policy.get` answers them. */
export interface PolicyComputer {
  environmentId: string
  kind: ComputerKind
  row: PolicyRow
  allowed: Record<SyncPolicyKind, readonly SyncPolicyValue[]>
  /** His pick of projects it keeps checkouts of, null for every linked project; absent where its kind keeps none. */
  checkouts?: string[] | null
}

export const allowedFor = (kind: ComputerKind): Record<SyncPolicyKind, readonly SyncPolicyValue[]> =>
  Object.fromEntries(SYNC_POLICY_KINDS.map((k) => [k, SYNC_POLICY[k][kind].allowed])) as Record<SyncPolicyKind, readonly SyncPolicyValue[]>

const request = <M extends string, P extends z.ZodType>(method: M, params: P) => z.object({ id: z.string(), method: z.literal(method), params })

export const SyncPolicyRequestSchemas = [
  /** → { computers: PolicyComputer[] }: the box's, each computer the caller may read (a computer its own row; one of
   *  his own also the other `own` rows; the giver and his phone every row). */
  request('sync.policy.get', z.object({}).optional()),
  /** → { computers: PolicyComputer[] } once set on the box. */
  request(
    'sync.policy.set',
    /** One value (`kind` and `value`), or his pick of projects whose checkouts it keeps (`checkouts`: link ids; null for
     *  every linked project). */
    z.object({
      environmentId: z.string().min(1).max(64),
      kind: z.enum(SYNC_POLICY_KINDS).optional(),
      value: z.enum(SYNC_POLICY_VALUES).optional(),
      checkouts: z.array(z.string().min(1).max(64)).max(500).nullable().optional()
    })
  )
] as const

/** The box's word down a computer's link that its row moved: read it again. */
export interface SyncPolicyPush {
  push: 'sync.policy'
}
