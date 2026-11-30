/**
 * Navigation rows, part one: a code workspace to a Work workspace and back, with a theme per kind, as he has them
 * (Code dark, Work light). Each press is timed by the nav pass's own probe (lib/probe.ts: first sign, the theme's flip
 * and its dissolve, the first frame of the new place, usable, settled, long tasks, asks, chunks, nodes) and one press
 * a case has a detailed trace (navTrace.ts). Three rows are the A/B: `nav-place-two` (two themes, the dissolve on), `nav-place-one`
 * (Work set dark: no class flip), `nav-place-instant` (two themes, `startViewTransition` taken away in the page so the
 * class flips at once). `NAV_ONLY=mail` keeps the Work job on Mail alone; `NAV_CASES=A-first,A-seen` picks cases; `NAV_CASES_TWO`,
 * `NAV_TARGETS_TWO=thread` (and `_ONE`, `_INSTANT`) pick them for one variant, to finish a run the guard stopped.
 * Every row also writes its whole record to `.temp-code/plans/nav/runs/<label>/<row>.json` in the main checkout.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mainCheckout } from '../../journeys/lib/record'
import type { PerfCtx, Row, Workspace } from '../lib/row'
import { armNav, current, navigationSample, navigationSampleFailure, NAV_PROBE, RAIL, region, visible, type Counts, type NavRead, type Sample } from '../lib/probe'
import { paneReady, pressThread } from './code'
import { startTrace, summarize, wholeWindowRecalcs } from './navTrace'
import { NAV_HEAVY_ROW } from './navHeavy'

export { current, RAIL, region, visible } from '../lib/probe'

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export type Variant = 'two' | 'one' | 'instant'
export type Target = 'mail' | 'thread'
export type Case = 'A-first' | 'A-seen' | 'A-away' | 'B-first' | 'B-seen'

export interface Setup { code: Workspace; codeThread: { id: string; title: string }; workThread: { id: string; title: string } }
const setups = new WeakMap<object, Setup>()

const BONES = `'[aria-busy="true"], [data-slot="skeleton"], [data-canvas-skeleton], [data-files-skeleton], [data-tasks-bones], [data-agenda-bones], [data-today-bone]'`
export const mailDrawn = `(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(region('Mail'))})].find((e) => e.getClientRects().length && !e.closest('[inert], [aria-hidden="true"]'));
  return !!el && !el.matches(${BONES}) && !el.querySelector(${BONES}) && (el.innerText ?? '').trim().length > 0;
})()`

/** A place's two predicates: its first frame (bones count) and usable. */
export function goal(setup: Setup, ctx: PerfCtx, to: 'code' | Target): { name: string; frame: string; usable: string } {
  if (to === 'code') {
    const pane = `[data-session-drop=${JSON.stringify(setup.codeThread.id)}]`
    return { name: setup.code.name, frame: `${current(setup.code.name)} && ${visible(pane)}`, usable: `${current(setup.code.name)} && ${paneReady(setup.codeThread.id)}` }
  }
  const name = ctx.workspace.name
  if (to === 'mail') return { name, frame: `${current(name)} && ${visible(region('Mail'))}`, usable: `${current(name)} && ${mailDrawn}` }
  const pane = `[data-session-drop=${JSON.stringify(setup.workThread.id)}]`
  return { name, frame: `${current(name)} && ${visible(pane)}`, usable: `${current(name)} && ${paneReady(setup.workThread.id)}` }
}

export function ports(ctx: PerfCtx): { box: number[]; lifeos: number[] } {
  const port = (url: string | undefined): number[] => (url ? [Number(new URL(url).port)] : [])
  const sandbox = ctx.pair.sandbox
  return {
    box: [ctx.pair.windowLink?.port, ctx.pair.box.remote].filter((p): p is number => typeof p === 'number'),
    lifeos: [...port(sandbox?.url), ...port(sandbox?.backendUrl), ...port(sandbox?.siteUrl)]
  }
}

export async function until(ctx: PerfCtx, label: string, test: string, ms = 30_000): Promise<void> {
  await ctx.page.until(label, ms, () => ctx.page.eval(test))
}

