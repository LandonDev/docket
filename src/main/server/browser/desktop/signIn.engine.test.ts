import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IndexBook } from '../box/ax'
import { KEY_PRESS_REFUSED } from '@shared/keys'
import { makeKeys, type KeysState } from '../../../keys/hooks'
import { SignInSetting } from '../../../keys/setting'
import { secretForms } from '../../../keys/scrub'
import { STAND_IN_ITEMS } from '../../../keys/standIn'
import { BROWSER_WORDS } from '../words'
import { SIGN_IN_WORDS } from '../signIn'

/**
 * `browser_sign_in` end to end through the desktop engine, with Electron and the page stood in: his card decides,
 * the browser types, and a thread never holds the secret. The last test plants the stand-in's password, makes the
 * page say it back in every way it can (its text, its console, encoded), and greps every byte the thread or a record
 * received for it.
 */

const FERN = STAND_IN_ITEMS[0]!
const SITE = 'https://admin.fernhill.example'

const h = vi.hoisted(() => ({
  /** what Electron names the top frame of each page made */
  origin: 'https://admin.fernhill.example',
  /** the sign-in form shows until Return is pressed in it */
  signedIn: false,
  /** the form stays after Return: a wrong password, an SPA, a form kept on an error */
  stays: false,
  /** the form put a new password node in the old one's place */
  rebuilt: false,
  /** what a clear of a filled field leaves in it, and the fields cleared */
  clearLeft: 0,
  cleared: [] as string[],
  inserted: [] as string[],
  /** the page's own words after the fill: what a read answers */
  page: '',
  contents: [] as { debugger: { emit(name: string, ...args: unknown[]): boolean }; emit(name: string, ...args: unknown[]): boolean }[]
}))

vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events')
  const send = async (method: string, params: Record<string, unknown> = {}): Promise<unknown> => {
    switch (method) {
      case 'Page.getFrameTree':
        return { frameTree: { frame: { id: 'top', securityOrigin: h.origin } } }
      case 'DOM.getDocument':
        return { root: { nodeName: '#document', backendNodeId: 1, children: h.signedIn ? [] : [{ nodeName: 'INPUT', backendNodeId: 10, attributes: ['type', 'email'] }, { nodeName: 'INPUT', backendNodeId: h.rebuilt ? 12 : 11, attributes: ['type', 'password'] }] } }
      case 'DOM.getBoxModel':
        return { model: { width: 200, height: 30, border: [0, 0, 200, 0, 200, 30, 0, 30], content: [0, 0] } }
      case 'DOM.resolveNode':
        return { object: { objectId: `o${String(params['backendNodeId'])}` } }
      case 'Runtime.callFunctionOn':
        if (String(params['functionDeclaration']).includes('getOwnPropertyDescriptor')) {
          h.cleared.push(String(params['objectId']))
          return { result: { value: h.clearLeft } }
        }
        return { result: { value: true } }
      case 'Input.insertText':
        h.inserted.push(String(params['text']))
        return {}
      case 'Input.dispatchKeyEvent':
        // Return: the site takes the sign-in and loads its next page; or the form stays, a framework rebuilding the
        // password field as a new node that holds the value
        if (params['type'] === 'keyUp' && !h.stays) {
          h.signedIn = true
          h.contents[0]?.emit('did-navigate', {}, 'https://admin.fernhill.example/home')
        }
        if (params['type'] === 'keyUp' && h.stays) h.rebuilt = true
        return {}
      default:
        return {}
    }
  }
  class Contents extends Emitter {
    closed = false
    session = {}
    debugger = Object.assign(new Emitter(), { sendCommand: send, isAttached: () => true, attach: () => {} })
    navigationHistory = { canGoBack: () => false, canGoForward: () => false, goBack: () => {}, goForward: () => {} }
    mainFrame = {
      get origin() {
        return h.origin
      }
    }
    loadURL = async (): Promise<void> => {}
    setAudioMuted = (): void => {}
    getOSProcessId = (): number => 1
    reload = (): void => {}
    stop = (): void => {}
    focus = (): void => {}
    isFocused = (): boolean => false
    isDestroyed = (): boolean => this.closed
    close = (): void => {
      this.closed = true
      this.emit('destroyed')
    }
    constructor() {
      super()
      h.contents.push(this as never)
    }
  }
  class WebContentsView {
    webContents = new Contents()
    setBounds(): void {}
    setVisible(): void {}
  }
  return { session: { fromPartition: () => ({}) }, WebContentsView }
})
vi.mock('../../../lookLive', () => ({ lookServersOf: async () => [], lookEndpointOf: () => null, refreshLookEndpoints: async () => {}, setLookScheme: () => {} }))
vi.mock('../session', async (original) => {
  const real = await original<typeof import('../session')>()
  class Jars {
    async jar(partition: string): Promise<{ partition: string; ses: object }> {
      return { partition, ses: {} }
    }
    adopt(): boolean {
      return true
    }
    refresh(): void {}
  }
  return { ...real, Jars }
})
vi.mock('../reader/act', () => ({ runStep: async (_page: unknown, step: { do: string; ref?: number }) => `${step.do}${step.ref ? ` [${step.ref}]` : ''}` }))
vi.mock('../reader/settle', async (original) => ({
  ...(await original<typeof import('../reader/settle')>()),
  settle: async () => ({ waitedMs: 0, settled: true, busy: false, reason: 'quiet' }),
  sleep: async () => {}
}))
vi.mock('../reader/read', async (original) => ({
  ...(await original<typeof import('../reader/read')>()),
  readPage: async (_link: unknown, _sid: string, _frames: unknown, book: IndexBook, o: { page: string; label: (url: string) => string }) => ({
    text: `app "${o.label('')}" · window "Admin" · 1280×800\n[${book.indexOf(`${o.page}::7`, 7)}] heading "Admin"${h.signedIn ? '' : `\n[${book.indexOf(`${o.page}::${h.rebuilt ? 12 : 11}`, h.rebuilt ? 12 : 11)}] textbox "Password"`}${h.page}`,
    title: 'Admin',
    url: '',
    below: 0,
    secrets: [],
    ms: 1
  })
}))

