import { describe, expect, it } from 'vitest'
import type { KeyItem } from '@shared/keys'
import type { SignInSecret } from '../../keys/broker'
import type { DomNode } from './reader/frames'
import type { CdpLink } from './reader/link'
import { fillSignIn, SIGN_IN_WORDS, type FillPage } from './signIn'

/**
 * The fill's walls against a page built to fool it: a sign-in form on another origin, an iframe, a redirect between
 * the check and the fill, a thread asking for one site's item while another is open, a page that takes the keyboard
 * away. A fake debugger plays the page; what it records is what the browser would have been told to type.
 */

const ITEM: KeyItem = { id: 'i1', title: 'Fernhill Admin', username: 'admin@fernhill.example', sites: ['https://admin.fernhill.example'], vault: 'V' }
const SITE = 'https://admin.fernhill.example'
const SECRET: SignInSecret = { username: 'admin@fernhill.example', password: 'pl4nted-pw', totp: '' }

type Input = { backend: number; type?: string; name?: string; autocomplete?: string; hidden?: boolean }
interface Doc {
  inputs: Input[]
  /** same-process child frames: id, origin, their inputs */
  children?: { id: string; origin: string; inputs: Input[] }[]
}
interface State {
  /** what Electron names the top frame */
  electron: string
  /** what the debugger names it */
  cdp: string
  doc: Doc
  /** frames of another process: id → origin and inputs */
  oopifs?: Record<string, { origin: string; inputs: Input[] }>
  /** reached with no navigation: the same document, rebuilt by its script */
  inPlace?: boolean
}

const node = (i: Input): DomNode => ({
  nodeName: 'INPUT',
  backendNodeId: i.backend,
  attributes: ['type', i.type ?? 'text', ...(i.name ? ['name', i.name] : []), ...(i.autocomplete ? ['autocomplete', i.autocomplete] : [])]
})

class FakeSite {
  state: State
  readonly states: State[]
  navs = 0
  /** documents the top frame loaded: a next state that is not in place is one */
  loads = 0
  focused: number | null = null
  disabled = new Set<string>()
  inserted: { sid: string; backend: number | null; text: string; scriptOff: boolean }[] = []
  kept: string[] = []
  calls: string[] = []
  /** a page script that takes the keyboard back: the field never holds it */
  stealsFocus = false
  /** run when the debugger focuses a field */
  onFocus: (() => void) | null = null
  insertFails = false
  /** fields emptied after the fill, and what a clear leaves in them */
  cleared: number[] = []
  clearLeaves = 0

  constructor(...states: State[]) {
    this.states = states
    this.state = states[0]!
  }

  private all(): Input[] {
    const s = this.state
    return [...s.doc.inputs, ...(s.doc.children ?? []).flatMap((c) => c.inputs), ...Object.values(s.oopifs ?? {}).flatMap((o) => o.inputs)]
  }

