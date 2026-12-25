/**
 * A batch's run record (R3): its facts, read from what the host already holds (the batch's row, its timeline, the
 * master's planned threads, the reviews), and the house-kit parts the record shows. No thread writes any of it.
 * `run.json` holds the facts; `page.json` the parts made from them; `preview.md` the plain words.
 */
import { strFromU8, unzipSync } from 'fflate'
import type { BatchChild, BatchState, TimelineEntry } from '@shared/contract-batch'
import type { PlannedThread } from '@shared/contract-eta'
import type { Review } from '@shared/contract-reviews'
import type { ProviderId } from '@shared/catalog'
import { modelInfo } from '@shared/catalog'
import { FENCED_TITLE, fencedSession, wordsReach } from '@shared/work/ids'
import type { SessionMeta } from '@shared/events'
import { clockWords, durationWords, etaWords } from '@shared/etaWords'
import { readParts } from '@shared/pageKit/schema'
import { zipRun } from './runFile'

export const RUN_FORMAT = 1
/** At most this many timeline lines are read for one record, newest first. */
export const RUN_TIMELINE_MAX = 4_000
/** Up to this many threads share one table; past it, the open ones are one table and the landed another, each with a filter. */
const ALL_ROWS = 12
/** The chart of rounds shows from this many passed reviews; fewer read better as words. */
const CHART_FROM = 6
const MAX_ROWS = 500
const MAX_MOMENTS = 200
const OPEN = new Set<Review['state']>(['reading', 'fixing', 'waiting'])

export type ThreadState = 'needs' | 'working' | 'review' | 'queued' | 'landed' | 'done' | 'stopped' | 'paused'

export interface RunFacts {
  format: typeof RUN_FORMAT
  masterId: string
  title: string
  writtenAt: number
  startedAt: number
  finishedAt: number | null
  /** When a step failed: the batch went no further. */
  stoppedAt: number | null
  /** The batch's expected finish while it runs, when the host has one. */
  finish: number | null
  counts: { total: number; landed: number; working: number; review: number; needs: number; stopped: number }
  plan: { at: number | null; title: string; detail?: string; tone?: 'ok' | 'warn' | 'bad' | 'info' }[]
  threads: { id: string; title: string; model: string; state: ThreadState; line?: string; scores: number[]; took?: number; landedAt?: number }[]
  /** What the master raised that only he can do. */
  needs: { title: string; detail?: string; at: number }[]
  reviews: { passed: number; open: number; average: number | null; rounds: number[]; passAt: { label: string; at: number }[]; skipped: { label: string; times: number; until: number | null }[] }
  landed: { id: string; title: string; at: number; took?: number }[]
  decisions: { at: number; text: string; thread: string; away: boolean }[]
  unproven: { thread: string; text: string }[]
  subs: { masterId: string; title: string }[]
  /** The timeline held more than RUN_TIMELINE_MAX lines: its oldest were not read. */
  clipped: boolean
}

export interface RunSources {
  batch(masterId: string): BatchState | null
  master(masterId: string): { title: string; createdAt: number } | null
  /** The master's timeline, newest first (at most RUN_TIMELINE_MAX lines). */
  timeline(masterId: string): Promise<TimelineEntry[]>
  planned(masterId: string): PlannedThread[]
  reviews(masterId: string): Review[]
  finish(masterId: string): number | null
  subs(masterId: string): { masterId: string; title: string }[]
  /**
   * A thread whose words may not reach this record (inside the Work fence, read from outside it): its state alone.
   * A batch child comes as `<environmentId>:<sessionId>`; any other id as the timeline gave it.
   */
  fenced(masterId: string, sessionId: string, entry?: TimelineEntry): boolean
  /** Whether the master may read the thread, so the record says its title though its words stay out. */
  named?(masterId: string, sessionId: string): boolean
}

/** What `runFence` reads: a far thread's fence as its record here says it, and a thread's row as stored. */
export interface RunFenceDeps {
  /** A batch child on another computer, by `<environmentId>:<sessionId>`: its fence, undefined when its record does not say, null when it has none (crossHostAgents.ts `fenceOf`). */
  far(masterId: string, id: string): boolean | undefined | null
  /** The row as the host stores it, undecorated (sessions.ts `rowOf`): a fence is the row's scope and link. */
  row(sessionId: string): Pick<SessionMeta, 'scope' | 'linkFrom'> | null
}

