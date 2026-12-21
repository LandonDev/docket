import type { HostsAnswer } from '@shared/hostFacts'
import type { Seat } from '@shared/modelTests'
import { pickHost, placeable } from '../placement'
import type { Placement } from './runner'

/**
 * Where an attempt runs (docs/agents/model-tests.md "Where an attempt runs"). Pure: the caller hands what this
 * computer can run and his computers as the box knows them (`hosts.facts`).
 *
 * This computer first, when it runs the seat's model: the test's repo is here and its results are kept here. Else
 * another of his own computers that says it has the model's app, by his order and the same rule every thread is
 * placed by (placement.ts `pickHost`). A fenced attempt runs only where the sandbox is: here with bubblewrap, else
 * a Linux computer of his (which refuses it itself if it has none). A computer that could take it but is away makes
 * the attempt wait; none at all refuses it, in words.
 */
export interface PlaceFacts {
  here: { id: string; name: string }
  /** Why this computer cannot run the seat's model, or null. */
  runsHere(seat: Seat): string | null
  /** Why no fenced attempt runs here, or null (fence.ts `wallRefusal`). */
  wallHere(): string | null
  /** His computers with their presence, facts and kind, and his order; null where this host keeps no table. */
  hosts(): HostsAnswer | null
  /** Whether this computer can ask that one now (a link either way). */
  reaches(host: string): boolean
}

const list = (names: readonly string[]): string => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)

export function placeAttempt(seat: Seat, need: { fenced: boolean }, facts: PlaceFacts): Placement {
  const notHere = facts.runsHere(seat) ?? (need.fenced ? facts.wallHere() : null)
  if (!notHere) return { here: true }
  const table = facts.hosts()
  // His own computers that say they have the model's app; a fenced attempt only where bubblewrap runs.
  const able = (table?.hosts ?? []).filter(
    (h) => h.environmentId !== facts.here.id && placeable(h.kind) && h.facts.apps?.versions[seat.provider] !== undefined && (!need.fenced || h.platform === 'linux')
  )
  if (!able.length) return { nowhere: notHere }
  const placed = pickHost({}, able.filter((h) => facts.reaches(h.environmentId)), table?.order ?? [], facts.here.id)
  const chosen = placed.host ? able.find((h) => h.environmentId === placed.host) : undefined
  if (chosen) return { host: chosen.environmentId, name: chosen.name }
  return { nowhere: `it waits for ${list(able.map((h) => h.name))}, away now`, wait: true }
}
