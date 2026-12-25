/**
 * The window watch's rules, with no Electron in them (docs/agents/renderer-over-time.md "A window that stops
 * answering"; the wiring is windowRescue.ts). Main sends each window's page a pulse every PULSE_MS and the preload
 * answers it. A page that stays silent for RECORD_MS gets a record in stalls.log, and for ASK_MS a dialog that offers
 * to reload it, while the host and every thread go on.
 *
 * No false alarm: silence counts only while the window can be watched (shown, not minimised, loaded, no debugger on
 * it), only after its page has answered once, and never across a tick that came late (main itself was held, by a
 * native dialog or a menu, or the computer slept). The dialog waits for the window to be in front.
 */

export const PULSE_MS = 4_000
/** Silence before the record: longer than any task the page runs by design. */
export const RECORD_MS = 8_000
/** Silence before the dialog: Chromium's own bound for a page that takes no input. */
export const ASK_MS = 15_000
/** A tick this late means main was held or the computer slept: nothing is judged across it. */
export const LATE_MS = 2_000
/** After a wake or an unlock the page has this long before silence counts. */
export const WAKE_GRACE_MS = 30_000
/** After Wait, the dialog comes again only after this much more silence. */
export const WAIT_MS = 60_000
/** A reload that has not started a new page by now did not take: the page's process is ended and loaded again. */
export const RELOAD_TAKE_MS = 3_000
/** A page whose process dies twice within this is not loaded a second time by itself. */
export const SELF_RELOAD_GUARD_MS = 60_000

export interface PulseFacts {
  /** Shown, not minimised, loaded, and no debugger on it. */
  watchable: boolean
  /** In front: the dialog waits for this. */
  focused: boolean
}

export type PulseAction = 'send' | 'record' | 'ask' | 'back'

/** One window's pulse: what to do at each tick, answer and word from Electron. */
export class WindowPulse {
  private seq = 0
  /** The page has answered since the last reset. */
  private armed = false
  /** When the oldest unanswered pulse left. */
  private waitingSince: number | null = null
  private lastTickAt: number | null = null
  private quietUntil = 0
  private askAfter = 0
  private recorded = false
  private asked = false
  /** When the silence that was recorded began. */
  private hungSince: number | null = null
  /** Electron said the page takes no input: the dialog needs no more silence. */
  private electronSaid = false

  /** The pulse to send next (after a `send`). */
  get next(): number {
    return this.seq
  }

  /** Whether the page is known hung now: recorded and not back. */
  get hung(): boolean {
    return this.recorded
  }

  /** How long the recorded silence has lasted. */
  hungFor(now: number): number {
    return this.hungSince === null ? 0 : now - this.hungSince
  }

  tick(now: number, facts: PulseFacts): PulseAction[] {
    const late = this.lastTickAt !== null && now - this.lastTickAt > PULSE_MS + LATE_MS
    this.lastTickAt = now
    // Main was held or the computer slept: the page's answers may sit unread, so the count starts again.
    if (late) this.waitingSince = null
    if (!facts.watchable || now < this.quietUntil) {
      this.waitingSince = null
      return []
    }
    const out: PulseAction[] = []
    const silent = this.armed && this.waitingSince !== null ? now - this.waitingSince : 0
    if (silent >= RECORD_MS && !this.recorded) {
      this.recorded = true
      this.hungSince = this.waitingSince
      out.push('record')
    }
    if (this.recorded && !this.asked && facts.focused && now >= this.askAfter && (silent >= ASK_MS || this.electronSaid)) {
      this.asked = true
      out.push('ask')
    }
    this.seq += 1
    this.waitingSince ??= now
    out.push('send')
    return out
  }

  /** The page answered a pulse, or Electron says it answers again. */
  answered(): PulseAction[] {
    this.armed = true
    this.waitingSince = null
    this.electronSaid = false
    if (!this.recorded) return []
    this.recorded = false
    this.asked = false
    this.askAfter = 0
    this.hungSince = null
    return ['back']
  }

  /** Electron's `unresponsive`: the page took no input in time, so he is at the window. */
  unresponsive(now: number, facts: PulseFacts): PulseAction[] {
    if (!facts.watchable || now < this.quietUntil) return []
    this.electronSaid = true
    const out: PulseAction[] = []
    if (!this.recorded) {
      this.recorded = true
      this.hungSince = this.waitingSince ?? now
      out.push('record')
    }
    if (!this.asked && now >= this.askAfter) {
      this.asked = true
      out.push('ask')
    }
    return out
  }

  /** He chose Wait: the dialog comes again only after WAIT_MS more. */
  waited(now: number): void {
    this.asked = false
    this.askAfter = now + WAIT_MS
  }

  /** A new page, a sleep, a wake: nothing known of the page until it answers again. */
  reset(now: number, graceMs = 0): void {
    this.armed = false
    this.waitingSince = null
    this.recorded = false
    this.asked = false
    this.askAfter = 0
    this.hungSince = null
    this.electronSaid = false
    this.quietUntil = Math.max(this.quietUntil, now + graceMs)
  }
}

