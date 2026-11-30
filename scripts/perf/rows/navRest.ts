/**
 * Navigation rows, part two (the nav pass's baseline): every move between places but the code↔Work crossing
 * (rows/navPlace.ts). Each row is `rest-<what>`; the existing rows are run as they are under `rest-<their id>`, with
 * the nav probe (lib/probe.ts) laid over their presses: first frame, settled, every long task, every ask with its
 * answer, scripts fetched, nodes added and removed. `NAV_TRACE=1` takes a CDP trace of every press and splits it.
 *
 *   heavy bun run perf --family code --rows 'rest-*' --cores 24-31 --seconds 400 --label nav-before
 *   heavy bun run perf --family work --rows 'rest-*' --cores 24-31 --seconds 400 --label nav-before
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEED_SHORT, SEED_THREADS, SEED_WORKSPACE } from '../lib/seedNames'
import { armNav, askSummary, navigationSample, NAV_PROBE, PROBE, settled, socketKind, type MeasureOptions, type NavRead, type Sample } from '../lib/probe'
import { ports, reload } from './navPlace'
import type { PerfCtx, Row } from '../lib/row'
import { CODE_ROWS, paneReady, pressThread, shownCode } from './code'
import { settledNow, VIEW_ROWS } from './views'
import { splitTrace, startTrace, wholeWindowRecalcs } from './navTrace'

const RAIL = 'nav [data-rail-path] button'
const region = (label: string): string => `[role="region"][aria-label=${JSON.stringify(label)}]`
const visible = (selector: string): string =>
  `[...document.querySelectorAll(${JSON.stringify(selector)})].some((e) => e.getClientRects().length && !e.closest('[inert], [aria-hidden="true"]'))`
const named = (selector: string, name: string): string => `[...document.querySelectorAll(${JSON.stringify(selector)})].find((b) => {
  const label = (b.getAttribute('aria-label') ?? b.textContent ?? '').trim();
  return (label === ${JSON.stringify(name)} || label.startsWith(${JSON.stringify(name + ',')})) && b.getClientRects().length && !b.closest('[inert], [aria-hidden="true"]');
})`
const currentWs = (name: string): string => `!!${named(RAIL + '[aria-current="true"]', name)}`
const shownPane = `[...document.querySelectorAll('[data-session-drop]')].find((p) => p.getClientRects().length && p.checkVisibility() && !p.closest('[inert], [aria-hidden="true"]'))`
const shownPaneReady = `(() => { const pane = ${shownPane}; return !!pane && ((!pane.querySelector('[data-transcript-loading], [data-transcript-empty]') && pane.querySelectorAll('[data-row]').length > 0) || pane.querySelectorAll('[data-board-pane] > [data-group]').length > 0); })()`
const paneShown = (id: string): string => `(() => { const p = document.querySelector('[data-session-drop=${JSON.stringify(id)}]'); return !!p && p.getClientRects().length > 0 && p.checkVisibility() && !p.closest('[inert], [aria-hidden="true"]'); })()`
const SETTINGS = '[data-app-settings]'
const settingsGone = `!document.querySelector(${JSON.stringify(SETTINGS)}) && !document.querySelector('[data-surface-skeleton][aria-label="Loading settings"]')`
/** The first frame of a workspace: it is the rail's current row and a pane (or bones) shows in main. */
const codeArrived = (name: string): string => `${currentWs(name)} && !!(${shownPane} || document.querySelector('main [aria-busy="true"], main [data-slot="skeleton"], main [data-surface-skeleton]'))`
const workArrived = (name: string): string => `[...document.querySelectorAll(${JSON.stringify(RAIL + '[aria-current="true"]')})].some((b) => b.textContent.trim() === ${JSON.stringify(name)}) && ${visible(region('Mail'))}`
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function clickNamed(ctx: PerfCtx, selector: string, name: string): Promise<void> {
  const at = await ctx.page.eval<{ x: number; y: number } | null>(`(() => {
    const row = ${named(selector, name)};
    if (!row) return null;
    row.scrollIntoView({ block: 'nearest' });
    const r = row.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`)
  if (!at) throw new Error(`No row "${name}" (${selector})`)
  await ctx.page.click(at)
}

