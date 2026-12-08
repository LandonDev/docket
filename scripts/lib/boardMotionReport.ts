/**
 * What scripts/record-board-motion.ts measures in a case's samples (one per animation frame, read in the page), and
 * the README it writes: each case of the ruling (s1-notes.md "Motion on the board"), what it says should happen, what
 * the samples show, and where they differ. Pure, so its test runs under vitest.
 */

export type Item = { key: string; top: number; height: number; ty: number; opacity: number; innerTy: number; moving: boolean }
export type Running = { kind: string; property: string; target: string; time: number | null; duration: number | null; iterations?: number | null; state: string; opacity: number | null; ty: number; box: [number, number, number, number] | null }
export type Sample = {
  t: number
  head: { top: number; height: number } | null
  words: { text: string; opacity: number; ty: number } | null
  mark: { opacity: number; box: [number, number, number, number] } | null
  /** Where the list's scroller starts on the page: an item's `top` is from here. */
  listTop?: number
  items: Item[]
  animations: Running[]
}

/** An item that changed place over the samples: where it stood before the change and after, and when it travelled.
 *  `frames`: frames between its two places while the list let it travel (`data-moving`); `stepped`: frames between
 *  them with no travel, a place the list held for a moment (a row placed at its estimated height before it was
 *  measured, say). */
export type Travel = { key: string; from: number; to: number; px: number; startMs: number; endMs: number; frames: number; stepped: number; via: number[]; transition?: { firstMs: number; lastMs: number; duration: number | null; runs: number } }
/** Two neighbouring items drawn over each other, by how much and when (the samples' visible ones: opacity above 0). */
export type Overlap = { upper: string; lower: string; maxPx: number; firstMs: number; lastMs: number; frames: number }
/** An animation seen running: what it moved and for how long the samples saw it. */
export type Seen = { kind: string; property: string; target: string; duration: number | null; firstMs: number; lastMs: number; frames: number; minOpacity: number; maxRise: number }

export type Measured = {
  /** How often the page painted while it was read: the median and the longest gap between samples, in ms. */
  cadence: { medianMs: number; maxMs: number; samples: number }
  travels: Travel[]
  /** Items that entered: in the samples after the change and not before it. */
  entered: string[]
  /** Items that left. */
  left: string[]
  animations: Seen[]
  overlaps: Overlap[]
  /** The head's arrival mark: when it was first and last on the page, its opacity over time. */
  mark: { firstMs: number; lastMs: number; holdUntilMs: number; opacityAt: [number, number][] } | null
  /** Whether anything moved at all: a travel or an animation. */
  moved: boolean
}

export type Check = { measured: Measured; findings: string[]; clip: { x: number; y: number; w: number; h: number } }

/** A case of the ruling and the words it rules with. */
export type CaseRule = { name: string; title: string; ruling: string; how: string }

