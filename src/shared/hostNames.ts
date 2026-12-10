/**
 * What a host is called on screen. A machine's hostname carries the network's
 * domain ("Mac.attlocal.net", "studio.local", "box.lan"): the first label is
 * the machine, the rest is whichever router it sits behind. Every host
 * announces the short name (src/main/hostLabel.ts) and every client shortens
 * what an older host still says, so the desktop and the phone agree. The
 * phone's copy of the rule is HostNames in the client package
 * (ios/TempCodeClient/.../Environments/HostNames.swift); keep the two equal.
 * A name is never how two rows are found to be one machine: that is the
 * stamp (`pastIdentities`).
 */

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/

/** "Mac.attlocal.net" → "Mac"; an address, a name with no dot, or a name whose first label is empty stays whole. */
export function shortHostName(name: string): string {
  const text = name.trim()
  if (!text.includes('.') || IPV4.test(text) || text.includes(':')) return text
  const first = text.split('.')[0]
  return first ? first : text
}

/** A relayed host's row as far as folding needs it (contract-relay.ts HostPresence). */
interface IdentityRow {
  environmentId: string
  hardware?: string
  link: 'up' | 'down'
  since: number
}

/**
 * The rows that are a machine already listed under another id, found by its stamp (src/main/hardwareId.ts), never by
 * name (docs/agents/several-computers.md "One name per computer"): a down row whose stamp an up row carries that came
 * up after it went down (the same Mac under a new environment id), or the carrier's own stamp (a host never relays
 * itself). A row with no stamp, from an older host, proves nothing. The phone's copy is HostNames.pastIdentities.
 */
export function pastIdentities(rows: readonly IdentityRow[], carrierStamp?: string | null): Set<string> {
  const gone = new Set<string>()
  for (const row of rows) {
    if (row.link !== 'down' || !row.hardware) continue
    const replaced = row.hardware === carrierStamp || rows.some((other) => other !== row && other.link === 'up' && other.hardware === row.hardware && other.since >= row.since)
    if (replaced) gone.add(row.environmentId)
  }
  return gone
}

/**
 * One label per host, by id: each name shortened, except where two hosts
 * would read the same (case-insensitive), which keep their names whole.
 * A name the person gave (`custom`) is never shortened.
 */
export function hostLabels(hosts: readonly { id: string; name: string; custom?: boolean }[]): Map<string, string> {
  const short = hosts.map((h) => ({ id: h.id, full: h.name.trim(), label: h.custom ? h.name.trim() : shortHostName(h.name) }))
  const counts = new Map<string, number>()
  for (const h of short) counts.set(h.label.toLowerCase(), (counts.get(h.label.toLowerCase()) ?? 0) + 1)
  return new Map(short.map((h) => [h.id, (counts.get(h.label.toLowerCase()) ?? 0) > 1 ? h.full : h.label]))
}

/**
 * A computer's short id: the first six letters and digits of its environment id after `env_`. It tells two
 * computers of one name apart where a name alone would not: a memory conflict copy (remote/memorySync.ts) and a
 * Mac's backup label (scripts/mac/backup.sh computes the same).
 */
export function shortEnvId(environmentId: string): string {
  return environmentId.replace(/^env_/, '').replace(/[^A-Za-z0-9]/g, '').slice(0, 6) || 'host'
}
