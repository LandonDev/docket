/**
 * One press traced over CDP and summed between the page's own marks (`nav-press` to `nav-settled`, put by the probe's
 * listener): the renderer main thread's work by event name (nesting of one name counted once), the top functions,
 * style recalculations, layouts (forced ones with their caller), and every other thread's busiest events. Measuring
 * code for the nav pass alone; it changes nothing in the product.
 */
import type { NavRead } from '../lib/probe'

export const TRACE_CATEGORIES = [
  'devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame',
  'disabled-by-default-devtools.timeline.stack', 'blink.user_timing', 'viz', 'cc', 'loading', 'v8.execute'
].join(',')

export interface TraceEvent { name: string; cat: string; ph: string; ts: number; dur?: number; pid: number; tid: number; args?: Record<string, any> }

type TracePage = {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>
  tap(listener: (method: string, params: unknown) => void): void
}
type TraceSession = { events: TraceEvent[]; complete?: () => void }
const active = new WeakMap<TracePage, TraceSession | null>()

/** Collects a trace's events from the page's CDP stream: start, then `stop()` gives every event. */
export async function startTrace(page: TracePage, detailed = true): Promise<() => Promise<TraceEvent[]>> {
  if (!active.has(page)) {
    page.tap((method, params) => {
      const trace = active.get(page)
      if (!trace) return
      if (method === 'Tracing.dataCollected') {
        for (const event of (params as { value: TraceEvent[] }).value) trace.events.push(event)
      } else if (method === 'Tracing.tracingComplete') trace.complete?.()
    })
  } else if (active.get(page)) throw new Error('a nav trace is already running')
  const trace: TraceSession = { events: [] }
  active.set(page, trace)
  try {
    await page.send('Tracing.start', { categories: detailed ? TRACE_CATEGORIES : 'devtools.timeline,blink.user_timing', transferMode: 'ReportEvents' })
  } catch (error) {
    active.set(page, null)
    throw error
  }
  return async () => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const done = new Promise<boolean>((resolve) => {
      trace.complete = () => resolve(true)
      timer = setTimeout(() => resolve(false), 10_000)
    })
    try {
      await page.send('Tracing.end')
      return await done ? trace.events : []
    } finally {
      clearTimeout(timer)
      active.set(page, null)
    }
  }
}

const round = (us: number): number => Math.round(us / 100) / 10

