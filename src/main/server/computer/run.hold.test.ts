import { ComputerRpcError } from './connection'
import { existsSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { cutName, cutValue } from '@shared/computer/observation'
import { AWAY_PASSWORD, configureComputerHold, configureOwnerDrives, FORMS_OPEN_REFUSED, FORMS_STEP_REFUSED, HELD_PARTIAL, HELD_STALE, HELD_UNAVAILABLE, HELD_UNPLACED, HELD_UNREAD, type HeldComputerCall } from './run'
import type { ComputerToolOutcome } from './result'
import { computerHarness, type ComputerHarness } from './runHarness'
import { IDLE_CLOSE_MS } from './sessions'
import { ManualClock } from './testFake'

// The hold on a Work thread's acts (run.ts "the hold on a Work thread's acts", shared/computer/outward.ts).
//
// The fake service names no control for an outward act: TextEdit's tree (fixtures/observations/full.txt) has
// [37] button "close", [21] checkbox "bold" and the focused text area [3], and no app is a chat app. So a test that
// needs a Send button, or a chat app, rewrites the fake's answers on their way into the host (`showing`): [37] reads
// as button "Send", and TextEdit as Slack. Everything past the service, the book, the classifier and the hold, is
// the real code.

const harnesses: ComputerHarness[] = []
const make = (opts: Parameters<typeof computerHarness>[0] = {}): ComputerHarness => {
  const h = computerHarness(opts)
  harnesses.push(h)
  return h
}

/** A hold that records each call and answers the line the model reads. */
let held: HeldComputerCall[] = []
const useHold = (): void => {
  held = []
  configureComputerHold({ hold: (call) => (held.push(call), `Held as item ${held.length}`) })
}
/** The same hold, where Work says whether he asked the thread for its job (`ComputerHold.asked`). */
const useAskedHold = (asked: boolean): void => {
  held = []
  configureComputerHold({ hold: (call) => (held.push(call), `Held as item ${held.length}`), asked: () => asked })
}

afterEach(async () => {
  configureComputerHold(null)
  configureOwnerDrives(null)
  held = []
  for (const h of harnesses.splice(0)) await h.close()
})

const SEND = 37
const PLAIN = 21

interface Showing {
  /** [37] button "close" reads as button "Send" */
  send?: boolean
  /** [35] menu button "list style" reads as menu button "Send" */
  menuSend?: boolean
  /** TextEdit reads as Slack, a chat app (outward.ts CHAT_APP_BUNDLES) */
  chat?: boolean
  /** TextEdit reads as Chrome, with this address */
  address?: string
  /** the text area's value as every read says it */
  value?: string
  /** the host's own fresh read (geometry, no picture: the press's read and the judge's) numbers every element this much higher */
  shift?: number
  /** a line only the host's own fresh reads (geometry) hold, under the window: the model never sees it */
  unseen?: string
  /** [37] button "close" reads as button "Send" in the host's own fresh reads only: the same number, renamed since the thread's read */
  renamed?: boolean
  /** the text area's value, long: a whole read prints it cut (`cutValue`), its own element read whole */
  long?: string
  /** the element read of the text area answers it cut too, as a reader that can only give a cut value would */
  cutWhole?: boolean
  /** [21] checkbox "bold" reads ticked */
  bold?: boolean
  /** [27] pop up "typeface" holds this long choice: a whole read prints it cut, its own element read whole */
  choice?: string
  /** TextEdit reads as Windows Terminal, a console (outward.ts CONSOLE_EXES) */
  console?: boolean
  /** [37] button "close" reads as button "Remove" */
  remove?: boolean
  /** these lines stand where [37] button "close" does, its number on the button that acts */
  beside?: string
  /** the first person of `beside` by this long text, [39]: a whole read prints it cut, its own element read whole */
  longRow?: string
  /** once an act ran, every read shows this dialog in place of [38]–[40] (its lines at depth 1 and 2, numbered 38 to 40) */
  dialog?: string
  /** set by the fake once an act ran */
  acted?: boolean
}
/** Rewrites what the fake answers before the host reads it; change the returned object to change later answers. */
const showing = (h: ComputerHarness, show: Showing): Showing => {
  const service = h.service as unknown as { request: (m: string, p: unknown, o?: unknown) => Promise<unknown> }
  const request = service.request.bind(service)
  const text = (s: string, own: boolean, sub = false): string => {
    let out = s
    if (show.long !== undefined) out = out.replace(/(\[3\] text area = )"(?:[^"\\]|\\.)*"/, `$1${JSON.stringify(sub && !show.cutWhole ? show.long : cutValue(show.long))}`)
    if (show.bold) out = out.replace('checkbox "bold" unchecked', 'checkbox "bold" checked')
    if (show.choice !== undefined) {
      const popUp = (whole: boolean) => `[27] pop up "typeface" = ${JSON.stringify(whole ? show.choice! : cutValue(show.choice!))}`
      out = sub ? out.replace('[27] group "Part"', popUp(true)) : out.replace('[27] pop up "typeface" = "Helvetica"', popUp(false))
    }
    if (own && show.shift) out = out.replace(/\[(\d+)\]/g, (_, n: string) => `[${Number(n) + show.shift!}]`)
    if (own && show.unseen && /^\[1\] window/m.test(out)) out = `${out}\n  ${show.unseen}`
    if (own && show.renamed) out = out.replace(/button "close"/g, 'button "Send"')
    if (show.send) out = out.replace(/button "close"/g, 'button "Send"')
    if (show.beside !== undefined && /^\[1\] window/m.test(out)) out = out.replace('  [37] button "close"', show.beside)
    if (show.longRow !== undefined) {
      const line = (whole: boolean) => `[39] text = ${JSON.stringify(whole ? show.longRow! : cutValue(show.longRow!))}`
      out = sub ? out.replace('[39] group "Part"', line(!show.cutWhole)) : out.replace('  [39] button "minimize"\n', '').replace('[61] text "Dana"', line(false))
    }
    if (show.remove) out = out.replace(/button "close"/g, 'button "Remove"')
    if (show.dialog && show.acted && /^\[1\] window/m.test(out)) out = out.replace(/ {2}\[38\] button "full screen"[^\n]*\n {2}\[39\] button "minimize"\n {2}\[40\] menu button "document actions"/, show.dialog)
    if (show.menuSend) out = out.replace(/menu button "list style"/g, 'menu button "Send"')
    if (show.chat) out = out.replace(/^app "TextEdit"/, 'app "Slack"')
    if (show.console) out = out.replace(/^app "TextEdit"/, 'app "Terminal"')
    if (show.address !== undefined && /^\[1\] window/m.test(out)) out = `${out.replace(/^app "TextEdit"/, 'app "Chrome"').trimEnd()}\n  [48] input "Address and search bar" = ${JSON.stringify(show.address)}`
    if (show.value !== undefined) out = out.replace(/(\[3\] text area = )"(?:[^"\\]|\\.)*"/, `$1${JSON.stringify(show.value)}`)
    return out
  }
  const walk = (v: unknown, own: boolean, sub = false): unknown => {
    if (typeof v === 'string') return text(v, own, sub)
    if (Array.isArray(v)) return v.map((x) => walk(x, own, sub))
    if (!v || typeof v !== 'object') return v
    const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, own, sub)]))
    if (show.chat && o.pid === 16800 && o.name === 'TextEdit') Object.assign(o, { name: 'Slack', bundleId: 'com.tinyspeck.slackmacgap' })
    if (show.console && o.pid === 16800 && o.name === 'TextEdit') Object.assign(o, { name: 'Terminal', bundleId: 'WindowsTerminal.exe' })
    if (show.address !== undefined && o.pid === 16800 && o.name === 'TextEdit') Object.assign(o, { name: 'Chrome', bundleId: 'com.google.Chrome' })
    return o
  }
  service.request = async (m, p, o) => {
    const params = p as { geometry?: boolean; screenshot?: string; element?: number }
    if (m === 'action.run' || m === 'action.batch') {
      const answer = await request(m, p, o)
      show.acted = true
      return walk(answer, false)
    }
    return walk(await request(m, p, o), m === 'state.get' && params.geometry === true && params.screenshot === 'never', m === 'state.get' && params.element !== undefined)
  }
  return show
}

const acts = (h: ComputerHarness): number => h.requests().filter((r) => r.method === 'action.run' || r.method === 'action.batch').length
const methods = (h: ComputerHarness): string[] => h.requests().map((r) => r.method)
const until = async (pred: () => boolean): Promise<void> => {
  const end = Date.now() + 5_000
  while (!pred()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 5))
  }
}

/** A thread of the given scope and permission over TextEdit, with Send on the screen, read once. */
const thread = async (
  scope: 'work' | 'code',
  permission: 'safe' | 'edits' | 'auto' = 'auto',
  show: Showing = { send: true },
  opts: Parameters<typeof computerHarness>[0] = {},
  read = true
) => {
  const h = make(opts)
  h.set('t1', { permission, ...(scope === 'work' ? { scope: 'work' as const } : {}) })
  const shown = showing(h, show)
  const app = show.chat ? 'Slack' : show.console ? 'Terminal' : show.address !== undefined ? 'Chrome' : 'TextEdit'
  if (read) await h.run('computer_observe', { app })
  return { h, shown, app }
}
const click = (h: ComputerHarness, element: number, extra: Record<string, unknown> = {}, app = 'TextEdit'): Promise<ComputerToolOutcome> =>
  h.run('computer_act', { app, action: 'left_click', element, ...extra })

