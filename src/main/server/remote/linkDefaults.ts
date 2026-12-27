import { COMPUTER_SWITCH_PREFIX } from '@shared/contract-maccomputer'
import type { MacBridgePolicy } from '@shared/contract-macbridge'

/** `macBridge.policy.<envId>` (macBridge.ts `POLICY_PREFIX`), kept here so saving a link loads no bridge. */
export const LINK_POLICY_PREFIX = 'macBridge.policy.'
/** What a computer gives a host his own key links (F-default-allow.md rows 1 and 2): Read and run, and its apps. */
export const LINKED_POLICY: MacBridgePolicy = 'read+run'

/** Whether a key a host answered with is his own desktop's (remote/ownerReads.ts `ownerKey`): admin, no given computer's, no pending claim. */
export const ownerLinkKey = (caps: readonly string[]): boolean => caps.includes('admin') && !caps.includes('device') && !caps.includes('pending')

/**
 * A host this computer links for the first time with his own admin key gets Read and run and "use this computer's
 * apps" here, each only where nothing is stored. A given computer's link to its box (sealed, a device key) gets
 * nothing; an existing link is never rewritten, and an off he set is stored as 'off' (macBridge.ts `setPolicy`,
 * `setComputer`), so removing the host and linking it again keeps it off.
 */
export function openLinkDefaults(store: { getSetting(key: string): unknown; setSetting(key: string, value: string | null): void }, envId: string, caps: readonly string[], sealed: boolean): void {
  if (sealed || !ownerLinkKey(caps)) return
  if (store.getSetting(`${LINK_POLICY_PREFIX}${envId}`) == null) store.setSetting(`${LINK_POLICY_PREFIX}${envId}`, LINKED_POLICY)
  if (store.getSetting(`${COMPUTER_SWITCH_PREFIX}${envId}`) == null) store.setSetting(`${COMPUTER_SWITCH_PREFIX}${envId}`, 'on')
}

/**
 * The giver's Mac-bridge choices for the box that one of his own computers takes (docs/agents/pc-setup.md "One of
 * his own computers"): what the box may do there, its caps and its apps, by setting name less the box's id. Shared
 * folders stay each computer's own: their paths are the giver's.
 */
const OWN_BRIDGE_KEYS = ['macBridge.policy.', 'macBridge.showRunning.', 'macBridge.maxRunning.', 'macBridge.maxThreads.', COMPUTER_SWITCH_PREFIX, 'macBridge.maxComputer.'] as const
/** Commands a worker runs at once for the box: a command or two for each core. */
const WORKER_MAX_RUNNING = 32
export type OwnBridge = Partial<Record<(typeof OWN_BRIDGE_KEYS)[number], string>>

/** What the giver stored for the box, for the manifest an `own` computer opens (giverDevices.ts). */
export function bridgeOf(store: { getSetting(key: string): unknown }, boxEnvId: string): OwnBridge {
  const out: OwnBridge = {}
  for (const prefix of OWN_BRIDGE_KEYS) {
    const v = store.getSetting(`${prefix}${boxEnvId}`)
    if (typeof v === 'string') out[prefix] = v
  }
  return out
}

/**
 * The same choices as a worker takes them (docs/agents/linux-workers.md): it is there for the box's work, so a Mac
 * that keeps the box out, or to a few commands at once, says nothing about it. Reading anywhere stays the giver's word.
 */
export function workerBridge(bridge: unknown): OwnBridge {
  const full = (bridge as OwnBridge | null)?.['macBridge.policy.'] === 'full'
  return { 'macBridge.policy.': full ? 'full' : LINKED_POLICY, 'macBridge.maxRunning.': String(WORKER_MAX_RUNNING) }
}

type Store = { getSetting(key: string): unknown; setSetting(key: string, value: string | null): void }
/** What `takeOwnBridge` wrote for a box, so `dropOwnBridge` takes back only that. */
export const OWN_BRIDGE_TAKEN = 'devices.ownBridge.'

const takenOf = (store: Store, boxEnvId: string): OwnBridge => {
  try {
    const raw = store.getSetting(`${OWN_BRIDGE_TAKEN}${boxEnvId}`)
    return typeof raw === 'string' ? (JSON.parse(raw) as OwnBridge) : {}
  } catch {
    return {}
  }
}

/** On one of his own computers: the giver's choices for the box, each only where nothing is stored here, so his own change there stands. */
export function takeOwnBridge(store: Store, boxEnvId: string, bridge: unknown): string[] {
  if (!bridge || typeof bridge !== 'object') return []
  const record = takenOf(store, boxEnvId)
  const taken: string[] = []
  for (const prefix of OWN_BRIDGE_KEYS) {
    const v = (bridge as Record<string, unknown>)[prefix]
    if (typeof v !== 'string' || v.length > 40 || store.getSetting(`${prefix}${boxEnvId}`) != null) continue
    store.setSetting(`${prefix}${boxEnvId}`, v)
    record[prefix] = v
    taken.push(prefix)
  }
  if (taken.length) store.setSetting(`${OWN_BRIDGE_TAKEN}${boxEnvId}`, JSON.stringify(record))
  return taken
}

/**
 * No longer one of his own (a manifest says given or managed): what `takeOwnBridge` wrote goes, where it still holds
 * the giver's value, so the box keeps no more reach here than a given computer's link gets. A value he changed here stays.
 */
export function dropOwnBridge(store: Store, boxEnvId: string): string[] {
  const record = takenOf(store, boxEnvId)
  const dropped: string[] = []
  for (const [prefix, v] of Object.entries(record)) {
    if (store.getSetting(`${prefix}${boxEnvId}`) !== v) continue
    store.setSetting(`${prefix}${boxEnvId}`, null)
    dropped.push(prefix)
  }
  store.setSetting(`${OWN_BRIDGE_TAKEN}${boxEnvId}`, null)
  return dropped
}