/** Sums a trace between the press and settled marks. Pure. */
export function summarize(events: TraceEvent[]): Record<string, unknown> {
  const mark = (name: string) => events.find((e) => e.name === name && e.cat.includes('blink.user_timing'))
  const press = mark('nav-press')
  const end = mark('nav-settled') ?? mark('nav-done')
  if (!press) return { error: 'no nav-press mark in the trace', events: events.length }
  const t0 = press.ts
  const t1 = end ? end.ts : Math.max(...events.map((e) => e.ts))
  const names = new Map<string, string>()
  for (const e of events) if (e.ph === 'M' && e.name === 'thread_name') names.set(`${e.pid}:${e.tid}`, String(e.args?.name))
  const pid = press.pid
  const mainTid = [...names].find(([key, name]) => key.startsWith(pid + ':') && name === 'CrRendererMain')?.[0].split(':')[1]
  const inside = events.filter((e) => e.ph === 'X' && e.ts >= t0 && e.ts <= t1 && typeof e.dur === 'number')
  const main = inside.filter((e) => e.pid === pid && String(e.tid) === mainTid).sort((a, b) => a.ts - b.ts)

  /** Total per name, an event nested in one of its own name counted once. */
  const totals = (list: TraceEvent[]) => {
    const out = new Map<string, { ms: number; n: number; max: number }>()
    const ends = new Map<string, number>()
    for (const e of list) {
      const t = out.get(e.name) ?? { ms: 0, n: 0, max: 0 }
      t.n++
      if (e.ts >= (ends.get(e.name) ?? -1)) {
        t.ms += e.dur!
        ends.set(e.name, e.ts + e.dur!)
      }
      t.max = Math.max(t.max, e.dur!)
      out.set(e.name, t)
    }
    return [...out].map(([name, t]) => ({ name, ms: round(t.ms), n: t.n, maxMs: round(t.max) })).sort((a, b) => b.ms - a.ms)
  }
  const mainTotals = totals(main)
  const pick = (name: string) => mainTotals.find((t) => t.name === name) ?? { name, ms: 0, n: 0, maxMs: 0 }

  // The top functions: top-level FunctionCall events by name and place.
  const fns = new Map<string, number>()
  let fnEnd = -1
  for (const e of main) {
    if (e.name !== 'FunctionCall' || e.ts < fnEnd) continue
    fnEnd = e.ts + e.dur!
    const d = e.args?.data ?? {}
    const key = `${d.functionName || '(anonymous)'} ${String(d.url ?? '').split('/').pop()}:${d.lineNumber ?? '?'}`
    fns.set(key, (fns.get(key) ?? 0) + e.dur!)
  }
  const style = main.filter((e) => e.name === 'UpdateLayoutTree' || e.name === 'RecalcStyle')
  const biggestStyle = style.sort((a, b) => b.dur! - a.dur!)[0]
  const layouts = main.filter((e) => e.name === 'Layout')
  const forced = layouts.filter((e) => e.args?.beginData?.stackTrace?.length).map((e) => ({
    atMs: round(e.ts - t0), ms: round(e.dur!),
    caller: (e.args!.beginData.stackTrace as { functionName: string; url: string; lineNumber: number }[]).slice(0, 3).map((f) => `${f.functionName || '(anonymous)'} ${String(f.url).split('/').pop()}:${f.lineNumber}`)
  }))
  const forcedStyle = style.filter((e) => e.args?.beginData?.stackTrace?.length).map((e) => ({
    atMs: round(e.ts - t0), ms: round(e.dur!), elements: e.args?.elementCount ?? e.args?.data?.elementCount ?? null,
    caller: (e.args!.beginData.stackTrace as { functionName: string; url: string; lineNumber: number }[]).slice(0, 3).map((f) => `${f.functionName || '(anonymous)'} ${String(f.url).split('/').pop()}:${f.lineNumber}`)
  }))
  // Every thread's busiest events, for the compositor, raster and viz.
  const byThread = new Map<string, TraceEvent[]>()
  for (const e of inside) {
    if (e.pid === pid && String(e.tid) === mainTid) continue
    const key = `${names.get(`${e.pid}:${e.tid}`) ?? 'thread ' + e.tid} (pid ${e.pid})`
    const list = byThread.get(key) ?? []
    list.push(e)
    byThread.set(key, list)
  }
  const others = [...byThread].map(([thread, list]) => ({ thread, top: totals(list.sort((a, b) => a.ts - b.ts)).slice(0, 8) }))
    .sort((a, b) => (b.top[0]?.ms ?? 0) - (a.top[0]?.ms ?? 0)).slice(0, 10)
  const vt = events.filter((e) => /ViewTransition|view_transition|viewtransition/i.test(e.name) && e.ts >= t0 && e.ts <= t1)
    .map((e) => ({ name: e.name, ph: e.ph, atMs: round(e.ts - t0), ms: e.dur ? round(e.dur) : null }))
  const frames = (name: string) => events.filter((e) => e.name === name && e.ts >= t0 && e.ts <= t1).length
  const pipeline = new Map<string, number>()
  for (const e of events) {
    if (e.name !== 'PipelineReporter' || e.ts < t0 || e.ts > t1 || (e.ph !== 'b' && e.ph !== 'X')) continue
    const state = String(e.args?.chrome_frame_reporter?.state ?? e.args?.data?.state ?? 'unknown')
    pipeline.set(state, (pipeline.get(state) ?? 0) + 1)
  }
  // Every large style recalculation (300 elements or more), in order: what the press pays per document size.
  const bigStyle = main.filter((e) => (e.name === 'UpdateLayoutTree' || e.name === 'RecalcStyle') && Number(e.args?.elementCount ?? e.args?.data?.elementCount ?? 0) >= 300)
    .sort((a, b) => a.ts - b.ts).map((e) => ({
      atMs: round(e.ts - t0), ms: round(e.dur!), elements: Number(e.args?.elementCount ?? e.args?.data?.elementCount),
      caller: ((e.args?.beginData?.stackTrace ?? []) as { functionName: string; url: string; lineNumber: number }[]).slice(0, 2).map((f) => `${f.functionName || '(anonymous)'} ${String(f.url).split('/').pop()}:${f.lineNumber}`)
    }))
  // The main thread between the dissolve's ready and finished: busy or idle, and with what.
  const at = (name: string) => events.find((e) => e.name === name && e.cat.includes('blink.user_timing') && e.ts >= t0)?.ts
  const ready = at('nav-vt-ready'), finished = at('nav-vt-finished'), cb = at('nav-vt-cb'), cbEnd = at('nav-vt-cb-end')
  const between = ready && finished ? (() => {
    const inWindow = main.filter((e) => e.ts >= ready && e.ts < finished)
    const busy = totals(inWindow)
    const runTask = busy.find((t) => t.name === 'RunTask')?.ms ?? 0
    return { ms: round(finished - ready), runTaskMs: runTask, idleMs: Math.round((round(finished - ready) - runTask) * 10) / 10, top: busy.slice(0, 12),
      tasks: inWindow.filter((e) => e.name === 'RunTask' && e.dur! >= 2000).map((e) => ({ atMs: round(e.ts - t0), ms: round(e.dur!), inside: totals(main.filter((x) => x !== e && x.ts >= e.ts && x.ts + (x.dur ?? 0) <= e.ts + e.dur!)).slice(0, 4).map((t) => `${t.name} ${t.ms}`) })) }
  })() : null
  const callback = cb && cbEnd ? { ms: round(cbEnd - cb), inside: totals(main.filter((e) => e.ts >= cb && e.ts + (e.dur ?? 0) <= cbEnd)).slice(0, 10) } : null
  const marks = events.filter((e) => e.cat.includes('blink.user_timing') && e.name.startsWith('nav-')).map((e) => ({ name: e.name, atMs: round(e.ts - t0) }))
  return {
    windowMs: round(t1 - t0),
    marks,
    main: {
      runTask: pick('RunTask'), functionCall: pick('FunctionCall'), evaluateScript: pick('EvaluateScript'), compile: pick('v8.compile'),
      compileModule: pick('v8.compileModule'), parseHTML: pick('ParseHTML'),
      style: { ...pick('UpdateLayoutTree'), recalcStyle: pick('RecalcStyle'), largest: biggestStyle ? { ms: round(biggestStyle.dur!), atMs: round(biggestStyle.ts - t0), elements: biggestStyle.args?.elementCount ?? biggestStyle.args?.data?.elementCount ?? null } : null },
      layout: pick('Layout'), forcedLayouts: forced, forcedStyle,
      prePaint: pick('PrePaint'), paint: pick('Paint'), commit: pick('Commit'), layerize: pick('Layerize'), updateLayer: pick('UpdateLayer'),
      gc: mainTotals.filter((t) => /GC/i.test(t.name)),
      top: mainTotals.slice(0, 25)
    },
    topFunctions: [...fns].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([fn, us]) => ({ fn, ms: round(us) })),
    frames: { beginFrame: frames('BeginFrame'), drawFrame: frames('DrawFrame'), dropped: frames('DroppedFrame'), activate: frames('ActivateLayerTree'), pipeline: Object.fromEntries(pipeline) },
    viewTransition: vt, bigStyle, between, callback,
    otherThreads: others,
    events: events.length
  }
}