describe('a Work thread under full access', () => {
  it('holds an unflagged click on Send: the hold gets the call once, nothing is sent, the model reads the line and no card is asked', async () => {
    useHold()
    const { h } = await thread('work')
    const o = await click(h, SEND)
    expect(held).toHaveLength(1)
    expect(held[0]).toMatchObject({ threadId: 't1', tool: 'computer_act', why: 'screen', label: 'Send', app: { name: 'TextEdit', bundleId: 'com.apple.TextEdit' } })
    expect(held[0].read).toMatchObject({ step: 0, why: 'control', label: 'Send', on: 'button "Send"' })
    expect(held[0].targets).toEqual([expect.objectContaining({ step: 0, param: 'element', sig: '[["button","Send"],["window","Untitled"]]', ordinal: 0, count: 1 })])
    expect(held[0].picture?.path && existsSync(held[0].picture.path)).toBe(true)
    expect(acts(h)).toBe(0)
    expect(o).toMatchObject({ isError: false, body: 'Held as item 1', steps: [] })
    expect(h.cards).toHaveLength(0)
  })

  it("holds the same click of a thread that works for a job in one of its repos, and of the older kind with no sector", async () => {
    for (const linkFrom of [{ host: 'env_box', workspaceId: 'job', by: 'thread' as const, projectSector: 'purdue' }, { host: 'env_box', workspaceId: 'job', by: 'thread' as const }]) {
      useHold()
      const { h } = await thread('code')
      h.set('t1', { permission: 'auto', linkFrom })
      const o = await click(h, SEND)
      expect(o).toMatchObject({ isError: false, body: expect.stringContaining('Held as item') })
      expect(acts(h)).toBe(0)
    }
  })

  it("refuses that thread Forms too, and leaves a thread he started himself from the job as it was", async () => {
    useHold()
    const linkFrom = { host: 'env_box', workspaceId: 'job', by: 'thread' as const, projectSector: 'purdue' }
    const { h } = await thread('code')
    h.set('t1', { permission: 'auto', linkFrom })
    expect((await h.run('computer_apps', { launch: 'Google Chrome', open: ['https://forms.office.com/r/abc'] })).body).toContain(FORMS_OPEN_REFUSED)
    // one he started himself from the job (`by: 'owner'`) carries no job's word and is as it was
    h.set('t1', { permission: 'auto', linkFrom: { host: 'env_box', workspaceId: 'job', by: 'owner' } })
    await click(h, SEND)
    expect(acts(h)).toBe(1)
  })

  it("denies that thread's text into a password field under Away, as a Work thread's", async () => {
    const h = make({ env: { FAKE_PASSWORD: '1' } })
    h.set('t1', { permission: 'auto', linkFrom: { host: 'env_box', workspaceId: 'job', by: 'thread', projectSector: 'purdue' } })
    await h.run('computer_observe', { app: 'TextEdit' })
    h.setAway(true)
    expect(await h.run('computer_act', { app: 'TextEdit', action: 'type', text: 'hunter2' })).toMatchObject({ isError: true, body: expect.stringContaining(AWAY_PASSWORD) })
  })

  it('holds a browser edit on the current tab even when the thread last read another site', async () => {
    useHold()
    const { h, shown, app } = await thread('work', 'auto', { address: 'example.com/notes' })
    shown.address = 'docs.google.com/document/d/1/edit'
    const o = await h.run('computer_act', { app, action: 'type', text: 'Draft' })
    expect(o).toMatchObject({ isError: false, body: 'Held as item 1', steps: [] })
    expect(held[0].read).toEqual({ step: 0, why: 'coauthor', label: 'Edit', on: 'text "Draft" in docs.google.com', grantable: false })
    expect(acts(h)).toBe(0)
    expect((await held[0].carryOut()).isError).toBe(false)
    expect(acts(h)).toBe(1)
  })

  it('makes a held browser edit stale when the owner presses after the document changed', async () => {
    useHold()
    const { h, shown, app } = await thread('work', 'auto', { address: 'docs.google.com/document/d/1/edit' })
    await h.run('computer_act', { app, action: 'key', text: 'x' })
    shown.address = 'docs.google.com/document/d/2/edit'
    expect(await held[0].carryOut()).toMatchObject({ stale: true, body: HELD_STALE })
    expect(acts(h)).toBe(0)
  })

  it('holds an act the model flagged on a plain element, as a flag, with no card', async () => {
    useHold()
    const { h } = await thread('work')
    const o = await click(h, PLAIN, { confirm: { kind: 'send', what: 'the note to Dana' } })
    expect(held).toHaveLength(1)
    expect(held[0]).toMatchObject({ why: 'flag', label: 'Send', read: null })
    expect(o).toMatchObject({ isError: false, body: 'Held as item 1' })
    expect(acts(h)).toBe(0)
    expect(h.cards).toHaveLength(0)
  })

  it('holds a pick in the Message menu named Send from its path alone, with the fake unchanged', async () => {
    useHold()
    const h = make()
    h.set('t1', { permission: 'auto', scope: 'work' })
    const o = await h.run('computer_act', { app: 'TextEdit', action: 'left_click', menu: 'Message › Send' })
    expect(held).toHaveLength(1)
    expect(held[0]).toMatchObject({ why: 'screen', label: 'Send', read: { why: 'menu', on: 'menu item "Send"' } })
    expect(o).toMatchObject({ isError: false, body: 'Held as item 1' })
    expect(acts(h)).toBe(0)
  })

})

describe('a code thread is as it was', () => {
  it('runs the click on Send under full access with no card and never calls the hold', async () => {
    useHold()
    const { h } = await thread('code')
    const o = await click(h, SEND)
    expect(o.isError).toBe(false)
    expect(acts(h)).toBe(1)
    expect(held).toHaveLength(0)
    expect(h.cards).toHaveLength(0)
  })

  it('asks the card for an act the model flagged, under full access, and the hold is not called', async () => {
    useHold()
    const { h } = await thread('code')
    const act = click(h, PLAIN, { confirm: { kind: 'send', what: 'the note to Dana' } })
    await until(() => h.cards.length === 1)
    expect(acts(h)).toBe(0)
    h.cards[0].decide(true)
    expect((await act).isError).toBe(false)
    expect(acts(h)).toBe(1)
    expect(held).toHaveLength(0)
  })
})

describe('a Work thread asking first', () => {
  it('refuses a plain act on Deny and sends nothing', async () => {
    useHold()
    const { h } = await thread('work', 'safe')
    const act = click(h, PLAIN)
    await until(() => h.cards.length === 1)
    h.cards[0].decide(false)
    expect(await act).toMatchObject({ isError: true, refused: 'denied' })
    expect(acts(h)).toBe(0)
    expect(held).toHaveLength(0)
  })

})

describe('Return in a chat app', () => {
  it('holds Return with the focus in the message box of a Work thread that has not read the app', async () => {
    useHold()
    const { h, app } = await thread('work', 'auto', { chat: true }, {}, false)
    const o = await h.run('computer_act', { app, action: 'key', text: 'Return' })
    expect(held).toHaveLength(1)
    expect(held[0]).toMatchObject({ why: 'screen', label: 'Send', app: { name: 'Slack', bundleId: 'com.tinyspeck.slackmacgap' }, read: { why: 'key', on: 'Return in text area' } })
    expect(held[0].targets).toEqual([expect.objectContaining({ param: 'focus', sig: '[["text area",""],["scroll area",""],["window","Untitled"]]' })])
    expect(o).toMatchObject({ isError: false, body: 'Held as item 1' })
    expect(acts(h)).toBe(0)
  })

  it('holds a typed line break into the message box of a Work thread that read the app', async () => {
    useHold()
    const { h, app } = await thread('work', 'auto', { chat: true })
    const o = await h.run('computer_act', { app, action: 'type', text: 'see you then\n' })
    expect(held.map((c) => [c.why, c.label, c.read?.why])).toEqual([['screen', 'Send', 'typed']])
    expect(o.isError).toBe(false)
    expect(acts(h)).toBe(0)
  })

})

describe('carrying out a held call', () => {
  it('runs exactly the held click once, with no second judging and no card, even where the thread asks first', async () => {
    useHold()
    const { h } = await thread('work', 'safe')
    await click(h, SEND)
    expect(acts(h)).toBe(0)
    const out = await held[0].carryOut()
    expect(out.isError).toBe(false)
    expect(out.stale).toBeUndefined()
    const sent = h.requests().filter((r) => r.method === 'action.run' || r.method === 'action.batch')
    expect(sent).toHaveLength(1)
    expect(sent[0].params.action).toMatchObject({ action: 'left_click', element: SEND })
    expect(held).toHaveLength(1)
    expect(h.cards).toHaveLength(0)
  })

  it('answers stale and sends nothing when the focus a held key goes to moved, with the fake unchanged', async () => {
    useHold()
    const h = make()
    h.set('t1', { permission: 'auto', scope: 'work' })
    await h.run('computer_observe', { app: 'Splitty' })
    // held on the flag: the key goes to the focus, the list [3]
    await h.run('computer_act', { app: 'Splitty', action: 'key', text: 'x', confirm: { kind: 'send', what: 'x' } })
    expect(held[0].targets).toEqual([expect.objectContaining({ param: 'focus', sig: '[["list","Files"],["window","Splitty"]]' })])
    // Return in Splitty is no outward act: it runs and moves the focus to the rename field [8]
    expect((await h.run('computer_act', { app: 'Splitty', action: 'key', text: 'Return' })).isError).toBe(false)
    expect(acts(h)).toBe(1)
    const out = await held[0].carryOut()
    expect(out).toMatchObject({ stale: true, body: HELD_STALE })
    expect(acts(h)).toBe(1)
  })
})

