import type { HostFacts } from './hostFacts'

// Host facts' pure helpers, with no zod: the window's first paint reads them (lib/hostFacts.ts, lib/hostState.ts),
// and shared/hostFacts.ts, which holds the schemas, stays out of it (scripts/check-bundle-size.ts NEVER_IN_ENTRY).

const { stringify } = JSON
export const sameBesidesStamp = (a: { at: number }, b: { at: number }): boolean =>
  stringify({ ...a, at: 0 }) === stringify({ ...b, at: 0 })

/** Part by part, the newer stamp wins; a part only one side has is kept, and one no newer keeps the old object. A
 *  part's stamp is when it last moved (hostFacts.ts keeps a part that did not), so a reader re-renders on a change.
 *  The same stamp with another body is taken too: `threads.free` is worked out per link at send time, so it moves
 *  under the stamp of the read it rides on. */
export function mergeFacts(old: HostFacts, next: HostFacts): HostFacts {
  const out: HostFacts = { ...old }
  for (const [name, part] of Object.entries(next)) {
    const had = out[name]
    if (part && (!had || part.at > had.at || (part.at === had.at && !sameBesidesStamp(had, part)))) out[name] = part
  }
  return out
}

/** Hosts in his order: those he placed first, in his order; the rest after, as they came. */
export function inHisOrder<T>(hosts: readonly T[], idOf: (h: T) => string, order: readonly string[]): T[] {
  const place = new Map(order.map((id, i) => [id, i]))
  return hosts
    .map((h, i) => ({ h, i, p: place.get(idOf(h)) ?? order.length + i }))
    .sort((a, b) => a.p - b.p || a.i - b.i)
    .map((x) => x.h)
}
