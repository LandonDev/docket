import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HeldComputerCall } from '../../computer/run'
import { type BoxChromium, findChromium } from '../box/chromium'
import { Cdp } from '../box/cdp'
import { serveTestSite, SITE_PAGES, type TestSite } from '../box/testSite'
import { testBrowser } from '../box/testTools'
import { BROWSER_WORDS } from '../words'

/**
 * A job's thread at the pane's pages (docs/agents/browser.md "A job's thread"): the engine, its reader and the hold's
 * reading are the real ones on a real Chromium; Electron's view stands in over that Chromium's own debugger.
 */

const h = vi.hoisted(() => ({ cdp: null as unknown, port: 0, sessions: 0 }))

vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events')
  class Contents extends Emitter {
    session = {}
    private sid = ''
    private gone = false
    private readonly ready: Promise<void>
    private readonly children = new Set<string>()
    navigationHistory = { canGoBack: () => false, canGoForward: () => false, goBack: () => {}, goForward: () => {} }
    debugger = Object.assign(new Emitter(), {
      isAttached: () => true,
      attach: () => {},
      sendCommand: async (method: string, params: Record<string, unknown> = {}, sid?: string) => {
        await this.ready
        return (h.cdp as Cdp).send(method, params, sid || this.sid)
      }
    })
    constructor() {
      super()
      const cdp = h.cdp as Cdp
      this.ready = (async () => {
        const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' })
        const { sessionId } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
        this.sid = sessionId
        const mine = (s?: string): boolean => s === this.sid || (!!s && this.children.has(s))
        for (const m of ['Target.attachedToTarget', 'Target.detachedFromTarget', 'Page.loadEventFired', 'Page.lifecycleEvent', 'Network.requestWillBeSent', 'Network.loadingFinished', 'Network.loadingFailed', 'Network.responseReceived', 'DOM.documentUpdated', 'Page.frameStartedLoading', 'Page.frameStoppedLoading', 'Page.frameNavigated', 'Page.domContentEventFired'])
          cdp.on(m, (params, s) => {
            if (!mine(s)) return
            if (m === 'Target.attachedToTarget') this.children.add(String(params['sessionId']))
            this.debugger.emit('message', {}, m, params, s === this.sid ? '' : s)
            if (m === 'Page.frameNavigated' && s === this.sid && !(params['frame'] as { parentId?: string }).parentId) this.emit('did-navigate', {}, (params['frame'] as { url: string }).url)
            if (m === 'Page.frameStoppedLoading' && s === this.sid) this.emit('did-stop-loading')
          })
        await cdp.send('Page.enable', {}, this.sid)
      })()
    }
    loadURL = async (url: string): Promise<void> => {
      await this.ready
      const loaded = new Promise<void>((done) => {
        const off = (h.cdp as Cdp).on('Page.loadEventFired', (_p, s) => s === this.sid && (off(), done()))
      })
      await (h.cdp as Cdp).send('Page.navigate', { url }, this.sid)
      await loaded
    }
    capturePage = async (): Promise<object> => ({ isEmpty: () => false, getSize: () => ({ width: 1280, height: 800 }), toJPEG: () => Buffer.from('jpeg'), toPNG: () => Buffer.from('png') })
    setAudioMuted = (): void => {}
    getOSProcessId = (): number => 1
    isLoading = (): boolean => false
    isFocused = (): boolean => false
    isDestroyed = (): boolean => this.gone
    reload = (): void => {}
    stop = (): void => {}
    focus = (): void => {}
    close = (): void => {
      if (this.gone) return
      this.gone = true
      this.emit('destroyed')
    }
  }
  return {
    session: {},
    WebContentsView: class {
      webContents = new Contents()
      setBounds(): void {}
      setVisible(): void {}
    }
  }
})
vi.mock('../../../lookLive', () => ({
  lookServersOf: async () => [h.port],
  lookEndpointOf: (_id: string, port: number) => (port === h.port ? '127.0.0.1' : null),
  lookWebAt: () => null, refreshLookEndpoints: async () => {},
  setLookScheme: () => {}
}))
vi.mock('../session', async (original) => ({
  ...(await original<typeof import('../session')>()),
  Jars: class {
    jar = async (partition: string) => ({ partition, ses: {} })
    adopt = () => true
    refresh = () => {}
    unresolved = () => false
  }
}))

const { DesktopBrowser } = await import('./engine')
const { PAGE_HOLD } = await import('./held')

