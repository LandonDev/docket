/**
 * Keys a bare local socket made live a day (plan slice A1, localCaller.ts `BARE_MINT`). Such a key only reads, but it
 * reads through the remote listener, from anywhere: a thread's shell that made one must not keep it. The deploy probe
 * makes a read-only pairing, redeems it and ends both within a minute; the proof kit's window pairs for one run.
 *
 * The book is one settings row: each key, or each pairing until it is redeemed (then the key it became), with the time
 * it ends. A minute's sweep ends what is due. Nothing here touches the key table's shape.
 */
export const SHORT_KEYS_SETTING = 'remote.shortKeys'
export const SHORT_KEY_LIFE_MS = 24 * 60 * 60_000

type Entry = { key?: string; pairing?: string; until: number }

export interface ShortKeysStore {
  getSetting(key: string): string | null
  setSetting(key: string, value: string | null): void
}

export interface ShortKeysAuth {
  /** The key a redeemed pairing became, else null. */
  consumedBy(pairingId: string): string | null
  /** Whether a pairing is still open (not redeemed, not ended, not expired). */
  pairingOpen(pairingId: string): boolean
  revokeKey(id: string): boolean
}

const read = (store: ShortKeysStore): Entry[] => {
  try {
    const rows = JSON.parse(store.getSetting(SHORT_KEYS_SETTING) ?? '[]') as unknown
    return Array.isArray(rows) ? rows.filter((r): r is Entry => !!r && typeof r === 'object' && typeof (r as Entry).until === 'number') : []
  } catch {
    return []
  }
}

const write = (store: ShortKeysStore, rows: Entry[]): void => store.setSetting(SHORT_KEYS_SETTING, rows.length ? JSON.stringify(rows) : null)

/** Note what a bare socket just made: a key, or a pairing whose key is caught when it is redeemed. */
export function noteShort(store: ShortKeysStore, made: { key?: string; pairing?: string }, now = Date.now()): void {
  if (!made.key && !made.pairing) return
  write(store, [...read(store), { ...made, until: now + SHORT_KEY_LIFE_MS }])
}

/** End every key whose day is up; follow a redeemed pairing to its key; drop a pairing that ended unredeemed. Returns the keys ended. */
export function sweepShort(store: ShortKeysStore, auth: ShortKeysAuth, now = Date.now()): string[] {
  const rows = read(store)
  if (!rows.length) return []
  const ended: string[] = []
  const kept: Entry[] = []
  for (const row of rows) {
    let key = row.key
    if (!key && row.pairing) {
      const by = auth.consumedBy(row.pairing)
      // A claim in flight reads `claim:…`: keep the row and wait for its key.
      if (by?.startsWith('claim:')) {
        kept.push(row)
        continue
      }
      key = by ?? undefined
      // A pairing that ended unredeemed leaves nothing to end.
      if (!key && !auth.pairingOpen(row.pairing)) continue
    }
    if (key && row.until <= now) {
      auth.revokeKey(key)
      ended.push(key)
      continue
    }
    kept.push(key ? { key, until: row.until } : row)
  }
  write(store, kept)
  return ended
}
