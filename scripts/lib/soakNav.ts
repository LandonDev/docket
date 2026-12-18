import { armNav, current, navigationSample, NAV_PROBE, paneReady, PROBE, RAIL, region, settled, visible, type NavRead } from '../perf/lib/probe'
import { NAV_THEMES, themeSource } from '../perf/lib/themes'
import { startTrace, wholeWindowRecalcs } from '../perf/rows/navTrace'
import type { Cdp } from './packagedApp'
import { judgeNav, NAV_CASES, type NavKind, type NavSoakPress } from './soakJudge'

type Code = { name: string; thread: string }
export type NavSeed = { code: [Code, Code]; thread: string; jobs: readonly [string, string] }
type Destination = { frame: string; usable: string; press: () => Promise<void>; light?: boolean }
type WaitFor = (c: Cdp, expr: string, ms: number, what: string) => Promise<void>

const FILES = region('Files')
const MAIL = region('Mail')
const SETTINGS = '[data-app-settings]'
const VIEW = '[data-rail-row] > button'
const TAB = (id: string): string => `[data-menu-id=${JSON.stringify(id)}] [role="tab"]`

export async function recordNav(c: Cdp, seed: NavSeed, environment: string, port: number, waitFor: WaitFor) {
  const results: NavSoakPress[] = []
  const deadline = Date.now() + 78_000
  const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
  const wait = (expr: string, label: string, ms = 5000) => waitFor(c, expr, ms, label)
  const page = {
    send: c.send.bind(c),
    tap: (listener: (method: string, params: unknown) => void) => {
      for (const method of ['Tracing.dataCollected', 'Tracing.tracingComplete']) c.on(method, (params) => listener(method, params))
    }
  }

  const click = async (selector: string, name?: string): Promise<void> => {
    const at = await c.eval<{ x: number; y: number } | null>(`(() => {
      const name = ${JSON.stringify(name ?? null)};
      const element = [...document.querySelectorAll(${JSON.stringify(selector)})].find((el) =>
        el.checkVisibility() && !el.closest('[inert], [aria-hidden="true"], [aria-disabled="true"], [disabled]') &&
        (name === null || el.textContent.trim() === name || el.getAttribute('aria-label')?.split(',')[0] === name));
      if (!element) return null;
      element.scrollIntoView({ block: 'nearest' });
      const r = element.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`)
    if (!at) throw new Error(`No visible control for ${name ?? selector}`)
    for (const type of ['mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
  }
  const settingsModifier = process.platform === 'darwin' ? 4 : 2
  const key = async (key: string, modifiers = 0): Promise<void> => {
    for (const type of ['rawKeyDown', 'keyUp']) await c.send('Input.dispatchKeyEvent', {
      type, key, code: key === ',' ? 'Comma' : 'Escape', modifiers, windowsVirtualKeyCode: key === ',' ? 188 : 27
    })
  }
  const tab = (id: string): Destination => ({
    frame: visible(`[data-session-drop=${JSON.stringify(id)}]`),
    usable: paneReady(id),
    press: () => click(TAB(id))
  })
  const pane = '[data-session-drop]'
  const codeReady = `[...document.querySelectorAll(${JSON.stringify(pane)})].some((el) =>
    el.checkVisibility() && !el.closest('[inert], [aria-hidden="true"]') &&
    !el.querySelector('[data-transcript-loading], [data-transcript-empty]') && el.querySelector('[data-row]'))`
  const code = (dest: Code): Destination => ({
    frame: `${current(dest.name)} && ${visible(pane)}`,
    usable: `${current(dest.name)} && ${codeReady}`,
    press: () => click(RAIL, dest.name),
    light: false
  })
  const view = (name: string, selector: string): Destination => ({
    frame: visible(selector),
    usable: settled(selector),
    press: () => click(VIEW, name)
  })
  const job = (name: string): Destination => ({
    frame: `${current(name)} && ${visible(FILES)}`,
    usable: `${current(name)} && ${settled(FILES)}`,
    press: () => click(RAIL, name),
    light: true
  })
  const open = async (destination: Destination): Promise<void> => {
    if (!await c.eval(destination.usable)) await destination.press()
    await wait(destination.usable, 'navigation setup')
  }

  const take = async (kind: NavKind, label: string, dest: Destination, interrupt?: Destination): Promise<void> => {
    if (Date.now() > deadline) return
    const stop = await startTrace(page, false)
    let read: NavRead | null = null
    let error: string | undefined
    let events: Awaited<ReturnType<typeof stop>>
    let before = 0
    let completed: number | undefined
    try {
      before = await c.eval<number>("document.querySelectorAll('*').length")
      const actual = interrupt ?? dest
      if (await c.eval(dest.frame)) throw new Error('the destination was already drawn before the press')
      const arrived = interrupt ? `window.__navSecondPress && (${actual.frame})` : actual.frame
      await c.eval('window.__navSecondPress = false')
      await c.eval(armNav({ box: [port], lifeos: [] }, arrived, actual.usable, {
        watch: 'body', ignore: 'nav', cap: 1600, lightTarget: actual.light
      }))
      await dest.press()
      if (interrupt) {
        const until = Date.now() + 650
        const running = `(${dest.frame}) && window.__nav.vt.some((t) => t.ready && !t.finished)`
        while (Date.now() < until && !await c.eval(running)) await pause(10)
        if (!await c.eval(running)) throw new Error('no running theme transition to interrupt')
        completed = await c.eval<number>('window.__navSecondPress = true; performance.now() - window.__nav.pressed')
        await interrupt.press()
      }
      await wait('window.__nav.done', 'navigation sample', 2350)
      read = await c.eval<NavRead>('window.__nav.read()')
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause)
    } finally {
      await c.eval('window.__nav.stop()').catch(() => undefined)
      events = await stop()
    }
    const transition = read?.vt[0]
    const duration = transition?.finished != null && transition.ready != null ? transition.finished - transition.ready : null
    results.push({
      kind, case: label, elements: before,
      sample: navigationSample(read, read && wholeWindowRecalcs(events, read), undefined, undefined, error),
      scripts: read?.scripts.filter(({ name }) => /\.(m?js)(\?|$)/.test(name)).length,
      skeleton: read?.skeleton,
      activations: read?.activations,
      ...(read && { transition: {
        count: read.vt.length,
        callbackBeforeCommit: transition?.cb != null && read.commit !== null && transition.cb <= read.commit,
        durationMs: duration,
        heldOff: read.switching.some((change) => change.on),
        ...(interrupt && { interrupted: completed !== undefined && transition?.skipped != null && transition.skipped >= completed - 0.1 })
      } })
    })
  }

  try {
    await c.eval("window.__docket.registry.primary().request('work.set', { enabled: true }).then(() => true)")
    await c.send('Page.reload')
    await wait(`window.__docket?.registry.has(${JSON.stringify(environment)}) && window.__docket.registry.statusOf(${JSON.stringify(environment)}).transport === 'open'`, 'synthetic host linked', 12_000)
    // The jobs light and the repos dark, on each workspace, once the synthetic host's are listed.
    if (!await c.eval<number>(themeSource(NAV_THEMES))) throw new Error('no workspace took a theme')
    await c.eval(PROBE)
    await c.eval(NAV_PROBE)
  } catch (cause) {
    const error = cause instanceof Error ? cause.message : String(cause)
    results.push({ kind: 'place', case: 'setup', sample: navigationSample(null, null, undefined, undefined, error) })
    return { presses: results, verdict: judgeNav(results) }
  }
  const [primary, other] = seed.code
  const [a, b] = seed.jobs
  const files = view('Files', FILES)
  const mail = view('Mail', MAIL)
  const visitJob = async (name: string): Promise<void> => {
    if (!await c.eval(current(name))) await click(RAIL, name)
    await wait(current(name), 'job selected')
    await open(files)
  }
  const setting = visible(SETTINGS)
  const steps: Record<Exclude<NavKind, 'interrupt'>, { prep: () => Promise<void>; pair: [Destination, Destination]; labels?: [string, string] }> = {
    place: { prep: async () => { await visitJob(a); await open(code(primary)) }, pair: [job(a), code(primary)] },
    thread: { prep: async () => { await open(code(primary)); await open(tab(seed.thread)); await open(tab(primary.thread)) }, pair: [tab(seed.thread), tab(primary.thread)] },
    view: { prep: async () => { await visitJob(a); await open(mail); await open(files) }, pair: [mail, files] },
    job: { prep: async () => { await visitJob(b); await visitJob(a) }, pair: [job(b), job(a)] },
    code: { prep: async () => { await open(code(other)); await open(code(primary)) }, pair: [code(other), code(primary)] },
    settings: {
      prep: async () => {
        await open(code(primary))
        await key(',', settingsModifier)
        await wait(settled(SETTINGS), 'Settings warmed')
        await key('Escape')
        await wait(`!(${setting})`, 'Settings closed')
      },
      pair: [
        { frame: setting, usable: settled(SETTINGS), press: () => key(',', settingsModifier) },
        { frame: `!(${setting})`, usable: `!(${setting}) && ${code(primary).usable}`, press: () => key('Escape') }
      ],
      labels: ['open, again', 'Escape back']
    },
    history: {
      prep: async () => { await open(code(primary)); await open(tab(seed.thread)) },
      pair: [
        { ...tab(primary.thread), press: () => click('button[aria-label="Back"]') },
        { ...tab(seed.thread), press: () => click('button[aria-label="Forward"]') }
      ],
      labels: ['Back', 'Forward']
    }
  }
  for (const kind of Object.keys(steps) as (keyof typeof steps)[]) {
    if (Date.now() > deadline) break
    const { prep, pair, labels } = steps[kind]
    try {
      // Open both Code threads once so a workspace row has a landing pane.
      if (kind === 'place' || kind === 'code') {
        const target = kind === 'place' ? primary : other
        await c.eval(`window.__docket.open(${JSON.stringify(target.thread)}).then(() => true)`)
        await wait(code(target).usable, 'seeded Code thread')
      }
      await prep()
      const presses = kind === 'history' ? 6 : NAV_CASES[kind]
      for (let i = 0; i < presses && Date.now() < deadline; i++) {
        const index = i % 2 as 0 | 1
        await take(kind, labels?.[index] ?? (index ? 'back' : 'out'), pair[index])
      }
    } catch (cause) {
      const error = cause instanceof Error ? cause.message : String(cause)
      results.push({ kind, case: 'setup', sample: navigationSample(null, null, undefined, undefined, error) })
    }
  }
  if (Date.now() < deadline) {
    try {
      for (let i = 0; i < (NAV_CASES.history - 6) / 2 && Date.now() < deadline; i++) {
        await visitJob(a)
        await open(mail)
        await take('history', 'Back to Files', { ...files, press: () => click('button[aria-label="Back"]') })
        await take('history', 'Forward to Mail', { ...mail, press: () => click('button[aria-label="Forward"]') })
      }
    } catch (cause) {
      const error = cause instanceof Error ? cause.message : String(cause)
      results.push({ kind: 'history', case: 'Work view setup', sample: navigationSample(null, null, undefined, undefined, error) })
    }
  }
  if (Date.now() < deadline) {
    try {
      await visitJob(a)
      await open(code(primary))
      await pause(500)
      await take('interrupt', 'press back during the dissolve', job(a), code(primary))
    } catch (cause) {
      const error = cause instanceof Error ? cause.message : String(cause)
      results.push({ kind: 'interrupt', case: 'setup', sample: navigationSample(null, null, undefined, undefined, error) })
    }
  }
  return { presses: results, verdict: judgeNav(results) }
}