const bin = findChromium()
const d = bin && process.platform === 'linux' ? describe : describe.skip

d("a job's thread at a page of the pane", () => {
  let root: string
  let browser: BoxChromium
  let site: TestSite
  let engine: InstanceType<typeof DesktopBrowser>
  let held: HeldComputerCall[] = []
  const job = { thread: 't-job', hold: (call: HeldComputerCall) => (held.push(call), `Held as item ${held.length}`) }

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'r13-pane-'))
    writeFileSync(join(root, 'cv.txt'), 'one')
    browser = testBrowser(join(root, 'browser'), bin!).browser
    h.cdp = await Cdp.open(await browser.endpoint())
    site = await serveTestSite({
      ...SITE_PAGES,
      '/ask': '<title>Files</title><button onclick="if (confirm(\'Delete it?\')) fetch(\'/deleted\', { method: \'POST\' })">Delete draft</button><button onclick="document.body.insertAdjacentHTML(\'beforeend\', \'<div role=dialog aria-label=&quot;Remove Dana?&quot;><button onclick=&quot;fetch(`/removed`, { method: `POST` })&quot;>Remove</button><button>Cancel</button></div>\')">Remove Dana</button>',
      '/twins': '<title>Team</title><button>Refresh</button><table role="table"><tr role="row"><td>Dana</td><td><button onclick="fetch(`/removed`, { method: `POST` })">Remove</button></td></tr><tr role="row"><td>Dana</td><td><button>Remove</button></td></tr></table>',
      '/upload': '<title>Upload</title><input type="file" aria-label="Choose file" onchange="fetch(\'/uploaded\', { method: \'POST\' })"><button>Upload and post</button>'
    })
    h.port = Number(new URL(site.url).port)
    engine = new DesktopBrowser(() => null, null, { roots: () => [root], pictures: () => join(root, 'pictures'), hostWindow: () => ({ isDestroyed: () => false, getContentSize: () => [1500, 950], contentView: { addChildView: () => {}, removeChildView: () => {} }, webContents: { isFocused: () => false, focus: () => {} } }) as never })
  }, 30_000)

  beforeEach(() => {
    held = []
    site.posts.length = 0
    engine.closeThread('t-job')
  })

  afterAll(async () => {
    ;(h.cdp as Cdp | null)?.close()
    await browser?.stop()
    await site?.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })

  const ref = (text: string, re: RegExp): number => Number(/\[(\d+)\]/.exec(text.split('\n').find((l) => re.test(l)) ?? '')?.[1])
  const open = async (path: string) => (await engine.openTool('t-job', { port: h.port, path }, job)).text
  const act = async (...steps: unknown[]) => (await engine.actTool('t-job', { steps: steps as never }, job)).text
  const posted = async (): Promise<string[]> => (await new Promise((r) => setTimeout(r, 200)), site.posts)

  it('reads, fills and moves about freely; the submit waits with its picture, and his press submits once', async () => {
    const form = await open('/')
    const said = await act({ do: 'fill', ref: ref(form, /input "Name"/), text: 'Dana' }, { do: 'fill', ref: ref(form, /input "Amount"/), text: '42' }, { do: 'click', ref: ref(form, /button "Next"/) }, { do: 'wait', text: 'Dana — 42' })
    expect(held).toEqual([])
    const line = await act({ do: 'click', ref: ref(said, /button "Submit expense"/) }, { do: 'wait', ms: 10 })
    expect(line).toMatch(/^Held as item 1\nstopped after step 1 of 2\n/)
    expect(held[0]).toMatchObject({ threadId: 't-job', via: 'page', why: 'screen', label: 'Submit', window: 'Review expense', picture: { mimeType: 'image/jpeg' } })
    expect(held[0]!.title).toBe('Submit in Docket\'s browser, window "Review expense" (click button "Submit expense")')
    expect(await posted()).toEqual([])
    // the page stays as he was shown it: no sweep puts it to sleep while the step waits
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 90 * 60_000)
    engine.sweep()
    vi.useRealTimers()
    expect(engine.pagesOf('t-job')).toMatchObject([{ state: 'live' }])
    const went = await held[0]!.carryOut()
    expect(went.isError, went.body ?? '').toBe(false)
    expect(went.body).toMatch(/click \[\d+\][\s\S]*Submitted/)
    expect(await posted()).toEqual(['/done'])
    // pressed again, the page is another one: nothing goes
    expect(await held[0]!.carryOut()).toMatchObject({ isError: true, stale: true })
    expect(await posted()).toEqual(['/done'])
    held[0]!.ended?.()
  }, 60_000)

  it('refuses a press on words he was not shown, on a closed page, and while he drives it', async () => {
    const page = await open('/chat')
    const box = ref(page, /text area "Message"/)
    await act({ do: 'fill', ref: box, text: 'Nine works' }, { do: 'press', key: 'Return', ref: box })
    // Return in a box beside a Send is read as the send
    expect(held).toHaveLength(1)
    await act({ do: 'fill', ref: box, text: 'Ten works' }, { do: 'click', ref: ref(page, /button "Send"/) })
    expect(held).toHaveLength(2)
    expect(await held[0]!.carryOut()).toMatchObject({ stale: true, body: PAGE_HOLD.stale })
    await engine.take(engine.pagesOf('t-job')[0]!.id, 'window')
    expect(await held[1]!.carryOut()).toMatchObject({ notSent: true, body: PAGE_HOLD.hisHands })
    await engine.handBack(engine.pagesOf('t-job')[0]!.id, 'window')
    expect(await held[1]!.carryOut()).toMatchObject({ isError: false })
    expect(await posted()).toEqual(['/sent'])
    engine.closeThread('t-job')
    expect(await held[1]!.carryOut()).toMatchObject({ stale: true, body: PAGE_HOLD.closed })
  }, 60_000)

  it("holds an answer to a page's question with the step that raises it, and a dialog's own confirm goes with his press", async () => {
    const page = await open('/ask')
    expect(await act({ do: 'dialog', accept: true })).toContain(PAGE_HOLD.dialog)
    await act({ do: 'dialog', accept: true }, { do: 'click', ref: ref(page, /button "Delete draft"/) })
    expect(held[0]).toMatchObject({ label: 'Delete', read: { grantable: false } })
    expect(held[0]!.read!.on).toContain('answering Yes')
    expect(await held[0]!.carryOut()).toMatchObject({ isError: false })
    expect(await posted()).toEqual(['/deleted'])
    await act({ do: 'click', ref: ref(page, /button "Remove Dana"/) })
    expect((await held[1]!.carryOut()).body).toContain('Confirmed in the dialog it opened: button "Remove".')
    expect(await posted()).toEqual(['/deleted', '/removed'])
  }, 60_000)

  it("goes to the row he was shown wherever it stands now, never to another's; a question that names somebody else waits as an item of its own", async () => {
    const page = await open('/people')
    const removes = [...page.matchAll(/\[(\d+)\] button "Remove"/g)].map((m) => Number(m[1]))
    expect(removes, page).toHaveLength(2)
    for (const at of removes) await act({ do: 'click', ref: at })
    expect(held.map((c) => c.label)).toEqual(['Remove', 'Remove'])
    await act({ do: 'click', ref: ref(page, /button "Turn"/) })
    const lee = await held[1]!.carryOut()
    expect(lee.body).toContain('Confirmed in the dialog it opened: button "Remove".')
    expect(await posted()).toEqual(['/removed-Lee'])
    engine.closeThread('t-job')

    held = []
    const again = await open('/people')
    await act({ do: 'click', ref: ref(again, /button "Remove"/) })
    const dana = await held[0]!.carryOut()
    expect(dana.isError).toBe(false)
    expect(dana.body).toContain('The question it opened was left unpressed. It asks for something the card did not say: "Remove Sam?')
    expect(dana.body).toContain('Held as item 2')
    expect(await posted()).toEqual(['/removed-Lee'])
    expect(held[1]).toMatchObject({ label: 'Remove', via: 'page', read: { on: expect.stringContaining('Remove Sam?'), grantable: false }, picture: { mimeType: 'image/jpeg' } })
    expect(await held[1]!.carryOut()).toMatchObject({ isError: false })
    expect(await posted()).toEqual(['/removed-Lee', '/removed-Sam'])
    engine.closeThread('t-job')

    held = []
    const third = await open('/people')
    await act({ do: 'click', ref: ref(third, /button "Remove"/) })
    await act({ do: 'click', ref: ref(third, /button "Rename"/) })
    expect(await held[0]!.carryOut()).toMatchObject({ stale: true, body: PAGE_HOLD.stale })
    expect(await posted()).toEqual(['/removed-Lee', '/removed-Sam'])
  }, 60_000)

  it('a question too long to be read whole is left open for him to press, and his item says so; nothing else is held', async () => {
    const page = await open('/people')
    await act({ do: 'click', ref: ref(page, /button "Lengthen"/) })
    await act({ do: 'click', ref: ref(page, /button "Remove"/) })
    const out = await held[0]!.carryOut()
    expect(out).toMatchObject({ isError: false, left: 'The question it opened is too long to be read whole. Press it yourself in the window.' })
    expect(out.body).toContain('The question it opened was left open, its button "Remove" unpressed: it is too long to be read whole. The owner is told to press it in the window.')
    expect(held).toHaveLength(1)
    expect(await posted()).toEqual([])
  }, 60_000)

  it('keeps nothing no press could ever run: the row that reads like another is refused, and the steps after it wait', async () => {
    const page = await open('/twins')
    const said = await act({ do: 'click', ref: ref(page, /button "Refresh"/) }, { do: 'click', ref: ref(page, /button "Remove"/) }, { do: 'click', ref: ref(page, /button "Refresh"/) })
    expect(said).toContain("refused: this step was not carried out, nor any after it, and it was not kept for the owner's press: two rows or controls say the same")
    expect(said).toContain(BROWSER_WORDS.stoppedAt(2, 3))
    expect(held).toEqual([])
    expect(await posted()).toEqual([])
  }, 60_000)

  it('runs an upload at once, with nothing held; one that posts as it is chosen waits, bound to what the file held', async () => {
    const page = await open('/upload')
    const file = join(root, 'cv.txt')
    expect(await act({ do: 'upload', ref: ref(page, /"Choose file"/), paths: [file] })).toMatch(/^upload \[\d+\] "cv.txt"/)
    expect(held).toEqual([])
    expect(await posted()).toEqual(['/uploaded'])
    // the button's own name says the file is sent with the press
    const step = { do: 'upload', ref: ref(page, /button "Upload and post"/), paths: [file] }
    expect(await act(step)).toMatch(/^Held as item 1/)
    expect(held[0]).toMatchObject({ label: 'Post', title: `Post: "cv.txt" to button "Upload and post" in Docket's browser`, read: { grantable: false } })
    writeFileSync(file, 'two')
    expect(await held[0]!.carryOut()).toMatchObject({ stale: true })
    expect(await posted()).toEqual(['/uploaded'])
  }, 60_000)

  it("holds an upload answered Yes; types no password off its own server; takes no bare point", async () => {
    const page = await open('/upload')
    await act({ do: 'dialog', accept: true }, { do: 'upload', ref: ref(page, /"Choose file"/), paths: [join(root, 'cv.txt')] })
    expect(held[0]).toMatchObject({ label: 'Confirm' })
    expect(await posted()).toEqual([])
    expect(await act({ do: 'click', x: 5, y: 5 })).toContain(PAGE_HOLD.point)
    const form = await open('/')
    const pw = ref(form, /password "Password"/)
    // on its own dev server a password is a word of the thread's own
    expect(await act({ do: 'fill', ref: pw, text: 'test' })).toMatch(/^fill /)
    const at = engine.book.of('t-job').at(-1)!
    at.port = null
    expect(await act({ do: 'fill', ref: pw, text: 'his' })).toContain(PAGE_HOLD.password)
  }, 60_000)

  it('runs nothing it cannot keep, opens no page only another tool reaches, and leaves a plain thread as it was', async () => {
    const page = await open('/review')
    const send = { do: 'click' as const, ref: ref(page, /button "Submit expense"/) }
    expect((await engine.actTool('t-job', { steps: [send] }, { thread: 't-job', hold: () => null })).text).toContain(PAGE_HOLD.unkept)
    expect(await posted()).toEqual([])
    for (const url of ['https://forms.office.com/r/x', 'https://outlook.office.com/mail/', 'https://remotedesktop.google.com/access'])
      expect((await engine.openTool('t-job', { url }, job)).text).toMatch(/^refused: /)
    expect(engine.pagesOf('t-job')).toHaveLength(1)
    expect((await engine.actTool('t-job', { steps: [send] })).text).toMatch(/^click /)
    expect(await posted()).toEqual(['/done'])
    expect((await engine.readTool('t-job', {}, job)).text).toContain(BROWSER_WORDS.untrusted)
  }, 60_000)
})