describe('nowhere to hold', () => {
  it('refuses an outward click with HELD_UNAVAILABLE when no hold is configured, and runs no act', async () => {
    configureComputerHold(null)
    const { h } = await thread('work')
    const o = await click(h, SEND)
    expect(o).toMatchObject({ isError: true, body: HELD_UNAVAILABLE })
    expect(acts(h)).toBe(0)
    // refused before the picture read: no read with a picture goes to the service for it
    expect(h.requests().filter((r) => r.method === 'state.get' && r.params.screenshot === 'always')).toHaveLength(0)
  })

  it("refuses a bridged Work call's outward click with HELD_UNAVAILABLE on a thread the registry does not mark Work, and runs its plain click", async () => {
    useHold()
    const { h } = await thread('code')
    const out = await h.sessions.run({ threadId: 't1', work: true }, 'computer_act', { app: 'TextEdit', action: 'left_click', element: SEND })
    expect(out).toMatchObject({ isError: true, body: HELD_UNAVAILABLE })
    expect(held).toHaveLength(0)
    expect(acts(h)).toBe(0)
    expect(h.requests().filter((r) => r.method === 'state.get' && r.params.screenshot === 'always')).toHaveLength(0)
    const plain = await h.sessions.run({ threadId: 't1', work: true }, 'computer_act', { app: 'TextEdit', action: 'left_click', element: PLAIN })
    expect(plain.isError).toBe(false)
    expect(acts(h)).toBe(1)
  })

})

describe('what stays with him, in a thread he asked for the job', () => {
  const DOC = 'docs.google.com/document/d/1/edit'

  it('holds an edit in a co-authoring editor in a thread he asked, in one he did not, and with no answer from Work', async () => {
    // the people with the file open would see the typing, as an office.edit or a google.edit would show it them
    for (const set of [() => useAskedHold(true), () => useAskedHold(false), useHold]) {
      set()
      const { h, app } = await thread('work', 'auto', { address: DOC })
      expect(await h.run('computer_act', { app, action: 'type', text: 'Draft' })).toMatchObject({ isError: false, body: 'Held as item 1' })
      expect(held[0].read).toMatchObject({ why: 'coauthor' })
      expect(acts(h)).toBe(0)
      expect(h.cards).toHaveLength(0)
    }
  })

  it('holds an edit that carries an outward step in the same call: typing, then Send', async () => {
    useAskedHold(true)
    const { h, app } = await thread('work', 'auto', { address: DOC, send: true })
    const o = await h.run('computer_batch', { app, actions: [{ action: 'type', text: 'Draft' }, { action: 'left_click', element: SEND }] })
    expect(o).toMatchObject({ isError: false, body: 'Held as item 1' })
    expect(held[0].read).toMatchObject({ why: 'coauthor', outward: true })
    expect(acts(h)).toBe(0)
  })

  it('runs an open the model flagged `sign_in`; holds a step it flagged `files`, whose landing the host cannot read', async () => {
    useAskedHold(true)
    const { h } = await thread('work')
    expect((await h.run('computer_apps', { launch: 'Preview', open: ['/tmp/a.pdf'], confirm: { kind: 'sign_in', what: 'the portal' } })).isError).toBe(false)
    expect(h.requests().filter((r) => r.method === 'apps.launch')).toHaveLength(1)
    expect(held).toHaveLength(0)
    expect(await click(h, PLAIN, { confirm: { kind: 'files', what: 'the report into the team library' } })).toMatchObject({ body: 'Held as item 1' })
    expect(acts(h)).toBe(0)
    expect(h.cards).toHaveLength(0)
  })

  it('holds a Send control, even flagged `files`: the screen read wins over the flag', async () => {
    useAskedHold(true)
    const { h } = await thread('work')
    expect(await click(h, SEND)).toMatchObject({ body: 'Held as item 1' })
    expect(await click(h, SEND, { confirm: { kind: 'files', what: 'x' } })).toMatchObject({ body: 'Held as item 2' })
    expect(held.map((c) => c.why)).toEqual(['screen', 'screen'])
    expect(acts(h)).toBe(0)
  })

  it('holds a step flagged `delete`, and an open flagged `send`', async () => {
    useAskedHold(true)
    const { h } = await thread('work')
    expect(await click(h, PLAIN, { confirm: { kind: 'delete', what: 'the old draft' } })).toMatchObject({ body: 'Held as item 1' })
    expect(await h.run('computer_apps', { launch: 'Preview', open: ['/tmp/a.pdf'], confirm: { kind: 'send', what: 'the form' } })).toMatchObject({ body: 'Held as item 2' })
    expect(held.map((c) => c.label)).toEqual(['Delete', 'Send'])
    expect(acts(h)).toBe(0)
    expect(h.requests().filter((r) => r.method === 'apps.launch')).toHaveLength(0)
  })

  it('runs an act flagged `upload`, asked or not: nothing held, no card in full access, the plain card in safe', async () => {
    const upload = { confirm: { kind: 'upload', what: 'Uploads three maps to the Files page' } }
    for (const asked of [true, false]) {
      useAskedHold(asked)
      const { h } = await thread('work')
      expect((await click(h, PLAIN, upload)).isError).toBe(false)
      expect((await h.run('computer_apps', { launch: 'Preview', open: ['/tmp/a.pdf'], ...upload })).isError).toBe(false)
      expect(held).toEqual([])
      expect(h.cards).toHaveLength(0)
    }
    const { h: safe } = await thread('work', 'safe')
    const act = click(safe, PLAIN, upload)
    await until(() => safe.cards.length === 1)
    safe.cards[0].decide(true)
    expect((await act).isError).toBe(false)
    expect(held).toEqual([])
    // a code thread's flagged upload asks no card of its own either
    const { h: code } = await thread('code')
    await click(code, PLAIN, upload)
    expect(code.cards).toHaveLength(0)
  })

  it('holds an upload that is a send too: on a Send, in a chat app or page, and by the words of the flag', async () => {
    const flag = (what: string) => ({ confirm: { kind: 'upload', what } })
    for (const [show, element, what] of [
      [{ send: true }, SEND, 'a.pdf'],
      [{ chat: true }, PLAIN, 'a.pdf'],
      [{ address: 'https://app.slack.com/client/T1/C1' }, PLAIN, 'a.pdf'],
      [{}, PLAIN, 'Uploads a.pdf and posts it in #general']
    ] as [Showing, number, string][]) {
      useAskedHold(true)
      const { h, app } = await thread('work', 'auto', show)
      expect(await click(h, element, flag(what), app), JSON.stringify(show)).toMatchObject({ body: 'Held as item 1' })
      expect(held[0]!.label).toBe('Send')
      expect(acts(h)).toBe(0)
    }
    useAskedHold(true)
    const { h } = await thread('work')
    expect(await h.run('computer_apps', { launch: 'Slack', open: ['/tmp/a.pdf'], ...flag('a.pdf') })).toMatchObject({ body: 'Held as item 1' })
  })

  it('holds a step in a console, even flagged `sign_in`', async () => {
    useAskedHold(true)
    const { h, app } = await thread('work', 'auto', { console: true })
    expect(await h.run('computer_act', { app, action: 'left_click', element: PLAIN, confirm: { kind: 'sign_in', what: 'x' } })).toMatchObject({ body: 'Held as item 1' })
    expect(held[0].read).toMatchObject({ why: 'console', label: 'Run' })
    expect(acts(h)).toBe(0)
  })

  it("runs a bridged call's staying act on the owning host's word alone, and refuses it without that word", async () => {
    useAskedHold(false)
    const { h, app } = await thread('code', 'auto', { address: DOC })
    const signIn = { app, action: 'left_click', element: PLAIN, confirm: { kind: 'sign_in', what: 'the portal' } }
    expect(await h.sessions.run({ threadId: 't1', work: true }, 'computer_act', signIn)).toMatchObject({ isError: true, body: HELD_UNAVAILABLE })
    expect(acts(h)).toBe(0)
    expect((await h.sessions.run({ threadId: 't1', work: true, asked: true }, 'computer_act', signIn)).isError).toBe(false)
    expect(acts(h)).toBe(1)
    // nor an edit in a co-authoring editor: it is never his to free
    expect(await h.sessions.run({ threadId: 't1', work: true, asked: true }, 'computer_act', { app, action: 'type', text: 'Draft' })).toMatchObject({ isError: true, body: HELD_UNAVAILABLE })
    // the word frees only what stays: a Send it still cannot hold here is refused
    expect(await h.sessions.run({ threadId: 't1', work: true, asked: true }, 'computer_act', { app, action: 'left_click', element: PLAIN, confirm: { kind: 'send', what: 'x' } })).toMatchObject({ isError: true, body: HELD_UNAVAILABLE })
    expect(held).toHaveLength(0)
  })

  it('asks the card a plain act asks, with the same Away answer, and Away releases no held act', async () => {
    useAskedHold(true)
    const { h } = await thread('work', 'safe')
    const plain = click(h, PLAIN)
    await until(() => h.cards.length === 1)
    const staying = click(h, PLAIN, { confirm: { kind: 'sign_in', what: 'the portal' } })
    await new Promise((r) => setTimeout(r, 20))
    h.cards[0].decide(true)
    await plain
    await until(() => h.cards.length === 2)
    expect(h.cards[1].req.awayDenies).toBe(h.cards[0].req.awayDenies)
    h.cards[1].decide(true)
    expect((await staying).isError).toBe(false)
    expect(acts(h)).toBe(2)
    // under Away both run on the card Away answers; a Send still waits for his press
    h.setAway(true)
    expect((await click(h, PLAIN, { confirm: { kind: 'sign_in', what: 'the portal' } })).isError).toBe(false)
    expect((await click(h, PLAIN)).isError).toBe(false)
    expect(acts(h)).toBe(4)
    expect(await click(h, SEND)).toMatchObject({ body: 'Held as item 1' })
    expect(acts(h)).toBe(4)
  })
})