/**
 * `RunSources.fenced` for a host: as the timeline judges a thread's words (batchTimeline.ts `sourceWork`); not known
 * reads as fenced. A child comes as `<environmentId>:<sessionId>`: a far one's fence is the cross-host record's, a
 * local one's its row.
 *
 * A record asks this once per timeline line and once per child, thousands of times in one pass. It reads stored rows
 * alone: the registry's `get` decorates a thread, which for a watching master read its whole batch each time, and on
 * the box on 2026-12-22 that was 12 s of the host's loop in a minute. A far thread's answer is kept for the pass (the
 * same run of the loop, where nothing can have changed it): each ask of it reads and parses the batch's stored lists.
 */
export function runFence(deps: RunFenceDeps): RunSources['fenced'] {
  let pass: Map<string, boolean | undefined | null> | null = null
  const farOf = (masterId: string, id: string): boolean | undefined | null => {
    if (!pass) {
      pass = new Map()
      queueMicrotask(() => (pass = null))
    }
    const key = `${masterId}\n${id}`
    if (!pass.has(key)) pass.set(key, deps.far(masterId, id))
    return pass.get(key)
  }
  return (masterId, id, entry) => {
    const far = farOf(masterId, id)
    const child = typeof far === 'boolean' ? null : deps.row(id.slice(id.indexOf(':') + 1))
    const work =
      typeof far === 'boolean' ? far : child ? entry?.work === true || fencedSession(child) : far === undefined ? (entry?.work === true ? true : undefined) : entry?.fenceKnown ? entry.work : entry?.work === true ? true : undefined
    const master = deps.row(masterId)
    return !master || !wordsReach(master, work)
  }
}

/** Reads a timeline back page by page, newest first, to RUN_TIMELINE_MAX lines. */
export async function wholeTimeline(page: (before?: number) => Promise<{ entries: TimelineEntry[]; before: number | null }>) {
  const out: TimelineEntry[] = []
  let before: number | undefined
  for (;;) {
    const p = await page(before)
    out.push(...p.entries)
    if (p.before === null || out.length >= RUN_TIMELINE_MAX || p.before === before) break
    before = p.before
  }
  return out.slice(0, RUN_TIMELINE_MAX)
}

/** A thread's words in a kit page: marks stay, a link stays words. */
export const safe = (text: string) => text.replace(/\]\(/g, ']\u2060(').replace(/\s+/g, ' ').trim()

const keysOf = (c: Pick<BatchChild, 'sessionId' | 'environmentId'>) => [c.sessionId, c.environmentId + ':' + c.sessionId]
const modelWords = (c: BatchChild) => {
  const name = modelInfo(c.provider as ProviderId, c.model)?.label ?? c.model
  return c.reasoning ? `${name} ${c.reasoning[0]!.toUpperCase()}${c.reasoning.slice(1)}` : name
}

