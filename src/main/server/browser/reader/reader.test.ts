import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { diffObservation } from '@shared/computer/diff'
import { parseObservation } from '@shared/computer/observation'
import { IndexBook } from '../../work/browser/box/ax'
import { Cdp } from '../../work/browser/box/cdp'
import { type BoxChromium, findChromium } from '../../work/browser/box/chromium'
import { serveTestSite, type TestSite } from '../../work/browser/box/testSite'
import { testBrowser } from '../../work/browser/box/testTools'
import { runStep, type ActPage } from './act'
import type { CdpLink } from './link'
import { readPage } from './read'
import { settle } from './settle'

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
    site = await serveTestSite({ '/': SHOP, '/next': '<!doctype html><title>Next</title><h1>Next page</h1>' })
    cdp = await Cdp.open(await browser.endpoint())
    const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' })
    sid = (await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })).sessionId
    await Promise.all(['Page.enable', 'DOM.enable', 'Accessibility.enable', 'Runtime.enable'].map((m) => cdp.send(m, {}, sid)))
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
