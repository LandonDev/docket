import { join } from 'node:path'
import { journey, step, type Context } from './lib/record'
import { createThread, workTool } from './lib/thread'

/**
 * A press on many held items from a window paired to the box (2026-12-02: 25 items ran 99 s on the box, the window's
 * one `work.outbox.decide` gave up at 30 s and marked every row "did not answer", then the sent rows left the list).
 * Seventeen held add-on calls, each about two seconds on the box, end four ways: sent, failed with an error (may have
 * gone), not sent (its add-on turned off), and out of date (its add-on removed). The Outbox's Select 17 and Send 17,
 * then the thread's own card for seventeen more with no words of his and Return. Each row must end as its own act did,
 * the bar must count them, and no row may read failed by the link. Pictures at each stage go to the journey's folder.
 */

const WAIT = 60_000
/** Each call's time on box: the host runs four at a time, so seventeen take past the 30 s a read waits (the fault's limit). */
const MS = 8000
type Held = { ref: { at: string; id: string }; n: number | null; state: string; outcomeUnknown?: boolean; error?: string | null }
type Ends = { sent: number; failed: number; unknown: number; stale: number }
/** The fake MCP server (scripts/lib/fakeMcpServer.ts) as a stdio add-on, from the run's own tree. */
let SPEC = { transport: 'stdio', command: process.execPath, args: ['', '--stdio'], env: [] as string[], auth: 'none' }

/** Three fake add-ons on box: one that answers, one turned off before the press, one removed before it. */
async function addons(context: Context): Promise<Record<'league' | 'paused' | 'gone', string>> {
  const { pair, workspace } = context
  SPEC = { ...SPEC, args: [join(pair.repo, 'scripts', 'lib', 'fakeMcpServer.ts'), '--stdio'] }
  const ids = {} as Record<'league' | 'paused' | 'gone', string>
  for (const name of ['league', 'paused', 'gone'] as const) {
    const { addon } = await pair.rpc<{ addon: { id: string } }>(pair.box, 'addons.set', { addon: { name, workspaceId: workspace.id, spec: SPEC } })
    ids[name] = addon.id
  }
  await pair.page.until('the fake add-ons to be ready', WAIT, async () => {
    const { status } = await pair.rpc<{ status: Record<string, { state: string }> }>(pair.box, 'addons.list')
    return Object.values(ids).every((id) => status[id]?.state === 'ready')
  })
  return ids
}

/** Seventeen held calls of one thread: 11 that go, 2 that fail on the server, 2 of the add-on turned off, 2 of the one removed. */
async function hold(context: Context, sessionId: string, round: string): Promise<void> {
  const { pair } = context
  const calls: [string, object][] = [
    ...Array.from({ length: 11 }, (_, i) => ['league__slow', { ms: MS + i * 10 }] as [string, object]),
    ['league__slow', { ms: MS, fail: true }],
    ['league__slow', { ms: MS + 1, fail: true }],
    ['paused__slow', { ms: MS }],
    ['paused__slow', { ms: MS + 1 }],
    ['gone__slow', { ms: MS }],
    ['gone__slow', { ms: MS + 1 }]
  ]
  for (const [tool, args] of calls) {
    const r = await pair.rpc<{ content: { text?: string }[] }>(pair.box, 'app.addonCall', { sessionId, tool, arguments: { ...args, round } }, 20_000)
    const text = r.content.map((c) => c.text ?? '').join(' ')
    if (!/^Held as item \d+/.test(text)) throw new Error(`${tool} was not held: ${text.slice(0, 120)}`)
  }
}

/** The add-on turned off and the one removed, so their held calls end not sent and out of date. */
async function breakTwo(context: Context, ids: Record<'paused' | 'gone', string>): Promise<void> {
  const { pair, workspace } = context
  await pair.rpc(pair.box, 'addons.set', { addon: { id: ids.paused, name: 'paused', workspaceId: workspace.id, spec: SPEC, enabled: false } })
  await pair.rpc(pair.box, 'addons.remove', { id: ids.gone })
}