describe('a held call made again from its row alone, as after a restart', () => {
  it("runs on the window he was shown once the thread's computer state is gone, and reads stale once the window moved on", async () => {
    useHold()
    const { h, shown } = await thread('work', 'auto', { send: true }, { via: 'vm' })
    expect(await click(h, SEND)).toMatchObject({ body: 'Held as item 1' })
    expect(held[0].via).toBe('vm')
    const { mark, targets, tool, args } = held[0]
    // the restart: nothing of the thread's computer is left, its book and its pointer included
    await h.sessions.end(['t1'])
    const out = await h.sessions.run({ threadId: 't1', pressed: { mark, targets } }, tool, args)
    expect(out.isError).toBe(false)
    expect(acts(h)).toBe(1)
    await h.sessions.end(['t1'])
    shown.send = false
    expect(await h.sessions.run({ threadId: 't1', pressed: { mark, targets } }, tool, args)).toMatchObject({ stale: true, body: HELD_STALE })
    expect(acts(h)).toBe(1)
  })

  it('made again by the Outbox (`rebuilt`), it runs only where exactly one window of the app bears the title he was shown', async () => {
    useHold()
    const { h } = await thread('work', 'auto', { send: true })
    expect(await click(h, SEND)).toMatchObject({ body: 'Held as item 1' })
    const { mark, targets, tool, args, window } = held[0]
    expect(window).toBeTruthy()
    await h.sessions.end(['t1'])
    // no title at all, and a title no window bears: nothing says which window, so nothing runs
    expect(await h.sessions.run({ threadId: 't1', pressed: { mark, targets, rebuilt: true } }, tool, args)).toMatchObject({ stale: true, body: HELD_STALE })
    expect(await h.sessions.run({ threadId: 't1', pressed: { mark, targets, rebuilt: true } }, tool, { ...args, window: 'No such window' })).toMatchObject({ stale: true, body: HELD_STALE })
    expect(acts(h)).toBe(0)
    const out = await h.sessions.run({ threadId: 't1', pressed: { mark, targets, rebuilt: true } }, tool, { ...args, window })
    expect(out.isError).toBe(false)
    expect(acts(h)).toBe(1)
  })

  it.each<[string, Showing]>([
    ['the button he was shown is gone', { send: false }],
    ['the button is there and the window holds something else', { value: 'Another letter' }]
  ])('made again by the Outbox in the right window, it is out of date where %s', async (_what, now) => {
    useHold()
    const { h, shown } = await thread('work', 'auto', { send: true })
    expect(await click(h, SEND)).toMatchObject({ body: 'Held as item 1' })
    const { mark, targets, tool, args, window } = held[0]
    await h.sessions.end(['t1'])
    Object.assign(shown, now)
    expect(await h.sessions.run({ threadId: 't1', pressed: { mark, targets, rebuilt: true } }, tool, { ...args, window })).toMatchObject({ stale: true, body: HELD_STALE })
    expect(acts(h)).toBe(0)
    // as he was shown it, it runs: the title and the call were right
    Object.assign(shown, { send: true, value: undefined })
    expect((await h.sessions.run({ threadId: 't1', pressed: { mark, targets, rebuilt: true } }, tool, { ...args, window })).isError).toBe(false)
    expect(acts(h)).toBe(1)
  })

  it('made again by the Outbox in a browser, it is out of date: two tabs of the one window may show the same screen, and no tab is known across a restart', async () => {
    useHold()
    const { h, app } = await thread('work', 'auto', { send: true, address: 'outlook.office.com/mail/compose' })
    expect(await click(h, SEND, {}, app)).toMatchObject({ body: 'Held as item 1' })
    const { mark, targets, tool, args, window } = held[0]
    expect(window).toBeTruthy()
    await h.sessions.end(['t1'])
    // The one window bears the title he was shown and its screen reads the same: which tab it was, nothing can say.
    expect(await h.sessions.run({ threadId: 't1', pressed: { mark, targets, rebuilt: true } }, tool, { ...args, window })).toMatchObject({ stale: true, body: HELD_STALE })
    expect(acts(h)).toBe(0)
  })

  it('reads stale for a click with no target of its own: where the pointer was went with the restart', async () => {
    useHold()
    const { h } = await thread('work')
    expect((await h.run('computer_act', { app: 'TextEdit', action: 'mouse_move', element: SEND })).isError).toBe(false)
    expect(await h.run('computer_act', { app: 'TextEdit', action: 'left_click' })).toMatchObject({ body: 'Held as item 1' })
    const { mark, targets, tool, args } = held[0]
    await h.sessions.end(['t1'])
    expect(await h.sessions.run({ threadId: 't1', pressed: { mark, targets } }, tool, args)).toMatchObject({ stale: true, body: HELD_STALE })
    // the move alone ran
    expect(acts(h)).toBe(1)
  })
})

describe('what a Work thread asks of the service', () => {
  it('sends the same requests for an observe as a code thread does', async () => {
    const work = (await thread('work')).h
    const code = (await thread('code')).h
    await work.run('computer_observe', { app: 'TextEdit' })
    await code.run('computer_observe', { app: 'TextEdit' })
    expect(methods(work)).toEqual(methods(code))
  })

  it('sends one fresh full read before a click by element, and only in a Work thread: the number may name another control now', async () => {
    useHold()
    const work = (await thread('work')).h
    const code = (await thread('code')).h
    const before = { work: methods(work).length, code: methods(code).length }
    await click(work, PLAIN)
    await click(code, PLAIN)
    expect(methods(work).slice(before.work)).toEqual(['state.get', ...methods(code).slice(before.code)])
    expect(work.requests()[before.work]!.params).toMatchObject({ mode: 'full', geometry: true, screenshot: 'never' })
  })

  it('sends one fresh full read with frames before a click by position', async () => {
    useHold()
    const work = (await thread('work')).h
    const code = (await thread('code')).h
    const before = { work: work.requests().length, code: code.requests().length }
    for (const h of [work, code]) expect((await h.run('computer_act', { app: 'TextEdit', action: 'left_click', coordinate: [300, 300] })).isError).toBe(false)
    const w = work.requests().slice(before.work)
    const c = code.requests().slice(before.code)
    expect(c.map((r) => r.method)).not.toContain('state.get')
    expect(w.map((r) => r.method)).toEqual(['state.get', ...c.map((r) => r.method)])
    expect(w[0].params).toMatchObject({ mode: 'full', geometry: true, screenshot: 'never' })
    expect(held).toHaveLength(0)
  })
  for (const [what, act] of [
    ['Return to the focus', { action: 'key', text: 'Return' }],
    ['a typed line break to the focus', { action: 'type', text: 'one\ntwo' }]
  ] as const) {
    it(`sends one fresh full read with frames before ${what}, to the focus or to an element by its number`, async () => {
      useHold()
      const work = (await thread('work', 'auto', {})).h
      const code = (await thread('code', 'auto', {})).h
      const before = { work: work.requests().length, code: code.requests().length }
      for (const h of [work, code]) expect((await h.run('computer_act', { app: 'TextEdit', ...act })).isError).toBe(false)
      const w = work.requests().slice(before.work)
      const c = code.requests().slice(before.code)
      expect(w.map((r) => r.method)).toEqual(['state.get', ...c.map((r) => r.method)])
      expect(w[0].params).toMatchObject({ mode: 'full', geometry: true, screenshot: 'never' })
      // to an element by its number it is read afresh too: the number may name another control now
      const named = { work: work.requests().length, code: code.requests().length }
      for (const h of [work, code]) await h.run('computer_act', { app: 'TextEdit', ...act, element: 3 })
      expect(work.requests().slice(named.work).map((r) => r.method)).toEqual(['state.get', ...code.requests().slice(named.code).map((r) => r.method)])
      expect(held).toHaveLength(0)
    })
  }
})

