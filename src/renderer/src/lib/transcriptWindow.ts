/**
 * The transcript's viewport window: which rows to mount for a scroll
 * position, where each sits, and how the scroll offset moves when a row
 * above the reader changes size. Pure maths over row keys and heights, so
 * AgentTranscript can keep its DOM work to measuring and writing.
 *
 * Heights start as estimates and are replaced by measurement; a measured
 * height is remembered by row key, so a row that leaves the window and
 * comes back, or a list that is rebuilt with rows added above, keeps what
 * was measured. Offsets are prefix sums, recomputed lazily from the first
 * row whose size changed.
 */

export type RowRange = { start: number; end: number };

/** A row's place at the top edge of the viewport: the row the edge cuts
 *  through and how far into it the edge sits. */
export type RowAnchor = { key: string; offset: number };

/** Below this many pixels a measurement is the estimate it replaces. */
const MEASURE_EPSILON = 0.5;

const ownEstimate = (row: { estimate?: number }): number => row.estimate ?? 0;

export class RowLayout {
  private keys: string[] = [];
  private index = new Map<string, number>();
  private sizes: number[] = [];
  private offsets: number[] = [0];
  private measured = new Map<string, number>();
  private dirtyFrom = 0;
  /** The list last given, to know an unchanged row by identity. */
  private last: readonly unknown[] = [];

  get length(): number {
    return this.keys.length;
  }

  keyAt(index: number): string | undefined {
    return this.keys[index];
  }

  indexOf(key: string): number {
    return this.index.get(key) ?? -1;
  }

  /**
   * The rows, in order, each with the height to assume until measured
   * (`estimate`, else the row's own). A row object is never changed once
   * given: the same object at the same index keeps its key and size, so a
   * delta into the live turn walks the settled rows by identity alone and
   * rebuilds from the first row that is new.
   */
  setRows(rows: readonly { key: string; estimate: number }[]): void;
  setRows<T extends { key: string }>(rows: readonly T[], estimate: (row: T) => number): void;
  setRows(rows: readonly { key: string; estimate?: number }[], estimate?: (row: never) => number): void {
    const sizeOf = (estimate ?? ownEstimate) as (row: { key: string }) => number;
    const { keys, sizes, index, last } = this;
    let p = 0;
    for (const n = Math.min(keys.length, rows.length); p < n; p++) {
      const row = rows[p];
      if (row === last[p]) continue;
      if (row.key !== keys[p] || (this.measured.get(row.key) ?? sizeOf(row)) !== sizes[p]) break;
    }
    this.last = rows;
    if (p === keys.length && p === rows.length) return;
    for (let i = p; i < keys.length; i++) if (index.get(keys[i]) === i) index.delete(keys[i]);
    keys.length = p;
    sizes.length = p;
    for (let i = p; i < rows.length; i++) {
      const row = rows[i];
      keys.push(row.key);
      index.set(row.key, i);
      sizes.push(this.measured.get(row.key) ?? sizeOf(row));
    }
    this.offsets.length = sizes.length + 1;
    this.dirtyFrom = Math.min(this.dirtyFrom, p);
  }

  /** A measured height for a row. Answers the row's index and how much it
   *  grew (negative for shrank), or null when nothing changed. */
  measure(key: string, height: number): { index: number; delta: number } | null {
    const index = this.index.get(key);
    if (index === undefined) {
      this.measured.set(key, height);
      return null;
    }
    const delta = height - this.sizes[index];
    this.measured.set(key, height);
    if (Math.abs(delta) < MEASURE_EPSILON) return null;
    this.sizes[index] = height;
    this.dirtyFrom = Math.min(this.dirtyFrom, index);
    return { index, delta };
  }

  /** Every measured height, by row key: what a later mount of the same
   *  thread at the same width starts from (lib/transcriptScrollMemory.ts). */
  heights(): ReadonlyMap<string, number> {
    return this.measured;
  }

