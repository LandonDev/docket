import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { parseObservation } from '@shared/computer/observation'
import { COMPUTER_WAIT } from '@shared/computer/protocol'
import { IndexBook } from '../box/ax'
import { Cdp } from '../box/cdp'
import { type BoxChromium, findChromium } from '../box/chromium'
import { testBrowser } from '../box/testTools'
import { runStep, type ActPage } from './act'
import type { CdpLink } from './link'
import { readPage } from './read'
import { settle, trackLink } from './settle'

/**
 * Wall tests for the B7 speed pass on real Chromium:
 * - event-driven network-aware `settle` waits for delayed subresources, slow fetches (100 ms & 300 ms),
 *   no-network timer renders (80 ms), slow form POSTs under COMPUTER_WAIT.action (600 ms), and live DOM mutations;
 * - respects `maxMs`, cancels promptly on abort, does not stall on CSS `style` spinners, exits promptly with
 *   `busy-max` on continuous text tickers, and resists page tampering via its isolated world;
 * - `act`'s fast live hit-test path still refuses an overlaid control and an embedded plugin while allowing
 *   a click on a nested child node inside the target button.
 */

const GIF_1X1 = Buffer.from('47494638396101000100800000ffffff00000021f90401000000002c00000000010001000002024401003b', 'hex')
const bin = findChromium()
const d = bin && process.platform === 'linux' ? describe : describe.skip