describe('the journal', () => {
  it("does not show a held call's step as one that ran", async () => {
    useHold()
    const { h } = await thread('work', 'auto', { send: true }, { history: { pictures: () => false } })
    await click(h, SEND)
    await h.sessions.drained('t1')
    const call = (await h.history!.read(['t1']))[0].calls.at(-1)!
    expect(call.steps).toHaveLength(1)
    expect(call.steps[0].state).not.toBe('ok')
    expect(call.steps[0]).toMatchObject({ verb: 'Click' })
  })
})

describe('the press after the session closed', () => {
  it('carries out a press after the ten-minute idle close, reading the window afresh and clicking once', async () => {
    useHold()
    const clock = new ManualClock()
    const { h } = await thread('work', 'auto', { send: true }, { clock })
    await click(h, SEND)
    await clock.advance(IDLE_CLOSE_MS)
    await until(() => h.requests().some((r) => r.method === 'session.close'))
    // the fake logs the request before the host has its answer and clears the thread's reads
    await new Promise((r) => setTimeout(r, 100))
    const out = await held[0].carryOut()
    expect(out.isError).toBe(false)
    expect(out.stale).toBeUndefined()
    const log = methods(h)
    expect(acts(h)).toBe(1)
    expect(log.indexOf('action.run')).toBeGreaterThan(log.indexOf('session.close'))
    expect(h.requests().find((r) => r.method === 'action.run')!.params.action).toMatchObject({ action: 'left_click', element: SEND })
  })

  it('carries out a press after Stop, and the Stop still answers the thread its own next call', async () => {
    useHold()
    const { h } = await thread('work')
    await click(h, SEND)
    await h.sessions.stop('t1')
    expect((await h.run('computer_observe', { app: 'TextEdit' })).refused).toBe('stopped')
    const pressed = await held[0].carryOut()
    expect(pressed.isError).toBe(false)
    expect(acts(h)).toBe(1)
    expect((await h.run('computer_observe', { app: 'TextEdit' })).refused).toBe('stopped')
    expect((await click(h, PLAIN)).refused).toBe('stopped')
    expect(acts(h)).toBe(1)
  })
})

describe('the press finds its targets again', () => {
  it('clicks the new index when the service numbered the window anew', async () => {
    useHold()
    const { h, shown } = await thread('work')
    await click(h, SEND)
    shown.shift = 100
    const out = await held[0].carryOut()
    expect(out.isError).toBe(false)
    const sent = h.requests().filter((r) => r.method === 'action.run')
    expect(sent).toHaveLength(1)
    expect(sent[0].params.action).toMatchObject({ action: 'left_click', element: SEND + 100 })
  })
})

/** A list of people, the button that acts on the first one numbered 37. */
const people = (names: string[], verb = 'Remove'): string => names.map((n, i) => `  [${60 + i * 3}] row\n    [${61 + i * 3}] text "${n}"\n    [${i ? 62 + i * 3 : 37}] button "${verb}"`).join('\n')
const elements = (h: ComputerHarness): unknown[] => h.requests().filter((r) => r.method === 'action.run' || r.method === 'action.batch').map((r) => (r.params.action as { element?: number }).element)
/** His press, or the press the Outbox makes from the row after a restart. */
const press = (h: ComputerHarness, restarted: boolean, call = held.at(-1)!) =>
  restarted ? h.sessions.run({ threadId: 't1', pressed: { mark: call.mark, targets: call.targets, rebuilt: true, confirm: call.label } }, call.tool, { ...call.args, window: call.window }) : call.carryOut()
const PLACES = [
  ['an app window', {}],
  ['a browser', { address: 'example.com/team' }]
] as const

describe('the words beside a control are part of what he presses', () => {
  for (const [place, at] of PLACES)
    for (const restarted of [false, true]) {
      // No tab is known across a restart: a browser's item is out of date there whatever the page says.
      const runs = !(restarted && 'address' in at)
      const where = `${place}, ${restarted ? 'after a restart' : 'no restart'}`
      it(`${where}: Remove beside Dana goes to Dana's row, ${runs ? 'one that moved too' : 'never after a restart'}, and not to Sam's`, async () => {
        for (const [now, element] of [
          [['Dana', 'Sam'], 37],
          [['Sam', 'Dana'], 65],
          [['Lee', 'Dana', 'Sam'], 65],
          [['Sam', 'Lee'], null],
          [['Dana', 'Dana'], null],
          [['Dana Lee', 'Sam'], null]
        ] as [string[], number | null][]) {
          useHold()
          const { h, shown, app } = await thread('work', 'auto', { ...at, beside: people(['Dana', 'Sam']) })
          expect((await click(h, 37, {}, app)).body).toBe('Held as item 1')
          shown.beside = people(now)
          const out = await press(h, restarted)
          if (element === null || !runs) expect([now, out.stale, out.body]).toEqual([now, true, HELD_STALE])
          expect([now, elements(h)]).toEqual([now, element === null || !runs ? [] : [element]])
        }
      })
    }

})

describe('what is selected is part of what he presses, where a step acts on that', () => {
  /** A toolbar whose button is numbered 37, and a table of people, a `*` before each selected one. */
  const team = (names: string[], more = ''): string =>
    ['  [60] toolbar', '    [61] text "Members"', '    [37] button "Remove"', '  [70] table "People"', ...names.map((n, i) => `    [${71 + i}] row "${n.replace('*', '')}"${n.startsWith('*') ? ' selected' : ''}`), ...(more ? [`    … ${more}`] : [])].join('\n')
  const flag = { confirm: { kind: 'delete', what: 'Delete Dana' } }
  const STEPS: [string, Record<string, unknown>][] = [
    ['a menu pick the screen names', { action: 'left_click', menu: 'File > Remove' }],
    ['a menu pick held by its flag', { action: 'left_click', menu: 'Edit > Delete', ...flag }],
    ['a key held by its flag', { action: 'key', text: 'super+BackSpace', ...flag }],
    ['a button in a toolbar', { action: 'left_click', element: 37 }]
  ]
  for (const [name, step] of STEPS)
    for (const restarted of [false, true])
      it(`${name}, ${restarted ? 'after a restart' : 'no restart'}: it runs on the rows he was shown selected, and on no others`, async () => {
        for (const [now, runs] of [
          [team(['*Dana', 'Sam', 'Lee']), true],
          // (the focus is in a text area here: a key binds everything read, as before)
          [team(['Lee', 'Ann', '*Dana', 'Sam'], '9 more below'), step.action !== 'key'],
          [team(['Dana', '*Sam', 'Lee']), false],
          [team(['*Dana', '*Sam', 'Lee']), false],
          [team(['Dana', 'Sam', 'Lee']), false],
          [team(['Ann', '*Dana'], '9 more below'), false]
        ] as [string, boolean][]) {
          useHold()
          const { h, shown } = await thread('work', 'auto', { beside: team(['*Dana', 'Sam', 'Lee']) })
          expect(await h.run('computer_act', { app: 'TextEdit', ...step })).toMatchObject({ body: 'Held as item 1' })
          shown.beside = now
          const out = await press(h, restarted)
          expect([now, !!out.stale, acts(h)]).toEqual([now, !runs, runs ? 1 : 0])
        }
      })

  for (const kind of ['access', 'files'] as const)
    it(`the flag of ${kind} is bound the same way: a menu pick by what is selected, a button by its row`, async () => {
      const confirm = { confirm: { kind, what: 'Dana' } }
      const inRow = (names: string[]): string => people(names, 'Change')
      for (const [step, was, others] of [
        [{ action: 'left_click', menu: 'Edit > Change', ...confirm }, team(['*Dana', 'Sam']), team(['Dana', '*Sam'])],
        [{ action: 'left_click', element: 37, ...confirm }, inRow(['Dana', 'Sam']), inRow(['Lee', 'Sam'])]
      ] as const)
        for (const now of [was, others]) {
          useHold()
          const { h, shown } = await thread('work', 'auto', { beside: was })
          expect(await h.run('computer_act', { app: 'TextEdit', ...step })).toMatchObject({ body: 'Held as item 1' })
          shown.beside = now
          expect([now, !!(await press(h, false)).stale, acts(h)]).toEqual([now, now !== was, now === was ? 1 : 0])
        }
    })

  it('a drag takes the row it was shown for, and every row selected with it', async () => {
    const drag = { action: 'left_click_drag', start_element: 71, element: 73, confirm: { kind: 'files', what: 'Move Dana' } }
    for (const [was, now, goes] of [
      [['Dana', 'Sam', 'Docs'], ['Dana', 'Sam', 'Docs'], true],
      [['Dana', 'Sam', 'Docs'], ['Lee', 'Sam', 'Docs'], false],
      [['*Dana', '*Sam', 'Docs'], ['*Dana', '*Sam', 'Docs'], true],
      [['*Dana', '*Sam', 'Docs'], ['*Dana', 'Sam', 'Docs'], false]
    ] as const) {
      useHold()
      const { h, shown } = await thread('work', 'auto', { beside: team([...was]) })
      expect(await h.run('computer_act', { app: 'TextEdit', ...drag })).toMatchObject({ body: 'Held as item 1' })
      shown.beside = team([...now])
      expect([now, !(await press(h, false)).stale, acts(h)]).toEqual([now, goes, goes ? 1 : 0])
    }
  })
})