/** Whether a page process that died may be loaded again by itself: once, and not twice within the guard. */
export class SelfReload {
  private lastAt: number | null = null

  allow(now: number): boolean {
    if (this.lastAt !== null && now - this.lastAt < SELF_RELOAD_GUARD_MS) return false
    this.lastAt = now
    return true
  }
}

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export interface ViewFact {
  bounds: Box
  visible: boolean
  /** `page` for a view that holds a web page, `view` for any other. */
  kind: 'page' | 'view'
  crashed?: boolean
}

export interface ProcessFact {
  type: string
  cpu: number
  memoryMb: number
  /** Chromium's own name for a utility process's service. */
  name?: string
}

export interface WindowFacts {
  slot: string
  content: Box
  focused: boolean
  visible: boolean
  minimized: boolean
  fullScreen: boolean
  views: ViewFact[]
  /** Guests of the window's page: webviews. */
  guests: { type: string; crashed: boolean }[]
  /** The page's own process, when it has one. */
  page: { cpu: number; memoryMb: number } | null
  processes: ProcessFact[]
}

const boxWords = (b: Box): string => `${b.x},${b.y},${b.width}x${b.height}`

/** How much of the window's content a view covers, 0 to 100. */
export function coverPct(view: Box, content: Pick<Box, 'width' | 'height'>): number {
  const w = Math.max(0, Math.min(view.x + view.width, content.width) - Math.max(view.x, 0))
  const h = Math.max(0, Math.min(view.y + view.height, content.height) - Math.max(view.y, 0))
  const all = content.width * content.height
  return all > 0 ? Math.round((w * h * 100) / all) : 0
}

/** `views=2[0,0,1440x900:page:shown:100%;…]`: each native view over the window, its box and how much it covers. */
export function viewsField(facts: Pick<WindowFacts, 'views' | 'content'>): string {
  const each = facts.views.slice(0, 12).map((v) => `${boxWords(v.bounds)}:${v.kind}:${v.visible ? 'shown' : 'hidden'}${v.crashed ? ':gone' : ''}:${coverPct(v.bounds, facts.content)}%`)
  return `views=${facts.views.length}[${each.join(';')}]`
}

/** The most a shown native view covers of the window: 100 is a view over all of it. */
export function mostCovered(facts: Pick<WindowFacts, 'views' | 'content'>): number {
  return Math.max(0, ...facts.views.filter((v) => v.visible).map((v) => coverPct(v.bounds, facts.content)))
}

/** The window's own part of a line: its slot, state, native views, guests and processes. No name, title or address. */
export function windowField(facts: WindowFacts): string {
  const state = [facts.focused ? 'front' : 'back', facts.visible ? 'shown' : 'hidden', ...(facts.minimized ? ['minimised'] : []), ...(facts.fullScreen ? ['full'] : [])].join(',')
  const guests = `guests=${facts.guests.length}${facts.guests.some((g) => g.crashed) ? `(gone:${facts.guests.filter((g) => g.crashed).length})` : ''}`
  const page = facts.page ? `page=cpu:${Math.round(facts.page.cpu)}%,mem:${facts.page.memoryMb}MB` : 'page=none'
  const by = new Map<string, { n: number; cpu: number; memoryMb: number }>()
  for (const p of facts.processes) {
    const key = p.type === 'Utility' && p.name ? `Utility(${p.name.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 32)})` : p.type
    const had = by.get(key) ?? { n: 0, cpu: 0, memoryMb: 0 }
    by.set(key, { n: had.n + 1, cpu: had.cpu + p.cpu, memoryMb: had.memoryMb + p.memoryMb })
  }
  const procs = [...by].map(([type, v]) => `${type}:${v.n}/${Math.round(v.cpu)}%/${v.memoryMb}MB`).join(',')
  return `slot=${facts.slot} window=${state} content=${facts.content.width}x${facts.content.height} ${viewsField(facts)} ${guests} ${page} procs=${procs || '-'}`
}

/** A call stack as one short line: frames joined by ` < `, addresses cut to their file. */
export function stackField(stack: string | null | undefined, why = 'none'): string {
  if (!stack) return `stack=${why}`
  const frames = stack
    .split('\n')
    .map((frame) => frame.trim().replace(/^at\s+/, ''))
    .filter(Boolean)
    .slice(0, 24)
    // only the script's file name and place: `fn (scheme://host/assets/a.js:1:2)` reads `fn(a.js:1:2)`
    .map((frame) => frame.replace(/\(?[a-z][a-z0-9+.-]*:\/\/[^\s)]*\/([^/\s)]+)\)?/gi, '($1)').replace(/\s+\(/, '(').replace(/[^A-Za-z0-9_.$:<>()[\]/-]/g, '_'))
  return `stack=${frames.join(' < ').slice(0, 2400)}`
}
