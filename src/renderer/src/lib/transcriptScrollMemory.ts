/**
 * Where a transcript's reader was when its pane unmounted (a tab parked
 * long enough to leave the warm set). A transcript that was following the
 * bottom stores nothing: a fresh mount lands there anyway.
 */
import type { RowAnchor } from "./transcriptWindow";

export type TranscriptScrollMemory = {
  /** The row at the top edge of the viewport and how far into it the edge
   *  sat (lib/transcriptWindow.ts `RowAnchor`), so the place survives the
   *  heights being estimates again on the next mount. */
  anchor: RowAnchor;
};

const memory = new Map<string, TranscriptScrollMemory>();

export function saveTranscriptScroll(
  sessionId: string,
  entry: TranscriptScrollMemory | null,
): void {
  if (!sessionId) return;
  if (entry) memory.set(sessionId, entry);
  else memory.delete(sessionId);
}

/** The saved place, left in place for the mount that will consume it. */
export function peekTranscriptScroll(sessionId: string): TranscriptScrollMemory | undefined {
  return memory.get(sessionId);
}

export function takeTranscriptScroll(sessionId: string): TranscriptScrollMemory | undefined {
  const entry = memory.get(sessionId);
  memory.delete(sessionId);
  return entry;
}

/**
 * The row heights a transcript measured, kept past its unmount so a thread
 * seen before lays out with its real heights on its first frame, with no
 * estimate to correct. By session and pane width (a height holds only at the
 * width it was measured at). The sessions kept are as many as the store's
 * recently shown (`KEEP_RECENT`, lib/tcserver/store.ts), the oldest dropped
 * first; each keep also drops the sessions `alive` no longer answers for
 * (unloaded or deleted since).
 */
export const KEEP_HEIGHTS = 6;

const heights = new Map<string, { width: number; rows: Map<string, number> }>();

export function keepRowHeights(
  sessionId: string,
  width: number,
  rows: ReadonlyMap<string, number>,
  alive?: (sessionId: string) => boolean,
): void {
  if (alive) for (const id of [...heights.keys()]) if (id !== sessionId && !alive(id)) heights.delete(id);
  if (!sessionId || width <= 0 || rows.size === 0) return;
  heights.delete(sessionId);
  heights.set(sessionId, { width: Math.round(width), rows: new Map(rows) });
  while (heights.size > KEEP_HEIGHTS) heights.delete(heights.keys().next().value as string);
}

/** The heights kept for a session at this width, or undefined: none kept, or kept at another width. */
export function keptRowHeights(sessionId: string, width: number): ReadonlyMap<string, number> | undefined {
  const kept = heights.get(sessionId);
  return kept && kept.width === Math.round(width) ? kept.rows : undefined;
}

export function forgetRowHeights(sessionId: string): void {
  heights.delete(sessionId);
}