d('settle and hit-test walls on real Chromium', () => {
  let root: string
  let browser: BoxChromium
  let cdp: Cdp
  let server: Server
  let baseUrl: string

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'tc-settle-wall-'))
    browser = testBrowser(root, bin!, { pid: false, headed: false }).browser
    server = createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1')
      const path = u.pathname
      if (path === '/slow-subresource') {
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end(`<!doctype html><title>Slow subresource</title><main><p id="out">loading</p><img src="/slow.gif" onload="document.getElementById('out').textContent='Slow image ready'"></main>`)
        return
      }
      if (path === '/post-load-banner') {
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end(`<!doctype html><title>Post-load banner</title><main><h1>Welcome</h1></main>
<script>window.addEventListener('load', () => { setTimeout(() => { const d = document.createElement('div'); d.textContent = 'Cookie banner ready'; document.querySelector('main').appendChild(d); }, 100); });</script>`)
        return
      }
      if (path === '/slow.gif') {
        setTimeout(() => {
          res.writeHead(200, { 'content-type': 'image/gif', 'cache-control': 'no-store' })
          res.end(GIF_1X1)
        }, 250)
        return
      }
      if (path === '/slow-json') {
        const ms = Number(u.searchParams.get('ms') ?? '100')
        setTimeout(() => {
          res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' })
          res.end(`Fetched reply ${ms}`)
        }, ms)
        return
      }
      if (path === '/fetch-click') {
        const ms = Number(u.searchParams.get('ms') ?? '100')
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end(`<!doctype html><title>Fetch click</title><main>
  <button id="go" type="button" onclick="fetch('/slow-json?ms=${ms}').then(r=>r.text()).then(t=>{document.getElementById('out').textContent=t})">Load data</button>
  <p id="out">idle</p>
</main>`)
        return
      }
      if (path === '/timer-click') {
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end(`<!doctype html><title>Timer click</title><main>
  <button id="go" type="button" onclick="setTimeout(()=>{document.getElementById('out').textContent='Timer reply 80'},80)">Render later</button>
  <p id="out">idle</p>
</main>`)
        return
      }
      if (path === '/disable-then-timer') {
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end(`<!doctype html><title>Disable then timer</title><main>
  <button id="go" type="button" onclick="this.disabled=true;this.textContent='Saving...';setTimeout(()=>{const p=document.createElement('p');p.textContent='Saved after 80';document.querySelector('main').appendChild(p)},80)">Save item</button>
</main>`)
        return
      }
      if (path === '/fetch-then-timer') {
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end(`<!doctype html><title>Fetch then timer</title><main>
  <button id="go" type="button" onclick="fetch('/slow-json?ms=20').then(r=>r.text()).then(()=>{setTimeout(()=>{document.getElementById('out').textContent='Delayed after fetch'},80)})">Fetch then render</button>
  <p id="out">idle</p>
</main>`)
        return
      }
      if (path === '/subframe-child') {
        res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' })
        res.end('<!doctype html><p>child frame</p>')
        return
      }
      if (path === '/iframe-reload-act') {
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end(`<!doctype html><title>Iframe reload act</title><main>
  <button id="go" type="button" onclick="document.getElementById('f').src='/subframe-child?r=2';setTimeout(()=>{document.getElementById('out').textContent='Main updated at 80'},80)">Reload frame</button>
  <iframe id="f" src="/subframe-child?r=1" style="width:120px;height:40px"></iframe>
  <p id="out">idle</p>
</main>`)
        return
      }
      if (path === '/post-form') {
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end(`<!doctype html><title>Post form</title><main>
  <form method="POST" action="/slow-post"><input name="q" value="ok"><button type="submit">Submit form</button></form>
</main>`)
        return
      }
      if (path === '/slow-post') {
        setTimeout(() => {
          res.writeHead(200, { 'content-type': 'text/html' })
          res.end('<!doctype html><title>Posted</title><main><h1>Form posted ok</h1></main>')
        }, 600)
        return
      }
      if (path === '/mutating') {
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end(`<!doctype html><title>Mutating</title><main><ul id="u"></ul><p id="s">pending</p></main>
<script>
  let n = 0;
  const step = () => {
    n++;
    const li = document.createElement('li');
    li.textContent = 'item ' + n;
    document.getElementById('u').appendChild(li);
    if (n < 8) setTimeout(step, 25);
    else document.getElementById('s').textContent = 'Mutation done';
  };
  setTimeout(step, 5);
</script>`)
        return
      }
      if (path === '/forever') {
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end(`<!doctype html><title>Forever</title><main><p id="tick">0</p></main>
<script>let n = 0; const bump = () => { document.getElementById('tick').textContent = String(++n); }; setInterval(bump, 10);</script>`)
        return
      }
      if (path === '/spinner') {
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end(`<!doctype html><title>Spinner</title><main><div id="spin" style="width:20px;height:20px"></div><p>Ready with spinner</p></main>
<script>let d = 0; setInterval(() => { d = (d + 15) % 360; document.getElementById('spin').style.transform = 'rotate(' + d + 'deg)'; }, 10);</script>`)
        return
      }
      if (path === '/hostile') {
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end(`<!doctype html><title>Hostile</title><main><p id="out">initial</p><button id="go" type="button" onclick="window.__origSetTimeout(()=>{document.getElementById('out').textContent='Honest timer'},80)">Trigger</button></main>
<script>
  window.__origSetTimeout = window.setTimeout.bind(window);
  window.MutationObserver = undefined;
  window.setTimeout = (fn) => { fn(); return 0; };
  window.Promise = function FakePromise() { return { then(f){ f({ __tcSettle: 1, reason: 'quiet', ready: 'complete' }); } }; };
</script>`)
        return
      }
      if (path === '/hitwall') {
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end(`<!doctype html><title>Hit wall</title><main>
  <div style="position:relative;width:200px;height:40px">
    <button id="under" type="button" style="width:200px;height:40px">Covered</button>
    <button id="over" type="button" style="position:absolute;inset:0">Blocker</button>
  </div>
  <button id="nested" type="button" style="width:200px;height:40px" onclick="document.getElementById('out').textContent='Nested ok'"><span>Nested go</span></button>
  <embed id="plug" src="data:application/octet-stream,x" type="application/x-test-plugin" style="display:block;width:160px;height:40px">
  <p id="out">idle</p>
</main>`)
        return
      }
      res.writeHead(404).end('not found')
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`
    cdp = await Cdp.open(await browser.endpoint())
    trackLink(cdp as CdpLink)
  }, 60_000)

  afterAll(async () => {
    cdp?.close()
    await browser?.stop?.()
    await new Promise<void>((done) => server?.close(() => done()))
    rmSync(root, { recursive: true, force: true })
  })

  async function openTab(): Promise<{ targetId: string; sid: string; close: () => Promise<void> }> {
    const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' })
    const { sessionId: sid } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
    await Promise.all(['Page.enable', 'Network.enable', 'DOM.enable', 'Accessibility.enable', 'Runtime.enable'].map((m) => cdp.send(m, {}, sid)))
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, sid)
    return { targetId, sid, close: () => cdp.send('Target.closeTarget', { targetId }).then(() => undefined) }
  }

  it('never reports settled while a delayed subresource is still loading', async () => {
    const tab = await openTab()
    try {
      await cdp.send('Page.navigate', { url: `${baseUrl}/slow-subresource` }, tab.sid)
      // Time ONLY settle(): HTML returns immediately while /slow.gif delays window.load by 250 ms.
      const t0 = performance.now()
      const rep = await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 150, maxMs: 4_000 })
      const elapsed = performance.now() - t0
      expect(rep.settled).toBe(true)
      expect(rep.reason).toBe('quiet')
      expect(elapsed).toBeGreaterThanOrEqual(200)
      const read = await readPage(cdp as CdpLink, tab.sid, new Map(), new IndexBook(), { page: 'p1', label: () => 'p1', others: [] })
      expect(read.text).toContain('Slow image ready')
    } finally {
      await tab.close()
    }
  }, 15_000)

  it('waits for a banner appended 100 ms after window.load on open', async () => {
    const tab = await openTab()
    try {
      await cdp.send('Page.navigate', { url: `${baseUrl}/post-load-banner` }, tab.sid)
      const rep = await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 150, maxMs: 8_000, justLoaded: true })
      expect(rep.settled).toBe(true)
      expect(rep.reason).toBe('quiet')
      const read = await readPage(cdp as CdpLink, tab.sid, new Map(), new IndexBook(), { page: 'p1', label: () => 'p1', others: [] })
      expect(read.text).toContain('Cookie banner ready')
    } finally {
      await tab.close()
    }
  }, 15_000)

  it('waits for a slow fetch (100 ms and 300 ms) triggered by a click under ACT settle', async () => {
    for (const ms of [100, 300]) {
      const tab = await openTab()
      try {
        await cdp.send('Page.navigate', { url: `${baseUrl}/fetch-click?ms=${ms}` }, tab.sid)
        await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 150, maxMs: 4_000 })
        const book = new IndexBook()
        const first = await readPage(cdp as CdpLink, tab.sid, new Map(), book, { page: 'p1', label: () => 'p1', others: [] })
        const btn = parseObservation(first.text).lines.find((l) => l.type === 'element' && l.name === 'Load data') as { index: number }
        const page: ActPage = { link: cdp as CdpLink, sid: tab.sid, oopifs: new Map(), book, page: 'p1', history: { back: () => false, forward: () => false, reload: () => {} } }
        await runStep(page, { do: 'click', ref: btn.index })
        const rep = await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 120, maxMs: 1_500 })
        expect(rep.settled).toBe(true)
        const after = await readPage(cdp as CdpLink, tab.sid, new Map(), book, { page: 'p1', label: () => 'p1', others: [] })
        expect(after.text).toContain(`Fetched reply ${ms}`)
      } finally {
        await tab.close()
      }
    }
  }, 15_000)

  it('waits for a click that renders after setTimeout(..., 80) with no network', async () => {
    const tab = await openTab()
    try {
      await cdp.send('Page.navigate', { url: `${baseUrl}/timer-click` }, tab.sid)
      await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 150, maxMs: 4_000 })
      const book = new IndexBook()
      const first = await readPage(cdp as CdpLink, tab.sid, new Map(), book, { page: 'p1', label: () => 'p1', others: [] })
      const btn = parseObservation(first.text).lines.find((l) => l.type === 'element' && l.name === 'Render later') as { index: number }
      const page: ActPage = { link: cdp as CdpLink, sid: tab.sid, oopifs: new Map(), book, page: 'p1', history: { back: () => false, forward: () => false, reload: () => {} } }
      await runStep(page, { do: 'click', ref: btn.index })
      const rep = await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 120, maxMs: 1_500 })
      expect(rep.settled).toBe(true)
      const after = await readPage(cdp as CdpLink, tab.sid, new Map(), book, { page: 'p1', label: () => 'p1', others: [] })
      expect(after.text).toContain('Timer reply 80')
    } finally {
      await tab.close()
    }
  }, 15_000)

  it('waits full ACT quiet after an immediate disabled change followed by an 80 ms result', async () => {
    const tab = await openTab()
    try {
      await cdp.send('Page.navigate', { url: `${baseUrl}/disable-then-timer` }, tab.sid)
      await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 150, maxMs: 4_000 })
      const book = new IndexBook()
      const first = await readPage(cdp as CdpLink, tab.sid, new Map(), book, { page: 'p1', label: () => 'p1', others: [] })
      const btn = parseObservation(first.text).lines.find((l) => l.type === 'element' && l.name === 'Save item') as { index: number }
      const page: ActPage = { link: cdp as CdpLink, sid: tab.sid, oopifs: new Map(), book, page: 'p1', history: { back: () => false, forward: () => false, reload: () => {} } }
      await runStep(page, { do: 'click', ref: btn.index })
      const rep = await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 120, maxMs: 1_500 })
      expect(rep.settled).toBe(true)
      const after = await readPage(cdp as CdpLink, tab.sid, new Map(), book, { page: 'p1', label: () => 'p1', others: [] })
      expect(after.text).toContain('Saved after 80')
    } finally {
      await tab.close()
    }
  }, 15_000)

  it('waits full ACT quiet after a 20 ms fetch followed by an 80 ms timer render', async () => {
    const tab = await openTab()
    try {
      await cdp.send('Page.navigate', { url: `${baseUrl}/fetch-then-timer` }, tab.sid)
      await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 150, maxMs: 4_000 })
      const book = new IndexBook()
      const first = await readPage(cdp as CdpLink, tab.sid, new Map(), book, { page: 'p1', label: () => 'p1', others: [] })
      const btn = parseObservation(first.text).lines.find((l) => l.type === 'element' && l.name === 'Fetch then render') as { index: number }
      const page: ActPage = { link: cdp as CdpLink, sid: tab.sid, oopifs: new Map(), book, page: 'p1', history: { back: () => false, forward: () => false, reload: () => {} } }
      await runStep(page, { do: 'click', ref: btn.index })
      const rep = await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 120, maxMs: 1_500 })
      expect(rep.settled).toBe(true)
      const after = await readPage(cdp as CdpLink, tab.sid, new Map(), book, { page: 'p1', label: () => 'p1', others: [] })
      expect(after.text).toContain('Delayed after fetch')
    } finally {
      await tab.close()
    }
  }, 15_000)

  it('does not let an iframe reload during an act shorten the quiet wait', async () => {
    const tab = await openTab()
    try {
      await cdp.send('Page.navigate', { url: `${baseUrl}/iframe-reload-act` }, tab.sid)
      await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 150, maxMs: 4_000 })
      const book = new IndexBook()
      const first = await readPage(cdp as CdpLink, tab.sid, new Map(), book, { page: 'p1', label: () => 'p1', others: [] })
      const btn = parseObservation(first.text).lines.find((l) => l.type === 'element' && l.name === 'Reload frame') as { index: number }
      const page: ActPage = { link: cdp as CdpLink, sid: tab.sid, oopifs: new Map(), book, page: 'p1', history: { back: () => false, forward: () => false, reload: () => {} } }
      await runStep(page, { do: 'click', ref: btn.index })
      const rep = await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 120, maxMs: 1_500 })
      expect(rep.settled).toBe(true)
      const after = await readPage(cdp as CdpLink, tab.sid, new Map(), book, { page: 'p1', label: () => 'p1', others: [] })
      expect(after.text).toContain('Main updated at 80')
    } finally {
      await tab.close()
    }
  }, 15_000)

  it('waits for a 600 ms form POST under COMPUTER_WAIT.action and lands on the result path', async () => {
    const tab = await openTab()
    try {
      await cdp.send('Page.navigate', { url: `${baseUrl}/post-form` }, tab.sid)
      await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 150, maxMs: 4_000 })
      const book = new IndexBook()
      const first = await readPage(cdp as CdpLink, tab.sid, new Map(), book, { page: 'p1', label: () => 'p1', others: [] })
      const btn = parseObservation(first.text).lines.find((l) => l.type === 'element' && l.name === 'Submit form') as { index: number }
      const page: ActPage = { link: cdp as CdpLink, sid: tab.sid, oopifs: new Map(), book, page: 'p1', history: { back: () => false, forward: () => false, reload: () => {} } }
      await runStep(page, { do: 'click', ref: btn.index })
      const rep = await settle(cdp as CdpLink, tab.sid, COMPUTER_WAIT.action)
      expect(rep.settled).toBe(true)
      const after = await readPage(cdp as CdpLink, tab.sid, new Map(), book, { page: 'p1', label: () => 'p1', others: [] })
      expect(new URL(after.url).pathname).toBe('/slow-post')
      expect(after.text).toContain('Form posted ok')
    } finally {
      await tab.close()
    }
  }, 15_000)

  it('never reports settled while the page is still mutating the DOM', async () => {
    const tab = await openTab()
    try {
      await cdp.send('Page.navigate', { url: `${baseUrl}/mutating` }, tab.sid)
      const rep = await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 120, maxMs: 3_000 })
      expect(rep.settled).toBe(true)
      expect(rep.reason).toBe('quiet')
      expect(rep.waitedMs).toBeGreaterThanOrEqual(160)
      const read = await readPage(cdp as CdpLink, tab.sid, new Map(), new IndexBook(), { page: 'p1', label: () => 'p1', others: [] })
      expect(read.text).toContain('Mutation done')
      expect(read.text).toContain('item 8')
    } finally {
      await tab.close()
    }
  }, 15_000)

  it('stops at its maxMs upper bound on a continuously mutating page', async () => {
    const tab = await openTab()
    try {
      await cdp.send('Page.navigate', { url: `${baseUrl}/forever` }, tab.sid)
      await new Promise((r) => setTimeout(r, 40))
      const rep = await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 120, maxMs: 220 })
      expect(rep.settled).toBe(false)
      expect(rep.reason).toBe('max')
      expect(rep.waitedMs).toBeGreaterThanOrEqual(190)
      expect(rep.waitedMs).toBeLessThan(1_000)
    } finally {
      await tab.close()
    }
  }, 15_000)

  it('does not stall on a CSS style spinner and exits promptly with busy-max on a continuous text ticker', async () => {
    const spinTab = await openTab()
    try {
      await cdp.send('Page.navigate', { url: `${baseUrl}/spinner` }, spinTab.sid)
      const rep = await settle(cdp as CdpLink, spinTab.sid, { minMs: 0, quietMs: 150, maxMs: 4_000 })
      expect(rep.settled).toBe(true)
      expect(rep.reason).toBe('quiet')
      expect(rep.waitedMs).toBeLessThan(1_000)
    } finally {
      await spinTab.close()
    }

    const tickTab = await openTab()
    try {
      await cdp.send('Page.navigate', { url: `${baseUrl}/forever` }, tickTab.sid)
      await new Promise((r) => setTimeout(r, 40))
      const rep = await settle(cdp as CdpLink, tickTab.sid, { minMs: 0, quietMs: 120, maxMs: 4_000 })
      expect(rep.settled).toBe(false)
      expect(rep.busy).toBe(true)
      expect(rep.reason).toBe('busy-max')
      expect(rep.waitedMs).toBeLessThan(1_200)
    } finally {
      await tickTab.close()
    }
  }, 15_000)

  it('runs in an isolated world so page tampering with MutationObserver, Promise, and setTimeout cannot spoof settle', async () => {
    const tab = await openTab()
    try {
      await cdp.send('Page.navigate', { url: `${baseUrl}/hostile` }, tab.sid)
      await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 150, maxMs: 4_000 })
      const book = new IndexBook()
      const first = await readPage(cdp as CdpLink, tab.sid, new Map(), book, { page: 'p1', label: () => 'p1', others: [] })
      const btn = parseObservation(first.text).lines.find((l) => l.type === 'element' && l.name === 'Trigger') as { index: number }
      const page: ActPage = { link: cdp as CdpLink, sid: tab.sid, oopifs: new Map(), book, page: 'p1', history: { back: () => false, forward: () => false, reload: () => {} } }
      await runStep(page, { do: 'click', ref: btn.index })
      const rep = await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 120, maxMs: 1_500 })
      expect(rep.settled).toBe(true)
      expect(rep.waitedMs).toBeGreaterThanOrEqual(80)
      const after = await readPage(cdp as CdpLink, tab.sid, new Map(), book, { page: 'p1', label: () => 'p1', others: [] })
      expect(after.text).toContain('Honest timer')
    } finally {
      await tab.close()
    }
  }, 15_000)

  it('cancels promptly when AbortSignal aborts', async () => {
    const tab = await openTab()
    try {
      await cdp.send('Page.navigate', { url: `${baseUrl}/forever` }, tab.sid)
      await new Promise((r) => setTimeout(r, 40))
      const ac = new AbortController()
      setTimeout(() => ac.abort(), 50)
      const rep = await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 120, maxMs: 3_000 }, ac.signal)
      expect(rep.settled).toBe(false)
      expect(rep.reason).toBe('cancelled')
      expect(rep.waitedMs).toBeLessThan(400)
    } finally {
      await tab.close()
    }
  }, 15_000)

  it('fast live hit-test path still refuses overlaid controls and embedded plugins while clicking nested children', async () => {
    const tab = await openTab()
    try {
      await cdp.send('Page.navigate', { url: `${baseUrl}/hitwall` }, tab.sid)
      await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 150, maxMs: 4_000 })
      const book = new IndexBook()
      const first = await readPage(cdp as CdpLink, tab.sid, new Map(), book, { page: 'p1', label: () => 'p1', others: [] })
      const lines = parseObservation(first.text).lines
      const refOf = (name: string): number => (lines.find((l) => l.type === 'element' && l.name === name) as { index: number }).index
      const page: ActPage = { link: cdp as CdpLink, sid: tab.sid, oopifs: new Map(), book, page: 'p1', history: { back: () => false, forward: () => false, reload: () => {} } }

      // Overlaid control must be refused, not clicked through
      await expect(runStep(page, { do: 'click', ref: refOf('Covered') })).rejects.toThrow(/covers|over|hit/i)

      // Coordinate click on an <embed> plugin must be refused
      const plugRect = await cdp.send<{ result: { value: { x: number; y: number } } }>(
        'Runtime.evaluate',
        { expression: '(() => { const r = document.getElementById("plug").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()', returnByValue: true },
        tab.sid
      )
      await expect(runStep(page, { do: 'click', x: plugRect.result.value.x, y: plugRect.result.value.y })).rejects.toThrow(/plugin/i)

      // Button whose hit point lands on a child <span> must still click via the landsOn fallback
      await runStep(page, { do: 'click', ref: refOf('Nested go') })
      await settle(cdp as CdpLink, tab.sid, { minMs: 0, quietMs: 120, maxMs: 1_500 })
      const after = await readPage(cdp as CdpLink, tab.sid, new Map(), book, { page: 'p1', label: () => 'p1', others: [] })
      expect(after.text).toContain('Nested ok')
    } finally {
      await tab.close()
    }
  }, 15_000)
})