export const CASES: CaseRule[] = [
  {
    name: 'first-appearance',
    title: 'The board’s first appearance',
    ruling: 'Move only for a change that arrives by itself while he looks: never at the board’s first appearance.',
    how: 'The board mounted again on the same host state, as when he opens the master.',
  },
  {
    name: 'new-update',
    title: 'A new update of the master’s arrives in the head; the update the head held joins Updates (he had seen everything)',
    ruling:
      'The new sentence fades up a few points (about 0.18 s, ease-out) and the head wears a soft wash of a row’s own pressed fill that holds 1.6 s and fades over 0.6 s by itself (no glow, no colour, no badge). The update the head held joins Updates with the same fade up, the rows under it move down as one motion, and it wears no wash. Reduce Motion keeps the fades and the wash and drops the movement.',
    how: 'He had seen everything (the host’s mark a minute before the scene’s clock). A `board-status` push with a new status; the host’s timeline gains it, and the board reads `batch.timeline` again.',
  },
  {
    name: 'new-update-head-unseen',
    title: 'The same, while the head’s update was still unseen',
    ruling: 'As new-update: the update the head held joins Updates with the same fade up, the rows under it move down as one motion, and it wears no wash.',
    how: 'The host’s mark a minute before the head’s update, so it is unseen; then the same `board-status` push.',
  },
  {
    name: 'finish-moves',
    title: 'The batch’s finish changes',
    ruling: 'The new time fades in place (about 0.12 s), nothing travels.',
    how: 'A `board-eta` push whose finish is 25 minutes later.',
  },
  {
    name: 'row-done-by',
    title: 'A row’s Done by time changes',
    ruling: 'The new time fades in place (about 0.12 s), nothing travels.',
    how: 'A `board` push for "Search offline" whose eta is 20 minutes later.',
  },
  {
    name: 'row-changes-group',
    title: 'A row changes group',
    ruling: 'It travels to its new place (about 0.24 s, ease-in-out) and its neighbours close the gap. Reduce Motion drops the movement.',
    how: '`session` and `board` pushes: "Sync status bar" stops on a question, so it goes from Working to Needs you.',
  },
  {
    name: 'burst',
    title: 'A burst of changes',
    ruling: 'A burst is one motion: every row that moves travels together, once.',
    how: 'In one task: "Search offline" and "Sign-in offline" land (`batch`, `session`, `board` pushes) and "Sync status bar" asks a question.',
  },
  {
    name: 'many-new-rows',
    title: 'More than three new rows at once',
    ruling: 'They come in still: no entrance, and nothing under them glides.',
    how: 'Five `session` pushes of new queued threads and one `batch` push, in one task.',
  },
  {
    name: 'status-line',
    title: 'A row’s status line changes',
    ruling: 'The changed status line fades in place.',
    how: 'A `board` push for "Search offline" with a new state.',
  },
  {
    name: 'own-press',
    title: 'His own tap',
    ruling: 'Nothing moves for his own tap: the change is answered in the same frame.',
    how: 'A real mouse press (CDP `Input.dispatchMouseEvent`) on the head’s padding, then at once the same change as row-changes-group.',
  },
  {
    name: 'while-hidden',
    title: 'What came while the app was in the back',
    ruling: 'Nothing moves for what came while the app was in the back (the "You last looked" rule says that).',
    how: 'The page reads hidden (`document.hidden` and its `visibilitychange`: headless Chrome cannot be put in the back), a new update and a group change arrive, and 600 ms later it shows again.',
  },
]

const round = (n: number): number => Math.round(n * 10) / 10
/** How far an animation lifts its element: a row's transition is its place in the list (a travel, measured apart), so it lifts nothing. */
const rise = (a: Running): number => (a.kind === 'CSSTransition' ? 0 : round(Math.abs(a.ty)))