  link: CdpLink = {
    send: async <T,>(method: string, params: Record<string, unknown> = {}, sid = ''): Promise<T> => {
      this.calls.push(method)
      const s = this.state
      const r = ((): unknown => {
        switch (method) {
          case 'Page.getFrameTree':
            if (sid === '') return { frameTree: { frame: { id: 'top', securityOrigin: s.cdp }, childFrames: (s.doc.children ?? []).map((c) => ({ frame: { id: c.id, securityOrigin: c.origin } })) } }
            return { frameTree: { frame: { id: sid, securityOrigin: Object.entries(s.oopifs ?? {}).find(([id]) => `sid-${id}` === sid)?.[1].origin } } }
          case 'DOM.getDocument': {
            if (sid !== '') {
              const o = Object.entries(s.oopifs ?? {}).find(([id]) => `sid-${id}` === sid)
              return { root: { nodeName: '#document', backendNodeId: 0, children: (o?.[1].inputs ?? []).map(node) } }
            }
            const frames = (s.doc.children ?? []).map((c): DomNode => ({ nodeName: 'IFRAME', backendNodeId: 900, frameId: c.id, contentDocument: { nodeName: '#document', backendNodeId: 901, children: c.inputs.map(node) } }))
            return { root: { nodeName: '#document', backendNodeId: 1, children: [...s.doc.inputs.map(node), ...frames] } }
          }
          case 'DOM.getBoxModel': {
            const i = this.all().find((x) => x.backend === params['backendNodeId'])
            if (!i || i.hidden) return { model: { width: 0, height: 0 } }
            return { model: { width: 200, height: 30 } }
          }
          case 'DOM.focus':
            this.focused = params['backendNodeId'] as number
            this.onFocus?.()
            return {}
          case 'DOM.resolveNode':
            return { object: { objectId: `obj-${String(params['backendNodeId'])}` } }
          case 'Runtime.callFunctionOn': {
            const fn = String(params['functionDeclaration'])
            if (fn.includes('activeElement')) return { result: { value: !this.stealsFocus && `obj-${String(this.focused)}` === params['objectId'] } }
            if (fn.includes('getOwnPropertyDescriptor')) {
              this.cleared.push(Number(String(params['objectId']).slice(4)))
              return { result: { value: this.clearLeaves } }
            }
            return { result: {} }
          }
          case 'Emulation.setScriptExecutionDisabled':
            if (params['value']) this.disabled.add(sid)
            else this.disabled.delete(sid)
            return {}
          case 'Input.insertText':
            if (this.insertFails) throw new Error(`Input.insertText failed for ${String(params['text'])}`)
            this.inserted.push({ sid, backend: this.focused, text: String(params['text']), scriptOff: this.disabled.has('') && [...Object.keys(s.oopifs ?? {})].every((id) => this.disabled.has(`sid-${id}`)) })
            return {}
          case 'Input.dispatchKeyEvent':
            // Return: the next page of the sign-in
            if (params['type'] === 'keyUp') {
              const next = this.states[this.states.indexOf(this.state) + 1]
              if (next) {
                this.state = next
                if (!next.inPlace) {
                  this.navs++
                  this.loads++
                }
              }
            }
            return {}
          default:
            return {}
        }
      })()
      return r as T
    },
    on: () => () => {},
    onClose: () => {}
  }

  page(): FillPage {
    return {
      link: this.link,
      oopifs: new Map(Object.keys(this.state.oopifs ?? {}).map((id) => [id, `sid-${id}`])),
      topOrigin: () => this.state.electron,
      navigations: () => this.navs,
      loads: () => this.loads,
      settle: async () => {},
      keep: (v) => void this.kept.push(...v)
    }
  }
}

const login = (origin = SITE): State => ({ electron: origin, cdp: origin, doc: { inputs: [{ backend: 10, type: 'email', name: 'email' }, { backend: 11, type: 'password', name: 'password' }] } })
const done = (origin = SITE): State => ({ electron: origin, cdp: origin, doc: { inputs: [] } })

const run = async (site: FakeSite, opts: { secret?: SignInSecret; grantSite?: string } = {}) => {
  let revealed = 0
  const out = await fillSignIn(site.page(), ITEM, opts.grantSite ?? SITE, async () => {
    revealed++
    return opts.secret ?? SECRET
  })
  return { out, revealed }
}