const SCRIPT = new Set(['FunctionCall', 'EvaluateScript', 'v8.compile', 'v8.compileModule', 'v8.evaluateModule', 'V8.Execute', 'v8.run', 'RunMicrotasks', 'TimerFire', 'FireAnimationFrame', 'EventDispatch', 'FireIdleCallback', 'XHRReadyStateChange', 'v8.callFunction', 'MajorGC', 'MinorGC', 'V8.GCScavenger', 'V8.GCCompactor', 'BlinkGC.AtomicPhase', 'ParseHTML', 'v8.parseOnBackground', 'CppGC.IncrementalSweep', 'V8.GC_MC_INCREMENTAL'])
const STYLE = new Set(['UpdateLayoutTree', 'RecalculateStyles', 'ParseAuthorStyleSheet', 'ScheduleStyleRecalculation', 'InvalidateLayout'])
const LAYOUT = new Set(['Layout', 'UpdateLayerTree', 'HitTest'])
const PAINT = new Set(['Paint', 'PrePaint', 'Layerize', 'UpdateLayer', 'CompositeLayers', 'Commit', 'PaintImage', 'Decode Image', 'Rasterize Paint', 'PaintSetup', 'ImageDecodeTask', 'Draw LazyPixelRef'])
const kindOfEvent = (name: string): 'script' | 'style' | 'layout' | 'paint' | 'other' =>
  SCRIPT.has(name) || name.startsWith('V8.') || name.startsWith('v8.') ? 'script' : STYLE.has(name) ? 'style' : LAYOUT.has(name) ? 'layout' : PAINT.has(name) ? 'paint' : 'other'

