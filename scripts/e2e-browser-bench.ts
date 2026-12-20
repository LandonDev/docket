/**
 * The browser bench (plan r7-browser §9; docs/agents/browser.md "The bench"), B1's part: the engine's own legs and the
 * bytes a thread is given, on a real Chromium, for chore 1 (the shop's coupon, checked in two calls) and chore 9 (he
 * takes the page over and hands it back: the thread is refused meanwhile, and its refs die). B7's speed pass measures
 * against this; each later slice adds its chores, and the real-thread runs (a model doing the chore) join it in B7.
 *
 *   bun --preload ./scripts/lib/electron-stub.ts scripts/e2e-browser-bench.ts [--runs 10] [--out bench.json]
 *
 * It drives the box's Chromium over the private debugging pipe (the box's reader path). On a Mac the desktop engine's own path
 * (Electron's debugger) is measured by B0 and B7 in a scratch app; the reader code is the same.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { diffObservation } from '../src/shared/computer/diff'
import { parseObservation } from '../src/shared/computer/observation'
import { SessionControl } from '../src/main/server/browser/control'
import { runStep, type ActPage } from '../src/main/server/browser/reader/act'
import type { CdpLink } from '../src/main/server/browser/reader/link'
import { readPage } from '../src/main/server/browser/reader/read'
import { settle } from '../src/main/server/browser/reader/settle'
import { IndexBook } from '../src/main/server/browser/box/ax'
import { Cdp } from '../src/main/server/browser/box/cdp'
import { findChromium } from '../src/main/server/browser/box/chromium'
import { SITE_PAGES, serveTestSite } from '../src/main/server/browser/box/testSite'
import { testBrowser } from '../src/main/server/browser/box/testTools'

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? (process.argv[i + 1] ?? fallback) : fallback
}
const RUNS = Number(arg('runs', '10'))
const OUT = arg('out', '')

/** The shop (look A's checkout, the plan's scripts/fixtures/browser-shop in small): a coupon that takes SPRING20. */
const SHOP = `<!doctype html><title>Checkout</title><main><h1>Checkout</h1>
<p>Linen apron <span>$48.00</span></p><p>Oak spoon set <span>$32.00</span></p>
<label>Coupon <input aria-label="Coupon" id="c"></label><button onclick="apply()">Apply</button>
<p>Subtotal $80.00</p><p id="t">Total $80.00</p><button>Pay now</button>
${Array.from({ length: 40 }, (_, i) => `<p>Shipping note ${i}</p>`).join('')}</main>
<script>function apply(){ if (document.getElementById('c').value.trim()==='SPRING20') document.getElementById('t').textContent='Total $64.00' }</script>`

const q = (xs: number[], at: number): number => Math.round([...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * at))]!)