/** The samples' facts: who travelled, who came and went, which animations ran, the mark's life. */
export function measure(samples: Sample[]): Measured {
  const first = samples[0]
  const last = samples.at(-1)
  const gaps = samples.slice(1).map((s, i) => s.t - samples[i].t).sort((a, b) => a - b)
  const cadence = { medianMs: round(gaps[Math.floor(gaps.length / 2)] ?? 0), maxMs: round(gaps.at(-1) ?? 0), samples: samples.length }
  if (!first || !last) return { cadence, travels: [], entered: [], left: [], animations: [], overlaps: [], mark: null, moved: false }
  const before = new Map(first.items.map((i) => [i.key, i]))
  const after = new Map(last.items.map((i) => [i.key, i]))
  const travels: Travel[] = []
  for (const [key, end] of after) {
    const start = before.get(key)
    if (!start) continue
    // Where the item stood at each frame, from its first frame on the page after the change.
    const tops = samples.map((s) => ({ t: s.t, item: s.items.find((i) => i.key === key) })).filter((p): p is { t: number; item: Item } => p.item !== undefined)
    if (Math.abs(end.top - start.top) <= 0.5) continue
    const between = tops.filter((p) => Math.abs(p.item.top - start.top) > 0.5 && Math.abs(p.item.top - end.top) > 0.5)
    const glided = between.filter((p) => p.item.moving)
    const stepped = between.filter((p) => !p.item.moving)
    const arrived = tops.findLast((p) => Math.abs(p.item.top - end.top) > 0.5)
    const endMs = tops.find((p) => p.t > (arrived?.t ?? -1) && Math.abs(p.item.top - end.top) <= 0.5)?.t ?? 0
    travels.push({ key, from: round(start.top), to: round(end.top), px: round(end.top - start.top), startMs: between[0]?.t ?? endMs, endMs, frames: glided.length, stepped: stepped.length, via: [...new Set(stepped.map((p) => round(p.item.top)))] })
  }
  const seen = new Map<string, Seen>()
  // A mark that turns for as long as its thread works (a spinner) is no motion of a change: only finite animations count.
  for (const s of samples) {
    for (const a of s.animations) {
      if (a.state !== 'running' || a.iterations === null || a.iterations === Infinity) continue
      const id = `${a.kind} ${a.property} ${a.target}`
      const was = seen.get(id)
      if (was) {
        was.lastMs = s.t
        was.frames++
        was.minOpacity = Math.min(was.minOpacity, a.opacity ?? 1)
        was.maxRise = Math.max(was.maxRise, rise(a))
      } else seen.set(id, { kind: a.kind, property: a.property, target: a.target, duration: a.duration, firstMs: s.t, lastMs: s.t, frames: 1, minOpacity: a.opacity ?? 1, maxRise: rise(a) })
    }
  }
  const overlaps = new Map<string, Overlap>()
  for (const s of samples) {
    // The heading that sticks at the list's top stands over what passes under it: only the items in the flow count.
    const shown = s.items.filter((i) => i.opacity > 0.01 && i.height > 0).sort((a, b) => a.top - b.top)
    for (let i = 1; i < shown.length; i++) {
      const upper = shown[i - 1]
      const lower = shown[i]
      const px = round(upper.top + upper.height - lower.top)
      // A pixel or two for one frame is a row's measured height landing a frame after its estimate: not an overlap he sees.
      if (px <= 3) continue
      // A row on its way to a new place passes the rows between: two whose order the change swapped are no overlap.
      const order = (sample: Sample): number => {
        const a = sample.items.find((x) => x.key === upper.key)
        const b = sample.items.find((x) => x.key === lower.key)
        return a && b ? Math.sign(b.top - a.top) : 0
      }
      if (order(first) < 0 || order(last) < 0) continue
      const id = `${upper.key} ${lower.key}`
      const was = overlaps.get(id)
      if (was) {
        was.maxPx = Math.max(was.maxPx, px)
        was.lastMs = s.t
        was.frames++
      } else overlaps.set(id, { upper: upper.key, lower: lower.key, maxPx: px, firstMs: s.t, lastMs: s.t, frames: 1 })
    }
  }
  const marked = samples.filter((s) => s.mark)
  const mark = marked.length
    ? {
        firstMs: marked[0].t,
        lastMs: marked.at(-1)!.t,
        holdUntilMs: (marked.filter((s) => s.mark!.opacity >= 0.99).at(-1) ?? marked[0]).t,
        opacityAt: marked.filter((_, i) => i % 6 === 0 || i === marked.length - 1).map((s) => [s.t, Math.round(s.mark!.opacity * 100) / 100] as [number, number]),
      }
    : null
  const animations = [...seen.values()]
  // A row's travel is the transition on its transform: when it ran says when the row moved, however slowly it began.
  for (const t of travels) {
    const runs = animations.filter((a) => a.kind === 'CSSTransition' && a.property === 'transform' && a.target.startsWith(`item:${t.key} `))
    if (runs.length) t.transition = { firstMs: Math.min(...runs.map((r) => r.firstMs)), lastMs: Math.max(...runs.map((r) => r.lastMs)), duration: runs[0].duration, runs: runs.length }
  }
  return {
    cadence,
    travels,
    entered: [...after.keys()].filter((k) => !before.has(k)),
    left: [...before.keys()].filter((k) => !after.has(k)),
    animations,
    overlaps: [...overlaps.values()],
    mark,
    moved: travels.some((t) => t.frames > 0) || animations.length > 0,
  }
}

