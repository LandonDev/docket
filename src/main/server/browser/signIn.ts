import type { KeyItem } from '@shared/keys'
import type { SignInSecret } from '../../keys/broker'
import { matchSite } from '../../keys/site'
import { attr, type DomNode } from './reader/frames'
import type { CdpLink } from './reader/link'

/**
 * The fill (plan r7-browser §5 steps 2 and 6): Docket types an item's username, password and one-time code into a page
 * he approved, through the browser's own input (`Input.insertText`), never through the page's script, a log, an answer
 * or a picture. Every check reads the browser's side of the page (Electron's frame origin, the debugger's frame tree
 * and DOM), never a value the page's script hands back, and a check that cannot be made types nothing.
 *
 * Walls, each a refusal below with a test (signIn.test.ts):
 * - The top frame is on a site the item is saved for, and on the exact site he approved; the debugger's name for the
 *   top frame and Electron's agree.
 * - A field is filled only in a frame whose own origin the item is saved for too: a sign-in form in a frame of another
 *   site (an iframe imitating a sign-in) gets nothing, on a true top page or a false one.
 * - Between the check and each value: every frame's script is paused (`Emulation.setScriptExecutionDisabled`, the top
 *   page and every frame of another process), the field is focused by the debugger, the page has begun no navigation
 *   since the check, the origins are read again, and the field itself holds the keyboard in a document that has focus.
 *   With every frame's script paused, nothing on the page can move the keyboard between that check and the typing.
 * - A one-time code comes only from the item's authenticator; a code sent by text or mail, or a captcha, is his.
 * - At most three pages of one sign-in, each on a site the item is saved for; a sign-in that goes on to another site
 *   with a password field there stops and asks him.
 *
 * What it cannot stop, said plainly: the true site's own script can read the value once it is in the field, as it can
 * read any password typed into it. That is the site the item is for.
 */

/** What the fill needs of a page: the engine gives its live page (desktop/engine.ts). */
export interface FillPage {
  link: CdpLink
  /** frames of other processes, by frame id: their debugger sessions */
  oopifs: ReadonlyMap<string, string>
  /** the top frame's origin as Electron's main process names it (`webFrameMain.origin`) */
  topOrigin(): string
  /** how many navigations the page's frames have begun since it opened */
  navigations(): number
  /** how many documents the top frame has loaded since it opened: a sign-in that ends in none leaves the page held */
  loads(): number
  /** the page still after the submit */
  settle(): Promise<void>
  /** the values about to be typed: kept before they are typed, so nothing the page says back carries them */
  keep(values: string[]): void
  /** aborted when the owner takes over the page mid-fill */
  signal?: AbortSignal
}

export interface FillOutcome {
  kind: 'signedIn' | 'refused' | 'needsYou'
  words: string
  /** every field a value went into, `<frame>:<backend>`: a thread may not act on one */
  filled?: string[]
  /** a field still holds its value after the clear: the page answers no read or act until it loads another */
  held?: boolean
}

export const SIGN_IN_WORDS = {
  signedIn: (title: string, site: string) => `signed in to ${site} with ${JSON.stringify(title)}. Read the page to go on.`,
  unnamed: "refused: the page's site could not be named by the browser, so nothing is typed",
  moved: (site: string) => `refused: the page is no longer on ${site}, the site he approved; nothing is typed. Ask again on the page you mean.`,
  noForm: 'refused: no sign-in field is on this page; open the sign-in page first',
  otherFrame: (origin: string) => `refused: the sign-in field sits in a frame of ${origin}, which the item is not saved for; nothing is typed`,
  movedDuring: 'refused: the page moved while it was being signed in; nothing more is typed',
  noFocus: 'refused: the field did not hold the keyboard, so nothing is typed',
  needsCode: 'needs you: the site asks for a one-time code the item does not hold (a text, a mail, a key); ask him with browser_needs_you',
  leftSite: (site: string) => `needs you: the sign-in went on to ${site}, which the item is not saved for; ask him with browser_needs_you`,
  notTaken: 'refused: the site did not take the sign-in (a wrong password, or it wants more); ask him with browser_needs_you',
  stopped: 'refused: the sign-in stopped; the page did not answer'
} as const

const STAGES = 3

