import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { diffObservation } from '@shared/computer/diff'
import { parseObservation } from '@shared/computer/observation'
import { IndexBook, observationText, readTree, type AxNode } from '../box/ax'
import { Cdp } from '../box/cdp'
import { type BoxChromium, findChromium } from '../box/chromium'
import { SITE_PAGES, serveTestSite, type TestSite } from '../box/testSite'
import { testBrowser } from '../box/testTools'
import { runStep, type ActPage } from './act'
import type { CdpLink } from './link'
import { readPage } from './read'
import { settle, trackLink } from './settle'

/**
 * The shared reader on a real Chromium (the box's), over the socket link: what the desktop engine runs over Electron's
 * debugger. Bench chore 1 at the engine's level: the shop's checkout, the coupon applied in two calls (the open's read,
 * then one act whose diff shows the new total), and the engine's own time for each leg against plan §9.
 */

const SHOP = `<!doctype html><title>Checkout</title><main>
<h1>Checkout</h1>
<p>Linen apron <span>$48.00</span></p><p>Oak spoon set <span>$32.00</span></p>
<label>Coupon <input id="c" aria-label="Coupon"></label>
<button id="apply" onclick="apply()">Apply</button>
<p id="total">Total $80.00</p>
<label>Password <input type="password" id="pw" aria-label="Password" oninput="document.getElementById('echo').textContent='You typed '+this.value"></label>
<p id="echo"></p>
<button onclick="location.href='/next'">Next</button>
${Array.from({ length: 60 }, (_, i) => `<p>Line ${i}</p>`).join('')}
<a href="#" style="display:block;margin-top:3000px">Far link</a>
</main><script>function apply(){ if (document.getElementById('c').value.trim()==='SPRING20') document.getElementById('total').textContent='Total $64.00' }</script>`

/**
 * Reached B7 speed budgets held as a build test (MUST 3): only rows that both catch a real regression back toward
 * pre-B7 polling / serial walks / quadratic formatting and keep generous headroom (~2.3x–3x) so the loaded Linux
 * gate does not flake. Rows whose timing is dominated by honoured caller waits (120 ms ACT settle) live in the bench.
 */
export const BROWSER_SPEED_BUDGETS = {
  afterDomP50Ms: 320,
  openToFirstReadP50Ms: 340,
  frameChoreP50Ms: 710,
  largeTreeFormatMs: 80
} as const

const APP_SHELL = `<!doctype html><title>App shell</title><style>html,body{margin:0;height:100vh;overflow:hidden}#list{height:100vh;overflow:auto}#list a{display:block;height:30px;line-height:30px}</style><div id="list">${Array.from({ length: 300 }, (_, i) => `<a href="#row-${i + 1}">Row ${i + 1}</a>`).join('')}</div>`

const bin = findChromium()
const d = bin && process.platform === 'linux' ? describe : describe.skip

const p50 = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!