export async function runFacts(src: RunSources, masterId: string, now: number): Promise<RunFacts | null> {
  const batch = src.batch(masterId)
  const master = src.master(masterId)
  if (!batch || !master) return null
  const entries = await src.timeline(masterId)
  const oldest = [...entries].sort((a, b) => a.at - b.at)
  const reviews = src.reviews(masterId)
  const planned = src.planned(masterId)
  const children = batch.children ?? []
  const childOf = new Map<string, BatchChild>()
  for (const c of children) for (const k of keysOf(c)) childOf.set(k, c)
  // A child is asked about by its `<environmentId>:<sessionId>`, so a thread on another host finds its fence.
  const fenced = (id: string, e?: TimelineEntry) => {
    const c = childOf.get(id)
    return src.fenced(masterId, c ? c.environmentId + ':' + c.sessionId : id, e)
  }
  const titleOf = (id: string, fallback = 'A thread') => {
    const c = childOf.get(id)
    const named = !fenced(id) || src.named?.(masterId, c ? c.environmentId + ':' + c.sessionId : id)
    return named ? safe(c?.title ?? fallback) : FENCED_TITLE
  }

  const started = new Map<string, number>()
  const said = new Map<string, string>()
  const landedAtOf = new Map<string, number>()
  for (const e of oldest) {
    if (!e.sessionId) continue
    const c = childOf.get(e.sessionId)
    const id = c?.sessionId ?? e.sessionId
    if (e.kind === 'started' && !started.has(id)) started.set(id, e.at)
    if (e.kind === 'landed') landedAtOf.set(id, e.at)
    if (e.kind === 'thread-status' && e.text && !fenced(id, e)) said.set(id, safe(e.text))
  }
  const landedSet = new Set(batch.landed)
  const doneSet = new Set(batch.done ?? [])
  const blocked = batch.blocked?.sessionId

  const threads: RunFacts['threads'] = children.map((c) => {
    const keys = keysOf(c)
    const own = reviews.filter((r) => r.sessionId === c.sessionId).sort((a, b) => a.createdAt - b.createdAt)
    const open = own.find((r) => OPEN.has(r.state))
    const landedAt = keys.map((k) => batch.landedAt?.[k]).find((t) => t) ?? landedAtOf.get(c.sessionId)
    const state: ThreadState = keys.some((k) => landedSet.has(k))
      ? 'landed'
      : c.asks || c.status === 'waiting'
        ? 'needs'
        : (blocked && keys.includes(blocked)) || ['stopped', 'error'].includes(c.status)
          ? 'stopped'
          : c.status === 'paused'
            ? 'paused'
            : open
            ? 'review'
            : ['running', 'starting', 'watching'].includes(c.status) || c.busy
              ? 'working'
              : c.status === 'queued'
                ? 'queued'
                : keys.some((k) => doneSet.has(k)) || c.status === 'idle' || c.status === 'done'
                  ? 'done'
                  : 'working'
    const scores = own.flatMap((r) =>
      r.rounds.flatMap((round) => {
        const got = round.seats.map((s) => s.score).filter((s): s is number => s !== null)
        return got.length ? [Math.min(...got)] : []
      })
    )
    const begin = started.get(c.sessionId)
    const end = state === 'landed' ? landedAt : state === 'working' || state === 'review' || state === 'needs' ? now : undefined
    const line =
      state === 'review' && open ? `Round ${open.rounds.length || 1}` : state === 'queued' ? undefined : fenced(c.sessionId) ? undefined : said.get(c.sessionId)
    return {
      id: c.environmentId + ':' + c.sessionId,
      title: titleOf(c.sessionId),
      model: modelWords(c),
      state,
      line,
      scores,
      took: begin !== undefined && end !== undefined && end > begin ? end - begin : undefined,
      landedAt: state === 'landed' ? landedAt || undefined : undefined
    }
  })

  const needs = (batch.needs ?? []).map((n) => ({ title: safe(n.title), detail: n.detail ? safe(n.detail) : undefined, at: n.at }))
  const count = (s: ThreadState) => threads.filter((t) => t.state === s).length
  const landedCount = Math.max(batch.landedCount ?? 0, count('landed'))
  const counts = {
    total: Math.max(children.length + planned.length, landedCount),
    landed: landedCount,
    working: count('working'),
    review: count('review'),
    needs: count('needs') + needs.length,
    stopped: count('stopped')
  }

  // Reviews: every review of the batch that passed, how many rounds it took, and what stays open.
  const passedReviews = reviews.filter((r) => r.state === 'passed')
  const rounds: number[] = []
  for (const r of passedReviews) {
    const n = Math.max(1, r.rounds.length)
    while (rounds.length < n) rounds.push(0)
    rounds[n - 1]!++
  }
  const passAt = new Map<string, number>()
  for (const r of passedReviews) for (const s of r.rounds.at(-1)?.seats ?? []) if (s.passAt !== null && !passAt.has(s.label)) passAt.set(s.label, s.passAt)
  const skippedBy = new Map<string, { label: string; times: number; until: number | null }>()
  for (const r of reviews)
    for (const round of r.rounds)
      for (const s of round.seats)
        if (s.state === 'skipped' && s.why === 'limited') {
          const was = skippedBy.get(s.label) ?? { label: s.label, times: 0, until: null }
          skippedBy.set(s.label, { label: s.label, times: was.times + 1, until: Math.max(was.until ?? 0, s.until ?? 0) || null })
        }
  const unproven: RunFacts['unproven'] = []
  const seenUnproven = new Set<string>()
  for (const r of reviews) {
    if (fenced(r.sessionId)) continue
    for (const s of r.rounds.at(-1)?.seats ?? [])
      for (const text of s.unchecked) {
        const words = safe(text)
        if (!words || seenUnproven.has(r.sessionId + words)) continue
        seenUnproven.add(r.sessionId + words)
        unproven.push({ thread: titleOf(r.sessionId), text: words })
      }
  }

  // Decisions, each marked when he was away: the away flips split the timeline into stretches.
  let away = false
  const decisions: RunFacts['decisions'] = []
  for (const e of oldest) {
    if (e.kind === 'away') away = !!e.on
    if (e.kind !== 'decision' || !e.text || !e.sessionId || fenced(e.sessionId, e)) continue
    decisions.push({ at: e.at, text: safe(e.text), thread: titleOf(e.sessionId, e.title), away })
  }

  const landed = threads
    .filter((t) => t.state === 'landed')
    .map((t) => ({ id: t.id, title: t.title, at: t.landedAt ?? 0, took: t.took }))
    .sort((a, b) => b.at - a.at)

  // The run plan: the start, the steps that have run, then what is not begun: the planned threads, the steps after them.
  const finish = batch.finishedAt ? null : src.finish(masterId)
  const plan: RunFacts['plan'] = [{ at: master.createdAt, title: 'Batch started' }]
  const waiting: RunFacts['plan'] = []
  if (planned.length)
    waiting.push({
      at: null,
      title: `${planned.length} more ${planned.length === 1 ? 'thread' : 'threads'} planned`,
      detail: safe(planned.slice(0, 4).map((p) => p.title).join(', ') + (planned.length > 4 ? ` and ${planned.length - 4} more` : ''))
    })
  for (const s of batch.steps) {
    const detail = s.detail ? safe(s.detail) : undefined
    if (s.status === 'pending') {
      waiting.push({ at: null, title: safe(s.name), detail })
      continue
    }
    const tone = s.status === 'passed' ? 'ok' : s.status === 'failed' ? 'bad' : s.status === 'running' ? 'info' : undefined
    const word = { running: 'running', passed: 'passed', failed: 'failed', skipped: 'skipped' }[s.status]
    plan.push({ at: s.endedAt ?? s.startedAt ?? s.at, title: `${safe(s.name)} ${word}`, detail, tone })
  }
  plan.push(...waiting)
  const failed = batch.steps.find((s) => s.status === 'failed')
  const stoppedAt = failed ? (failed.endedAt ?? batch.finishedAt ?? failed.startedAt ?? failed.at) : null

  return {
    format: RUN_FORMAT,
    masterId,
    title: safe(master.title) || 'Batch',
    writtenAt: now,
    startedAt: master.createdAt,
    finishedAt: batch.finishedAt,
    stoppedAt,
    finish,
    counts,
    plan,
    threads,
    needs,
    reviews: {
      passed: passedReviews.length,
      open: reviews.filter((r) => OPEN.has(r.state)).length,
      average: passedReviews.length ? Math.round((passedReviews.reduce((n, r) => n + Math.max(1, r.rounds.length), 0) / passedReviews.length) * 10) / 10 : null,
      rounds,
      passAt: [...passAt].map(([label, at]) => ({ label, at })),
      skipped: [...skippedBy.values()]
    },
    landed,
    decisions,
    unproven,
    subs: src.subs(masterId).map((s) => ({ masterId: s.masterId, title: safe(s.title) })),
    clipped: entries.length >= RUN_TIMELINE_MAX
  }
}

