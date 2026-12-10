/**
 * What a leg keeps of each peer's last round, in one setting, as harness and memory keep theirs: when it last went
 * through, when it was last tried, and its error. Skills, add-on rows, rules, project settings, links, Away, the
 * owner's accounts and code updates keep one. `legStatus` (shared/syncStatus.ts) reads it into the leg's record.
 */
export interface LedgerRow {
  at: number | null
  tried: number | null
  error: string | null
}

const BLANK: LedgerRow = { at: null, tried: null, error: null }

export class SyncLedger {
  constructor(
    private readonly store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void },
    private readonly key: string,
    private readonly now: () => number = Date.now
  ) {}

  get(id: string): LedgerRow {
    return this.all()[id] ?? BLANK
  }

  tried(id: string): void {
    this.put(id, { tried: this.now() })
  }

  done(id: string): void {
    this.put(id, { at: this.now(), error: null })
  }

  failed(id: string, error: string): void {
    this.put(id, { error })
  }

  private all(): Record<string, LedgerRow> {
    try {
      return JSON.parse(this.store.getSetting(this.key) ?? '{}') as Record<string, LedgerRow>
    } catch {
      return {}
    }
  }

  private put(id: string, patch: Partial<LedgerRow>): void {
    const all = this.all()
    all[id] = { ...BLANK, ...all[id], ...patch }
    this.store.setSetting(this.key, JSON.stringify(all))
  }
}

/** A store that lives only as long as the process, for a leg built without one (a test, an older caller). */
export function memoryStore(): { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void } {
  const map = new Map<string, string>()
  return {
    getSetting: (key) => map.get(key) ?? null,
    setSetting: (key, value) => void (value === null ? map.delete(key) : map.set(key, value))
  }
}
