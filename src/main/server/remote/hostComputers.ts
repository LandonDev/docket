import { ownComputer, type OrderComputer } from '@shared/hostOrder'
import type { PeerCalls } from './peerCalls'

/** What the home remembers of each computer of his own it has seen: a computer asleep keeps its name in the order. */
export const SEEN_KEY = 'hosts.seen'

type Seen = Record<string, { name: string | null; platform: string | null }>

export interface HostComputersDeps {
  environmentId: string
  name: () => string
  platform: string
  calls: Pick<PeerCalls, 'info' | 'registrantOf' | 'registeredIds'>
  /** The giver's key (devices/giver.ts); null when no computer gives. */
  giverKey: () => string | null
  /** Whether a key holds `admin` (remote/auth.ts). */
  isAdmin: (keyId: string) => boolean
  order: () => readonly string[]
  store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void }
}

/**
 * The computers he may order, as the settings home (the box) knows them: this host, every computer of his own
 * registered now (`ownComputer`), and one he already placed that is away now, by the name it last gave.
 */
export function hostComputers(deps: HostComputersDeps): OrderComputer[] {
  const seen = readSeen(deps.store)
  const out: OrderComputer[] = [{ id: deps.environmentId, name: deps.name(), platform: deps.platform, online: true }]
  const giver = deps.giverKey()
  let changed = false
  for (const id of deps.calls.registeredIds()) {
    if (id === deps.environmentId) continue
    const key = deps.calls.registrantOf(id)
    if (!key || !ownComputer({ self: false, giver: key === giver, admin: deps.isAdmin(key) })) continue
    const info = deps.calls.info(id)
    const said = { name: info?.name ?? seen[id]?.name ?? null, platform: info?.build?.platform ?? seen[id]?.platform ?? null }
    if (JSON.stringify(said) !== JSON.stringify(seen[id])) {
      seen[id] = said
      changed = true
    }
    out.push({ id, ...said, online: true })
  }
  for (const id of deps.order()) {
    if (out.some((c) => c.id === id) || !seen[id]) continue
    out.push({ id, ...seen[id]!, online: false })
  }
  if (changed) deps.store.setSetting(SEEN_KEY, JSON.stringify(seen))
  return out
}

function readSeen(store: HostComputersDeps['store']): Seen {
  try {
    const raw = JSON.parse(store.getSetting(SEEN_KEY) ?? '{}') as unknown
    return raw && typeof raw === 'object' ? (raw as Seen) : {}
  } catch {
    return {}
  }
}
