/**
 * Scroll-to-row requests for a transcript that may not be mounted yet.
 *
 * A search hit names a thread by session id and a row by the event log
 * `seq` it came from. The thread opens through the normal path (which may
 * fetch its history first), so the request waits here until that thread's
 * AgentTranscript mounts, sees its blocks, and claims it with `take`. The
 * transcript's own scroll engine does the moving — this file only carries
 * the intent across the open.
 */

export type TranscriptJump = { sessionId: string; seq: number };

let pending: TranscriptJump | null = null;
const listeners = new Set<() => void>();

export function requestTranscriptJump(sessionId: string, seq: number): void {
  pending = { sessionId, seq };
  for (const fn of listeners) fn();
}

/** The waiting request for this session, if any; peek without consuming. */
export function pendingTranscriptJump(sessionId: string): TranscriptJump | null {
  return pending?.sessionId === sessionId ? pending : null;
}

/** Consume the request once the transcript has scrolled to it. */
export function takeTranscriptJump(sessionId: string): TranscriptJump | null {
  const jump = pendingTranscriptJump(sessionId);
  if (jump) pending = null;
  return jump;
}

export function subscribeTranscriptJump(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** What a jump asks of the store (lib/tcserver/store.ts) to reach a row not loaded yet. */
export type OlderReach = {
  awaitingLocalHead(id: string): boolean;
  olderBefore(id: string): number | null;
  gap(id: string): { after: number; before: number } | null;
  loadOlder(id: string, through?: number): Promise<boolean>;
  loadLater(id: string, through?: number): Promise<boolean>;
  openWindow(id: string, seq: number): Promise<boolean>;
};

/** A jump this many rows from the loaded ones opens a window there (store.ts WINDOW_JUMP_ROWS). */
const WINDOW_JUMP_ROWS = 2_000;

const paging = new WeakSet<TranscriptJump>();

/** How far the store holds a jump's row from the rows it has: rows above the loaded ones (`older`), rows in a
 *  window's gap (`later`), or none when the row is in. */
function reach(jump: TranscriptJump, store: OlderReach): { way: "older" | "later"; rows: number } | null {
  const gap = store.gap(jump.sessionId);
  if (gap && jump.seq > gap.after && jump.seq < gap.before) return { way: "later", rows: jump.seq - gap.after };
  const before = store.olderBefore(jump.sessionId);
  return before !== null && before > jump.seq ? { way: "older", rows: before - jump.seq } : null;
}

/**
 * A hit not in the loaded rows (a remote thread's tail, or a window's gap):
 * one far off (WINDOW_JUMP_ROWS) opens a window on it in one ask
 * (`openWindow`); one near, or still outside the window that opened, pages
 * in through one bounded run of the store's (`loadOlder` or `loadLater`
 * with the seq, at most JUMP_PAGES pages). The transcript lands on the row
 * when its blocks change. When the run ends short of the row (past the
 * bound, or a failed ask) the request is dropped and the thread stays as
 * it is. Answers whether the jump waits on rows.
 */
export function pageTowardJump(jump: TranscriptJump, store: OlderReach): boolean {
  const first = reach(jump, store);
  if (!first) return false;
  // A local tail paints before the older rows fold in. Remote paging would
  // finish immediately and discard the anchor before the next render.
  if (store.awaitingLocalHead(jump.sessionId)) return true;
  if (paging.has(jump)) return true;
  paging.add(jump);
  const id = jump.sessionId;
  const run = async (): Promise<void> => {
    if (first.rows > WINDOW_JUMP_ROWS && !(await store.openWindow(id, jump.seq))) return;
    const left = reach(jump, store);
    if (left) await (left.way === "later" ? store.loadLater(id, jump.seq) : store.loadOlder(id, jump.seq));
  };
  const end = (): void => {
    if (pending === jump && reach(jump, store)) pending = null;
  };
  void run().then(end, end);
  return true;
}

/** The block that holds event row `seq`: the page whose answer it is, else the prose. A user row is its own block;
 *  an assistant stream's final row belongs to the block its first row began.
 *  So: the last user/assistant block born at or before `seq`. */
export function blockForSeq<T extends { role: string; seq?: number; pageSeq?: number }>(
  blocks: readonly T[],
  seq: number,
): T | null {
  let found: T | null = null;
  for (const block of blocks) {
    if (block.pageSeq === seq) return block;
    if (block.seq === undefined) continue;
    if (block.role !== "user" && block.role !== "assistant") continue;
    if (block.seq > seq) break;
    found = block;
  }
  return found;
}