const { DesktopBrowser } = await import('./engine')
const { callBrowser } = await import('../tools')

let dir = ''
let keys: KeysState
let engine: InstanceType<typeof DesktopBrowser>
const host = () => ({ refusal: () => null, engine: async () => engine })
const call = (name: string, args: Record<string, unknown> = {}) => callBrowser(host(), 't1', name, args, false, keys)
/** His window answers every ask the moment it is raised. */
const answerWith = (answer: 'once' | 'hour' | 'notNow', by: Parameters<KeysState['asks']['decide']>[2] = { kind: 'window', focused: true, touchId: true }) =>
  keys.asks.on('changed', () => {
    for (const a of keys.asks.pending()) keys.asks.decide(a.id, answer, by)
  })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'b4-'))
  const on = new SignInSetting(null, 'darwin')
  on.set(true)
  keys = makeKeys(true, on)
  engine = new DesktopBrowser(() => null, join(dir, 'timings.jsonl'))
  h.origin = SITE
  h.signedIn = false
  h.stays = false
  h.rebuilt = false
  h.clearLeft = 0
  h.cleared.length = 0
  h.inserted.length = 0
  h.page = ''
  h.contents.length = 0
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('browser_sign_in through the engine', () => {
  it('refuses an item for one site while another site is open, and never raises a card', async () => {
    h.origin = 'https://fernhill-admin.example'
    await call('browser_open', { url: 'https://fernhill-admin.example/login' })
    const r = await call('browser_sign_in', { item: FERN.id })
    expect(r.text).toMatch(/^refused: "Fernhill Admin" is saved for admin\.fernhill\.example, and this page is https:\/\/fernhill-admin\.example/)
    expect(keys.asks.pending()).toEqual([])
    expect(h.inserted).toEqual([])
  })

  it('types after his Once, and asks again for the next sign-in', async () => {
    answerWith('once')
    await call('browser_open', { url: `${SITE}/login` })
    expect((await call('browser_sign_in', { item: FERN.id })).text).toBe(SIGN_IN_WORDS.signedIn('Fernhill Admin', SITE))
    expect(h.inserted).toEqual([FERN.secret.username, FERN.secret.password])
    expect(keys.grants.has('t1', FERN.id, SITE)).toBe(false)
  })

  it('serves For an hour without a second card', async () => {
    let raised = 0
    keys.asks.on('changed', () => void (raised += keys.asks.pending().length))
    answerWith('hour')
    await call('browser_open', { url: `${SITE}/login` })
    await call('browser_sign_in', { item: FERN.id })
    h.signedIn = false
    await call('browser_sign_in', { item: FERN.id })
    expect(raised).toBe(1)
    expect(h.inserted).toHaveLength(4)
  })

  it('holds a Not now: refused, and the same ask is not raised again within the hour', async () => {
    answerWith('notNow')
    await call('browser_open', { url: `${SITE}/login` })
    expect((await call('browser_sign_in', { item: FERN.id })).text).toBe(BROWSER_WORDS.notNow)
    expect((await call('browser_sign_in', { item: FERN.id })).text).toBe(BROWSER_WORDS.saidNotNow)
    expect(h.inserted).toEqual([])
  })

  it('stays on his card whoever else answers: Away, Full access, a thread, a key', async () => {
    for (const by of [{ kind: 'away' }, { kind: 'fullAccess' }, { kind: 'thread' }, { kind: 'local' }, { kind: 'peer' }] as const) {
      keys.asks.once('changed', () => {
        for (const a of keys.asks.pending()) expect(keys.asks.decide(a.id, 'once', by)).toMatch(new RegExp(`^${KEY_PRESS_REFUSED}`))
      })
    }
    await call('browser_open', { url: `${SITE}/login` })
    const woken: string[] = []
    const r = await engine.signInTool('t1', { item: FERN.id }, keys, { threadTitle: 'T', wake: (t) => woken.push(t), askWait: 20 })
    expect(r.text).toBe(BROWSER_WORDS.askWaits)
    expect(h.inserted).toEqual([])
    // his own press, later: the thread is told how it ended
    const [ask] = keys.asks.pending()
    expect(keys.asks.decide(ask!.id, 'once', { kind: 'window', focused: true, touchId: true })).toBeNull()
    await vi.waitFor(() => expect(woken).toEqual([BROWSER_WORDS.answered(SIGN_IN_WORDS.signedIn('Fernhill Admin', SITE))]))
  })

  it('leaves a thread no way to read the password back when the page stays after the fill', async () => {
    const pw = FERN.secret.password
    h.stays = true
    answerWith('once')
    await call('browser_open', { url: `${SITE}/login` })
    expect((await call('browser_sign_in', { item: FERN.id })).text).toBe(SIGN_IN_WORDS.notTaken)
    // every field a value went into was emptied, by its node
    expect(h.cleared).toEqual(['o10', 'o11'])
    // but the form rebuilt its password field as a new node holding the value, which no clear by node reaches: the
    // page loaded nothing since, so it is held, and reads, finds and acts on it, the new field's included, answer so
    h.page = `\n[9] textbox "Shown password" value=${JSON.stringify(pw.slice(0, -1))}\n[10] text ${JSON.stringify(pw.slice(1))}`
    for (const [name, args] of [
      ['browser_read', {}],
      ['browser_find', { query: 'Password' }],
      ['browser_act', { steps: [{ do: 'click', ref: 3 }] }],
      ['browser_act', { steps: [{ do: 'click', ref: 1 }, { do: 'press', key: 'End' }, { do: 'press', key: 'Backspace' }] }],
      ['browser_look', {}],
      ['browser_logs', {}]
    ] as const) {
      const text = (await call(name, args as Record<string, unknown>)).text
      expect(text, name).toBe(BROWSER_WORDS.heldAfterSignIn)
      for (let i = 0; i + 6 <= pw.length; i++) expect(text.includes(pw.slice(i, i + 6))).toBe(false)
    }
    // loading it again ends the hold, and the new document holds nothing
    h.page = ''
    h.contents[0]!.emit('did-navigate', {}, `${SITE}/login`)
    expect((await call('browser_read')).text).not.toBe(BROWSER_WORDS.heldAfterSignIn)
  })

  it('tells the thread nothing of a page whose filled field kept its value', async () => {
    h.stays = true
    h.clearLeft = 4
    answerWith('once')
    await call('browser_open', { url: `${SITE}/login` })
    await call('browser_sign_in', { item: FERN.id })
    for (const name of ['browser_read', 'browser_find', 'browser_logs']) expect((await call(name, { query: 'x' })).text).toBe(BROWSER_WORDS.heldAfterSignIn)
  })

  it('refuses while he drives the page', async () => {
    await call('browser_open', { url: `${SITE}/login` })
    await engine.take('p1', 'window-1')
    expect((await call('browser_sign_in', { item: FERN.id })).text).toBe(BROWSER_WORDS.ownerDrives)
  })

  it('gives no picture of a page it signed in, until another page loads', async () => {
    answerWith('once')
    await call('browser_open', { url: `${SITE}/login` })
    await call('browser_sign_in', { item: FERN.id })
    expect((await call('browser_look')).text).toBe(BROWSER_WORDS.noPictureSignedIn)
  })

  it('never lets the secret reach the thread, a record or a push: planted, said back by the page, and grepped for', async () => {
    const pw = FERN.secret.password
    const forms = secretForms(pw)
    const logs: string[] = []
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(' ')))
    const pushed: string[] = []
    const emit = engine.emit.bind(engine)
    engine.emit = (name: string | symbol, ...args: unknown[]) => (pushed.push(JSON.stringify([name, ...args])), emit(name, ...args))
    keys.asks.on('changed', () => pushed.push(JSON.stringify(keys.asks.pending())))
    answerWith('once')

    const answers: string[] = []
    answers.push((await call('browser_open', { url: `${SITE}/login` })).text)
    answers.push((await call('keys_list')).text)
    answers.push((await call('browser_sign_in', { item: FERN.id })).text)
    expect(h.inserted).toContain(pw)

    // the page says the value back every way it can: its text, its console, encoded in a link and a header
    const b64 = Buffer.from(pw).toString('base64')
    h.page = `\n[8] textbox "Password" value=${JSON.stringify(pw)}\n[9] link "/reset?pw=${encodeURIComponent(pw)}"\n[10] text "Authorization: Basic ${Buffer.from(`admin:${pw}`).toString('base64')}"\n[11] text "${b64}"\n[12] text "${Buffer.from(pw).toString('hex')}"`
    const dbg = h.contents[0]!.debugger
    dbg.emit('message', {}, 'Runtime.consoleAPICalled', { type: 'log', args: [{ type: 'string', value: `typed: ${pw}` }] })
    dbg.emit('message', {}, 'Runtime.consoleAPICalled', { type: 'error', args: [{ type: 'string', value: b64 }] })
    for (const [name, args] of [
      ['browser_read', {}],
      ['browser_read', { full: true }],
      ['browser_find', { query: 'Password' }],
      ['browser_find', { query: pw.slice(0, 8) }],
      ['browser_logs', { since: 'open', kinds: ['console', 'errors', 'network'] }],
      ['browser_pages', {}],
      ['browser_look', {}],
      ['browser_act', { steps: [{ do: 'click', ref: 8 }] }],
      ['browser_sign_in', { item: FERN.id }]
    ] as const)
      answers.push((await call(name, args as Record<string, unknown>)).text)

    // the journal is written after each answer: wait for the last call's line
    const file = join(dir, 'timings.jsonl')
    await vi.waitFor(() => expect(existsSync(file) && readFileSync(file, 'utf8').split('\n').filter(Boolean).length).toBeGreaterThanOrEqual(8))
    const journal = readFileSync(file, 'utf8')
    const everything = { answers, journal, pushed, logs, pages: JSON.stringify(engine.pagesOf('t1')), grants: JSON.stringify(keys.grants.list()), asks: JSON.stringify(keys.asks.pending()) }
    for (const [where, text] of Object.entries(everything)) for (const f of forms) expect(JSON.stringify(text).includes(f) || String(text).includes(f), `${where} holds ${f}`).toBe(false)
    // and the page's own words came through, dotted where the value was
    expect(answers.join('\n')).toContain('textbox "Password" value="••••••••"')
    expect(journal).toContain('browser_sign_in')
  })
})