/** The title bar's Back or Forward, enabled and on screen. */
async function pressHistory(ctx: PerfCtx, label: 'Back' | 'Forward'): Promise<void> {
  const at = await ctx.page.eval<{ x: number; y: number } | null>(`(() => {
    const b = [...document.querySelectorAll('button[aria-label=${JSON.stringify(label)}]')].find((e) => e.getClientRects().length
      && e.getAttribute('aria-disabled') !== 'true' && !e.closest('[inert], [aria-hidden="true"], [data-app-settings], [data-files-page]'));
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`)
  if (!at) throw new Error(`No enabled ${label} button on screen`)
  await ctx.page.click(at)
}

// ---- the probe laid over a row's presses ----

interface NavOpts {
  /** the first frame's test for a press, from its options; default: its region drawn */
  current?: (o: MeasureOptions & { current?: string }) => string
  /** the part of the page watched for settled, and the part left out (the rail: other threads stream there) */
  watch?: string
  ignore?: string
  cap?: number
}

export interface NavSample extends Sample {
  case?: string
  nav?: NavRead & { summary: ReturnType<typeof askSummary> }
  trace?: ReturnType<typeof splitTrace>
}

const TRACE = process.env.NAV_TRACE === '1'
const TRACE_DIR = process.env.NAV_TRACE_DIR

/** The run's own ctx with every timed press also stamped by the nav probe, and traced under NAV_TRACE=1. */
type NavCtx = Omit<PerfCtx, 'time'> & { label(name: string): void; time(o: MeasureOptions & { current?: string }): Promise<NavSample> }
function navCtx(ctx: PerfCtx, id: string, opts: NavOpts = {}): NavCtx {
  let nextCase: string | undefined
  let n = 0
  const links = ports(ctx)
  const kindOf = (url: string): string => socketKind(url, { ...links, own: [ctx.pair.win.port] })
  return {
    ...ctx,
    label: (name) => { nextCase = name },
    time: async (o) => {
      const current = o.current ?? opts.current?.(o) ?? visible(o.region === 'main' || o.region.includes(',') ? 'body' : o.region)
      await ctx.page.eval(PROBE)
      await ctx.page.eval(NAV_PROBE)
      const stop = await startTrace(ctx.page, TRACE)
      const cap = opts.cap ?? Math.max(8000, o.wait ?? 0)
      let read: NavRead | null = null
      let error: string | undefined
      let counts
      let events: Awaited<ReturnType<typeof stop>>
      try {
        await ctx.page.eval(armNav(links, current, o.usable, {
          watch: opts.watch ?? 'body', ignore: opts.ignore ?? 'nav', cap, afterMs: 1000
        }))
        ctx.counter.take()
        await o.press()
        await ctx.page.until('usable or cut short', cap + 2000, () => ctx.page.eval('window.__nav.usable > 0 || window.__nav.done'))
        counts = ctx.counter.take()
        await ctx.page.until('settled', cap + 2000, () => ctx.page.eval('window.__nav.done'))
        read = await ctx.page.eval<NavRead>('window.__nav.read()')
      } catch (cause) {
        error = cause instanceof Error ? cause.message : String(cause)
        await ctx.stuck?.()
      } finally {
        await ctx.page.eval('window.__nav.stop()').catch(() => undefined)
        events = await stop()
      }
      const sample: NavSample = navigationSample(read, read ? wholeWindowRecalcs(events, read) : null, counts, ctx.counter.take(), error)
      if (read) sample.nav = { ...read, summary: askSummary(read, kindOf) }
      if (TRACE && read) {
        sample.trace = splitTrace(events, read)
        if (TRACE_DIR) {
          mkdirSync(TRACE_DIR, { recursive: true })
          writeFileSync(join(TRACE_DIR, `${id}-${n}.json`), JSON.stringify({ traceEvents: events }))
        }
      }
      if (nextCase) sample.case = nextCase
      nextCase = undefined
      n++
      return sample
    }
  }
}

