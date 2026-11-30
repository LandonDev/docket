/**
 * Step 4 of scripts/e2e-addon-grants.ts: which token the box rotated to, and the verdict on how long both hosts took
 * to answer it. Pure.
 *
 * The fake OAuth server runs in the proof's process and logs a refresh grant before it answers it, so the box's vault
 * holds the new token only some milliseconds after that line, more on a loaded box. Read at the line, the vault gives
 * the token the box is leaving; a proof that follows that one waits for a prefix no host will answer again.
 */

/** How long both hosts may take to answer the box's new token: here the old token lapses 5 s after the refresh and the keeper rotates again 15 s after it, so a host still on the old one by then has missed a rotation and a person's call would fail. */
export const PREFIX_BOUND_MS = 15_000

/** The box's new token once its vault holds one that differs from the token it held before the refresh; null until then. */
export function rotatedFrom(before: string | undefined, now: string | undefined): string | null {
  return now && now !== before ? now : null
}

/** The verdict on how long both hosts took to answer the box's new token: `tookMs` null when they never did. */
export function prefixVerdict(tookMs: number | null): { ok: boolean; detail: string } {
  if (tookMs === null) return { ok: false, detail: 'never' }
  return { ok: tookMs <= PREFIX_BOUND_MS, detail: `${tookMs} ms, bound ${PREFIX_BOUND_MS} ms` }
}