const STATE_WORD: Record<ThreadState, string> = {
  needs: 'Needs you',
  working: 'Working',
  review: 'In review',
  queued: 'Queued',
  landed: 'Landed',
  done: 'Done, not landed',
  stopped: 'Stopped',
  paused: 'Paused'
}
const ORDER: ThreadState[] = ['needs', 'stopped', 'paused', 'review', 'working', 'done', 'queued', 'landed']
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)

/** The record's parts in the kit's thread form, in the order of look E. */
export function runPartsInput(f: RunFacts, zone?: string): unknown[] {
  const at = (t: number) => clockWords(t, f.writtenAt, zone)
  const parts: unknown[] = []
  const { counts } = f
  const ended = f.finishedAt !== null || f.stoppedAt !== null
  // An ended record is read long after: its end names the day.
  const dated = (t: number) => `${new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: zone }).format(t)}, ${clockWords(t, t, zone)}`
  // An ended batch has nothing at work: what landed, what still needs him, and how long it took.
  const tiles: { value: string; label: string; tone?: 'warn' }[] = [{ value: `${counts.landed} of ${counts.total}`, label: 'Landed' }]
  if (!ended) tiles.push({ value: String(counts.working), label: 'At work' }, { value: String(counts.review), label: 'In review' })
  if (!ended || counts.needs) tiles.push({ value: String(counts.needs), label: 'Need you', ...(counts.needs ? { tone: 'warn' } : {}) })
  const end = f.stoppedAt ?? f.finishedAt
  if (end !== null && end > f.startedAt) tiles.push({ value: durationWords(end - f.startedAt), label: 'Took' })
  parts.push({ scores: tiles.length > 1 ? tiles : [...tiles, { value: '0', label: 'Need you' }] })
  const where =
    f.stoppedAt !== null ? `Stopped ${dated(f.stoppedAt)}` : f.finishedAt ? `Finished ${dated(f.finishedAt)}` : f.finish ? `Done ${etaWords(f.finish, f.writtenAt, zone)}` : 'No finish yet'
  parts.push({ text: `${where} · written by Docket at ${at(f.writtenAt)}` })

  parts.push({ heading: 'Run plan' })
  const next = f.plan.findIndex((p) => p.at === null)
  parts.push({ timeline: f.plan.slice(0, MAX_MOMENTS).map((p, i) => [p.at !== null ? at(p.at) : i === next ? 'Next' : 'Later', p.title, p.detail ?? null, p.tone ?? null]) })

  // Every thread shows once: a few in one table; past that, the open ones in one and the landed in another.
  const few = f.threads.length <= ALL_ROWS
  const rank = (s: ThreadState) => ORDER.indexOf(s)
  const sorted = [...f.threads].sort((a, b) => rank(a.state) - rank(b.state) || (b.landedAt ?? 0) - (a.landedAt ?? 0))
  const columns = ['Thread', { name: 'Model', wide: true }, { name: 'Scores', end: true }, { name: 'Took', end: true, wide: true }]
  const row = (t: RunFacts['threads'][number], landedOnly = false) => {
    const line = t.state === 'landed' && t.landedAt ? at(t.landedAt) : t.line
    const detail = landedOnly ? line : `**${STATE_WORD[t.state]}**${line ? ' ' + line : ''}`
    return [{ text: t.title, ...(detail ? { detail } : {}) }, t.model, t.scores.length ? t.scores.join(' ') : null, t.took ? durationWords(t.took) : null]
  }
  const table = (heading: string, rows: unknown[][]) => {
    if (!rows.length) return
    parts.push({ heading })
    parts.push({
      table: {
        columns,
        rows: rows.slice(0, MAX_ROWS),
        caption: rows.length > MAX_ROWS ? `The first ${MAX_ROWS} of ${rows.length}.` : undefined,
        filter: rows.length > ALL_ROWS || undefined
      }
    })
  }
  const needRows = f.needs.map((n) => [{ text: n.title, detail: `**Needs you**${n.detail ? ' ' + n.detail : ''}` }, null, null, null])
  table('Threads', [...needRows, ...(few ? sorted : sorted.filter((t) => t.state !== 'landed')).map((t) => row(t))])
  if (!few) table('Landed', sorted.filter((t) => t.state === 'landed').map((t) => row(t, true)))

  const r = f.reviews
  if (r.passed) {
    const marks = new Set(r.passAt.map((p) => p.at))
    const bar = !r.passAt.length ? '' : marks.size === 1 ? `, at ${r.passAt[0]!.at} on every seat` : `: ${r.passAt.map((p) => `${p.label} at ${p.at}`).join(', ')}`
    const skipped = r.skipped.map((s) => `${s.label}’s seat was skipped ${times(s.times)}: it was at its limit${s.until ? ` until ${at(s.until)}` : ''}.`).join(' ')
    const chart = r.passed >= CHART_FROM
    parts.push({ heading: 'Reviews' })
    parts.push({ text: `${plural(r.passed, 'thread')} passed${bar}.${!chart && skipped ? ' ' + skipped : ''}` })
    if (chart) {
      parts.push({ heading: 'Rounds a thread took to pass', level: 2 })
      parts.push({ chart: { kind: 'columns', x: r.rounds.map((_, i) => plural(i + 1, 'round')), series: { Threads: r.rounds }, caption: skipped || undefined } })
    }
  }

  if (f.decisions.length) {
    const kept = [...f.decisions].reverse().slice(0, MAX_MOMENTS)
    parts.push({ heading: 'Decisions', detail: kept.length < f.decisions.length ? `The last ${kept.length} of ${f.decisions.length}` : undefined })
    parts.push({ timeline: kept.map((d) => [at(d.at), d.text, d.away ? `${d.thread}, while you were away` : d.thread, null]) })
  }

  if (f.unproven.length) {
    parts.push({ heading: 'Not proven' })
    parts.push({ text: f.unproven.slice(0, 100).map((u) => `- **${u.thread}**: ${u.text}`).join('\n') })
  }

  if (f.clipped) parts.push({ text: `Docket read the newest ${RUN_TIMELINE_MAX.toLocaleString('en-US')} lines of this batch's timeline: older starts and decisions are not in this record.` })
  if (f.subs.length) parts.push({ text: `${f.subs.length === 1 ? 'Its sub-master keeps' : 'Its sub-masters keep'} a record of their own: ${f.subs.map((s) => `**${s.title}**`).join(', ')}.` })
  return parts
}