  /** Heights measured by an earlier mount. A row measured since keeps its
   *  own; the rest take these, so the rows lay out as they were drawn. */
  seed(heights: ReadonlyMap<string, number>): void {
    let from = Infinity;
    for (const [key, height] of heights) {
      if (this.measured.has(key)) continue;
      this.measured.set(key, height);
      const index = this.index.get(key);
      if (index === undefined || Math.abs(height - this.sizes[index]) < MEASURE_EPSILON) continue;
      this.sizes[index] = height;
      if (index < from) from = index;
    }
    if (from < this.dirtyFrom) this.dirtyFrom = from;
  }

  hasMeasured(key: string): boolean {
    return this.measured.has(key);
  }

  sizeOf(index: number): number {
    return this.sizes[index] ?? 0;
  }

  private settle(): void {
    if (this.dirtyFrom >= this.sizes.length + 1) return;
    let acc = this.dirtyFrom === 0 ? 0 : this.offsets[this.dirtyFrom];
    for (let i = this.dirtyFrom; i < this.sizes.length; i++) {
      this.offsets[i] = acc;
      acc += this.sizes[i];
    }
    this.offsets[this.sizes.length] = acc;
    this.dirtyFrom = this.sizes.length + 1;
  }

  offsetOf(index: number): number {
    this.settle();
    return this.offsets[Math.max(0, Math.min(index, this.sizes.length))] ?? 0;
  }

  total(): number {
    this.settle();
    return this.offsets[this.sizes.length] ?? 0;
  }

  /** The row whose box holds offset `y` (the last row for anything past the
   *  end, the first for anything before the start). */
  indexAt(y: number): number {
    this.settle();
    const n = this.sizes.length;
    if (n === 0) return 0;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.offsets[mid] <= y) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** The rows to mount for a viewport: those that meet it, plus `overscan`
   *  pixels of rows above and below. `end` is exclusive. */
  range(scrollTop: number, clientHeight: number, overscan: number): RowRange {
    const n = this.sizes.length;
    if (n === 0) return { start: 0, end: 0 };
    const start = this.indexAt(scrollTop - overscan);
    const end = Math.min(n, this.indexAt(scrollTop + clientHeight + overscan) + 1);
    return { start, end };
  }

  /** Where the top edge of the viewport sits, by row. */
  anchorAt(scrollTop: number): RowAnchor | null {
    if (this.sizes.length === 0) return null;
    const index = this.indexAt(scrollTop);
    return { key: this.keys[index], offset: scrollTop - this.offsetOf(index) };
  }

  /** The scroll offset that puts an anchor back at the top edge, or null
   *  when its row is gone. */
  scrollTopFor(anchor: RowAnchor): number | null {
    const index = this.index.get(anchor.key);
    if (index === undefined) return null;
    return this.offsetOf(index) + anchor.offset;
  }
}

/** Whether a range covers another (the viewport's need inside what is mounted). */
export function rangeCovers(outer: RowRange, inner: RowRange): boolean {
  return outer.start <= inner.start && outer.end >= inner.end;
}

/**
 * The mounted window after the list changed length. The window is by index,
 * so it moves with its rows: `headWas` is where its first row sat and
 * `headNow` where that row sits in the new list (-1 when it is gone). A page
 * of history landing above shifts the window and mounts nothing; only rows
 * appended to a window that reached the end grow it, so the live turn's
 * line never drops out for a commit. An empty window stays empty: the first
 * placement picks its rows from the scroll offset.
 */
export function carryWindow(mounted: RowRange, before: number, after: number, headWas: number, headNow: number): RowRange {
  const size = mounted.end - mounted.start;
  if (size <= 0) return mounted;
  const grown = after > before && mounted.end >= before;
  if (headNow < 0) return grown ? { start: Math.max(0, after - size), end: after } : mounted;
  const above = headNow - headWas;
  const start = Math.max(0, mounted.start + above);
  const end = grown ? after : Math.max(start, Math.min(after, mounted.end + above));
  return start === mounted.start && end === mounted.end ? mounted : { start, end };
}

/** A scroll that keeps the viewport covered mounts at most this many rows a commit. */
export const MOUNT_STEP = 4;

/**
 * The window to commit on the way to `target`: at most `step` rows more at
 * each end, so a reader's scroll mounts a few rows a frame and never a
 * screen of them in one. Rows the target drops go at once (unmounting is
 * cheap). Answers `target` itself once it is reached.
 */