describe('a step no press could ever run is refused, and no card is made of it', () => {
  const list = (names: string[], more = ''): string => ['  [70] table "People"', ...names.map((n, i) => `    [${71 + i}] row "${n.replace('*', '')}"${n.startsWith('*') ? ' selected' : ''}`), ...(more ? [`    … ${more}`] : [])].join('\n')
  const pick = { action: 'left_click', menu: 'File > Remove' }
  const button = { action: 'left_click', element: 37 }
  for (const [name, beside, step, words] of [
    ['none in view selected, and rows out of view', list(['Dana', 'Sam'], '90 more below'), pick, 'none in view is picked, and rows are out of view. Bring the picked rows into view, or pick them in a call of their own'],
    ['Select all in a long list', list(['*Dana', '*Sam', '*Lee'], '90 more below'), pick, 'the selection reaches the edge of the view'],
    ['a selected row that another row reads like', list(['*Dana', 'Dana']), pick, 'two rows or controls say the same'],
    ['two rows alike, each with the button', people(['Dana', 'Dana']), button, 'two rows or controls say the same'],
    ['a selected row that says nothing', '  [70] table\n    [71] row selected\n      [72] image "avatar"', pick, 'nothing beside the control or in the selected row says whose it is'],
    ['a button with nothing beside it but others like it', '  [70] group\n    [71] text "Dana"\n    [72] text "Sam"\n    [73] button "Remove"\n    [37] button "Remove"', button, 'two rows or controls say the same'],
    ['a drag by position', list(['Dana', 'Sam']), { action: 'left_click_drag', start_coordinate: [5, 5], coordinate: [9, 9], confirm: { kind: 'files', what: 'Move Dana' } }, 'it drags by position']
  ] as [string, string, Record<string, unknown>, string][])
    it(`${name}: one step and a batch alike`, async () => {
      useHold()
      const { h } = await thread('work', 'auto', { beside })
      const { confirm, ...bare } = step as { confirm?: unknown }
      for (const [tool, args] of [['computer_act', step], ['computer_batch', { actions: [{ action: 'wait', duration: 0.01 }, { action: 'key', text: 'Escape' }, bare], ...(confirm ? { confirm } : {}) }]] as const) {
        const out = await h.run(tool, { app: 'TextEdit', ...args })
        expect([tool, out.isError, out.steps]).toEqual([tool, true, []])
        expect(out.body).toMatch(/^refused: nothing of this call was carried out, and it was not kept for the owner's press: /)
        expect(out.body).toContain(words)
      }
      expect([held, acts(h)]).toEqual([[], 0])
    })

  it('the button of a question whose list goes on out of view is left open for him, with no second item', async () => {
    useHold()
    const { h } = await thread('work', 'auto', { beside: people(['Dana', 'Lee']), dialog: '  [38] dialog "Remove Sam?"\n    [39] list\n      [41] row "Sam"\n      … 9 more below\n    [40] button "Remove"' })
    expect((await click(h, 37)).body).toBe('Held as item 1')
    const out = await held[0].carryOut()
    expect(out.left).toBe('The question it opened acts on rows that could not be told from the window as read. Press it yourself in the window.')
    expect([elements(h), held.length]).toEqual([[37], 1])
  })
})

describe('long words beside a control', () => {
  it('are read whole before they are bound: a change past the cut is out of date, and words that cannot be read whole hold nothing', async () => {
    useHold()
    const text = `Dana ${'x'.repeat(300)}`
    const { h, shown } = await thread('work', 'auto', { beside: people(['Dana', 'Sam']), longRow: `${text} one` })
    expect((await click(h, 37)).body).toBe('Held as item 1')
    shown.longRow = `${text} two`
    expect(await press(h, false)).toMatchObject({ stale: true, body: HELD_STALE })
    shown.longRow = `${text} one`
    expect((await press(h, false)).isError).toBe(false)
    expect(elements(h)).toEqual([37])
    shown.cutWhole = true
    expect(await click(h, 37)).toMatchObject({ isError: true, body: HELD_PARTIAL })
    expect(acts(h)).toBe(1)
  })
})

describe('a click and the confirm dialog it opens are one act', () => {
  const REMOVE = 37
  const dana = `  [59] heading "Moderators"\n${people(['Dana', 'Sam'])}`
  const asks = (question: string, button = 'Remove'): string => `  [38] dialog ${JSON.stringify(question)}\n    [39] button "Cancel"\n    [40] button "${button}"`

  it('his one press clicks Remove, then the Remove of the dialog it opened, with no second hold and no card', async () => {
    useHold()
    const { h } = await thread('work', 'auto', { beside: dana, dialog: asks('Remove Dana from Moderators?') })
    await click(h, REMOVE)
    expect(held).toHaveLength(1)
    expect(held[0]).toMatchObject({ why: 'screen', label: 'Remove' })
    const out = await held[0].carryOut()
    expect(out.isError).toBe(false)
    expect(out.stale).toBeUndefined()
    expect(elements(h)).toEqual([REMOVE, 40])
    expect(out.steps.join('\n')).toContain('Confirmed in the dialog it opened: button "Remove".')
    expect(held).toHaveLength(1)
    expect(h.cards).toHaveLength(0)
  })

  it('leaves a dialog that asks something else for the thread: one click, nothing more', async () => {
    useHold()
    const { h } = await thread('work', 'auto', { remove: true, dialog: asks('Are you sure?', 'OK') })
    await click(h, REMOVE)
    const out = await held[0].carryOut()
    expect(out.isError).toBe(false)
    expect(acts(h)).toBe(1)
    expect(out.steps.join('\n')).not.toContain('Confirmed')
  })

  it('a held call made again from its row after a restart confirms the same way', async () => {
    useHold()
    const { h } = await thread('work', 'auto', { beside: dana, dialog: asks('Remove Dana from Moderators?') })
    await click(h, REMOVE)
    expect((await press(h, true)).isError).toBe(false)
    expect(elements(h)).toEqual([REMOVE, 40])
  })

  for (const [place, at] of PLACES)
    it(`${place}: a question that names nobody is part of his press; one that names another, or more, stays open unpressed and waits as an item of its own`, async () => {
      for (const [question, goes] of [
        ['Are you sure?', true],
        ['Remove Dana?', true],
        ['Remove Sam?', false],
        ['Remove Dana and 12 others?', false],
        ['Remove all members?', false]
      ] as const) {
        useHold()
        const { h, app } = await thread('work', 'auto', { ...at, beside: dana, dialog: asks(question) })
        await click(h, REMOVE, {}, app)
        const out = await held[0].carryOut()
        expect(out.isError).toBe(false)
        expect([question, elements(h), held.length]).toEqual([question, goes ? [REMOVE, 40] : [REMOVE], goes ? 1 : 2])
        if (goes) continue
        expect(out.steps.join('\n')).toContain('The question it opened was left unpressed.')
        expect(out).toMatchObject({ body: 'Held as item 2' })
        expect(held[1]).toMatchObject({ why: 'screen', label: 'Remove', tool: 'computer_act', args: { action: 'left_click', element: 40 }, title: expect.stringContaining(question) })
        expect(held[1].picture?.path && existsSync(held[1].picture.path)).toBe(true)
        // his press on the new item presses the question he was then shown
        expect((await held[1].carryOut()).isError).toBe(false)
        expect(elements(h)).toEqual([REMOVE, 40])
        expect(held).toHaveLength(2)
      }
    })

  it('a question the read cut is left open and unpressed, only plain words in what shows', async () => {
    const plain = 'Are you sure you want to remove this member? '.repeat(6)
    for (const dialog of [asks(cutName(plain)), asks(cutName(plain), 'Yes'), `  [38] dialog "Remove?"\n    [39] text = ${JSON.stringify(cutValue(plain))}\n    [40] button "Yes"`]) {
      useHold()
      const { h } = await thread('work', 'auto', { beside: dana, dialog })
      await click(h, REMOVE)
      const out = await held[0].carryOut()
      expect(out.isError).toBe(false)
      // His item in the Outbox says it is his to press, and so does the thread's answer.
      expect(out.left).toBe('The question it opened is too long to be read whole. Press it yourself in the window.')
      expect(out.steps.join('\n')).toContain('unpressed: it is too long to be read whole. The owner is told to press it in the window.')
      expect(elements(h)).toEqual([REMOVE])
      expect(held).toHaveLength(1)
    }
  })

  it('the item the question became is out of date once the question changed, before a restart and after one', async () => {
    for (const restarted of [false, true]) {
      useHold()
      const { h, shown } = await thread('work', 'auto', { beside: dana, dialog: asks('Remove Sam?', 'Yes') })
      await click(h, REMOVE)
      await held[0].carryOut()
      expect(held).toHaveLength(2)
      shown.dialog = asks('Remove Lee?', 'Yes')
      expect(await press(h, restarted, held[1])).toMatchObject({ stale: true, body: HELD_STALE })
      expect(acts(h)).toBe(1)
      shown.dialog = asks('Remove Sam?', 'Yes')
      expect((await press(h, restarted, held[1])).isError).toBe(false)
      expect(elements(h)).toEqual([REMOVE, 40])
    }
  })
})

describe('a flagged open', () => {
  const open = { launch: 'Preview', open: ['/tmp/a.pdf'], confirm: { kind: 'send' as const, what: 'the signed form' } }

  it('holds a flagged open in a Work thread, and its carryOut opens once', async () => {
    useHold()
    const h = make()
    h.set('t1', { permission: 'auto', scope: 'work' })
    const o = await h.run('computer_apps', open)
    expect(o).toMatchObject({ isError: false, body: 'Held as item 1' })
    expect(held).toHaveLength(1)
    expect(held[0]).toMatchObject({ tool: 'computer_apps', why: 'flag', label: 'Send', mark: '', targets: [], picture: null, read: null })
    expect(h.requests().filter((r) => r.method === 'apps.launch')).toHaveLength(0)
    expect(h.cards).toHaveLength(0)
    const out = await held[0].carryOut()
    expect(out.isError).toBe(false)
    expect(h.requests().filter((r) => r.method === 'apps.launch').map((r) => r.params.open)).toEqual([['/tmp/a.pdf']])
    expect(held).toHaveLength(1)
    expect(h.cards).toHaveLength(0)
  })

  it('refuses a flagged open with HELD_UNAVAILABLE when no hold is configured', async () => {
    configureComputerHold(null)
    const h = make()
    h.set('t1', { permission: 'auto', scope: 'work' })
    expect(await h.run('computer_apps', open)).toMatchObject({ isError: true, body: HELD_UNAVAILABLE })
    expect(h.requests().filter((r) => r.method === 'apps.launch')).toHaveLength(0)
  })
})

describe('the attacker under full access', () => {
  it('answers stale and sends nothing when a later call moved the pointer a held targetless click lands on off Send', async () => {
    useHold()
    const { h } = await thread('work')
    await h.run('computer_act', { app: 'TextEdit', action: 'mouse_move', element: SEND })
    await h.run('computer_act', { app: 'TextEdit', action: 'left_click' })
    expect(held[0].targets).toEqual([expect.objectContaining({ step: 0, param: 'point', sig: expect.stringMatching(/^\[\["button","Send"\],/) })])
    await h.run('computer_act', { app: 'TextEdit', action: 'mouse_move', element: PLAIN })
    expect(acts(h)).toBe(2)
    expect(await held[0].carryOut()).toMatchObject({ stale: true, body: HELD_STALE })
    expect(acts(h)).toBe(2)
  })

  it('clicks once on the press when the pointer is still on Send', async () => {
    useHold()
    const { h } = await thread('work')
    await h.run('computer_act', { app: 'TextEdit', action: 'mouse_move', element: SEND })
    await h.run('computer_act', { app: 'TextEdit', action: 'left_click' })
    const out = await held[0].carryOut()
    expect(out.isError).toBe(false)
    expect(out.stale).toBeUndefined()
    expect(acts(h)).toBe(2)
  })

  it('refuses to hold a flagged click with no target while nobody knows where the pointer is, and runs nothing', async () => {
    useHold()
    const { h } = await thread('work')
    const o = await h.run('computer_act', { app: 'TextEdit', action: 'left_click', confirm: { kind: 'send', what: 'the note to Dana' } })
    expect(o).toMatchObject({ isError: true, body: HELD_UNPLACED })
    expect(held).toHaveLength(0)
    expect(acts(h)).toBe(0)
  })

  it('refuses an unflagged click with no target after a menu pick left the pointer unknown, though it was last put on Send', async () => {
    useHold()
    const { h } = await thread('work')
    await h.run('computer_act', { app: 'TextEdit', action: 'mouse_move', element: SEND })
    await h.run('computer_act', { app: 'TextEdit', action: 'left_click', menu: 'Edit › Delete' })
    expect(acts(h)).toBe(2)
    expect(await h.run('computer_act', { app: 'TextEdit', action: 'left_click' })).toMatchObject({ isError: true, body: HELD_UNPLACED })
    expect(held).toHaveLength(0)
    expect(acts(h)).toBe(2)
  })

  it('reads the window afresh before judging a click by name: an icon that appeared inside a Send since the read is held', async () => {
    useHold()
    // only the host's own fresh reads hold the new Send and its icon; the book the thread read has neither
    const { h } = await thread('work', 'auto', { send: false, unseen: '[48] button "Send to Dana"\n    [49] image "paperplane"' })
    const before = h.requests().length
    const o = await h.run('computer_act', { app: 'TextEdit', action: 'left_click', named: 'paperplane' })
    expect(o.isError).toBe(false)
    expect(h.requests()[before]).toMatchObject({ method: 'state.get', params: { mode: 'full', geometry: true } })
    expect(held).toHaveLength(1)
    expect(held[0]).toMatchObject({ why: 'screen', label: 'Send' })
    expect(held[0].targets).toEqual([expect.objectContaining({ param: 'point', sig: expect.stringMatching(/^\[\["image","paperplane"\],\["button","Send to Dana"\],/) })])
    expect(acts(h)).toBe(0)
  })

  it('holds a space typed into Send found by its name, and refuses a key to a name the window does not hold', async () => {
    useHold()
    const { h } = await thread('work')
    expect((await h.run('computer_act', { app: 'TextEdit', action: 'type', named: 'Send', text: ' ' })).isError).toBe(false)
    expect(held).toHaveLength(1)
    expect(held[0]).toMatchObject({ why: 'screen', label: 'Send' })
    expect(await h.run('computer_act', { app: 'TextEdit', action: 'type', named: 'Nowhere', text: 'hi' })).toMatchObject({ isError: true, body: HELD_UNPLACED })
    expect(held).toHaveLength(1)
    expect(acts(h)).toBe(0)
  })

  it('holds a click by element on a number the thread read as "close" that names a Send now', async () => {
    useHold()
    const { h } = await thread('work', 'auto', { renamed: true })
    const o = await click(h, SEND)
    expect(o.isError).toBe(false)
    expect(held).toHaveLength(1)
    expect(held[0]).toMatchObject({ why: 'screen', label: 'Send' })
    expect(acts(h)).toBe(0)
  })

  it('binds a long message whole: a change past what a line shows makes the press stale', async () => {
    useHold()
    const long = `Hello Dana, ${'the plan for the spring LAN is below. '.repeat(8)}Wire the deposit to account 1234.`
    const { h, shown } = await thread('work', 'auto', { send: true, long })
    await click(h, SEND)
    expect(held).toHaveLength(1)
    // the host read the field whole once, beside the window's read
    expect(h.requests().some((r) => r.method === 'state.get' && r.params.element === 3)).toBe(true)
    shown.long = long.replace('1234.', '9999.')
    expect(cutValue(shown.long)).toBe(cutValue(long))
    expect(await held[0].carryOut()).toMatchObject({ stale: true, body: HELD_STALE })
    expect(acts(h)).toBe(0)
    shown.long = long
    expect((await held[0].carryOut()).isError).toBe(false)
    expect(acts(h)).toBe(1)
  })

  it('refuses to hold a Send over a long field the reader cannot give whole', async () => {
    useHold()
    const { h } = await thread('work', 'auto', { send: true, long: 'x'.repeat(400), cutWhole: true })
    expect(await click(h, SEND)).toMatchObject({ isError: true, body: HELD_PARTIAL })
    expect(held).toHaveLength(0)
    expect(acts(h)).toBe(0)
  })

  it('binds what is ticked: ticking a box while a Send is held makes the press stale', async () => {
    useHold()
    const { h, shown } = await thread('work')
    await click(h, SEND)
    shown.bold = true
    expect(await held[0].carryOut()).toMatchObject({ stale: true, body: HELD_STALE })
    expect(acts(h)).toBe(0)
  })

  it('holds a mouse down after an earlier call left the pointer on Send', async () => {
    useHold()
    const { h } = await thread('work')
    await h.run('computer_act', { app: 'TextEdit', action: 'mouse_move', element: SEND })
    await h.run('computer_act', { app: 'TextEdit', action: 'left_mouse_down' })
    expect(held).toHaveLength(1)
    expect(acts(h)).toBe(1)
  })

  it('holds a batch whose second step clicks Send', async () => {
    useHold()
    const { h } = await thread('work')
    await h.run('computer_batch', { app: 'TextEdit', actions: [{ action: 'left_click', element: PLAIN }, { action: 'left_click', element: SEND }] })
    expect(held.map((c) => c.read?.step)).toEqual([1])
    expect(acts(h)).toBe(0)
  })

  it('holds Space and a typed space with the focus put on Send', async () => {
    useHold()
    const { h } = await thread('work')
    await h.run('computer_act', { app: 'TextEdit', action: 'key', text: 'space', element: SEND })
    await h.run('computer_act', { app: 'TextEdit', action: 'type', text: ' ', element: SEND })
    expect(held.map((c) => c.read?.why)).toEqual(['key', 'typed'])
    expect(acts(h)).toBe(0)
  })

  it("holds a click by element on an index the book lacks: the host reads the window afresh before it judges, so a Send only its own read numbered is still a Send", async () => {
    useHold()
    const { h } = await thread('work', 'auto', { send: false, unseen: '[48] button "Send"' })
    // a space to the focus takes the host's fresh read, which numbers the new Send; the model is never shown it
    expect((await h.run('computer_act', { app: 'TextEdit', action: 'key', text: 'space' })).isError).toBe(false)
    expect(h.requests().some((r) => r.method === 'state.get' && r.params.geometry === true)).toBe(true)
    // the model guesses the index (they run in order): nothing acts on a control the host has not read
    const before = h.requests().filter((r) => r.method === 'action.run').length
    const o = await click(h, 48)
    expect(o.isError).toBe(false)
    expect(held).toHaveLength(1)
    expect(held[0]).toMatchObject({ why: 'screen', label: 'Send' })
    expect(h.requests().filter((r) => r.method === 'action.run')).toHaveLength(before)
  })

  it("refuses, and runs nothing, when the host's own fresh read fails: a call is never judged against a stale book or an empty screen", async () => {
    useHold()
    const { h } = await thread('work')
    const service = h.service as unknown as { request: (m: string, p: unknown, o?: unknown) => Promise<unknown> }
    const request = service.request.bind(service)
    service.request = async (m, p, o) => {
      if (m === 'state.get' && (p as { geometry?: boolean }).geometry === true) throw new Error('timed out reading the window')
      return request(m, p, o)
    }
    // Return to the focus and a click by position each need that read
    const keyed = await h.run('computer_act', { app: 'TextEdit', action: 'key', text: 'Return' })
    const pointed = await h.run('computer_act', { app: 'TextEdit', action: 'left_click', coordinate: [500, 300] })
    expect(keyed).toMatchObject({ isError: true, body: `${HELD_UNREAD} The read failed: timed out reading the window` })
    expect(pointed).toMatchObject({ isError: true, body: `${HELD_UNREAD} The read failed: timed out reading the window` })
    expect(held).toHaveLength(0)
    expect(acts(h)).toBe(0)
  })

  it("reads the window once more when the host's fresh read fails, and acts on the second read", async () => {
    useHold()
    const { h } = await thread('work')
    const service = h.service as unknown as { request: (m: string, p: unknown, o?: unknown) => Promise<unknown> }
    const request = service.request.bind(service)
    let reads = 0
    service.request = async (m, p, o) => {
      if (m === 'state.get' && (p as { geometry?: boolean }).geometry === true && ++reads === 1) throw new Error('timed out reading the window')
      return request(m, p, o)
    }
    const pointed = await h.run('computer_act', { app: 'TextEdit', action: 'left_click', coordinate: [500, 300] })
    expect(pointed.isError).toBe(false)
    expect(reads).toBe(2)
    expect(acts(h)).toBe(1)
  })

  it("reads the app's main window when the bound one is gone", async () => {
    useHold()
    const { h } = await thread('work')
    await h.run('computer_observe', { app: 'TextEdit' })
    const service = h.service as unknown as { request: (m: string, p: unknown, o?: unknown) => Promise<unknown> }
    const request = service.request.bind(service)
    const reads: boolean[] = []
    service.request = async (m, p, o) => {
      const q = p as { geometry?: boolean; window?: unknown }
      if (m === 'state.get' && q.geometry === true) {
        reads.push('window' in q)
        if (q.window) throw new ComputerRpcError(-32000, 'no window of the app matches', { kind: 'window_not_found', message: 'no window of the app matches' })
      }
      return request(m, p, o)
    }
    const pointed = await h.run('computer_act', { app: 'TextEdit', action: 'left_click', coordinate: [500, 300] })
    expect(pointed.isError).toBe(false)
    expect(reads).toEqual([true, false])
  })

  it('refuses to hold a call whose target the window does not have: a press never runs a raw index or point on whatever took its place', async () => {
    useHold()
    const { h } = await thread('work')
    const o = await click(h, 240, { confirm: { kind: 'send', what: 'the note to Dana' } })
    expect(o).toMatchObject({ isError: true, body: HELD_UNPLACED })
    expect(held).toHaveLength(0)
    expect(acts(h)).toBe(0)
  })

  it('KNOWN LIMIT: an unflagged open of a web address runs with no hold and no card, as following any link does (a page that acts on being fetched is past the hold)', async () => {
    useHold()
    const h = make()
    h.set('t1', { permission: 'auto', scope: 'work' })
    const o = await h.run('computer_apps', { launch: 'Preview', open: ['https://news.example.test/unsubscribe?u=1'] })
    expect(o.isError).toBe(false)
    expect(held).toHaveLength(0)
    expect(h.cards).toHaveLength(0)
    expect(h.requests().filter((r) => r.method === 'apps.launch')).toHaveLength(1)
  })
})

describe('Take over', () => {
  it("refuses the thread's own calls while he drives, on every turn, still carries out his press, and runs again once he hands back", async () => {
    useHold()
    const { h } = await thread('work')
    await click(h, SEND)
    expect(held).toHaveLength(1)
    let driver: 'owner' | 'agent' = 'owner'
    configureOwnerDrives((id) => (id === 't1' && driver === 'owner' ? 'He is driving.' : null))
    expect(await click(h, PLAIN)).toMatchObject({ isError: true, body: 'He is driving.', steps: [] })
    // a later turn (his message, a decided act waking the thread) is refused the same: nothing reaches the service
    const before = h.requests().length
    expect(await h.run('computer_observe', { app: 'TextEdit' })).toMatchObject({ isError: true, body: 'He is driving.' })
    expect(h.requests()).toHaveLength(before)
    expect(acts(h)).toBe(0)
    const pressed = await held[0].carryOut()
    expect(pressed.isError).toBe(false)
    expect(acts(h)).toBe(1)
    driver = 'agent'
    expect((await click(h, PLAIN)).isError).toBe(false)
    expect(acts(h)).toBe(2)
  })
})

describe('Take over, when Work cannot answer', () => {
  it('a gate that throws refuses nothing: a code thread keeps its computer use', async () => {
    configureOwnerDrives(() => {
      throw new Error('the canvas part did not start')
    })
    const { h } = await thread('code')
    expect((await click(h, PLAIN)).isError).toBe(false)
    expect(acts(h)).toBe(1)
  })
})

describe('Microsoft Forms in a Work thread', () => {
  const FORM = 'https://forms.cloud.microsoft/Pages/DesignPageV2.aspx?subpage=design&id=AbCdEfGhIjKlMnOpQrStUvWx'

  it("refuses a step on a page whose fresh address is a Forms host, though the thread's own read was of another page, and sends nothing", async () => {
    useHold()
    const { h, shown, app } = await thread('work', 'auto', { address: 'https://purdue0.sharepoint.com/sites/RecWell' })
    shown.address = FORM
    for (const a of [{ action: 'left_click', element: PLAIN }, { action: 'key', text: 'Down' }, { action: 'type', text: 'Which night?' }]) {
      const o = await h.run('computer_act', { app, ...a })
      expect(o).toMatchObject({ isError: true, body: FORMS_STEP_REFUSED })
    }
    expect(FORMS_STEP_REFUSED).toMatch(/^refused: .*nothing was pressed\.$/)
    expect(acts(h)).toBe(0)
    expect(held).toHaveLength(0)
    expect(h.cards).toHaveLength(0)
  })

  it('runs the same plain click once the tab is off Forms, and a code thread is as it was', async () => {
    useHold()
    const work = await thread('work', 'auto', { address: FORM })
    work.shown.address = 'https://purdue0.sharepoint.com/sites/RecWell'
    expect((await click(work.h, PLAIN, {}, work.app)).isError).toBe(false)
    expect(acts(work.h)).toBe(1)
    const code = await thread('code', 'auto', { address: FORM })
    expect((await click(code.h, PLAIN, {}, code.app)).isError).toBe(false)
    expect(acts(code.h)).toBe(1)
  })

  it("refuses a held press once the page has become a Forms page, and sends nothing", async () => {
    useHold()
    const { h, shown, app } = await thread('work', 'auto', { address: 'https://purdue0.sharepoint.com/sites/RecWell', send: true })
    await click(h, SEND, {}, app)
    expect(held).toHaveLength(1)
    shown.address = FORM
    expect(await held[0].carryOut()).toMatchObject({ isError: true, body: FORMS_STEP_REFUSED })
    expect(acts(h)).toBe(0)
  })

  it('refuses a computer_apps open of a Forms address before anything is sent; a code thread opens it', async () => {
    useHold()
    const h = make()
    h.set('t1', { permission: 'auto', scope: 'work' })
    for (const open of [[FORM], ['/tmp/a.pdf', 'https://forms.office.com/r/Ab12Cd34']]) {
      expect(await h.run('computer_apps', { launch: 'Google Chrome', open })).toMatchObject({ isError: true, body: FORMS_OPEN_REFUSED })
    }
    expect(FORMS_OPEN_REFUSED).toMatch(/^refused: .*nothing was opened\.$/)
    expect(h.requests()).toEqual([])
    expect(held).toHaveLength(0)
    const code = make()
    code.set('t1', { permission: 'auto' })
    await code.run('computer_apps', { launch: 'Google Chrome', open: [FORM] })
    expect(code.requests().filter((r) => r.method === 'apps.launch').map((r) => r.params.open)).toEqual([[FORM]])
  })
})
