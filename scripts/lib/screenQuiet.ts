/**
 * How still a whole screen's stream stayed (`scripts/e2e-video-viewer.ts --screen`): the frames a span held, cut into
 * whole seconds with none and bursts (frames no more than `gapMs` apart), each burst's start from the span's and its
 * length. A still screen sends nothing; a burst is something on the display that moved.
 */
export interface Quiet {
  frames: number
  /** whole seconds of the span in which no frame came */
  quietSeconds: number
  seconds: number
  bursts: { atMs: number; frames: number; ms: number }[]
}

export function quietOf(frames: readonly number[], from: number, to: number, gapMs = 100): Quiet {
  const inSpan = frames.filter((at) => at >= from && at < to).sort((a, b) => a - b)
  const seconds = Math.floor((to - from) / 1000)
  const busy = new Set(inSpan.map((at) => Math.floor((at - from) / 1000)).filter((s) => s < seconds))
  const bursts: Quiet['bursts'] = []
  for (const at of inSpan) {
    const last = bursts.at(-1)
    if (last && at - (from + last.atMs + last.ms) <= gapMs) {
      last.frames++
      last.ms = at - from - last.atMs
    } else bursts.push({ atMs: at - from, frames: 1, ms: 0 })
  }
  return { frames: inSpan.length, quietSeconds: seconds - busy.size, seconds, bursts }
}
