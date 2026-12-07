/**
 * One forecast drawn as one (docs/agents/etas.md "One forecast"). A host
 * tells a batch's forecast as the rows it moved, then the head, each its
 * own frame (the phone reads them so), and a row's frame may land a receive
 * turn before the head's: a row would say 10:00 under a head still saying
 * 9:15. So a row that left with a forecast carries its number (`rev`), and
 * waits here until the head with that number arrives; the two are then
 * applied in one turn. A row with no number, or one whose head is already
 * here, is applied at once. A head that never comes (a frame lost with its
 * link) is not waited for past `wait`.
 */
export class ForecastStage<D> {
  private head = 0;
  private readonly held = new Map<string, { rev: number; digest: D }>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly apply: (sessionId: string, digest: D) => void,
    private readonly wait = 1_000,
  ) {}

  /** A row's frame. */
  row(sessionId: string, digest: D, rev?: number): void {
    if (rev === undefined || rev <= this.head) {
      // The newer word on this row: whatever waited for a head is behind it.
      this.held.delete(sessionId);
      this.apply(sessionId, digest);
      return;
    }
    this.held.set(sessionId, { rev, digest });
    this.timer ??= setTimeout(() => this.release(Infinity), this.wait);
  }

  /** The head's frame is here: the rows that waited for it are applied, and the caller sets the head in the same turn. */
  arrived(rev?: number): void {
    if (rev === undefined) return;
    this.head = Math.max(this.head, rev);
    this.release(this.head);
  }

  /** A new session of the link: its host counts from one again, and nothing held is from it. */
  reset(): void {
    this.head = 0;
    this.held.clear();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private release(upTo: number): void {
    for (const [sessionId, row] of [...this.held]) {
      if (row.rev > upTo) continue;
      this.held.delete(sessionId);
      this.apply(sessionId, row.digest);
    }
    if (this.held.size === 0 && this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