const reuse = (rows: Row[], id: string, opts: NavOpts = {}): Row => {
  const row = rows.find((r) => r.id === id)
  if (!row) throw new Error(`No perf row ${id}`)
  const wrappedId = 'rest-' + id
  return {
    ...row, navigation: true, id: wrappedId, title: row.title + ' (nav probe)',
    async run(base) {
      const ctx = navCtx(base, wrappedId, opts)
      const samples: Sample[] = []
      if (id.startsWith('view-')) {
        for (let i = 0; i < 3; i++) {
          await reload(ctx)
          ctx.label('first')
          samples.push(...await row.run({ ...ctx, repetitions: 1 }))
        }
      }
      const coldThread = id === 'thread-open-far'
      const seen = await row.run({ ...ctx, repetitions: coldThread ? 3 : 5 })
      return [...samples, ...seen.map((sample) => ({ ...sample, case: sample.case ?? (coldThread ? 'first' : 'seen') }))]
    }
  }
}

const threadCurrent = (o: MeasureOptions): string => {
  const id = o.usable.match(/data-session-drop=\\?"([^"\\]+)/)?.[1]
  return id ? paneShown(id) : visible('main')
}

// ---- code family ----

/** A code workspace to another and back, each with a thread shown: the first visit after the document started, then seen. */
const codeWs: Row = {
  navigation: true,
  id: 'rest-code-ws',
  family: 'code',
  title: 'A code workspace to another, each with a thread shown: first visit after launch, then seen, both ways',
  needs: { fake: true },
  run: async (base) => {
    const ctx = navCtx(base, 'rest-code-ws')
    const other = ctx.other
    const { id } = await ctx.pair.rpc<{ id: string }>(ctx.pair.box, 'session.create', { workspaceId: other.id, title: 'Other notes', provider: 'claude', permission: 'auto', threadType: 'chat' })
    await ctx.pair.rpc(ctx.pair.box, 'session.send', { sessionId: id, text: 'Say hello.' }, 60_000)
    const thread = SEED_SHORT[0]!
    // Seen once in each, so each workspace has a thread to show, then the document started again: nothing seen.
    await shownCode(ctx, thread)
    await pressThread(ctx, thread)()
    await ctx.page.until('seeded thread drawn', 30_000, () => ctx.page.eval(paneReady(thread.id)))
    await clickNamed(ctx, RAIL, other.name)
    await ctx.page.until('other workspace', 20_000, () => ctx.page.eval(currentWs(other.name)))
    await ctx.page.until('its thread', 30_000, () => ctx.page.eval(`!!document.querySelector('[data-menu-id=${JSON.stringify(id)}] [role=tab]')`))
    if (!await ctx.page.eval(paneReady(id))) {
      await pressThread(ctx, { id, title: 'Other notes' })()
      await ctx.page.until('other thread drawn', 30_000, () => ctx.page.eval(paneReady(id)))
    }
    await clickNamed(ctx, RAIL, SEED_WORKSPACE)
    await ctx.page.until('seeded again', 20_000, () => ctx.page.eval(`${currentWs(SEED_WORKSPACE)} && ${shownPaneReady}`))
    await ctx.page.reload()
    await ctx.page.until('linked', 60_000, () => ctx.page.eval(`window.__docket?.registry.has(${JSON.stringify(ctx.pair.box.host)}) && window.__docket.registry.statusOf(${JSON.stringify(ctx.pair.box.host)}).transport === 'open'`))
    await ctx.page.until('seeded shown after reload', 30_000, () => ctx.page.eval(`${currentWs(SEED_WORKSPACE)} && ${shownPaneReady}`))
    await sleep(3000)
    const samples: Sample[] = []
    const plan: [string, string][] = [
      [other.name, 'to other, first after launch'],
      ...Array.from({ length: 8 }, (_, i): [string, string] => [i % 2 ? other.name : SEED_WORKSPACE, 'seen'])
    ]
    for (const [to, label] of plan) {
      ctx.label(label)
      const s = await ctx.time({ region: 'main, nav', current: codeArrived(to), usable: `${currentWs(to)} && ${shownPaneReady}`, press: () => clickNamed(ctx, RAIL, to), wait: 20_000 })
      samples.push(s)
      if (s.usable === null) break
      await sleep(1500)
    }
    return samples
  }
}