const ends = (rows: Held[]): Ends => ({
  sent: rows.filter((r) => r.state === 'sent').length,
  failed: rows.filter((r) => r.state === 'failed' && !r.outcomeUnknown).length,
  unknown: rows.filter((r) => r.state === 'failed' && r.outcomeUnknown).length,
  stale: rows.filter((r) => r.state === 'stale').length
})

/** What the summary's rows say now: each row's mark and its words, as he reads them. */
const rowsSeen = (scope: string) => `[...document.querySelectorAll(${JSON.stringify(`${scope} [data-summary-row]`)})].map((row) => ({
  working: !!row.querySelector('[data-state="working"], [data-status="working"]') || /working/i.test(row.querySelector('svg, [role=img]')?.getAttribute('aria-label') ?? ''),
  red: !!row.querySelector('[data-summary-side].text-destructive'),
  side: row.querySelector('[data-summary-side]')?.textContent ?? ''
}))`

async function hostEnds(context: Context, sessionId: string): Promise<Ends & { rows: Held[] }> {
  const { pair } = context
  const [waiting, done] = await Promise.all(['waiting', 'done'].map((show) => pair.rpc<{ items: (Held & { sessionId?: string })[] }>(pair.box, 'work.outbox.list', { show, limit: 200 })))
  const rows = [...waiting!.items, ...done!.items].filter((r) => r.sessionId === sessionId)
  return { ...ends(rows), rows }
}

let thread = ''
let card = ''
const ids = {} as Record<'league' | 'paused' | 'gone', string>