export interface TraceSplit {
  /** ms of the window measured: press to `until` (settled, else usable) */
  window: number
  until: 'settled' | 'usable' | 'end'
  script: number
  style: number
  layout: number
  paint: number
  /** main-thread task time with no timeline event under it */
  otherTask: number
  /** main thread idle in the window, and how much of it overlapped an ask to box in flight / a chunk loading / neither */
  idle: number
  idleOnAsk: number
  idleOnChunk: number
  idleOther: number
  /** the press to usable alone */
  toUsable?: { script: number; style: number; layout: number; paint: number; idle: number; idleOnAsk: number; idleOnChunk: number }
  forcedLayouts: { ms: number; caller: string }[]
  topScripts: { what: string; ms: number }[]
  /** every resource the page asked for from the press to the window's end, from the trace's own resource events: name, ms after the press, bytes */
  fetched: { name: string; at: number; end: number | null; bytes: number | null }[]
}

/**
 * The main thread's time from the press to settled, by kind, from a devtools.timeline trace. Self time per event
 * (nested events subtracted), within the main renderer thread's tasks; idle is the window less those tasks, laid
 * against the in-flight intervals the page's own stamps name (ms after the press). Pure.
 */
export function splitTrace(events: TraceEvent[], read: Pick<NavRead, 'asks' | 'scripts' | 'usable' | 'settled'>): TraceSplit | null {
  const press = events.find((e) => e.name === 'nav-press' && (e.ph === 'R' || e.ph === 'I' || e.ph === 'n' || e.ph === 'b' || e.ph === 'X' || e.ph === 'i'))
  if (!press) return null
  const main = events.find((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain' && e.pid === press.pid) ?? events.find((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain')
  if (!main) return null
  const t0 = press.ts
  const mark = (name: string) => events.find((e) => e.name === name && e.ts >= t0)?.ts
  const settledTs = mark('nav-settled')
  const usableTs = mark('nav-usable')
  const until = settledTs ? 'settled' : usableTs ? 'usable' : 'end'
  const onMain = events.filter((e) => e.pid === main.pid && e.tid === main.tid && (e.ph === 'X' || e.ph === 'B' || e.ph === 'E'))
  const last = onMain.reduce((end, e) => Math.max(end, e.ts + (e.dur ?? 0)), t0)
  // settled is stamped 500 ms after the last change: the window ends at the last change, read back from the stamp.
  const t1 = settledTs ? t0 + ((read.settled ?? 0) * 1000) : usableTs ?? last
  // Pair B/E into complete events.
  const complete: { name: string; ts: number; end: number; args?: Record<string, any> }[] = []
  const open: TraceEvent[] = []
  for (const e of [...onMain].sort((a, b) => a.ts - b.ts)) {
    if (e.ph === 'X') complete.push({ name: e.name, ts: e.ts, end: e.ts + (e.dur ?? 0), args: e.args })
    else if (e.ph === 'B') open.push(e)
    else {
      const b = open.pop()
      if (b) complete.push({ name: b.name, ts: b.ts, end: e.ts, args: { ...b.args, ...e.args } })
    }
  }
  complete.sort((a, b) => a.ts - b.ts || b.end - a.end)
  const tasks = complete.filter((e) => e.name === 'RunTask' || e.name === 'ThreadControllerImpl::RunTask')
  const clip = (a: number, b: number, lo: number, hi: number) => Math.max(0, Math.min(b, hi) - Math.max(a, lo))
  // Self time by kind, clipped to [lo, hi].
  const selfSplit = (lo: number, hi: number) => {
    const out = { script: 0, style: 0, layout: 0, paint: 0, other: 0 }
    const byName = new Map<string, number>()
    const inside = complete.filter((e) => e.end > lo && e.ts < hi && e.name !== 'RunTask' && e.name !== 'ThreadControllerImpl::RunTask')
    // Self time: each event's span less its children's spans, by a sweep over a stack of open events.
    const nodes = inside.map((e) => ({ e, self: clip(e.ts, e.end, lo, hi) }))
    const stack: number[] = []
    nodes.forEach((node, i) => {
      while (stack.length && nodes[stack[stack.length - 1]!]!.e.end <= node.e.ts) stack.pop()
      if (stack.length) nodes[stack[stack.length - 1]!]!.self -= clip(node.e.ts, node.e.end, lo, hi)
      stack.push(i)
    })
    for (const { e, self } of nodes) {
      const k = kindOfEvent(e.name)
      out[k] += Math.max(0, self)
      if (k === 'script') {
        const data = e.args?.data ?? e.args?.beginData ?? {}
        const what = `${e.name} ${data.functionName || ''} ${(data.url || '').replace(/^.*\//, '')}${data.lineNumber ? ':' + data.lineNumber : ''}`.trim()
        byName.set(what, (byName.get(what) ?? 0) + Math.max(0, self))
      }
    }
    const busy = tasks.reduce((ms, t) => ms + clip(t.ts, t.end, lo, hi), 0)
    const named = out.script + out.style + out.layout + out.paint + out.other
    return { out, busy, otherTask: Math.max(0, busy - named) + out.other, byName }
  }
  // Idle intervals: the window less the main thread's tasks.
  const idleIntervals = (lo: number, hi: number) => {
    const gaps: [number, number][] = []
    let at = lo
    for (const t of tasks) {
      if (t.end <= at || t.ts >= hi) continue
      if (t.ts > at) gaps.push([at, Math.min(t.ts, hi)])
      at = Math.max(at, t.end)
    }
    if (at < hi) gaps.push([at, hi])
    return gaps
  }
  const flights = (list: { from: number; to: number | null }[], hi: number): [number, number][] =>
    list.map((f) => [t0 + f.from * 1000, f.to === null ? hi : t0 + f.to * 1000])
  const overlap = (gaps: [number, number][], spans: [number, number][]) => gaps.reduce((ms, [a, b]) => {
    // union of spans within [a, b]
    const parts = spans.map(([x, y]) => [Math.max(a, x), Math.min(b, y)] as [number, number]).filter(([x, y]) => y > x).sort((p, q) => p[0] - q[0])
    let covered = 0, end = a
    for (const [x, y] of parts) { if (y <= end) continue; covered += y - Math.max(x, end); end = y }
    return ms + covered
  }, 0)
  const ask = (hi: number) => flights(read.asks.map((a) => ({ from: a.at, to: a.back })), hi)
  const chunk = (hi: number) => flights(read.scripts.map((s) => ({ from: s.at, to: s.end })), hi)
  const part = (lo: number, hi: number) => {
    const s = selfSplit(lo, hi)
    const gaps = idleIntervals(lo, hi)
    const idle = gaps.reduce((ms, [a, b]) => ms + (b - a), 0)
    const onChunk = overlap(gaps, chunk(hi))
    const onAsk = overlap(gaps, ask(hi))
    return { s, idle, onAsk, onChunk }
  }
  const ms = (us: number) => Math.round(us / 100) / 10
  const whole = part(t0, t1)
  const forcedLayouts = complete.filter((e) => e.name === 'Layout' && e.ts >= t0 && e.ts < t1 && e.args?.beginData?.stackTrace?.length)
    .map((e) => { const f = e.args!.beginData.stackTrace[0]; return { ms: ms(e.end - e.ts), caller: `${f.functionName || '(anon)'} ${String(f.url || '').replace(/^.*\//, '')}:${f.lineNumber}` } })
    .sort((a, b) => b.ms - a.ms).slice(0, 5)
  const topScripts = [...whole.s.byName].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([what, us]) => ({ what, ms: ms(us) }))
  const sent = events.filter((e) => e.name === 'ResourceSendRequest' && e.ts >= t0 && e.ts <= t1 + 500_000)
  const fetched = sent.map((e) => {
    const id = e.args?.data?.requestId
    const finish = events.find((f) => f.name === 'ResourceFinish' && f.args?.data?.requestId === id)
    return { name: String(e.args?.data?.url ?? '').replace(/^.*\//, ''), at: ms(e.ts - t0), end: finish ? ms(finish.ts - t0) : null, bytes: finish?.args?.data?.decodedBodyLength ?? finish?.args?.data?.encodedDataLength ?? null }
  })
  const split: TraceSplit = {
    window: ms(t1 - t0), until,
    script: ms(whole.s.out.script), style: ms(whole.s.out.style), layout: ms(whole.s.out.layout), paint: ms(whole.s.out.paint), otherTask: ms(whole.s.otherTask),
    idle: ms(whole.idle), idleOnAsk: ms(whole.onAsk), idleOnChunk: ms(whole.onChunk), idleOther: ms(Math.max(0, whole.idle - Math.max(whole.onAsk, whole.onChunk))),
    forcedLayouts, topScripts, fetched
  }
  if (usableTs && until === 'settled') {
    const u = part(t0, usableTs)
    split.toUsable = { script: ms(u.s.out.script), style: ms(u.s.out.style), layout: ms(u.s.out.layout), paint: ms(u.s.out.paint), idle: ms(u.idle), idleOnAsk: ms(u.onAsk), idleOnChunk: ms(u.onChunk) }
  }
  return split
}

/** The baseline counts style passes affecting at least 300 elements on the window's main thread. */
export function wholeWindowRecalcs(events: TraceEvent[], read: Pick<NavRead, 'settled'>): number | null {
  const press = events.find((event) => event.name === 'nav-press' && event.cat.includes('blink.user_timing'))
  if (!press || read.settled === null) return null
  const end = press.ts + (read.settled + 0.1) * 1000
  const passes = events
    .filter((event) => event.pid === press.pid && event.tid === press.tid && event.ts >= press.ts && event.ts <= end &&
      (event.name === 'UpdateLayoutTree' || event.name === 'RecalcStyle') &&
      Number(event.args?.elementCount ?? event.args?.data?.elementCount ?? 0) >= 300)
    .sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0))
  let until = -Infinity
  return passes.filter((event) => {
    if (event.ts <= until) return false
    until = event.ts + (event.dur ?? 0)
    return true
  }).length
}