/** Settings opened with its key from a place, then Escape back. Three cold opens and five seen opens. */
const settingsRow = (family: 'code' | 'work'): Row => ({
  navigation: true,
  id: `rest-settings-${family}`,
  family,
  title: `Settings: Ctrl+, from ${family === 'code' ? 'a code thread' : "a job's Mail"} to its page drawn (the first loads its chunk), and Escape back`,
  ...(family === 'work' ? { needs: { sandbox: true } } : {}),
  run: async (base) => {
    const ctx = navCtx(base, `rest-settings-${family}`, { current: () => `!!document.querySelector('${SETTINGS}, [data-surface-skeleton][aria-label="Loading settings"]')` })
    const thread = SEED_SHORT[0]!
    let under: string
    if (family === 'code') {
      await shownCode(ctx, thread)
      if (!await ctx.page.eval(paneReady(thread.id))) await pressThread(ctx, thread)()
      await ctx.page.until('thread drawn', 30_000, () => ctx.page.eval(paneReady(thread.id)))
      under = paneReady(thread.id)
    } else {
      await ctx.pair.showWork(ctx.workspace, 'Mail')
      await ctx.page.until('Mail drawn', 30_000, () => ctx.page.eval(settledNow(region('Mail'))))
      under = settledNow(region('Mail'))
    }
    // Focus on the page itself, as after a click on it: a key from the body.
    await ctx.page.eval('document.activeElement?.blur?.()')
    const samples: Sample[] = []
    for (let i = 0; i < 8; i++) {
      if (i < 3) {
        await reload(ctx)
        await ctx.page.until('place drawn after reload', 30_000, () => ctx.page.eval(under))
        await ctx.page.eval('document.activeElement?.blur?.()')
      }
      ctx.label(i < 3 ? 'first' : 'open, again')
      const open = await ctx.time({ region: 'body', usable: `${settled(SETTINGS)}`, press: () => ctx.page.key('Control+,'), wait: 20_000 })
      samples.push(open)
      if (open.usable === null) break
      await sleep(800)
      ctx.label('Escape back')
      const back = await ctx.time({
        region: 'body', current: settingsGone, usable: `${settingsGone} && ${under}`,
        press: async () => {
          // Escape in the search field clears it first; with it empty, one Escape closes (SettingsView.tsx).
          await ctx.page.key('Escape')
        },
        wait: 10_000
      }, )
      samples.push(back)
      if (back.usable === null) {
        await ctx.page.press('button', 'Back').catch(() => undefined)
        break
      }
      await sleep(800)
    }
    return samples
  }
})

/** Back and Forward (the title bar's, the tab visit trail) across two threads of one workspace, both seen. */
const backThreads: Row = {
  navigation: true,
  id: 'rest-back-threads',
  family: 'code',
  title: 'Back and Forward between two threads of a workspace, both seen',
  run: async (base) => {
    const ctx = navCtx(base, 'rest-back-threads', { current: threadCurrent })
    const [a, b] = [SEED_SHORT[0]!, SEED_SHORT[1]!]
    await shownCode(ctx, a)
    for (const t of [a, b]) {
      await pressThread(ctx, t)()
      await ctx.page.until(t.title + ' drawn', 30_000, () => ctx.page.eval(paneReady(t.id)))
    }
    const samples: Sample[] = []
    for (let i = 0; i < 6; i++) {
      const back = i % 2 === 0
      const to = back ? a : b
      ctx.label(back ? 'Back to the thread before' : 'Forward again')
      const s = await ctx.time({ region: 'main', usable: paneReady(to.id), press: () => pressHistory(ctx, back ? 'Back' : 'Forward'), wait: 10_000 })
      samples.push(s)
      if (s.usable === null) break
      await sleep(800)
    }
    return samples
  }
}