/** True when the element holds the keyboard in a document that has it. Reads, never writes, and is given no value. */
const FOCUSED = 'function () { var d = this.ownerDocument; return !!d && d.activeElement === this && d.hasFocus() }'
const SELECT = 'function () { if (typeof this.select === "function") this.select() }'
/** What a site's own script listens for after a value goes in: the events, never the value. */
const TELL = 'function () { this.dispatchEvent(new Event("input", { bubbles: true })); this.dispatchEvent(new Event("change", { bubbles: true })) }'
/**
 * A filled field emptied when the fill ends: through the element's own value setter, so a framework's tracker sees the
 * change and its state follows, then the events it listens for. Answers how many characters are left: none, or the
 * page is held.
 */
const CLEAR = 'function () { var set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(this, ""); this.dispatchEvent(new Event("input", { bubbles: true })); this.dispatchEvent(new Event("change", { bubbles: true })); return String(this.value).length }'

type FieldKind = 'username' | 'password' | 'otp'
interface Field {
  kind: FieldKind
  /** '' for the top frame, else the frame's id */
  frame: string
  sid: string
  backend: number
}

class Stop extends Error {
  constructor(readonly outcome: FillOutcome) {
    super(outcome.words)
  }
}
const stop = (kind: FillOutcome['kind'], words: string): never => {
  throw new Stop({ kind, words })
}

interface FrameTree {
  frame: { id: string; securityOrigin?: string }
  childFrames?: FrameTree[]
}

/** Every frame's origin as the debugger names it: '' is the top frame. */
export async function frameOrigins(link: CdpLink, oopifs: ReadonlyMap<string, string>): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const walk = (t: FrameTree, key: string): void => {
    out.set(key, t.frame.securityOrigin ?? '')
    for (const c of t.childFrames ?? []) walk(c, c.frame.id)
  }
  walk((await link.send<{ frameTree: FrameTree }>('Page.getFrameTree', {}, '')).frameTree, '')
  for (const [frame, sid] of oopifs) {
    const r = await link.send<{ frameTree: FrameTree }>('Page.getFrameTree', {}, sid).catch(() => null)
    // a frame of another process that cannot be named has no origin here, so nothing is typed into it
    if (!r) out.set(frame, '')
    else {
      walk(r.frameTree, frame)
      out.set(frame, r.frameTree.frame.securityOrigin ?? '')
    }
  }
  return out
}

const USERNAME = /user|email|e-mail|login|account|identifier|phone/i
const OTP = /one.?time|otp|totp|2fa|mfa|verification|auth.?code|security.?code|passcode/i

function kindOf(n: DomNode): FieldKind | null {
  if (n.nodeName !== 'INPUT') return null
  if (attr(n, 'disabled') !== undefined || attr(n, 'readonly') !== undefined) return null
  const type = (attr(n, 'type') ?? 'text').toLowerCase()
  const auto = (attr(n, 'autocomplete') ?? '').toLowerCase()
  const named = [attr(n, 'name'), attr(n, 'id'), attr(n, 'aria-label'), attr(n, 'placeholder')].filter(Boolean).join(' ')
  if (type === 'password') return auto.includes('new-password') ? null : 'password'
  if (!['text', 'email', 'tel', 'number', ''].includes(type)) return null
  if (auto.includes('one-time-code') || OTP.test(named)) return 'otp'
  if (type === 'email' || auto.includes('username') || auto.includes('email') || USERNAME.test(named)) return 'username'
  return null
}

/** The page's visible sign-in fields, frame by frame, read through the debugger. */
async function findFields(link: CdpLink, oopifs: ReadonlyMap<string, string>): Promise<Field[]> {
  const found: Field[] = []
  const walk = (n: DomNode, frame: string, sid: string): void => {
    const kind = kindOf(n)
    if (kind) found.push({ kind, frame, sid, backend: n.backendNodeId })
    if (n.contentDocument && n.frameId) walk(n.contentDocument, n.frameId, sid)
    for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? [])]) walk(c, frame, sid)
  }
  const docs: [string, string][] = [['', ''], ...[...oopifs].map(([frame, sid]): [string, string] => [frame, sid])]
  for (const [frame, sid] of docs) {
    const r = await link.send<{ root: DomNode }>('DOM.getDocument', { depth: -1, pierce: true }, sid).catch(() => null)
    if (r) walk(r.root, frame, sid)
  }
  const shown: Field[] = []
  for (const f of found) {
    const box = await link.send<{ model: { width: number; height: number } }>('DOM.getBoxModel', { backendNodeId: f.backend }, f.sid).catch(() => null)
    if (box && box.model.width > 1 && box.model.height > 1) shown.push(f)
  }
  return shown
}