export async function linkOpen(ctx: PerfCtx): Promise<void> {
  const host = JSON.stringify(ctx.pair.box.host)
  await until(ctx, 'the window link to box', `window.__docket?.registry.has(${host}) && window.__docket.registry.statusOf(${host}).transport === 'open'`, 60_000)
}

/** Goes to a place as set-up (not timed) and waits for it drawn. */
export async function go(ctx: PerfCtx, setup: Setup, to: 'code' | Target): Promise<void> {
  const g = goal(setup, ctx, to)
  if (!await ctx.page.eval(current(g.name))) await ctx.page.clickOn(RAIL, g.name)
  await until(ctx, g.name + ' drawn', g.usable)
}

/** The code workspace with a short thread that has rows, and a Work thread of the job: made once a pair. */
export async function setUp(ctx: PerfCtx): Promise<Setup> {
  const had = setups.get(ctx.pair)
  if (had) return had
  const code = await ctx.pair.codeProject('Nav code', 200)
  const made = await ctx.pair.rpc<{ id: string }>(ctx.pair.box, 'session.create', { workspaceId: code.id, title: 'Nav short', provider: 'claude', permission: 'auto', threadType: 'chat' })
  await ctx.pair.rpc(ctx.pair.box, 'session.send', { sessionId: made.id, text: 'Say hello.' }, 60_000)
  const codeThread = { id: made.id, title: 'Nav short' }
  const work = await ctx.pair.rpc<{ id: string }>(ctx.pair.box, 'session.create', {
    workspaceId: ctx.workspace.id, title: 'Practice cones', provider: 'claude', permission: 'auto', threadType: 'chat', scope: 'work'
  })
  await ctx.pair.rpc(ctx.pair.box, 'session.send', { sessionId: work.id, text: 'What time is practice?' }, 60_000)
  const setup = { code, codeThread, workThread: { id: work.id, title: 'Practice cones' } }
  // The code place shown with its thread, so a return to it lands on that thread.
  await ctx.page.until('the code workspace in the rail', 30_000, () => ctx.page.centre(RAIL, code.name))
  await ctx.page.clickOn(RAIL, code.name)
  await until(ctx, 'the code workspace', current(code.name))
  const tab = `[...document.querySelectorAll(${JSON.stringify(`[data-menu-id=${JSON.stringify(made.id)}] [role="tab"]`)})].some((t) => t.getClientRects().length)`
  await ctx.page.until('the code thread', 30_000, async () => (await ctx.page.eval(paneReady(made.id))) || (await ctx.page.eval(tab)))
  if (!await ctx.page.eval(paneReady(made.id))) await pressThread(ctx, codeThread)()
  await until(ctx, 'the code thread drawn', paneReady(made.id))
  setups.set(ctx.pair, setup)
  return setup
}

/** The Work job left on Mail, or on its thread (no view): what work-return restores. */
export async function leaveJobOn(ctx: PerfCtx, setup: Setup, target: Target): Promise<void> {
  await ctx.pair.showWork(ctx.workspace, target === 'mail' ? 'Mail' : 'Files')
  if (target === 'mail') {
    await until(ctx, 'Mail drawn', mailDrawn)
    return
  }
  const row = `[data-work-thread=${JSON.stringify(setup.workThread.id)}] [data-row-open]`
  await ctx.page.until('the Work thread in the column', 30_000, () => ctx.page.centre(row))
  await ctx.page.clickOn(row)
  await until(ctx, 'the Work thread drawn', paneReady(setup.workThread.id))
}

export async function reload(ctx: PerfCtx): Promise<void> {
  await ctx.page.reload()
  await linkOpen(ctx)
}

interface PressResult { nav: NavRead | null; counts?: Counts; after?: Counts; recalcs: number | null; trace?: unknown; error?: string }
interface NavRecord extends PressResult {
  case: Case; target: Target; variant: Variant; i: number; traced: boolean; warm?: 'no warm'; idleWarmRequested?: boolean
}