/** Back and Forward after a move between two code workspaces: does the trail cross them, and how fast. */
const backWorkspaces: Row = {
  navigation: true,
  id: 'rest-back-ws',
  family: 'code',
  title: 'Back after a move to another workspace (does the trail cross workspaces?), then Forward',
  run: async (base) => {
    const ctx = navCtx(base, 'rest-back-ws', { current: () => codeArrived(SEED_WORKSPACE) })
    const thread = SEED_SHORT[0]!
    await shownCode(ctx, thread)
    if (!await ctx.page.eval(paneReady(thread.id))) await pressThread(ctx, thread)()
    await ctx.page.until('thread drawn', 30_000, () => ctx.page.eval(paneReady(thread.id)))
    const samples: Sample[] = []
    for (let i = 0; i < 3; i++) {
      await clickNamed(ctx, RAIL, ctx.other.name)
      await ctx.page.until('other workspace', 20_000, () => ctx.page.eval(currentWs(ctx.other.name)))
      await sleep(1000)
      ctx.label('Back across workspaces')
      const s = await ctx.time({
        region: 'main, nav', usable: `${currentWs(SEED_WORKSPACE)} && ${shownPaneReady}`,
        press: async () => {
          // No enabled Back is itself the answer: the trail does not cross workspaces.
          await pressHistory(ctx, 'Back')
        },
        wait: 6000
      })
      samples.push(s)
      if (s.usable === null) {
        s.error = `${s.error ?? ''}; after Back the window showed ${await ctx.page.eval<string>(`document.querySelector(${JSON.stringify(RAIL + '[aria-current="true"]')})?.textContent ?? 'no current row'`).catch(() => '?')}`
        await clickNamed(ctx, RAIL, SEED_WORKSPACE).catch(() => undefined)
        break
      }
      await sleep(800)
    }
    return samples
  }
}

// ---- work family ----

/** One job to another (Mail shown in both): the first visit after the document started, seen, and after 10 s away. */
const workWs: Row = {
  navigation: true,
  id: 'rest-work-ws',
  title: 'A job to another (Mail shown in both): first visit after launch, seen, and back after 10 s away',
  needs: { sandbox: true },
  run: async (base) => {
    const ctx = navCtx(base, 'rest-work-ws')
    const [a, b] = [ctx.workspace, ctx.other]
    await ctx.pair.showWork(b, 'Mail')
    await ctx.pair.showWork(a, 'Mail')
    await ctx.page.reload()
    await ctx.page.until('linked', 60_000, () => ctx.page.eval(`window.__docket?.registry.has(${JSON.stringify(ctx.pair.box.host)}) && window.__docket.registry.statusOf(${JSON.stringify(ctx.pair.box.host)}).transport === 'open'`))
    await ctx.pair.showWork(a, 'Mail')
    await ctx.page.until('Mail drawn', 30_000, async () => ctx.page.eval(`(${visible(region('Mail'))}) && !document.querySelector(${JSON.stringify(region('Mail'))} + ' [aria-busy="true"]')`))
    await sleep(3000)
    const plan: [typeof a, string, number][] = [
      [b, 'to other, first after launch', 1500],
      ...Array.from({ length: 5 }, (_, i): [typeof a, string, number] => [i % 2 ? b : a, 'seen', i === 4 ? 10_000 : 1500]),
      [b, 'to other after 10 s away', 10_000], [a, 'back after 10 s away', 0]
    ]
    const samples: Sample[] = []
    for (const [to, label, after] of plan) {
      ctx.label(label)
      const s = await ctx.time({
        region: 'main, [role="region"]',
        current: workArrived(to.name),
        usable: `${currentWs(to.name)} && ${settled(region('Mail'))}`,
        press: () => ctx.page.clickOn(RAIL, to.name),
        wait: 20_000
      })
      samples.push(s)
      if (s.usable === null) break
      await sleep(after)
    }
    return samples
  }
}

/** From Today (a page above the jobs) back to the job under it with the title bar's Back. */
const placeBack: Row = {
  navigation: true,
  id: 'rest-place-back',
  title: 'From Today back to the job under it (title bar Back), three times',
  needs: { sandbox: true },
  run: async (base) => {
    const ctx = navCtx(base, 'rest-place-back', { current: () => `!document.querySelector('[data-work-place]') && ${visible(region('Files'))}` })
    const samples: Sample[] = []
    for (let i = 0; i < 3; i++) {
      await ctx.pair.showWork(ctx.workspace, 'Files')
      await ctx.page.until('Files drawn', 30_000, () => ctx.page.eval(`${visible(region('Files'))}`))
      await ctx.page.clickOn('nav button', 'Today')
      await ctx.page.until('Today drawn', 30_000, () => ctx.page.eval(settledNow('[data-work-place="today"]')))
      await sleep(800)
      ctx.label('Today → Back to the job')
      const s = await ctx.time({ region: 'main, [role="region"]', usable: `!document.querySelector('[data-work-place]') && ${settled(region('Files'))}`, press: () => pressHistory(ctx, 'Back'), wait: 10_000 })
      samples.push(s)
      if (s.usable === null) break
    }
    return samples
  }
}