export default journey({
  id: 'J82',
  title: 'Press seventeen held items at once from a window paired to the box, in the Outbox and on the thread’s card',
  tier: 2,
  shapes: ['A'],
  steps: [
    step('Hold seventeen add-on calls of a Work thread on box', async (context) => {
      Object.assign(ids, await addons(context))
      thread = (await createThread(context.pair, context.workspace.id, 'Roster files')).id
      await hold(context, thread, 'outbox')
      await breakTwo(context, ids)
    }),
    step('Open the Outbox in the window and tick all seventeen', async (context) => {
      const { page } = context.pair
      await page.clickOn('nav [data-rail-row] > button > span.truncate', 'Outbox')
      await page.until('the thread’s group of seventeen', WAIT, () => page.eval(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Select 17')`))
      const ticked = await page.eval<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((e) => e.textContent.trim() === 'Select 17'); b?.click(); return !!b })()`)
      if (!ticked) throw new Error('No Select 17 on the thread’s group')
      await page.until('Send 17', 10_000, () => page.eval(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim().startsWith('Send 17'))`))
    }),
    step('Press Send 17: the rows end one by one and the bar counts them', async (context) => {
      const { pair, folder } = context
      const { page } = pair
      const started = Date.now()
      await page.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('Send 17')).click()`)
      const bar = (scope: string) => `(() => { const b = document.querySelector(${JSON.stringify(`${scope} [role=progressbar]`)}); return b ? b.getAttribute('aria-valuemax') + ':' + b.textContent : '' })()`
      await page.until('the bar to count', 20_000, async () => (await page.eval<string>(bar('body'))).startsWith('17:')).catch(async (error) => {
        throw new Error(`${(error as Error).message}; the bar read "${await page.eval<string>(bar('body'))}"`)
      })
      await page.shot(join(folder, 'outbox-during.png'))
      // Past the 30 s that failed every row before: still running, rows ending as their own acts end.
      await new Promise((r) => setTimeout(r, Math.max(0, 32_000 - (Date.now() - started))))
      await page.shot(join(folder, 'outbox-past-30s.png'))
      const late = await page.eval<{ red: boolean; side: string }[]>(rowsSeen('[data-outbox-summary]'))
      console.log(`J82 outbox at 32 s: bar "${await page.eval<string>(bar('body'))}"; red ${late.filter((r) => r.red).length}`)
      if (late.some((r) => /did not answer|did not confirm/i.test(r.side))) throw new Error('A row reads failed by the link past 30 s: ' + JSON.stringify(late))
      const during = await page.eval<{ working: boolean; red: boolean; side: string }[]>(rowsSeen('[data-outbox-summary]'))
      if (during.some((r) => r.red && /did not answer|did not confirm/i.test(r.side))) throw new Error('A row reads failed by the link while the host runs: ' + JSON.stringify(during))
      await page.until('every row to end', 5 * WAIT, () => page.eval(`!document.querySelector('[role=progressbar]') && (document.querySelector('[data-outbox-summary] h1')?.textContent ?? '').startsWith('Sent')`))
      await page.shot(join(folder, 'outbox-after.png'))
      const head = await page.eval<string>(`document.querySelector('[data-outbox-summary] h1').textContent`)
      const host = await hostEnds(context, thread)
      console.log(`J82 outbox: ${Math.round((Date.now() - started) / 1000)} s; head "${head}"; host ${JSON.stringify({ sent: host.sent, failed: host.failed, unknown: host.unknown, stale: host.stale })}`)
      if (host.sent !== 11 || host.unknown !== 2 || host.failed !== 2 || host.stale !== 2) throw new Error('The host ended them otherwise than set up: ' + JSON.stringify(host))
      if (head !== 'Sent 11, 6 not sent') throw new Error(`The head says "${head}", the host sent 11 and 6 did not go`)
      const after = await page.eval<{ red: boolean; side: string }[]>(rowsSeen('[data-outbox-summary]'))
      if (after.filter((r) => r.red).length !== 6 || !after.slice(0, 6).every((r) => r.red)) throw new Error('The six that did not go do not lead, each red with its reason: ' + JSON.stringify(after))
      if (after.some((r) => /did not answer/i.test(r.side))) throw new Error('A row reads "did not answer": ' + JSON.stringify(after))
      // The list behind it: the six still wait, the eleven went.
      await page.until('the six to wait in the list', 15_000, async () => (await pair.rpc<{ items: Held[] }>(pair.box, 'work.outbox.list', { show: 'waiting' })).items.filter((i) => i.state === 'failed' || i.state === 'stale').length >= 6)
    }),
    step('The thread asks for seventeen more on its own card, with no words of his', async (context) => {
      const { pair } = context
      // The add-ons back as they were, so the new calls hold and run the same four ways.
      await pair.rpc(pair.box, 'addons.set', { addon: { id: ids.paused, name: 'paused', workspaceId: context.workspace.id, spec: SPEC, enabled: true } })
      const { addon } = await pair.rpc<{ addon: { id: string } }>(pair.box, 'addons.set', { addon: { name: 'gone', workspaceId: context.workspace.id, spec: SPEC } })
      ids.gone = addon.id
      await pair.page.until('the add-ons ready again', WAIT, async () => {
        const { status } = await pair.rpc<{ status: Record<string, { state: string }> }>(pair.box, 'addons.list')
        return status[ids.paused]?.state === 'ready' && status[ids.gone]?.state === 'ready'
      })
      thread = (await createThread(pair, context.workspace.id, 'Roster files, round two')).id
      await hold(context, thread, 'card')
      const listed = await workTool<{ items: { ref: string; thread: string }[] }>(pair, thread, 'outbox_list', {})
      const refs = (listed.value?.items ?? []).filter((i) => i.thread === 'this thread').map((i) => i.ref)
      if (refs.length !== 17) throw new Error(`outbox_list gave ${refs.length} of the thread's items`)
      const asked = await workTool<{ outboxRequest: { id: string } }>(pair, thread, 'outbox_request', { items: refs.map((ref) => ({ ref, do: 'send' })) })
      if (asked.error || !asked.value?.outboxRequest) throw new Error('outbox_request: ' + asked.text)
      card = asked.value.outboxRequest.id
      await breakTwo(context, ids)
    }),
    step('end: the thread opens with its card waiting; in the Outbox the same card lists all seventeen, ticked; Ctrl+Return presses them', async (context) => {
      const { pair, folder } = context
      const { page } = pair
      // The thread first, as he meets it (lib/docketOpen.ts): its row says what waits on him.
      await page.eval(`(async () => { await window.__docket?.open?.(${JSON.stringify(thread)}) })()`).catch(() => undefined)
      await page.until('the thread’s row to say what waits', WAIT, () => page.eval(`/17 actions to approve/.test(document.body.innerText)`))
      await page.shot(join(folder, 'card-thread.png'))
      // The card's body in the Outbox's Asked in threads: the transcript draws it under a model's own call, which this run makes through the bridge.
      await page.clickOn('nav [data-rail-row] > button > span.truncate', 'Outbox')
      await page.until('Asked in threads', WAIT, () => page.eval(`document.body.innerText.includes('Asked in threads')`))
      await page.eval(`(() => { const head = [...document.querySelectorAll('*')].find((e) => e.childElementCount === 0 && e.textContent.trim() === 'Asked in threads'); let box = head?.parentElement; while (box && !box.querySelector('[data-outbox-row], button')) box = box.parentElement; const row = [...(box?.querySelectorAll('[data-outbox-row], button') ?? [])].find((e) => /times|Slow/.test(e.textContent)); row?.click(); })()`)
      await page.until('the card with seventeen ticked rows', WAIT, () => page.eval(`(() => { const c = document.querySelector('[data-outbox-detail]'); const t = c ? [...c.querySelectorAll('[role=checkbox]')] : []; return t.length === 17 && t.every((e) => e.getAttribute('aria-checked') === 'true') })()`))
      await page.shot(join(folder, 'card-before.png'))
      // Ctrl+Return with the focus in the page (a tick), as he presses it; Send 17 when the key did not reach it.
      await page.clickOn('[data-outbox-detail] [role=checkbox]')
      await page.clickOn('[data-outbox-detail] [role=checkbox]')
      await page.key('Control+Enter')
      const keyed = await page.until('the key to press', 8000, async () => !!(await page.eval(`document.querySelector('[data-outbox-detail] [role=progressbar]')`))).then(() => true, () => false)
      console.log(`J82 card: Ctrl+Return ${keyed ? 'pressed it' : 'did not reach the page; Send 17 pressed'}`)
      if (!keyed && (await page.eval<boolean>(`[...document.querySelectorAll('[data-outbox-detail] button')].some((b) => b.textContent.trim() === 'Send 17')`))) await page.clickOn('[data-outbox-detail] button', 'Send 17')
      await page.until('the card’s bar to count', 20_000, async () => (await page.eval<string>(`document.querySelector('[data-outbox-detail] [role=progressbar]')?.getAttribute('aria-valuemax') ?? ''`)) === '17')
      await page.shot(join(folder, 'card-during.png'))
      await page.until('the card to end', 5 * WAIT, async () => (await pair.rpc<{ state: string; running?: boolean }>(pair.box, 'work.outbox.request.get', { id: card })).state === 'answered')
      await page.until('the card’s head to sum it', 20_000, () => page.eval(`(document.querySelector('[data-outbox-detail] h1')?.textContent ?? '').startsWith('Sent')`))
      await page.shot(join(folder, 'card-after.png'))
      const head = await page.eval<string>(`document.querySelector('[data-outbox-detail] h1').textContent`)
      const host = await hostEnds(context, thread)
      console.log(`J82 card: head "${head}"; host ${JSON.stringify({ sent: host.sent, failed: host.failed, unknown: host.unknown, stale: host.stale })}`)
      if (host.sent !== 11) throw new Error('The host did not send the eleven: ' + JSON.stringify(host))
      if (!head.startsWith('Sent 11, 6 not sent')) throw new Error(`The card's head says "${head}"`)
    })
  ]
})