/** The plain words a search and a preview read. */
export function runPreview(f: RunFacts, zone?: string): string {
  const at = (t: number) => clockWords(t, f.writtenAt, zone)
  const lines = [
    f.title,
    `${f.counts.landed} of ${f.counts.total} landed, ${f.counts.working} at work, ${f.counts.review} in review, ${f.counts.needs} need you.`,
    ...f.threads.map((t) => `${t.title}: ${STATE_WORD[t.state]}${t.line ? ', ' + t.line : ''}`),
    ...f.decisions.map((d) => `${at(d.at)} ${d.thread}: ${d.text}`),
    ...f.unproven.map((u) => `Not proven, ${u.thread}: ${u.text}`)
  ]
  return lines.join('\n')
}

/** The record's files as text, and its plain words. */
export function runFiles(f: RunFacts, zone?: string) {
  const input = runPartsInput(f, zone)
  readParts(input, { fromFile: true })
  const words = runPreview(f, zone)
  const files = {
    'run.json': JSON.stringify(f),
    'page.json': JSON.stringify({ format: 1, kit: 1, title: f.title, parts: input }),
    'preview.md': words
  }
  return { files, words }
}

export function packRun(f: RunFacts, zone?: string) {
  const { files, words } = runFiles(f, zone)
  return { bytes: zipRun(files), words }
}

/** A record's page: its title and its parts, read again as any file's are. */
export function unpackRun(bytes: Uint8Array) {
  const entries = unzipSync(bytes, { filter: (e) => (e.name === 'page.json' || e.name === 'run.json') && e.originalSize <= 32 * 1024 * 1024 })
  if (!entries['page.json']) throw new Error('This file has no run record.')
  const page = JSON.parse(strFromU8(entries['page.json'])) as { title?: unknown; parts?: unknown }
  return { title: typeof page.title === 'string' ? page.title : 'Run record', parts: readParts(page.parts, { fromFile: true }) }
}