/** Back and Forward between a view (Mail) and a Work thread opened from the column. */
const backViewThread: Row = {
  navigation: true,
  id: 'rest-back-view-thread',
  title: 'Back from a Work thread to the view it was opened from (Mail), then Forward to the thread',
  needs: { sandbox: true, fake: true },
  run: async (base) => {
    const ctx = navCtx(base, 'rest-back-view-thread', { current: threadCurrent })
    const { id } = await ctx.pair.rpc<{ id: string }>(ctx.pair.box, 'session.create', {
      workspaceId: ctx.workspace.id, title: 'Back and forth', provider: 'claude', permission: 'auto', threadType: 'chat', scope: 'work'
    })
    await ctx.pair.rpc(ctx.pair.box, 'session.send', { sessionId: id, text: 'Hello?' }, 60_000)
    const row = `[data-work-thread=${JSON.stringify(id)}] [data-row-open]`
    await ctx.pair.showWork(ctx.workspace, 'Mail')
    await ctx.page.until('the thread in the column', 30_000, () => ctx.page.centre(row))
    await ctx.page.clickOn(row)
    await ctx.page.until('thread drawn', 30_000, () => ctx.page.eval(paneReady(id)))
    await sleep(800)
    const samples: Sample[] = []
    for (let i = 0; i < 6; i++) {
      const back = i % 2 === 0
      ctx.label(back ? 'Back: thread → Mail' : 'Forward: Mail → thread')
      const s = await ctx.time({
        region: 'main, [role="region"]',
        current: back ? `!(${paneShown(id)}) && ${visible(region('Mail'))}` : paneShown(id),
        usable: back ? `!(${paneShown(id)}) && ${settled(region('Mail'))}` : paneReady(id),
        press: () => pressHistory(ctx, back ? 'Back' : 'Forward'),
        wait: 6000
      })
      samples.push(s)
      if (s.usable === null) {
        s.error = `${s.error ?? ''}; after ${back ? 'Back' : 'Forward'} the window showed ${await ctx.page.eval<string>(`JSON.stringify({ pane: (${shownPane})?.getAttribute('data-session-drop') ?? null, view: [...document.querySelectorAll('[data-rail-row] > button[aria-current="true"] > span.truncate')].map((e) => e.textContent).join(',') })`).catch(() => '?')}`
        break
      }
      await sleep(800)
    }
    return samples
  }
}

const viewCurrent = (o: MeasureOptions): string => visible(o.region)

export const NAV_REST_ROWS: Row[] = [
  // Work family: switches, threads, views, Settings, top pages and history
  workWs,
  reuse(VIEW_ROWS, 'switch-workspace', { current: (o) => workArrived(o.usable.match(/b\.textContent\.trim\(\) === ("[^"]*")/)?.[1] ? JSON.parse(o.usable.match(/b\.textContent\.trim\(\) === ("[^"]*")/)![1]!) : '') }),
  reuse(VIEW_ROWS, 'return', { current: (o) => workArrived(o.usable.match(/b\.textContent\.trim\(\) === ("[^"]*")/)?.[1] ? JSON.parse(o.usable.match(/b\.textContent\.trim\(\) === ("[^"]*")/)![1]!) : '') }),
  reuse(VIEW_ROWS, 'work-thread-open', { current: threadCurrent }),
  ...['Mail', 'Tasks', 'Files', 'Agenda'].map((v) => reuse(VIEW_ROWS, 'view-' + v, { current: viewCurrent })),
  settingsRow('work'),
  ...['Today', 'Projects', 'Review'].map((v) => reuse(VIEW_ROWS, 'view-' + v, { current: viewCurrent })),
  placeBack,
  backViewThread,
  // code family
  codeWs,
  reuse(CODE_ROWS, 'project-switch', { current: () => codeArrived(SEED_WORKSPACE) }),
  reuse(CODE_ROWS, 'thread-switch', { current: threadCurrent }),
  reuse(CODE_ROWS, 'thread-open-far', { current: threadCurrent, cap: 20_000 }),
  settingsRow('code'),
  backThreads,
  backWorkspaces
]

export { SEED_THREADS }
