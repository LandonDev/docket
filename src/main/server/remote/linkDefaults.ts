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