async function main(): Promise<void> {
  const bin = findChromium()
  if (!bin) throw new Error('no Chromium here: run on the box, or install one')
  const root = mkdtempSync(join(tmpdir(), 'tc-browser-bench-'))
  const browser = testBrowser(root, bin, { pid: false, headed: false }).browser
  const site = await serveTestSite({ ...SITE_PAGES, '/': SHOP, '/paid': '<h1>Thanks for the payment</h1>' })
  const cdp = await Cdp.open(await browser.endpoint())
  const legs = { frame: [] as number[], afterDom: [] as number[], open: [] as number[], read: [] as number[], dispatch: [] as number[], act: [] as number[], firstBytes: [] as number[], diffBytes: [] as number[] }
  let calls = 0
  let passed = 0
  try {
    for (let run = 0; run < RUNS; run++) {
      const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' })
      const sid = (await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })).sessionId
      await Promise.all(['Page.enable', 'DOM.enable', 'Accessibility.enable', 'Runtime.enable'].map((m) => cdp.send(m, {}, sid)))
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, sid)
      const book = new IndexBook()
      const link = cdp as CdpLink
      const read = () => readPage(link, sid, new Map(), book, { page: 'p1', label: () => 'p1 · shop', others: [] })
      const page: ActPage = { link, sid, oopifs: new Map(), book, page: 'p1', history: { back: () => false, forward: () => false, reload: () => {} } }

      // call 1: browser_open, its first read in the answer
      let dom = 0
      const off = cdp.on('Page.domContentEventFired', (_, session) => { if (session === sid) dom = performance.now() })
      const t0 = performance.now()
      await cdp.send('Page.navigate', { url: site.url }, sid)
      await settle(link, sid, { minMs: 0, quietMs: 150, maxMs: 8_000 })
      const first = await read()
      off()
      if (!dom) throw Error('No DOMContentLoaded on the shop')
      legs.afterDom.push(performance.now() - dom)
      legs.open.push(performance.now() - t0)
      legs.read.push(first.ms)
      legs.firstBytes.push(Buffer.byteLength(first.text))
      const lines = parseObservation(first.text).lines
      const ref = (name: string, role: string): number => (lines.find((l) => l.type === 'element' && l.name === name && l.role === role) as { index: number }).index

      // call 2: browser_act, fill and click, then the diff
      const a0 = performance.now()
      await runStep(page, { do: 'fill', ref: ref('Coupon', 'input'), text: 'SPRING20' })
      await runStep(page, { do: 'click', ref: ref('Apply', 'button') })
      legs.dispatch.push(performance.now() - a0)
      await settle(link, sid, { minMs: 0, quietMs: 120, maxMs: 1_500 })
      const after = await read()
      const diff = diffObservation(first.text, after.text)
      legs.act.push(performance.now() - a0)
      legs.diffBytes.push(Buffer.byteLength(diff.text))
      calls += 2
      if (diff.text.includes('$64.00')) passed++

      // chore 9: he takes the page over; the thread is refused; he hands it back and its refs are renewed
      const control = new SessionControl('t1')
      await control.take('window-1')
      const refused = await control.agent('t1', async () => 'read').then(
        () => false,
        (e: { reason?: string }) => e.reason === 'ownerDrives'
      )
      // The fixture owner types into a password field. Its value also appears in a text node.
      await cdp.send('Runtime.evaluate', { expression: "document.body.innerHTML = '<input type=password oninput=out.textContent=this.value><p id=out></p>'; document.querySelector('input').focus()" }, sid)
      const password = 'bench-password-' + run
      await cdp.send('Input.insertText', { text: password }, sid)
      await control.release('window-1')
      book.forget('p1:')
      const stale = await runStep(page, { do: 'click', ref: ref('Apply', 'button') }).then(
        () => false,
        (e: Error) => /stale/.test(e.message)
      )
      if (!refused || !stale) throw new Error('chore 9 failed: the thread was not refused while he drove, or its refs outlived the hand back')
      const returned = await read()
      if (!returned.secrets.includes(password) || returned.text.includes(password)) throw Error('chore 9: password masking failed')
      await cdp.send('Target.closeTarget', { targetId })
    }
    // Chore 2 exercises the reader on the local cross-site fixture. Like the service tests, this uses
    // testBrowser without a production preview grant, which would deliberately block its second host.
    for (let run = 0; run < RUNS; run++) {
      const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' })
      const { sessionId: sid } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
      const oopifs = new Map<string, string>()
      const off = cdp.on('Target.attachedToTarget', (p, parent) => {
        if (parent === sid) oopifs.set(String((p.targetInfo as { targetId: string }).targetId), String(p.sessionId))
      })
      await cdp.send('Page.enable', {}, sid)
      await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sid)
      const book = new IndexBook()
      const page: ActPage = { link: cdp, sid, oopifs, book, page: targetId, history: { back: () => false, forward: () => false, reload: () => {} } }
      const read = () => readPage(cdp, sid, oopifs, book, { page: targetId, label: () => 'p1 · frame', others: [] })
      const start = performance.now()
      await cdp.send('Page.navigate', { url: site.url + '/frames' }, sid)
      await settle(cdp, sid, { minMs: 0, quietMs: 150, maxMs: 8000 })
      const first = await read()
      const ref = (label: string) => Number(/\[(\d+)\]/.exec(first.text.split('\n').find((l) => l.includes(label)) ?? '')?.[1])
      await runStep(page, { do: 'fill', ref: ref('Card name'), text: 'Test' })
      await runStep(page, { do: 'click', ref: ref('Pay now') })
      await settle(cdp, sid, { minMs: 0, quietMs: 120, maxMs: 1500 })
      if (!(await read()).text.includes('Thanks for the payment') || site.posts.length !== run + 1) throw Error('chore 2 failed')
      legs.frame.push(performance.now() - start)
      off()
      await cdp.send('Target.closeTarget', { targetId })
    }
  } finally {
    cdp.close()
    await browser.stop()
    await site.close()
    rmSync(root, { recursive: true, force: true })
  }
  const result = {
    at: new Date().toISOString(),
    runs: RUNS,
    chore1: { passed, of: RUNS, callsPerCheck: calls / RUNS, budget: { calls: 2 } },
    chore2: { passed: legs.frame.length, callsPerCheck: 2, ms: { p50: q(legs.frame, 0.5), p95: q(legs.frame, 0.95) } },
    chore9: { passed: RUNS },
    ms: {
      afterDom: { p50: q(legs.afterDom, 0.5), p95: q(legs.afterDom, 0.95) },
      openToFirstRead: { p50: q(legs.open, 0.5), p95: q(legs.open, 0.95), budget: 'first read ≤ 300 ms after DOMContentLoaded' },
      read: { p50: q(legs.read, 0.5), p95: q(legs.read, 0.95), budget: 'p50 ≤ 100' },
      actDispatch: { p50: q(legs.dispatch, 0.5), p95: q(legs.dispatch, 0.95), budget: 'p50 ≤ 50' },
      actWithSettleAndRead: { p50: q(legs.act, 0.5), p95: q(legs.act, 0.95), budget: 'p50 ≤ 300, p95 ≤ 1000' }
    },
    tokens: {
      firstRead: { p50: q(legs.firstBytes, 0.5) / 4, budget: 1_500 },
      afterAct: { p50: q(legs.diffBytes, 0.5) / 4, budget: 300 }
    }
  }
  console.log(JSON.stringify(result, null, 2))
  if (OUT) writeFileSync(OUT, `${JSON.stringify(result, null, 2)}\n`)
  if (passed !== RUNS) process.exitCode = 1
}

void main().catch((err) => {
  console.error(err)
  process.exit(1)
})
