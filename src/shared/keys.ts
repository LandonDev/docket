/**
 * Sign in with 1Password (docs/agents/browser.md "Sign in with 1Password", plan r7-browser §5, slice B4). A thread names
 * an item and hears "signed in", "refused" or "needs you"; Docket's main process asks him on a card, takes the secret
 * from 1Password and types it itself. Nothing here ever holds a secret: an item is its id, its title, its username and
 * its saved sites.
 */

/** One 1Password item as a thread, the card and every log may see it. Never a password, a code or a note. */
export interface KeyItem {
  id: string
  title: string
  /** what the item signs in as; '' when it has none */
  username: string
  /** the item's saved websites, as 1Password keeps them */
  sites: string[]
  /** the vault's name, so two items of one title can be told apart */
  vault: string
}

/**
 * How long a press of his lasts. `always` is a column kept ready for "Always on this site for this workspace": the
 * grant book refuses it until the card offers it (his answer 5, 2026-12-19, left open).
 */
export type KeyScope = 'once' | 'hour' | 'always'

/** What the card's presses answer. */
export type KeyAnswer = 'notNow' | 'once' | 'hour'
export const KEY_ANSWERS: readonly KeyAnswer[] = ['notNow', 'once', 'hour']

/** One ask on his card: which thread, which item, which site. Raised and answered on the computer that holds 1Password. */
export interface KeyAsk {
  id: string
  threadId: string
  /** the thread's title, as the rail shows it */
  threadTitle: string
  /** the page the sign-in is for */
  pageId: string
  itemId: string
  itemTitle: string
  username: string
  /** the exact site the page is on now: its scheme, host and any port, as the browser itself names the frame */
  site: string
  raisedAt: number
  /** waiting on his press; signing once he allowed it, until the fill ends; failed, with his words, for a moment after */
  state?: 'waiting' | 'signing' | 'failed'
  /** how a failed sign-in went, in his words */
  outcome?: string
}

/** A failed sign-in, as the card says it before it goes. The thread hears why in its own words. */
export const SIGN_IN_FAILED = {
  notTaken: "Couldn't sign in. The site didn't take it.",
  other: "Couldn't sign in."
} as const

/** The window's channels for the card (src/main/browserViews.ts): answered only to a Docket window's own top frame. */
export const KEYS_VIEW = {
  /** the asks waiting here now */
  asks: 'keys-view:asks',
  /** his press on the card */
  answer: 'keys-view:answer',
  /** push: the asks changed */
  changed: 'keys-view:changed',
  /** his switch: whether sign-in is on here, and whether this computer can have it */
  setting: 'keys-view:setting',
  setSetting: 'keys-view:set-setting'
} as const

/**
 * Who may press the card, as the code that carries a press names it. Only two ever may: his own window on the
 * computer that holds 1Password (its own top frame, over Electron's IPC, focused), and his phone after Face ID. Each of
 * the others is named so its refusal is a line of code with a test, not an absence.
 */
export type KeyPresser =
  /**
   * `touchId`: he passed Touch ID for this very answer, asked by main (`systemPreferences.promptTouchID`, the reason
   * naming the site and the item). No accessibility press, posted click or script can pass it. Not now needs none.
   */
  | { kind: 'window'; focused: boolean; touchId: boolean }
  | { kind: 'phone'; faceId: boolean }
  /** Away answering for him while he is gone */
  | { kind: 'away' }
  /** a thread in Full access (bypassPermissions), whose other asks answer themselves */
  | { kind: 'fullAccess' }
  /** any thread's tool, a subagent's included */
  | { kind: 'thread' }
  | { kind: 'master' }
  /** the local socket's own key (tc-local): any process on this computer can open it */
  | { kind: 'local' }
  /** a key made on a bare socket, an MCP client's key, or one still waiting for Allow */
  | { kind: 'key'; audience?: 'client' | 'mcp'; client?: 'desktop' | 'phone' }
  /** another computer of his over the host link: a box or a Mac never presses for this one */
  | { kind: 'peer' }

/** The reason Touch ID's own prompt shows: "Docket is trying to sign in to <site> with <item>". */
export const touchIdReason = (site: string, itemTitle: string): string => `sign in to ${site.replace(/^https?:\/\//, '')} with “${itemTitle.slice(0, 80)}”`

/** An answer main did not take because he cancelled Touch ID: the card stays as it was, with no words. */
export const TOUCH_ID_CANCELLED = 'cancelled'
export const NO_TOUCH_ID = 'refused: this Mac cannot ask Touch ID, so a sign-in cannot be allowed here'

export const KEY_PRESS_REFUSED = 'forbidden: only his window on this computer, or his phone after Face ID, answers a sign-in'

/** Why this presser may not give this answer to a sign-in card, or null when it may. Not now frees nothing. */
export function keyPressRefusal(by: KeyPresser, answer: KeyAnswer = 'once'): string | null {
  switch (by.kind) {
    case 'window':
      if (!by.focused) return `${KEY_PRESS_REFUSED}: the window was not in front`
      return by.touchId || answer === 'notNow' ? null : `${KEY_PRESS_REFUSED}: Allow waits for his Touch ID`
    case 'phone':
      return by.faceId ? null : `${KEY_PRESS_REFUSED}: the phone asks Face ID first`
    case 'away':
      return `${KEY_PRESS_REFUSED}: Away never answers it`
    case 'fullAccess':
      return `${KEY_PRESS_REFUSED}: Full access never answers it`
    case 'thread':
      return `${KEY_PRESS_REFUSED}: a thread never answers it`
    case 'master':
      return `${KEY_PRESS_REFUSED}: a master never answers it`
    case 'local':
      return `${KEY_PRESS_REFUSED}: the local socket's key never answers it`
    case 'key':
      return `${KEY_PRESS_REFUSED}: a key never answers it`
    case 'peer':
      return `${KEY_PRESS_REFUSED}: another computer never answers it`
    default:
      return KEY_PRESS_REFUSED
  }
}

export const isKeyAnswer = (v: unknown): v is KeyAnswer => typeof v === 'string' && (KEY_ANSWERS as readonly string[]).includes(v)