/** The fields to fill on this page of the sign-in: one of each kind, the username beside the password when both show. */
function pick(fields: Field[]): Partial<Record<FieldKind, Field>> {
  const password = fields.find((f) => f.kind === 'password')
  const username = (password && fields.find((f) => f.kind === 'username' && f.frame === password.frame)) ?? fields.find((f) => f.kind === 'username')
  const otp = fields.find((f) => f.kind === 'otp')
  return { ...(username ? { username } : {}), ...(password ? { password } : {}), ...(otp ? { otp } : {}) }
}

/** Every session that runs script for the page: the top page and each frame of another process. */
const sessionsOf = (page: FillPage): string[] => ['', ...page.oopifs.values()]

/** One value into one field, behind every check of the file's head. */
async function typeInto(page: FillPage, item: KeyItem, f: Field, value: string, nav: number): Promise<void> {
  if (page.signal?.aborted) stop('refused', SIGN_IN_WORDS.stopped)
  const { link } = page
  const sessions = sessionsOf(page)
  try {
    for (const s of sessions) await link.send('Emulation.setScriptExecutionDisabled', { value: true }, s)
    if (page.signal?.aborted) stop('refused', SIGN_IN_WORDS.stopped)
    await link.send('DOM.focus', { backendNodeId: f.backend }, f.sid)
    if (page.signal?.aborted) stop('refused', SIGN_IN_WORDS.stopped)
    if (page.navigations() !== nav) stop('refused', SIGN_IN_WORDS.movedDuring)
    const origins = await frameOrigins(link, page.oopifs)
    const top = origins.get('') ?? ''
    if (top !== page.topOrigin() || 'refusal' in matchSite(top, item.sites, item.title)) stop('refused', SIGN_IN_WORDS.movedDuring)
    const own = origins.get(f.frame) ?? ''
    if ('refusal' in matchSite(own, item.sites, item.title)) stop('refused', SIGN_IN_WORDS.otherFrame(own || 'no named site'))
    const { object } = await link.send<{ object: { objectId?: string } }>('DOM.resolveNode', { backendNodeId: f.backend }, f.sid)
    if (!object.objectId) stop('refused', SIGN_IN_WORDS.noFocus)
    const held = await link.send<{ result: { value?: unknown } }>('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: FOCUSED, returnByValue: true }, f.sid)
    if (held.result.value !== true) stop('refused', SIGN_IN_WORDS.noFocus)
    if (page.signal?.aborted) stop('refused', SIGN_IN_WORDS.stopped)
    await link.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: SELECT }, f.sid)
    if (page.signal?.aborted) stop('refused', SIGN_IN_WORDS.stopped)
    await link.send('Input.insertText', { text: value }, f.sid)
  } finally {
    for (const s of sessions) await link.send('Emulation.setScriptExecutionDisabled', { value: false }, s).catch(() => undefined)
  }
  const { object } = await link.send<{ object: { objectId?: string } }>('DOM.resolveNode', { backendNodeId: f.backend }, f.sid)
  if (object.objectId) await link.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: TELL }, f.sid).catch(() => undefined)
}

/** Return in the field, as a person submits a form. */
async function submit(link: CdpLink, f: Field): Promise<void> {
  const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }
  await link.send('Input.dispatchKeyEvent', { type: 'keyDown', ...key, text: '\r' }, f.sid)
  await link.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key }, f.sid)
}

/**
 * Sign the page in with `item` on `site`, the exact site he approved. `reveal` gives the secret, asked once and only
 * after the first page's checks pass; it is kept (`keep`) before any of it is typed.
 */
export async function fillSignIn(page: FillPage, item: KeyItem, site: string, reveal: () => Promise<SignInSecret | string>): Promise<FillOutcome> {
  const into: Field[] = []
  const typedAt = { loads: page.loads() }
  const outcome = await fill(page, item, site, reveal, into, typedAt)
  // Whatever the outcome, every field a value went into is emptied: a page that stayed put (a wrong password, an SPA,
  // a form kept on an error) must not hold the value for the thread's next act, which could show it (a site's own
  // show-password control) and read it back a character short. A field of a page that has gone answers nothing.
  // And a page whose top frame loaded no new document since the last value went in is held, whatever the clear says:
  // a framework can rebuild the field as a new node that holds the value, which no clear by node reaches.
  let held = into.length > 0 && page.loads() === typedAt.loads
  for (const f of into) {
    const left = await clearField(page.link, f).catch(() => 0)
    if (left > 0) held = true
  }
  return { ...outcome, filled: into.map((f) => `${f.frame}:${f.backend}`), ...(held ? { held: true } : {}) }
}

