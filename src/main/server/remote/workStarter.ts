import type { HostKind } from '@shared/computerKind'
import { PROJECT_THREAD_FEATURE } from '@shared/moveFeature'
import type { PeerCalls } from './peerCalls'

/** The receiver knows the socket's registered id or the link a push came over.
 * A name in the request and a forwarded host's advertised features prove neither. */
export function trustedWorkStarter(
  id: string,
  calls: Pick<PeerCalls, 'registrantOf' | 'online'>,
  kind: HostKind | null,
  ownKey: (key: string) => boolean,
  link: { connected: boolean; features?: readonly string[] | null } | null | undefined,
  pinnedBox: () => boolean
): boolean {
  const key = calls.registrantOf(id)
  if (link?.connected) {
    // Two live routes with the same id leave the sender ambiguous.
    return key === undefined && !!link.features?.includes(PROJECT_THREAD_FEATURE) && pinnedBox()
  }
  return !!key && calls.online(id, PROJECT_THREAD_FEATURE) && (kind === 'giver' || (kind === 'own' && ownKey(key)))
}