export function stepWindow(current: RowRange, target: RowRange, step: number): RowRange {
  const start = target.start < current.start ? Math.max(target.start, current.start - step) : target.start;
  const end = target.end > current.end ? Math.min(target.end, current.end + step) : target.end;
  return start === target.start && end === target.end ? target : { start, end };
}

/**
 * How far the scroll offset must move so the reader's row stays put after
 * rows above it changed size: the growth of every changed row that sits
 * above the anchor row. Rows at or below the anchor grow downward, away
 * from the reader, and move nothing.
 */
export function anchorShift(
  changes: readonly { index: number; delta: number }[],
  anchorIndex: number,
): number {
  let shift = 0;
  for (const change of changes) if (change.index < anchorIndex) shift += change.delta;
  return shift;
}

/** Older history is asked for once the viewport's top is within this many
 *  screens of the first loaded row. */
export const OLDER_WITHIN_SCREENS = 2;

/** What the pager reads and asks of the store (lib/tcserver/store.ts). */
export type OlderSource = {
  hasOlderHistory(id: string): boolean;
  olderBefore(id: string): number | null;
  loadOlder(id: string): Promise<boolean>;
};

/**
 * Older rows page in on their own as the reader nears the top of what is
 * loaded. One ask at a time (the store runs one run of pages at a time, and
 * this asks no second while one is out); a run that moved nothing (a failed
 * ask) asks no more from the same place until a press of Load earlier
 * moves it, so a dead link is not asked at every scroll event.
 */
export class OlderPager {
  private out = false;
  private stuck: string | null = null;

  constructor(private readonly source: OlderSource) {}

  /** Clear a failed-page latch (e.g. when the host's link reconnects) so the pager retries automatically.
   *  Returns true if a latch was cleared. */
  clearStuck(id?: string): boolean {
    if (!this.stuck) return false;
    if (!id || this.stuck.startsWith(`${id}:`)) {
      this.stuck = null;
      return true;
    }
    return false;
  }

  /** The reader's viewport moved, or the rows changed under it. */
  near(id: string, scrollTop: number, clientHeight: number): void {
    if (this.out || clientHeight === 0 || scrollTop > clientHeight * OLDER_WITHIN_SCREENS) return;
    if (!this.source.hasOlderHistory(id)) return;
    const from = `${id}:${this.source.olderBefore(id)}`;
    if (from === this.stuck) return;
    this.out = true;
    const done = (): void => {
      this.out = false;
      this.stuck = `${id}:${this.source.olderBefore(id)}` === from ? from : null;
    };
    void this.source.loadOlder(id).then(done, done);
  }
}

/** What the later pager reads and asks of the store: the gap a jump's window left, and its forward pages. */
export type LaterSource = {
  gap(id: string): { after: number; before: number } | null;
  loadLater(id: string): Promise<boolean>;
};

/**
 * OlderPager's twin below a jump's window: the rows after it page in on their own as the reader nears the
 * gap's row (`below`, px from the viewport's bottom to that row's top, negative once it is on screen or
 * passed). A run that moved nothing asks no more from the same place until a press of Load later moves it.
 */
export class LaterPager {
  private out = false;
  private stuck: string | null = null;

  constructor(private readonly source: LaterSource) {}

  /** Clear a failed-page latch (e.g. when the host's link reconnects) so the pager retries automatically.
   *  Returns true if a latch was cleared. */
  clearStuck(id?: string): boolean {
    if (!this.stuck) return false;
    if (!id || this.stuck.startsWith(`${id}:`)) {
      this.stuck = null;
      return true;
    }
    return false;
  }

  near(id: string, below: number, clientHeight: number): void {
    if (this.out || clientHeight === 0 || below > clientHeight * OLDER_WITHIN_SCREENS || below < -clientHeight) return;
    const at = (): string => `${id}:${this.source.gap(id)?.after ?? "closed"}`;
    if (!this.source.gap(id)) return;
    const from = at();
    if (from === this.stuck) return;
    this.out = true;
    const done = (): void => {
      this.out = false;
      this.stuck = at() === from ? from : null;
    };
    void this.source.loadLater(id).then(done, done);
  }
}