async function clearField(link: CdpLink, f: Field): Promise<number> {
  const { object } = await link.send<{ object: { objectId?: string } }>('DOM.resolveNode', { backendNodeId: f.backend }, f.sid)
  if (!object.objectId) return 0
  const r = await link.send<{ result: { value?: unknown } }>('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: CLEAR, returnByValue: true }, f.sid)
  return typeof r.result.value === 'number' ? r.result.value : 1
}

async function fill(page: FillPage, item: KeyItem, site: string, reveal: () => Promise<SignInSecret | string>, into: Field[], typedAt: { loads: number }): Promise<FillOutcome> {
  let secret: SignInSecret | null = null
  const typed = new Set<FieldKind>()
  try {
    for (let stage = 0; stage < STAGES; stage++) {
      if (page.signal?.aborted) return { kind: 'refused', words: SIGN_IN_WORDS.stopped }
      const nav = page.navigations()
      const origins = await frameOrigins(page.link, page.oopifs)
      const top = origins.get('') ?? ''
      if (!top || top !== page.topOrigin()) return { kind: 'refused', words: SIGN_IN_WORDS.unnamed }
      const at = matchSite(top, item.sites, item.title)
      const fields = pick(await findFields(page.link, page.oopifs))
      if ('refusal' in at) {
        if (stage === 0) return { kind: 'refused', words: `refused: ${at.refusal}` }
        return fields.password || fields.otp ? { kind: 'needsYou', words: SIGN_IN_WORDS.leftSite(top) } : { kind: 'signedIn', words: SIGN_IN_WORDS.signedIn(item.title, site) }
      }
      if (stage === 0 && at.site !== site) return { kind: 'refused', words: SIGN_IN_WORDS.moved(site) }
      if (!fields.password && !fields.otp && !fields.username) return stage === 0 ? { kind: 'refused', words: SIGN_IN_WORDS.noForm } : { kind: 'signedIn', words: SIGN_IN_WORDS.signedIn(item.title, site) }
      // the same field again after its value went in: the site did not take it
      if ((fields.password && typed.has('password')) || (fields.otp && typed.has('otp'))) return { kind: 'refused', words: SIGN_IN_WORDS.notTaken }
      if (stage > 0 && !fields.password && !fields.otp) return { kind: 'signedIn', words: SIGN_IN_WORDS.signedIn(item.title, site) }
      // every field's own frame, before the secret is even asked for
      for (const f of Object.values(fields)) {
        const own = origins.get(f.frame) ?? ''
        if ('refusal' in matchSite(own, item.sites, item.title)) return { kind: 'refused', words: SIGN_IN_WORDS.otherFrame(own || 'no named site') }
      }
      if (!secret) {
        const got = await reveal()
        if (page.signal?.aborted) return { kind: 'refused', words: SIGN_IN_WORDS.stopped }
        if (typeof got === 'string') return { kind: got.startsWith('needs you') ? 'needsYou' : 'refused', words: got }
        secret = got
        page.keep([secret.password, secret.totp].filter(Boolean))
      }
      if (fields.otp && !secret.totp) return { kind: 'needsYou', words: SIGN_IN_WORDS.needsCode }
      const plan: [Field, string][] = []
      if (fields.username && !typed.has('username') && secret.username) plan.push([fields.username, secret.username])
      if (fields.password) plan.push([fields.password, secret.password])
      if (fields.otp) plan.push([fields.otp, secret.totp])
      if (!plan.length) return { kind: 'refused', words: SIGN_IN_WORDS.notTaken }
      typedAt.loads = page.loads()
      for (const [f, value] of plan) {
        if (page.signal?.aborted) return { kind: 'refused', words: SIGN_IN_WORDS.stopped }
        into.push(f)
        await typeInto(page, item, f, value, nav)
        typed.add(f.kind)
      }
      if (page.signal?.aborted) return { kind: 'refused', words: SIGN_IN_WORDS.stopped }
      await submit(page.link, plan[plan.length - 1]![0])
      if (page.signal?.aborted) return { kind: 'refused', words: SIGN_IN_WORDS.stopped }
      await page.settle()
      if (page.signal?.aborted) return { kind: 'refused', words: SIGN_IN_WORDS.stopped }
    }
    return { kind: 'needsYou', words: SIGN_IN_WORDS.leftSite(page.topOrigin()) }
  } catch (err) {
    // a check's own refusal, or any failure as one fixed sentence: never an error's text, which could quote a call
    return err instanceof Stop ? err.outcome : { kind: 'refused', words: SIGN_IN_WORDS.stopped }
  }
}