const near = (value: number, want: number, slack: number): boolean => Math.abs(value - want) <= slack
const rises = (m: Measured): Seen[] => m.animations.filter((a) => a.maxRise > 0.5)
const fades = (m: Measured): Seen[] => m.animations.filter((a) => a.minOpacity < 0.99 && !/\[arrival/.test(a.target))
const glides = (m: Measured): Travel[] => m.travels.filter((t) => t.frames > 0)
/** Rows that glided, in a few words: a whole list moving as one is a count and its first keys. */
const glided = (list: Travel[]): string => {
  const px = [...new Set(list.map((t) => t.px))]
  return `${list.length === 1 ? list[0].key : `${list.length} items (${list.slice(0, 3).map((t) => t.key).join(', ')}${list.length > 3 ? ', …' : ''})`} glided ${px.join(' or ')}px over ${Math.max(...list.map((t) => t.frames))} frames`
}

/** The tallest part of the board a contact sheet shows, and the page's width. */
export const SHEET_MAX_H = 300
const PAGE_W = 864

/** The part of the page that changed, for the contact sheet: every animated box, the mark, and each item that moved or
 *  came, at its old and new place; a band from the first of them, at most SHEET_MAX_H tall, the page's width (times
 *  sit at the right edge). Nothing changed: the head and the list's top. */
export function regionOf(samples: Sample[], m: Measured): { x: number; y: number; w: number; h: number } {
  const listTop = samples[0]?.listTop ?? 0
  const spans: [number, number][] = []
  for (const a of m.animations) if (!(a.kind === 'CSSTransition' && a.property === 'transform')) for (const s of samples) {
    const box = s.animations.find((b) => b.target === a.target && b.kind === a.kind)?.box
    if (box && box[3] < 600) spans.push([box[1], box[1] + box[3]])
  }
  if (m.mark) for (const s of samples) if (s.mark) spans.push([s.mark.box[1], s.mark.box[1] + s.mark.box[3]])
  const last = samples.at(-1)
  for (const t of m.travels) spans.push([listTop + Math.min(t.from, t.to), listTop + Math.max(t.from, t.to) + 32])
  for (const key of m.entered) {
    const item = last?.items.find((i) => i.key === key)
    if (item) spans.push([listTop + item.top, listTop + item.top + item.height])
  }
  if (!spans.length) return { x: 0, y: 0, w: PAGE_W, h: SHEET_MAX_H }
  const y = Math.max(0, Math.round(Math.min(...spans.map((s) => s[0])) - 16))
  const end = Math.round(Math.max(...spans.map((s) => s[1])) + 16)
  return { x: 0, y, w: PAGE_W, h: Math.max(120, Math.min(SHEET_MAX_H, end - y)) }
}

/** The case's samples against the ruling: what does not match, in words, and the part of the board to show. */
export function checkCase(name: string, reduced: boolean, samples: Sample[]): Check {
  const m = measure(samples)
  const findings: string[] = []
  const clip = regionOf(samples, m)
  const noMotion = (why: string): void => {
    if (glides(m).length) findings.push(`${why}, yet ${glided(glides(m))}.`)
    if (m.animations.length) findings.push(`${why}, yet animations ran: ${m.animations.map((a) => `${a.kind} on ${a.target} (${a.frames} frames)`).join('; ')}.`)
    if (m.mark) findings.push(`${why}, yet the head wore the arrival mark.`)
  }
  const stepped = m.travels.filter((t) => t.stepped > 0)
  if (stepped.length) {
    const by = new Map<string, string[]>()
    for (const t of stepped) by.set(`${t.stepped} ${t.via.join(',')} ${t.from} ${t.to}`, [...(by.get(`${t.stepped} ${t.via.join(',')} ${t.from} ${t.to}`) ?? []), t.key])
    const first = stepped[0]
    findings.push(`${stepped.length} item${stepped.length === 1 ? '' : 's'} (${stepped.slice(0, 4).map((t) => t.key).join(', ')}${stepped.length > 4 ? ', …' : ''}) stood for ${first.stepped} frame${first.stepped === 1 ? '' : 's'} at a place that is neither the old nor the new one (${first.key}: ${first.from} → ${first.via.join(', ')} → ${first.to}): a jump and a jump back.`)
  }
  if (m.overlaps.length) findings.push(`Items drew over each other: ${m.overlaps.slice(0, 4).map((o) => `${o.upper} over ${o.lower} by up to ${o.maxPx}px, ${o.firstMs}–${o.lastMs} ms`).join('; ')}${m.overlaps.length > 4 ? '; …' : ''}.`)
  const noRise = (): void => {
    if (reduced && rises(m).length) findings.push(`Reduce Motion drops movement, yet ${rises(m).map((a) => `${a.target} rose ${a.maxRise}px`).join('; ')}.`)
    if (reduced && glides(m).length) findings.push(`Reduce Motion drops movement, yet ${glided(glides(m))}.`)
  }
  switch (name) {
    case 'new-update':
    case 'new-update-head-unseen': {
      const words = m.animations.find((a) => a.target.startsWith('head') && /\[status-words/.test(a.target))
      if (!words) findings.push('The head’s new sentence did not fade up: no animation ran on its words.')
      else {
        if (words.duration !== null && !near(words.duration, 180, 40)) findings.push(`The sentence’s fade up runs ${words.duration} ms, the ruling says about 180 ms.`)
        if (!reduced && !near(words.maxRise, 4, 1.5)) findings.push(`The sentence rose ${words.maxRise}px, the ruling says a few points (4px).`)
      }
      if (!m.mark) findings.push('The head wore no arrival mark.')
      else {
        if (!near(m.mark.holdUntilMs - m.mark.firstMs, 1600, 120)) findings.push(`The mark held ${Math.round(m.mark.holdUntilMs - m.mark.firstMs)} ms, the ruling says 1.6 s.`)
        if (!near(m.mark.lastMs - m.mark.holdUntilMs, 600, 120)) findings.push(`The mark faded over about ${Math.round(m.mark.lastMs - m.mark.holdUntilMs)} ms, the ruling says 0.6 s.`)
      }
      const joined = m.entered.filter((k) => k.startsWith('status:'))
      const joinedRise = m.animations.filter((a) => joined.some((k) => a.target.includes(`item:${k}`)))
      if (!joined.length) findings.push(`No item joined Updates (entered: ${m.entered.join(', ') || 'none'}).`)
      else if (!joinedRise.length) findings.push(`The update the head held joined Updates (${joined.join(', ')}) with no fade up.`)
      const under = glides(m).filter((t) => t.px > 0)
      if (!reduced && joined.length && !under.length) findings.push('The rows under the joined update did not move down: they jumped.')
      noRise()
      return { measured: m, findings, clip }
    }
    case 'finish-moves':
    case 'row-done-by':
    case 'status-line': {
      const faded = fades(m)
      if (!faded.length) findings.push('Nothing faded in place.')
      for (const a of faded) if (a.duration !== null && !near(a.duration, 120, 30)) findings.push(`${a.target} faded over ${a.duration} ms, the ruling says about 120 ms.`)
      if (glides(m).length) findings.push(`Something travelled: ${glided(glides(m))}.`)
      if (rises(m).length) findings.push(`Something rose: ${rises(m).map((a) => a.target).join('; ')}.`)
      return { measured: m, findings, clip }
    }
    case 'row-changes-group':
    case 'burst': {
      const g = glides(m)
      if (!reduced) {
        if (!g.length) findings.push('No row travelled: the rows jumped to their new places.')
        const timed = g.filter((t) => t.transition)
        const durations = [...new Set(timed.map((t) => t.transition!.duration))]
        if (durations.some((d) => d === null || !near(d, 240, 40))) findings.push(`The rows travel on ${durations.join(', ')} ms transitions, the ruling says about 240 ms.`)
        const starts = timed.map((t) => t.transition!.firstMs)
        // One frame apart is one commit seen across a frame boundary.
        if (starts.length && Math.max(...starts) - Math.min(...starts) > 20) findings.push(`The rows did not move as one motion: their travels began between ${Math.min(...starts)} and ${Math.max(...starts)} ms.`)
        const again = timed.filter((t) => t.transition!.runs > 1 || t.transition!.lastMs - t.transition!.firstMs > (t.transition!.duration ?? 240) + 40)
        if (again.length) findings.push(`${again.length} row${again.length === 1 ? '' : 's'} (${again.slice(0, 3).map((t) => t.key).join(', ')}) travelled longer than one transition (${again[0].transition!.firstMs}–${again[0].transition!.lastMs} ms): the travel was retargeted mid-way.`)
      }
      noRise()
      return { measured: m, findings, clip }
    }
    case 'first-appearance':
      noMotion('Nothing moves at the board’s first appearance')
      return { measured: m, findings, clip }
    case 'many-new-rows':
      if (m.entered.length <= 3) findings.push(`Only ${m.entered.length} rows entered; the case needs more than three.`)
      noMotion('More than three new rows come in still')
      return { measured: m, findings, clip }
    case 'own-press':
      noMotion('His own tap moves nothing')
      return { measured: m, findings, clip }
    case 'while-hidden':
      noMotion('What came while the app was in the back moves nothing')
      return { measured: m, findings, clip }
    default:
      return { measured: m, findings: [`No rule for ${name}.`], clip }
  }
}

const listOf = (lines: string[]): string => (lines.length ? lines.map((l) => `- ${l}`).join('\n') : '- nothing')

function describe(m: Measured): string[] {
  const lines: string[] = []
  // Items that moved alike are one line: a list moving as one is said once.
  const alike = new Map<string, Travel[]>()
  const kind = (t: Travel): string => `${t.px} ${t.transition?.firstMs ?? t.startMs} ${t.transition?.lastMs ?? t.endMs} ${t.frames} ${t.stepped}`
  for (const t of m.travels) alike.set(kind(t), [...(alike.get(kind(t)) ?? []), t])
  for (const group of alike.values()) {
    const t = group[0]
    const who = group.length === 1 ? `\`${t.key}\`` : `${group.length} items (${group.slice(0, 3).map((g) => `\`${g.key}\``).join(', ')}${group.length > 3 ? ', …' : ''})`
    const how = t.frames
      ? `travelled ${t.px}px over ${t.frames} frames between the two places${t.transition ? `, on a ${t.transition.duration} ms transform transition seen running ${t.transition.firstMs}–${t.transition.lastMs} ms` : ''} (within 0.5px of the new place by ${t.endMs} ms)`
      : `jumped ${t.px}px, in place by ${t.endMs} ms`
    lines.push(`${who} ${how}${t.stepped ? `; ${t.stepped} frame${t.stepped === 1 ? '' : 's'} at ${t.via.join(', ')} on the way (${t.key}: ${t.from} → ${t.to})` : ''}`)
  }
  for (const o of m.overlaps) lines.push(`\`${o.upper}\` drew over \`${o.lower}\` by up to ${o.maxPx}px, ${o.firstMs}–${o.lastMs} ms (${o.frames} frames)`)
  // A row's travel is its transform transition: said above as the travel.
  for (const a of m.animations.filter((a) => !(a.kind === 'CSSTransition' && a.property === 'transform' && a.target.startsWith('item:'))))
    lines.push(`${a.kind}${a.property ? ` (${a.property})` : ''} on \`${a.target}\`: ${a.duration ?? '?'} ms long, seen running ${a.firstMs}–${a.lastMs} ms over ${a.frames} frames, opacity down to ${round(a.minOpacity)}, rise up to ${round(a.maxRise)}px`)
  if (m.mark) lines.push(`the arrival mark on the head from ${m.mark.firstMs} to ${m.mark.lastMs} ms, full until ${m.mark.holdUntilMs} ms; opacity ${m.mark.opacityAt.map(([t, o]) => `${o}@${t}`).join(', ')}`)
  if (m.entered.length) lines.push(`entered: ${m.entered.map((k) => `\`${k}\``).join(', ')}`)
  if (m.left.length) lines.push(`left: ${m.left.map((k) => `\`${k}\``).join(', ')}`)
  if (!lines.length) lines.push('nothing moved, faded or changed place')
  lines.push(`${m.cadence.samples} samples, one every ${m.cadence.medianMs} ms (median), the longest gap ${m.cadence.maxMs} ms`)
  return lines
}

/** What the findings name that is not boardMotion.ts's: read once, so the list above them stays short. */
const READING = [
  'In new-update he had seen everything, so the update the head held is a seen one: it goes behind the Updates section’s fold with the other seen updates, the three that were listed leave at once, the “You last looked” rule comes in with nothing above it, and the rows under close the gap. The join the ruling describes shows only while the head’s update was still unseen (new-update-head-unseen).',
  'A row whose place changes is laid out first at the list’s estimated height for it (MasterView’s `estimateSize`) and then at its measured one. Where no transition runs (Reduce Motion, his own act, a page read, a window coming back) the rows under it stand one frame at the estimated place and then jump to the measured one: the findings call it “a jump and a jump back”. With the transition on, the second place retargets the travel and nothing shows.',
  'The `CSSAnimation` on a row’s `span[glyph-out]` and the span beside it is the status mark changing glyph (components/ui/status.tsx `GlyphBox`, components.css `glyph-out`/`glyph-in`: the old glyph shrinks and fades over `--dur-fast`, the new one grows from a quarter on the layout spring; reduced, both only fade). It is the mark’s own and plays for every change of a row’s state, whatever the board’s gate says.',
  'Not recorded: the late answer to his own Mark seen (`ownRequest`), which the ruling says never moves. The scene’s board is never the attended thread (no focus signal in a bare page), so nothing marks seen by dwelling either; boardMotion.dom.test.tsx holds both. A page in headless Chrome cannot be put in the back, so while-hidden sets what the gate reads (`document.hidden` and its event).',
  'The `CSSTransition (opacity)` on `div[board]` at the first appearance is SplitShell’s `useLiveEntry`: the board pane fades in over `--dur-base` when the board arrives after the pane’s first paint, which it does whenever `batch.board` answers after the mount.',
]

/** The same finding in several variants, said once with the variants it holds in: its numbers are the first’s. */
function grouped(results: Record<string, Record<string, Check>>, cases: CaseRule[]): string[] {
  const lines: string[] = []
  for (const rule of cases) {
    const kinds = new Map<string, { text: string; variants: string[] }>()
    for (const [variant, check] of Object.entries(results[rule.name] ?? {}))
      for (const text of check.findings) {
        const kind = text.replace(/[\d.]+/g, '#')
        const was = kinds.get(kind)
        if (was) was.variants.push(variant)
        else kinds.set(kind, { text, variants: [variant] })
      }
    for (const { text, variants } of kinds.values()) lines.push(`**${rule.name}** (${variants.join(', ')}): ${text}`)
  }
  return lines
}

export function readme(results: Record<string, Record<string, Check>>, cases: CaseRule[]): string {
  const out: string[] = [
    '# The master board’s motion, recorded',
    '',
    'Recorded by `bun scripts/record-board-motion.ts` (all cases; `--only <case,…>` for some, `--sheets` to remake the sheets and this README from the samples on disk) from the live scene `src/renderer/src/surfaces/threads/master/boardMotion.preview.tsx`: the app’s own `MasterView` on `NIGHT_BOARD` (boardFixture.ts), its rows, head and Updates fed by a stand-in host whose answers and pushes are the wire’s, in Playwright’s chrome-headless-shell with animations on, at 864 px. Each change is a push into the stores the board reads, never a re-mount (the first appearance alone is a mount, by its nature).',
    '',
    'Per case and variant (`dark`, `dark-reduced`, `light`, `light-reduced`; reduced is `prefers-reduced-motion: reduce` by `Emulation.setEmulatedMedia`): a folder of frames named `NNN-TTTTms.png` (time since the push), `samples.json` (every painted frame’s item boxes, opacities and running animations, read in the page with `getBoundingClientRect`, `getComputedStyle` and `document.getAnimations()`), and `<variant>.sheet.png`, the frames side by side with their times, cut to the band of the page that changes. Frames come as fast as `Page.captureScreenshot` returns to 1.2 s (each case says how often), then every 200 ms to 2.6 s; the samples are every frame the page painted. Spinners (infinite animations) are left out of the measures.',
    '',
    'Item keys are the board list’s own (`data-item-key`): `r:<id>` a thread’s row, `h:<group>` a group’s heading, `n:<id>` a need, `c:<id>` something coming, `f:<fold>` a fold, `a:head`/`a:rule`/`a:earlier` the Updates section’s heading, its “You last looked” rule and its fold, `status:<at>:::` one update.',
    '',
    '## What does not match the ruling',
    '',
    listOf(grouped(results, cases)),
    '',
    '## Reading the findings',
    '',
    listOf(READING),
    '',
  ]
  for (const rule of cases) {
    const variants = results[rule.name]
    if (!variants) continue
    out.push(`## ${rule.name}: ${rule.title}`, '', `**The ruling.** ${rule.ruling}`, '', `**The change.** ${rule.how}`, '')
    for (const [variant, check] of Object.entries(variants)) {
      out.push(`### ${variant}`, '', `Frames: [${variant}/](${rule.name}/${variant}/), sheet: [${variant}.sheet.png](${rule.name}/${variant}.sheet.png)`, '', '**Measured.**', '', listOf(describe(check.measured)), '', '**Against the ruling.**', '', listOf(check.findings), '')
    }
  }
  return out.join('\n') + '\n'
}