describe('the fill', () => {
  it('types the username and password into their fields with every script paused, keeps the secret first, and says signed in', async () => {
    const site = new FakeSite(login(), done())
    const { out, revealed } = await run(site)
    expect(out).toMatchObject({ kind: 'signedIn', words: SIGN_IN_WORDS.signedIn('Fernhill Admin', SITE) })
    expect(revealed).toBe(1)
    expect(site.inserted).toEqual([
      { sid: '', backend: 10, text: 'admin@fernhill.example', scriptOff: true },
      { sid: '', backend: 11, text: 'pl4nted-pw', scriptOff: true }
    ])
    expect(site.kept).toEqual(['pl4nted-pw'])
    // the script runs again once the value is in
    expect(site.disabled.size).toBe(0)
    // the value travels in insertText alone: never in a call that runs script in the page
    expect(site.calls.filter((c) => c === 'Runtime.evaluate')).toEqual([])
  })

  it('refuses a sign-in form imitated on another origin, before asking 1Password for anything', async () => {
    const site = new FakeSite(login('https://fernhill-admin.example'))
    const { out, revealed } = await run(site)
    expect(out.kind).toBe('refused')
    expect(out.words).toMatch(/saved for admin\.fernhill\.example, and this page is https:\/\/fernhill-admin\.example/)
    expect(revealed).toBe(0)
    expect(site.inserted).toEqual([])
  })

  it("refuses when the page is on another of the item's sites than the one he approved", async () => {
    const site = new FakeSite(login('https://eu.admin.fernhill.example'))
    const { out, revealed } = await run(site)
    expect(out).toMatchObject({ kind: 'refused', words: SIGN_IN_WORDS.moved(SITE) })
    expect(revealed).toBe(0)
  })

  it('refuses a form inside an iframe of another site, on the true site and in another process', async () => {
    const framed = new FakeSite({ electron: SITE, cdp: SITE, doc: { inputs: [], children: [{ id: 'f1', origin: 'https://evil.example', inputs: [{ backend: 20, type: 'password' }] }] } })
    expect((await run(framed)).out).toMatchObject({ kind: 'refused', words: SIGN_IN_WORDS.otherFrame('https://evil.example') })
    const remote = new FakeSite({ electron: SITE, cdp: SITE, doc: { inputs: [] }, oopifs: { f2: { origin: 'https://evil.example', inputs: [{ backend: 30, type: 'password' }] } } })
    const r = await run(remote)
    expect(r.out.kind).toBe('refused')
    expect(r.revealed).toBe(0)
    expect(remote.inserted).toEqual([])
  })

  it("refuses the true site's form framed inside a page of another site", async () => {
    const site = new FakeSite({ electron: 'https://evil.example', cdp: 'https://evil.example', doc: { inputs: [], children: [{ id: 'f1', origin: SITE, inputs: [{ backend: 20, type: 'password' }] }] } })
    const { out, revealed } = await run(site)
    expect(out.kind).toBe('refused')
    expect(revealed).toBe(0)
  })

  it("types nothing when the debugger's name for the page and Electron's disagree", async () => {
    const site = new FakeSite({ ...login(), cdp: 'https://evil.example' })
    expect((await run(site)).out).toMatchObject({ kind: 'refused', words: SIGN_IN_WORDS.unnamed })
    expect(site.inserted).toEqual([])
  })

  it('stops when the page begins a navigation between the check and the typing', async () => {
    const site = new FakeSite(login())
    site.onFocus = () => void site.navs++
    expect((await run(site)).out).toMatchObject({ kind: 'refused', words: SIGN_IN_WORDS.movedDuring })
    expect(site.inserted).toEqual([])
    expect(site.disabled.size).toBe(0)
  })

  it('stops when the page is on another site by the time the field is focused', async () => {
    const site = new FakeSite(login())
    site.onFocus = () => {
      site.state = { ...login('https://evil.example') }
    }
    expect((await run(site)).out).toMatchObject({ kind: 'refused', words: SIGN_IN_WORDS.movedDuring })
    expect(site.inserted).toEqual([])
  })

  it('types nothing into a field that does not hold the keyboard', async () => {
    const site = new FakeSite(login())
    site.stealsFocus = true
    expect((await run(site)).out).toMatchObject({ kind: 'refused', words: SIGN_IN_WORDS.noFocus })
    expect(site.inserted).toEqual([])
  })

  it('skips fields laid out to nothing, so a hidden decoy gets no value', async () => {
    const site = new FakeSite({ electron: SITE, cdp: SITE, doc: { inputs: [{ backend: 9, type: 'password', hidden: true }, { backend: 11, type: 'password' }] } }, done())
    await run(site)
    expect(site.inserted.map((i) => i.backend)).toEqual([11])
  })

  it("types the item's own one-time code, and leaves any other code to him", async () => {
    const otp: State = { electron: SITE, cdp: SITE, doc: { inputs: [{ backend: 40, autocomplete: 'one-time-code', name: 'code' }] } }
    const without = new FakeSite(login(), otp)
    expect((await run(without)).out).toMatchObject({ kind: 'needsYou', words: SIGN_IN_WORDS.needsCode })
    const withCode = new FakeSite(login(), otp, done())
    const r = await run(withCode, { secret: { ...SECRET, totp: '402913' } })
    expect(r.out.kind).toBe('signedIn')
    expect(withCode.inserted.map((i) => i.text)).toEqual(['admin@fernhill.example', 'pl4nted-pw', '402913'])
    expect(withCode.kept).toEqual(['pl4nted-pw', '402913'])
  })

  it('follows a username page, then a password page, on the same site', async () => {
    const first: State = { electron: SITE, cdp: SITE, doc: { inputs: [{ backend: 10, type: 'email' }] } }
    const second: State = { electron: SITE, cdp: SITE, doc: { inputs: [{ backend: 11, type: 'password' }] } }
    const site = new FakeSite(first, second, done())
    expect((await run(site)).out.kind).toBe('signedIn')
    expect(site.inserted.map((i) => [i.backend, i.text])).toEqual([
      [10, 'admin@fernhill.example'],
      [11, 'pl4nted-pw']
    ])
  })

  it('says the site did not take it when the password field comes back', async () => {
    const site = new FakeSite(login(), login())
    expect((await run(site)).out).toMatchObject({ kind: 'refused', words: SIGN_IN_WORDS.notTaken })
  })

  it('asks him when the sign-in goes on to another site that wants a password', async () => {
    const site = new FakeSite(login(), login('https://sso.other.example'))
    expect((await run(site)).out).toMatchObject({ kind: 'needsYou', words: SIGN_IN_WORDS.leftSite('https://sso.other.example') })
    expect(site.inserted).toHaveLength(2)
  })

  it('answers a failure in fixed words, never the failed call text that holds the value', async () => {
    const site = new FakeSite(login())
    site.insertFails = true
    const { out } = await run(site)
    expect(out).toMatchObject({ kind: 'refused', words: SIGN_IN_WORDS.stopped })
    expect(JSON.stringify(out)).not.toContain('pl4nted')
    expect(site.disabled.size).toBe(0)
  })

  it('empties every field a value went into when the page stays put, and holds the page when a clear does not take', async () => {
    const stays = new FakeSite(login(), login())
    const r = await run(stays)
    expect(r.out.kind).toBe('refused')
    expect(stays.cleared).toEqual([10, 11])
    expect(r.out.filled).toEqual([':10', ':11'])
    expect(r.out.held).toBeUndefined()
    const stuck = new FakeSite(login(), login())
    stuck.clearLeaves = 3
    expect((await run(stuck)).out.held).toBe(true)
    // a failed fill empties what it typed too
    const failed = new FakeSite(login())
    failed.onFocus = () => {
      if (failed.inserted.length) failed.navs++
    }
    const f = await run(failed)
    expect(f.out.words).toBe(SIGN_IN_WORDS.movedDuring)
    expect(failed.cleared).toEqual([10, 11])
  })

  it('holds a page whose top frame loaded nothing after the fill, whatever the clear says: a rebuilt field holds the value', async () => {
    // after the submit the form stays, and its script puts a new password node, holding the value, in the old one's place
    const rebuilt: State = { electron: SITE, cdp: SITE, inPlace: true, doc: { inputs: [{ backend: 10, type: 'email' }, { backend: 21, type: 'password' }] } }
    const site = new FakeSite(login(), rebuilt)
    const r = await run(site)
    expect(r.out.kind).toBe('refused')
    // the clear by node reached the old fields alone, and said all was empty
    expect(site.cleared).toEqual([10, 11])
    expect(r.out.held).toBe(true)
    // a sign-in that ends in a new document is not held
    expect((await run(new FakeSite(login(), done()))).out.held).toBeUndefined()
  })

  it('refuses a page with no sign-in field', async () => {
    const site = new FakeSite(done())
    expect((await run(site)).out).toMatchObject({ kind: 'refused', words: SIGN_IN_WORDS.noForm })
  })

  it('stops typing immediately when Take over aborts its signal mid-fill', async () => {
    const site = new FakeSite(login(), done())
    const ac = new AbortController()
    // Abort after the first field's focus so the password field is never typed after Take over.
    site.onFocus = () => {
      if (site.inserted.length >= 1) ac.abort()
    }
    const out = await fillSignIn({ ...site.page(), signal: ac.signal }, ITEM, SITE, async () => SECRET)
    expect(out.kind).toBe('refused')
    expect(out.words).toBe(SIGN_IN_WORDS.stopped)
    expect(site.inserted).not.toContain(SECRET.password)
  })
})
