/**
 * What a model reads when the service refuses a step or a call
 * (docs/computer-protocol.md "The model's words"): one sentence per
 * `ComputerErrorKind`, worded by the host from the error's data and the
 * call's own words, each ending in the next move. The service's `message`
 * stays the fallback, where the data cannot tell the cause, and the trace's
 * text.
 */
import type { ComputerAction, ComputerError, ComputerErrorKind, ErrorReason } from './protocol'
import { hostWords, localComputerPlatform, type ComputerPlatform } from './descriptions'
import { noReadForTextLine } from './hostErrors'
import { openItemName } from './words'
import { dropApp, heldBackText, isSecretStep } from './stepLines'
import { OS_APP_NAME } from '../appName'

/** What the model asked for: its `app` and `window` strings and the step that failed. */
export interface ErrorContext {
  app?: string
  window?: string
  action?: ComputerAction
  /** computer_apps: the items the call opens; one names itself in the line */
  open?: string[]
  /** the error is one step's, not the request's */
  step?: boolean
  /** the host whose apps the call acted on; this host's own by default (a Windows PC reads a PC's words, §29.5) */
  platform?: ComputerPlatform
}

/** A line, or null for the service's own `message`. */
type Words = (e: ComputerError, ctx: ErrorContext) => string | null

export const ERROR_LINE_MAX = 200

/** A menu item's title path, `File › Close`, then `tail`: each title at most 40 characters, the line at most ERROR_LINE_MAX. */
const menuLine = (path: readonly string[], tail: string): string => {
  const whole = path.map((t) => (t.length > 40 ? `${t.slice(0, 39)}…` : t)).join(' › ')
  const room = ERROR_LINE_MAX - tail.length
  return `${whole.length > room ? `${whole.slice(0, Math.max(1, room - 1))}…` : whole}${tail}`
}

/** The app as a line names it, cut so a long name leaves the line room. */
const quoteApp = (app: string | undefined): string => (!app ? 'the app' : app.length > 40 ? `${app.slice(0, 39)}…` : app)

const index = (e: ComputerError, ctx: ErrorContext): string => {
  const i = e.element ?? ctx.action?.element
  return i === undefined ? 'that element' : `[${i}]`
}

const quote = (s: string, max = 40): string => JSON.stringify([...s].length > max ? [...s].slice(0, max).join('') + '…' : s)

/** As many of `items` as fit `room` characters, then `…` (counted) when some were left out. */
function fitList(items: string[], room: number): string {
  let out = ''
  for (const [i, item] of items.entries()) {
    const next = out ? `${out}, ${item}` : item
    const more = i < items.length - 1 ? ', …'.length : 0
    if (next.length + more > room) return out ? `${out}, …` : '…'
    out = next
  }
  return out
}

const SESSION_WHY: Partial<Record<ErrorReason, string>> = {
  locked: 'the screen is locked',
  'secure-input': 'secure input is on (a password field has the keyboard)',
  'activation-refused': 'the app would not come to the front',
  'in-use': 'another app holds it',
  // Windows refused SendInput: an administrator's window has the input, or the secure desktop is up (§29.4)
  secure: "an administrator's window or a Windows prompt has the input"
}

/** What the Windows service adds to a step's message when that step's failure let go of the session's held button (§29.4.3). */
export const BUTTON_LET_GO = '; the left button was let go'

/** Who holds the session lock, in words a thread can act on (§29.4.3): the owner, or another thread's step or button. */
function heldBy(h: NonNullable<ComputerError['holder']>): string {
  if (h.session?.startsWith('owner:')) return 'the owner is using it now; try again in a moment'
  const secs = h.heldMs !== undefined ? ` for ${Math.round(h.heldMs / 1000)} s` : ''
  return h.button
    ? `another thread has held the left button down there${secs} (it is let go within 30 s); try again in a moment`
    : "another thread's step is running there; try again in a moment"
}

/** An element's line, cut to fit a sentence. */
const cutLine = (line: string): string => (line.length > 60 ? `${line.slice(0, 59)}…` : line)

/** The one item a refusal is about by name, when the call named one; else a plain noun. */
const oneItem = (ctx: ErrorContext): string | null => (ctx.open?.length === 1 ? openItemName(ctx.open[0]) : null)

