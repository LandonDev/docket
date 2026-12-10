/**
 * What a following leg (skills, project settings) keeps of each peer's last round, in one setting, as harness and
 * memory keep theirs: when it last went through, when it was last tried, and its error. `legStatus`
 * (shared/syncStatus.ts) reads it into the leg's sync record.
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
