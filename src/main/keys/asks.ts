import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { keyPressRefusal, NO_TOUCH_ID, TOUCH_ID_CANCELLED, touchIdReason, type KeyAnswer, type KeyAsk, type KeyPresser } from '@shared/keys'

/** His presence, proved by the system: Touch ID through Electron's `systemPreferences` on a Mac. */
export interface Presence {
  /** whether Touch ID can be asked here now (a sensor, not in clamshell) */
  available(): boolean
  /** true when he passed it; false when he cancelled or it failed */
  prompt(reason: string): Promise<boolean>
}

/**
 * His sign-in card's asks on the computer that holds 1Password (plan r7-browser §5 step 4–5). An ask is raised here and
 * answered here, so the press that frees a secret is checked where the secret lives. The book reads no Away switch and
 * no permission mode: nothing but `decide` with a presser `keyPressRefusal` lets through ends an ask with a yes.
 * Today the only caller of `decide` is the window's own IPC (src/main/browserViews.ts); the phone's press is a door
 * for slice B9 (its contract changes only by plan), and its rule is already here.
 */

/** How many asks may wait at once on this computer, and of one thread: a thread asking in a loop fills these and no more. */
const WAITING_MAX = 8
const PER_THREAD_MAX = 2
/** A failed sign-in's words stay on the card this long. */
const FAILED_MS = 6_000

export type AskEnd = KeyAnswer | 'gone'

interface Waiting {
  ask: KeyAsk
  done: Promise<AskEnd>
  end: (answer: AskEnd) => void
}

export class AskBook extends EventEmitter {
  private readonly waiting = new Map<string, Waiting>()
  /** asks he allowed, while the fill runs and a moment after a failure */
  private readonly after = new Map<string, KeyAsk>()

  constructor(private readonly now: () => number = Date.now) {
    super()
  }

  /**
   * Put an ask on his card; the promise ends with his answer, or `gone` when its page or thread goes. An ask for the
   * same thread, item and site already on the card is joined, not raised again.
   */
  raise(a: Omit<KeyAsk, 'id' | 'raisedAt'>): { ask: KeyAsk; done: Promise<AskEnd> } | string {
    for (const w of this.waiting.values()) if (w.ask.threadId === a.threadId && w.ask.itemId === a.itemId && w.ask.site === a.site) return { ask: w.ask, done: w.done }
    if (this.waiting.size >= WAITING_MAX) return 'refused: too many sign-ins wait on his card already'
    if ([...this.waiting.values()].filter((w) => w.ask.threadId === a.threadId).length >= PER_THREAD_MAX) return 'refused: two of your sign-ins wait on his card already; wait for his answer'
    const ask: KeyAsk = { ...a, id: randomUUID(), raisedAt: this.now() }
    let end!: (answer: AskEnd) => void
    const done = new Promise<AskEnd>((resolve) => (end = resolve))
    this.waiting.set(ask.id, { ask, done, end })
    this.emit('changed')
    return { ask, done }
  }

  /**
   * His press from his window: Allow once and For an hour wait for Touch ID, asked here, in main, with the site and
   * the item as its reason; Not now needs none. With no Touch ID there is no Allow, never a fallback to the press.
   * A cancelled prompt leaves the ask as it was (`TOUCH_ID_CANCELLED`).
   */
  async fromWindow(id: string, answer: KeyAnswer, focused: boolean, presence: Presence): Promise<string | null> {
    if (answer === 'notNow') return this.decide(id, answer, { kind: 'window', focused, touchId: false })
    const w = this.waiting.get(id)
    if (!w) return 'that ask is no longer waiting'
    if (!focused) return keyPressRefusal({ kind: 'window', focused, touchId: false }, answer)
    if (!presence.available()) return NO_TOUCH_ID
    const passed = await presence.prompt(touchIdReason(w.ask.site, w.ask.itemTitle)).catch(() => false)
    if (!passed) return TOUCH_ID_CANCELLED
    return this.decide(id, answer, { kind: 'window', focused, touchId: true })
  }

  /** His press, or a refusal. The presser is named by the code that carried the press. */
  decide(id: string, answer: KeyAnswer, by: KeyPresser): string | null {
    const refusal = keyPressRefusal(by, answer)
    if (refusal) return refusal
    const w = this.waiting.get(id)
    if (!w) return 'that ask is no longer waiting'
    this.waiting.delete(id)
    if (answer !== 'notNow') this.after.set(id, { ...w.ask, state: 'signing' })
    w.end(answer)
    this.emit('changed')
    return null
  }

  /** The fill he allowed ended: gone at once when it signed in, else its words on the card for a moment. */
  settle(id: string, failed: string | null): void {
    const a = this.after.get(id)
    if (!a) return
    if (!failed) this.after.delete(id)
    else {
      this.after.set(id, { ...a, state: 'failed', outcome: failed })
      setTimeout(() => {
        if (this.after.get(id)?.state === 'failed') {
          this.after.delete(id)
          this.emit('changed')
        }
      }, FAILED_MS).unref?.()
    }
    this.emit('changed')
  }

  /** What his card shows: the asks waiting, then the sign-ins under way or just failed. */
  shown(): KeyAsk[] {
    return [...[...this.waiting.values()].map((w) => ({ ...w.ask, state: 'waiting' as const })), ...this.after.values()]
  }

  pending(): KeyAsk[] {
    return [...this.waiting.values()].map((w) => w.ask)
  }

  /** A page closed or a thread ended: its asks leave the card. */
  drop(match: (ask: KeyAsk) => boolean): void {
    let changed = false
    for (const [id, w] of this.waiting) {
      if (!match(w.ask)) continue
      this.waiting.delete(id)
      w.end('gone')
      changed = true
    }
    for (const [id, a] of this.after) {
      if (!match(a)) continue
      this.after.delete(id)
      changed = true
    }
    if (changed) this.emit('changed')
  }
}