const OPEN_REFUSED: Words = (e, ctx) => {
  const item = oneItem(ctx)
  switch (e.reason) {
    case 'scheme':
      return 'only http, https and file items open; give a web page, a file or a folder'
    case 'executable':
      return `${item ?? 'an item'} is a program; open only opens documents, folders and web pages`
    case 'missing':
      return `${item && ctx.open ? `no file at ${quote(ctx.open[0], 80)}` : 'an item is not'} on the Mac; check the path`
    case 'app':
      return "that app is one computer use may not touch; open the items in another app"
    default:
      return 'open refused an item; give documents, folders or web pages'
  }
}

/** The end of the service's refusal of a key or text for an element that would not take the focus (RenameEditor.noFocus). */
const NO_FOCUS = " can't take keyboard focus."
/** The service refused a key or text because its element would not take the focus: nothing was sent. */
export const isFocusRefusal = (e: { kind: string; message: string }): boolean => e.kind === 'action_unsupported' && e.message.endsWith(NO_FOCUS)

const NOT_READY: Words = () => 'the computer service is not ready; try the call again'

export const COMPUTER_ERROR_WORDS: Readonly<Record<ComputerErrorKind, Words>> = {
  not_initialized: NOT_READY,
  protocol_mismatch: NOT_READY,
  unknown_session: NOT_READY,
  already_running: () => 'another computer service is still stopping; try the call again in a few seconds',
  permission_missing: (e) =>
    e.which === 'screenRecording'
      ? `${OS_APP_NAME} lacks the Screen Recording permission; the person turns it on under System Settings → Privacy & Security → Screen & System Audio Recording`
      : `${OS_APP_NAME} lacks the Accessibility permission; the person turns it on under System Settings → Privacy & Security → Accessibility`,
  app_not_found: (e, ctx) => {
    const head = `no app matches ${ctx.app ? quote(ctx.app) : 'that name'}`
    if (!e.candidates?.length) return `${head}; computer_apps lists them all`
    const tail = ' (computer_apps lists them all)'
    const lead = `${head}; close names: `
    return `${lead}${fitList(e.candidates, ERROR_LINE_MAX - lead.length - tail.length)}${tail}`
  },
  window_not_found: (e, ctx) => {
    // the target closed or its app quit (§22.6): the service names which, "<App> has no window open." or "<App> quit."
    if (e.reason === 'gone') return null
    // a step's: blind keys or text in a window other than the one the thread last read (§27.6)
    if (ctx.step) return noReadForTextLine(quoteApp(ctx.app), ctx.window ?? e.candidates?.[0])
    // "Windows found again": the window is there and could not be told apart from the app's others
    if (e.reason === 'unidentified')
      return `${quoteApp(ctx.app)}'s window ${quote(e.candidates?.[0] ?? ctx.window ?? '', 60)} is there, but could not be told apart from its other windows; try again, or name it by another part of its title`
    const head = `no window of ${ctx.app ?? 'the app'} matches ${ctx.window ? quote(ctx.window) : 'that title'}`
    if (!e.candidates?.length) return `${head}; computer_apps lists its windows`
    const lead = `${head}; its windows: `
    return `${lead}${fitList(e.candidates.map((t) => quote(t, 30)), ERROR_LINE_MAX - lead.length)}`
  },
  window_minimized: () => "the window is minimized, so it can't be read or used; pick another window or ask the person to restore it",
  stale_element: (e, ctx) => {
    if (e.reason === 'service-restarted') return 'the computer service restarted, so every index is stale; read the window again'
    // "Elements found again": the service looked for it by role and name in a fresh read; several alike are listed
    if (e.elementCandidates?.length) {
      const lead = `${index(e, ctx)} is gone from the window, and several elements are like it now; use element: `
      return `${lead}${fitList(e.elementCandidates.map((c) => `[${c.index}] ${cutLine(c.line)}`), ERROR_LINE_MAX - lead.length)}`
    }
    // a step's call carries its closing read, which shows the window as it is now
    return ctx.step
      ? `${index(e, ctx)} is gone from the window and nothing like it is there now; the read below shows the window as it is`
      : `${index(e, ctx)} is gone from the window; read it again and use the new index`
  },
  no_such_element: (e, ctx) => `${index(e, ctx)} was never in this window's tree; read it again`,
  action_unsupported: (e, ctx) => {
    // a shortcut whose menu item is disabled with the app in front (§24.2)
    if (e.menu?.length) return menuLine(e.menu, ' is disabled now; try another way')
    // "Focus by a press": the element would not take keyboard focus, even pressed when it is a page's field; a tab, a
    // group or a heading never does, so the keys aimed at it would land on whatever has the focus
    if (isFocusRefusal(e))
      return `${index(e, ctx)} can't take keyboard focus, so nothing was sent; send keys meant for the window with no element, or name the field they are for`
    if (!e.available) return null
    const what = ctx.action?.action === 'perform' && ctx.action.name ? quote(ctx.action.name) : ctx.action?.action ?? 'that action'
    const lead = `${index(e, ctx)} can't do ${what}; `
    return e.available.length ? `${lead}it lists: ${fitList(e.available, ERROR_LINE_MAX - lead.length - 10)}` : `${lead}it lists no actions`
  },
  needs_tier: (e, ctx) =>
    e.needed === 'front'
      ? // front left out of the step's tiers after the host's own retry (§26.17): the gate's refusal carries its own words
        e.menu?.length
        ? menuLine(e.menu, ` needs ${quoteApp(ctx.app)} in front, and it could not come forward for this step`)
        : `this needs ${quoteApp(ctx.app)} in front, and it could not come forward for this step`
      : e.menu?.length
      ? menuLine(e.menu, ` is disabled while ${quoteApp(ctx.app)} is in the background; it runs at the session tier`)
      : !e.needed || e.needed === 'session'
      ? "this needs the session tier (the real pointer and keyboard); see the step's tier line"
      : `this needs the ${e.needed} tier, which this step may not use now; see the step's tier line`,
  out_of_bounds: (e, ctx) => {
    const at = e.coordinate ? `${e.coordinate[0]},${e.coordinate[1]}` : 'that point'
    const space = e.space ? `the window's ${e.space.width}×${e.space.height} picture` : "the window's picture"
    // a point past the window's edge was often another app's window (a file meant for a page): the step that goes there
    const drag = ctx.action?.action === 'left_click_drag' && dropApp(ctx.action) === undefined
    const carry = ctx.action?.action === 'mouse_move'
    if (drag) return `${at} is outside ${space}; to drop in another app's window give to_app, with element or coordinate in that window`
    if (carry) return `${at} is outside ${space}; aim inside it, or name the app whose window it is in`
    return `${at} is outside ${space}; aim inside it or take a new screenshot`
  },
  invalid_key: (_e, ctx) =>
    `${ctx.action?.text ? `no key named ${quote(ctx.action.text)}` : 'no such key'}; use xdotool names such as Return, Tab, Escape, super+c`,
  interrupted: (e) =>
    e.by === 'timeout'
      ? 'the left button was let go after 30 s with no step and no left_mouse_up, so the drag ended there; start it again, in one left_click_drag'
      : 'the person used the Mac, so this step stopped; carry on in the background or try later',
  app_busy: () => 'another thread is acting in this app; try again in a moment',
  cancelled: () => 'cancelled before it finished',
  clipboard_busy: () => 'the clipboard was busy; try again',
  capture_failed: () => 'the window could not be captured; read the tree instead, or try the screenshot again',
  // a request the app did not answer was asked once more after a pause, with a longer wait ("Slow apps"); a step's own
  // question is never asked twice, since what it sent may have landed
  timeout: (_e, ctx) =>
    ctx.step
      ? `${ctx.app ?? 'the app'} did not answer within 2 s and may be hung; the step may still have gone through, so read the window before trying again`
      : `${ctx.app ?? 'the app'} did not answer within 2 s and may be hung; it was asked again after a longer wait and still did not answer. Try again in a little while, or work in another window`,
  text_not_found: (e, ctx) => {
    const a = ctx.action
    const i = e.element ?? a?.element
    // a failed step's text is never repeated back (docs/computer-protocol.md "No secret in a record")
    const text = a?.text ? heldBackText(a.text) : 'that text'
    const near = a?.prefix !== undefined || a?.suffix !== undefined ? ' with that prefix or suffix' : ''
    return `no ${text}${near} in ${index(e, ctx)}; read its text with computer_observe element ${i ?? '<index>'}`
  },
  key_window_unavailable: () => "the window isn't its app's key window, so keys and paste can't reach it; use set_value, or type with element",
  open_refused: OPEN_REFUSED,
  browser_refused: () => 'refused: Docket pages are off limits to the box browser.',
  value_not_taken: (e, ctx) => {
    // what the field reads is the field's, unless the step's own text shows in it or the thread marked the step secret
    const input = ctx.action?.value ?? ctx.action?.text
    const echoes = !!ctx.action && (isSecretStep(ctx.action) || (!!input && !!e.value?.includes(input)))
    const reads = e.value === undefined ? 'did not take the value' : `still reads ${echoes ? heldBackText(e.value) : quote(e.value)}`
    return `${index(e, ctx)} ${reads}; nothing after it ran. On a pop up, click it and perform pick on the item; on a field, type with element`
  },
  focus_moved: (e) => {
    const i = e.focused?.index ?? e.element
    const at = e.focused ? `[${e.focused.index}] ${cutLine(e.focused.line)}` : i !== undefined ? `[${i}]` : 'another element'
    switch (e.reason) {
      case 'browser-field':
        return `the keys would go to ${at}, not the page; name the element they are for`
      case 'unplanned':
        return `${at} has the focus, which no step of this batch aimed at; name the element the text is for`
      case 'secure':
        return `${at} can only be typed into by its element, so the person can be asked; send the step again with ${i !== undefined ? `element ${i}` : 'its element'}`
      default:
        return `the focus moved to ${at} since your read; name the element the keys are for`
    }
  },
  named_target: (e, ctx) => {
    const path = ctx.action?.menu
    const what = quote(ctx.action?.named ?? path ?? '')
    if (e.reason !== 'several' && !path && e.elementCandidates?.length) {
      // the close names the service found (`NamedTarget.close`), by their lines
      const lead = `nothing named ${ctx.action?.named ? what : 'that'} in the window; close: `
      return `${lead}${fitList(e.elementCandidates.map((c) => `[${c.index}] ${cutLine(c.line)}`), ERROR_LINE_MAX - lead.length - 20)}; use element`
    }
    if (e.reason !== 'several' || !e.elementCandidates?.length)
      return path
        ? `the menu bar has no item ${what}; read it with menus: true and use an element`
        : `nothing named ${ctx.action?.named ? what : 'that'} in the window or what this call opened; read the window and use an element`
    const lead = `several elements are named ${what}; use element: `
    return `${lead}${fitList(e.elementCandidates.map((c) => `[${c.index}] ${cutLine(c.line)}`), ERROR_LINE_MAX - lead.length)}`
  },
  tab_in_use: (_e, ctx) =>
    `the person has ${quoteApp(ctx.app)}'s window in front on another tab, so a read won't switch it; switch tabs with an act`,
  session_unavailable: (e, ctx) =>
    e.reason === 'in-use' && e.holder && e.holder.kind !== 'unknown'
      ? heldBy(e.holder)
      : e.front
      ? `${quoteApp(ctx.app)} could not come forward now${e.reason && SESSION_WHY[e.reason] ? `: ${SESSION_WHY[e.reason]}` : ''}; stay in the background tiers`
      : `the session tier can't run now${e.reason && SESSION_WHY[e.reason] ? `: ${SESSION_WHY[e.reason]}` : ''}; stay in the background tiers`,
  not_committed: (_e, ctx) =>
    ctx.action?.action === 'save_as' && ctx.action.path
      ? `the save panel closed and no file appeared at ${quote(ctx.action.path, 120)}; read the window before saving again`
      : 'nothing reached the disk; read the window before trying again',
  file_exists: (_e, ctx) =>
    `${ctx.action?.action === 'save_as' && ctx.action.path ? quote(ctx.action.path, 120) : 'that file'} exists; pass replace to overwrite it, or pick another name`
}

/** The line a model reads for a service error: the host's words, else the service's own message. */
export function errorLine(e: ComputerError, ctx: ErrorContext = {}): string {
  const words = (COMPUTER_ERROR_WORDS as Partial<Record<string, Words>>)[e.kind]
  const line = words?.(e, ctx) ?? e.message
  // a failure that let go of a held button says so, so the thread never guesses whether it is still down
  const letGo = e.message.endsWith(BUTTON_LET_GO) && !line.endsWith(BUTTON_LET_GO) ? BUTTON_LET_GO : ''
  return hostWords(line + letGo, ctx.platform ?? localComputerPlatform())
}
