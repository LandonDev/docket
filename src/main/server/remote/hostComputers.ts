import type { HostKind } from '@shared/computerKind'
import { ownComputer, type OrderComputer } from '@shared/hostOrder'
import type { PeerCalls } from './peerCalls'

/** What the home remembers of each computer of his own it has seen: a computer asleep keeps its name in the order. */
export const SEEN_KEY = 'hosts.seen'

type Seen = Record<string, { name: string | null; platform: string | null }>

export interface HostComputersDeps {
  environmentId: string
  name: () => string
  platform: string
  calls: Pick<PeerCalls, 'info' | 'registeredIds'>
  /** A registered computer's kind (computerKind.ts `hostKind`: its binding, else its key). */
  kindOf: (envId: string) => HostKind | null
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
  let changed = false
  for (const id of deps.calls.registeredIds()) {
    if (id === deps.environmentId) continue
    if (!ownComputer(deps.kindOf(id))) continue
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