/** Applies the warm-mode flag before a fresh document starts. The product does not yet provide a warm. */
export async function reloadForFirstPress(ctx: PerfCtx, idleWarm: boolean): Promise<void> {
  const { identifier } = await ctx.page.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__navIdleWarmRequested = ${idleWarm}`
  }) as { identifier: string }
  try {
    await reload(ctx)
  } finally {
    await ctx.page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
  }
}

export async function pressNav(
  ctx: PerfCtx, g: { frame: string; usable: string }, click: () => Promise<void>,
  { traced, variant, lightTarget, chunkBytes }: { traced: boolean; variant: Variant; lightTarget?: boolean; chunkBytes?: Map<string, number> }
): Promise<PressResult> {
  await ctx.page.eval(`window.__navNoVT = ${variant === 'instant'}`)
  await ctx.page.eval(NAV_PROBE)
  const stop = await startTrace(ctx.page, traced)
  let error: string | undefined
  let nav: NavRead | null = null
  let counts: Counts | undefined
  let events: Awaited<ReturnType<typeof stop>>
  try {
    await ctx.page.eval(armNav(ports(ctx), g.frame, g.usable, { watch: 'main, nav', cap: 12_000, afterMs: 1000, lightTarget }))
    ctx.counter.take()
    chunkBytes?.clear()
    await click()
    await ctx.page.until('usable or cut short', 15_000, () => ctx.page.eval('window.__nav.usable > 0 || window.__nav.done'))
    counts = ctx.counter.take()
    await ctx.page.until('the press settled', 15_000, () => ctx.page.eval('window.__nav.done'))
    nav = await ctx.page.eval<NavRead>('window.__nav.read()')
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause)
  } finally {
    await ctx.page.eval('window.__nav.stop()').catch(() => undefined)
    events = await stop()
  }
  const recalcs = nav ? wholeWindowRecalcs(events, nav) : null
  for (const entry of nav?.scripts ?? []) entry.cdpBytes = chunkBytes?.get(entry.url) ?? null
  return { nav, counts, after: ctx.counter.take(), recalcs, ...(traced ? { trace: summarize(events) } : {}), ...(error ? { error } : {}) }
}

export async function press(ctx: PerfCtx, setup: Setup, variant: Variant, to: 'code' | Target, traced: boolean, chunkBytes?: Map<string, number>): Promise<PressResult> {
  const g = goal(setup, ctx, to)
  const scheme = to === 'code' ? ctx.themes?.code : ctx.themes?.work
  return pressNav(ctx, g, () => ctx.page.clickOn(RAIL, g.name), { traced, variant, lightTarget: scheme === undefined ? undefined : scheme === 'light', chunkBytes })
}

const CASES: Case[] = ['A-first', 'A-seen', 'A-away', 'B-first', 'B-seen']

function casesFor(variant: Variant): Case[] {
  const only = (process.env['NAV_CASES_' + variant.toUpperCase()] ?? process.env.NAV_CASES)?.split(',') as Case[] | undefined
  const base = variant === 'two' ? CASES : CASES.filter((c) => c !== 'A-away')
  return only ? base.filter((c) => only.includes(c)) : base
}

function targetsFor(variant: Variant): Target[] {
  const named = process.env['NAV_TARGETS_' + variant.toUpperCase()]?.split(',') as Target[] | undefined
  if (named) return named
  return process.env.NAV_ONLY === 'mail' || variant !== 'two' ? ['mail'] : ['mail', 'thread']
}

export function outDir(ctx: PerfCtx): string {
  const at = process.argv.indexOf('--label')
  const label = at > 0 ? process.argv[at + 1]! : 'nav'
  const dir = join(mainCheckout(ctx.repo), '.temp-code/plans/nav/runs', label)
  mkdirSync(dir, { recursive: true })
  return dir
}

export function toSample(result: PressResult, label: string, traced: boolean): Sample[] {
  const sample = { ...navigationSample(result.nav, result.recalcs, result.counts, result.after, result.error), case: label }
  return !traced || navigationSampleFailure(sample) ? [sample] : []
}

const row = (variant: Variant): Row => ({
  id: 'nav-place-' + variant,
  title: {
    two: 'Code workspace ↔ Work workspace, Code dark and Work light, the dissolve on',
    one: 'Code workspace ↔ Work workspace, one theme for both (Work dark): no class flip',
    instant: 'Code workspace ↔ Work workspace, two themes, the class flipped with no view transition'
  }[variant],
  needs: { sandbox: true, fake: true },
  navigation: true,
  ...(variant === 'one' ? { sameTheme: true } : {}),
  run: async (ctx) => {
    const setup = await setUp(ctx)
    const dir = outDir(ctx)
    const chunkBytes = new Map<string, number>()
    const urls = new Map<string, string>()
    ctx.page.tap((method, params) => {
      const p = params as { requestId: string; request?: { url: string }; encodedDataLength?: number }
      if (method === 'Network.requestWillBeSent' && p.request) urls.set(p.requestId, p.request.url)
      else if (method === 'Network.loadingFinished') {
        const url = urls.get(p.requestId)
        if (url) chunkBytes.set(url, p.encodedDataLength ?? 0)
      }
    })
    const records: NavRecord[] = []
    const samples: Sample[] = []
    const save = (): void => {
      const baselineRecords = records.map((record) => {
        if (!record.nav) return record
        const nav = record.nav
        const asks = [
          ...nav.asks.map((ask) => ({ ...ask, k: 'box', m: ask.method, answered: ask.back })),
          ...nav.lifeos.map((ask) => ({ ...ask, k: 'lifeos', m: ask.type, answered: null }))
        ].sort((a, b) => a.at - b.at)
        return { ...record, nav: { ...nav, asks } }
      })
      writeFileSync(join(dir, `nav-place-${variant}.json`), JSON.stringify({ variant, setup, records: baselineRecords }, null, 2) + '\n')
    }
    for (const target of targetsFor(variant)) {
      await go(ctx, setup, 'code')
      await leaveJobOn(ctx, setup, target)
      for (const c of casesFor(variant)) {
        const toWork = c.startsWith('A')
        const first = c === 'A-first' || c === 'B-first'
        for (const idleWarm of first ? [false, true] : [false]) {
          const presses = first ? 3 : 5
          for (let i = 0; i <= presses; i++) {
            const traced = i === presses
            let error: string | undefined
            try {
              // What comes before the press: the place he is on, how long he has been there, a fresh document or not.
              if (first) {
                await go(ctx, setup, toWork ? 'code' : target)
                await reloadForFirstPress(ctx, idleWarm)
                await until(ctx, 'the place drawn after the reload', goal(setup, ctx, toWork ? 'code' : target).usable, 60_000)
                if (idleWarm) await sleep(3000)
              } else {
                await go(ctx, setup, toWork ? target : 'code')
                await go(ctx, setup, toWork ? 'code' : target)
                await sleep(c === 'A-away' ? 10_000 : 2000)
              }
            } catch (cause) {
              error = 'set-up: ' + (cause instanceof Error ? cause.message : String(cause))
            }
            const r = error ? { nav: null, recalcs: null, error } : await press(ctx, setup, variant, toWork ? target : 'code', traced, chunkBytes)
            const warm = first ? { warm: 'no warm' as const } : {}
            const label = [target, c, first ? (idleWarm ? 'idle warm requested' : 'idle warm off') : '', traced ? 'trace' : ''].filter(Boolean).join(' ')
            records.push({ case: c, target, variant, i, traced, ...r, ...warm, ...(first ? { idleWarmRequested: idleWarm } : {}) })
            samples.push(...toSample(r, label, traced).map((sample) => ({ ...sample, ...warm })))
            const n = r.nav
            console.log(`NAV ${variant} ${target} ${c} #${i}${traced ? ' (traced)' : ''}: first frame ${n?.firstFrame ?? '-'}, usable ${n?.usable ?? '-'}, settled ${n?.settled ?? '-'}, light ${n?.lightBefore}→${n?.lightAfter}${r.error ? ' ERROR ' + r.error : ''}`)
            save()
          }
        }
      }
    }
    // Back on Mail, as the other rows expect the job.
    await ctx.pair.showWork(ctx.workspace, 'Mail').catch(() => undefined)
    return samples
  }
})

export const NAV_PLACE_ROWS: Row[] = [row('two'), row('one'), row('instant'), NAV_HEAVY_ROW]