d('the shared reader on a real page', () => {
  let root: string
  let browser: BoxChromium
  let site: TestSite
  let cdp: Cdp
  let sid: string
  const book = new IndexBook()
  const page = (): ActPage => ({ link: cdp as CdpLink, sid, oopifs: new Map(), book, page: 'p1', history: { back: () => false, forward: () => false, reload: () => {} } })
  const read = (o: { full?: boolean } = {}) => readPage(cdp as CdpLink, sid, new Map(), book, { page: 'p1', label: () => 'p1 · shop', others: [], ...o })

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'tc-reader-'))
    browser = testBrowser(root, bin!, { pid: false, headed: false }).browser
    site = await serveTestSite({ ...SITE_PAGES, '/': SHOP, '/appshell': APP_SHELL, '/next': '<!doctype html><title>Next</title><h1>Next page</h1>', '/paid': '<!doctype html><title>Paid</title><h1>Thanks for the payment</h1>' })
    cdp = await Cdp.open(await browser.endpoint())
    trackLink(cdp as CdpLink)
    const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' })
    sid = (await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })).sessionId
    await Promise.all(['Page.enable', 'Network.enable', 'DOM.enable', 'Accessibility.enable', 'Runtime.enable'].map((m) => cdp.send(m, {}, sid)))
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, sid)
  }, 60_000)

  afterAll(async () => {
    cdp?.close()
    await browser?.stop?.()
    await site?.close()
    rmSync(root, { recursive: true, force: true })
  })

  it('checks a change in two calls: the first read, then one act and its diff', async () => {
    const t0 = performance.now()
    await cdp.send('Page.navigate', { url: site.url }, sid)
    await settle(cdp, sid, { minMs: 0, quietMs: 150, maxMs: 8_000 })
    const first = await read()
    const openMs = performance.now() - t0
    const lines = parseObservation(first.text).lines
    const coupon = lines.find((l) => l.type === 'element' && l.name === 'Coupon' && l.role === 'input')
    const apply = lines.find((l) => l.type === 'element' && l.role === 'button' && l.name === 'Apply')
    expect(coupon && apply).toBeTruthy()
    // the visible clip: the far link is three screens down and more, so it is cut and counted
    expect(first.text).not.toContain('Far link')
    expect(first.below).toBeGreaterThan(0)
    // typical page well under the 1,500-token budget (bytes ÷ 4)
    expect(Buffer.byteLength(first.text) / 4).toBeLessThan(1_500)

    const a0 = performance.now()
    await runStep(page(), { do: 'fill', ref: (coupon as { index: number }).index, text: 'SPRING20' })
    await runStep(page(), { do: 'click', ref: (apply as { index: number }).index })
    const dispatchMs = performance.now() - a0
    await settle(cdp, sid, { minMs: 0, quietMs: 120, maxMs: 1_500 })
    const after = await read()
    const actMs = performance.now() - a0
    const diff = diffObservation(first.text, after.text)
    expect(diff.kind).toBe('diff')
    expect(diff.text).toContain('$64.00')
    expect(Buffer.byteLength(diff.text) / 4).toBeLessThan(300)
    console.log(`[reader timings] open→first read ${openMs.toFixed(0)} ms · act dispatch ${dispatchMs.toFixed(0)} ms · act with settle and read ${actMs.toFixed(0)} ms · first read ${first.text.length} B · diff ${diff.text.length} B`)
  }, 30_000)

  it('reads fast enough: the engine side of a read', async () => {
    const times: number[] = []
    for (let i = 0; i < 9; i++) times.push((await read()).ms)
    console.log(`[reader timings] read p50 ${p50(times)} ms over ${times.length}`)
    expect(p50(times)).toBeLessThan(500)
  })

  it('holds the B7 speed pass budgets on shop open, cross-site frame, and 2,000-row formatting', async () => {
    const afterDom: number[] = []
    const openMs: number[] = []
    const frameMs: number[] = []
    for (let i = 0; i < 5; i++) {
      const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' })
      const { sessionId: tabSid } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
      await Promise.all(['Page.enable', 'Network.enable', 'DOM.enable', 'Accessibility.enable', 'Runtime.enable'].map((m) => cdp.send(m, {}, tabSid)))
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, tabSid)
      const tabBook = new IndexBook()
      const tabRead = () => readPage(cdp as CdpLink, tabSid, new Map(), tabBook, { page: `b${i}`, label: () => `b${i} · shop`, others: [] })
      let dom = 0
      const offDom = cdp.on('Page.domContentEventFired', (_, s) => { if (s === tabSid) dom = performance.now() })
      const t0 = performance.now()
      await cdp.send('Page.navigate', { url: site.url }, tabSid)
      await settle(cdp, tabSid, { minMs: 0, quietMs: 150, maxMs: 8_000 })
      const first = await tabRead()
      offDom()
      expect(dom).toBeGreaterThan(0)
      expect(first.text).toContain('Checkout')
      afterDom.push(performance.now() - dom)
      openMs.push(performance.now() - t0)
      await cdp.send('Target.closeTarget', { targetId })
    }
    for (let i = 0; i < 5; i++) {
      const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' })
      const { sessionId: tabSid } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
      const oopifs = new Map<string, string>()
      const off = cdp.on('Target.attachedToTarget', (p, parent) => {
        if (parent === tabSid) oopifs.set(String((p.targetInfo as { targetId: string }).targetId), String(p.sessionId))
      })
      await Promise.all([
        cdp.send('Page.enable', {}, tabSid),
        cdp.send('Network.enable', {}, tabSid),
        cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, tabSid)
      ])
      const tabBook = new IndexBook()
      const tabPage: ActPage = { link: cdp as CdpLink, sid: tabSid, oopifs, book: tabBook, page: targetId, history: { back: () => false, forward: () => false, reload: () => {} } }
      const tabRead = () => readPage(cdp as CdpLink, tabSid, oopifs, tabBook, { page: targetId, label: () => 'f · frame', others: [] })
      const f0 = performance.now()
      await cdp.send('Page.navigate', { url: `${site.url}/frames` }, tabSid)
      await settle(cdp, tabSid, { minMs: 0, quietMs: 150, maxMs: 8_000 })
      const first = await tabRead()
      const refOf = (label: string): number => Number(/\[(\d+)\]/.exec(first.text.split('\n').find((l) => l.includes(label)) ?? '')?.[1])
      await runStep(tabPage, { do: 'fill', ref: refOf('Card name'), text: 'Test' })
      await runStep(tabPage, { do: 'click', ref: refOf('Pay now') })
      await settle(cdp, tabSid, { minMs: 0, quietMs: 120, maxMs: 1_500 })
      expect((await tabRead()).text).toContain('Thanks for the payment')
      frameMs.push(performance.now() - f0)
      off()
      await cdp.send('Target.closeTarget', { targetId })
    }
    // 2,000-row AX tree + budget truncation (pre-B7 quadratic observationText took ~94 ms; B7 takes ~10–25 ms)
    const childIds = Array.from({ length: 2_000 }, (_, i) => `r${i}`)
    const hugeNodes: AxNode[] = [
      { nodeId: 'root', role: { value: 'RootWebArea' }, name: { value: 'Huge' }, childIds },
      ...childIds.map((id, i) => ({
        nodeId: id,
        backendDOMNodeId: i + 10,
        role: { value: 'link' },
        name: { value: `Row ${i} — pipeline configuration option details for item ${i}` }
      }))
    ]
    const formatSamples: number[] = []
    for (let i = 0; i < 3; i++) {
      const f0 = performance.now()
      const tree = readTree(hugeNodes, new IndexBook(), { page: 'huge', passwords: new Set() })
      const out = observationText({ app: 'huge', window: 'Huge', width: 1280, height: 800, loading: false, others: [] }, tree, null, 23_500)
      expect(out.text).toContain('Row 0')
      formatSamples.push(performance.now() - f0)
    }
    const stats = {
      afterDom: Math.round(p50(afterDom)),
      openToFirstRead: Math.round(p50(openMs)),
      frameChore: Math.round(p50(frameMs)),
      largeTreeFormat: Math.round(p50(formatSamples))
    }
    console.log('[reader speed row]', stats)
    expect(stats.afterDom).toBeLessThanOrEqual(BROWSER_SPEED_BUDGETS.afterDomP50Ms)
    expect(stats.openToFirstRead).toBeLessThanOrEqual(BROWSER_SPEED_BUDGETS.openToFirstReadP50Ms)
    expect(stats.frameChore).toBeLessThanOrEqual(BROWSER_SPEED_BUDGETS.frameChoreP50Ms)
    expect(stats.largeTreeFormat).toBeLessThanOrEqual(BROWSER_SPEED_BUDGETS.largeTreeFormatMs)
  }, 30_000)

  it('clips an app-shell page with a 100vh body and a scrolled inner overflow:auto list', async () => {
    const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' })
    const { sessionId: tabSid } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
    try {
      await Promise.all(['Page.enable', 'Network.enable', 'DOM.enable', 'Accessibility.enable', 'Runtime.enable'].map((m) => cdp.send(m, {}, tabSid)))
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, tabSid)
      await cdp.send('Page.navigate', { url: `${site.url}/appshell` }, tabSid)
      await settle(cdp as CdpLink, tabSid, { minMs: 0, quietMs: 150, maxMs: 4_000 })
      // Scroll inner overflow:auto container to Row 150 (149 * 30 px = 4470 px) while document.scrollHeight stays 800 px.
      await cdp.send('Runtime.evaluate', { expression: 'document.getElementById("list").scrollTop = 149 * 30' }, tabSid)
      const res = await readPage(cdp as CdpLink, tabSid, new Map(), new IndexBook(), { page: 'app', label: () => 'app · shell', others: [] })
      expect(res.below).toBeGreaterThan(0)
      expect(res.text).toContain('"Row 150"')
      expect(res.text).not.toContain('"Row 1"')
    } finally {
      await cdp.send('Target.closeTarget', { targetId })
    }
  }, 15_000)

  it('dots a password out of everything the thread reads, the page echoing it included', async () => {
    const r = await read()
    const pw = parseObservation(r.text).lines.find((l) => l.type === 'element' && l.role === 'password') as { index: number }
    expect(pw).toBeTruthy()
    await runStep(page(), { do: 'type', ref: pw.index, text: 'hunter22secret' })
    const again = await read({ full: true })
    expect(again.text).not.toContain('hunter22secret')
    expect(again.text).toContain('You typed ••••••••')
  })

  it('says a stale ref is gone, and the ref of a page that navigated never comes back', async () => {
    const r = await read()
    const next = parseObservation(r.text).lines.find((l) => l.type === 'element' && l.name === 'Next') as { index: number }
    await runStep(page(), { do: 'click', ref: next.index })
    await settle(cdp, sid, { minMs: 50, quietMs: 150, maxMs: 4_000 })
    book.forget('p1:')
    await expect(runStep(page(), { do: 'click', ref: next.index })).rejects.toThrow(/stale: \[\d+\] is gone; read again/)
    const fresh = await read()
    expect(fresh.text).toContain('Next page')
    const indices = parseObservation(fresh.text).lines.flatMap((l) => (l.type === 'element' ? [l.index] : []))
    expect(indices.every((i) => i > next.index)).toBe(true)
  })
})
