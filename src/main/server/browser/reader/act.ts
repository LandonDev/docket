import { parseKeyCombo, type Modifier } from '@shared/computer/observation'
import type { IndexBook } from '../box/ax'
import { keyOf, MODIFIER_BITS } from './keys'
import { landsOn, pageFrames } from './frames'
import { refuse, type CdpLink } from './link'
import { sleep } from './settle'

/** One step of `browser_act`, as the tool takes it. */
export type Step =
  | { do: 'click' | 'double_click' | 'right_click' | 'hover'; ref?: number; x?: number; y?: number }
  | { do: 'type'; ref?: number; text: string }
  | { do: 'fill'; ref: number; text: string }
  | { do: 'press'; key: string; ref?: number }
  | { do: 'scroll'; ref?: number; deltaY?: number; deltaX?: number }
  | { do: 'select'; ref: number; values: string[] }
  | { do: 'wait'; text?: string; gone?: string; url?: string; ms?: number }
  | { do: 'back' | 'forward' | 'reload' }
  | { do: 'upload'; ref: number; paths: string[] }
  | { do: 'dialog'; accept?: boolean; text?: string }

export interface ActPage {
  link: CdpLink
  /** the page's own session ('' over Electron's debugger) */
  sid: string
  oopifs: ReadonlyMap<string, string>
  book: IndexBook
  /** the page's key in the book */
  page: string
  /** history, which the debugger does not drive as well as the page's own controller */
  history: { back(): boolean; forward(): boolean; reload(): void }
  /** why a key combo is not this page's to be sent (his own chords), or null */
  pressRefusal?: (combo: string) => string | null
  /** where the agent's pointer is drawn, in the page's CSS pixels */
  pointer?: (x: number, y: number, verb: string, ref?: number) => void
  /** the files an upload may send, each by its real path; it refuses any other (browser/files.ts) */
  vetUpload?: (paths: string[]) => Promise<string[]>
  /** the file chooser the page opens next, taken at the browser's gate; null when none opens in time */
  nextChooser?: (ms: number) => Promise<{ backend: number; sid: string } | null>
  /** the page's next confirm or prompt is answered this way (the engine's: it reports what was asked) */
  armDialog?: (accept: boolean, text?: string) => Promise<void>
}

const WAIT_MAX_MS = 10_000
/** A ref may name text (a label's words): the call works on the element that holds it. */
const ELEMENT = 'const el = this.nodeType === 1 ? this : this.parentElement;'
const bits = (mods: readonly Modifier[]): number => mods.reduce((n, m) => n | MODIFIER_BITS[m], 0)

/** The element a ref names on this page, or the refusal that says to read again. */
function nodeOf(p: ActPage, ref: number): { backend: number; frame: string } {
  const node = p.book.nodes.get(ref)
  if (!node) return refuse('stale_element', `stale: [${ref}] is gone; read again`, { element: ref, reason: 'gone' })
  if (node.backend === null || !node.key.startsWith(`${p.page}:`)) return refuse('stale_element', `stale: [${ref}] is not on this page; read again`, { element: ref, reason: 'gone' })
  return { backend: node.backend, frame: node.frame }
}

/** The element brought into view (its frames' owners first) and its centre on the page. */
async function centreOf(p: ActPage, ref: number): Promise<[number, number]> {
  const node = nodeOf(p, ref)
  try {
    let read = await pageFrames(p.link, p.sid, p.oopifs)
    for (let f = read.frames.find((c) => c.key === node.frame); f && f.owner !== null; f = read.frames.find((c) => c.key === f!.parent)) {
      const parent = read.frames.find((c) => c.key === f!.parent)
      if (parent) await p.link.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: f.owner }, parent.sid)
    }
    const at = read.frames.find((c) => c.key === node.frame)
    if (!at) throw new Error('frame gone')
    await p.link.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: node.backend }, at.sid)
    read = await pageFrames(p.link, p.sid, p.oopifs)
    const f = read.frames.find((c) => c.key === node.frame)!
    const { model } = await p.link.send<{ model: { border: number[] } }>('DOM.getBoxModel', { backendNodeId: node.backend }, f.sid)
    const xs = model.border.filter((_, i) => i % 2 === 0)
    const ys = model.border.filter((_, i) => i % 2 === 1)
    const point: [number, number] = [Math.round((Math.min(...xs) + Math.max(...xs)) / 2 + f.offset[0]), Math.round((Math.min(...ys) + Math.max(...ys)) / 2 + f.offset[1])]
    await landsOn(p.link, read, point, node, ref, 'the browser')
    return point
  } catch (err) {
    if ((err as { error?: unknown }).error) throw err
    return refuse('stale_element', `stale: [${ref}] is gone; read again`, { element: ref, reason: 'gone' })
  }
}

/** A call on the element itself, in its own frame's session. */
async function onNode<T>(p: ActPage, ref: number, fn: string, args: unknown[] = []): Promise<T> {
  const node = nodeOf(p, ref)
  const read = await pageFrames(p.link, p.sid, p.oopifs)
  const f = read.frames.find((c) => c.key === node.frame)
  if (!f) return refuse('stale_element', `stale: [${ref}] is gone; read again`, { element: ref, reason: 'gone' })
  const { object } = await p.link.send<{ object: { objectId?: string } }>('DOM.resolveNode', { backendNodeId: node.backend }, f.sid)
  const r = await p.link.send<{ result: { value?: T }; exceptionDetails?: { text: string } }>('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: fn, arguments: args.map((value) => ({ value })), returnByValue: true }, f.sid)
  if (r.exceptionDetails) refuse('action_unsupported', `[${ref}]: ${r.exceptionDetails.text}`, { element: ref })
  return r.result.value as T
}

/** A lone move is answered at most this late: past it the event is in flight and the act goes on. */
const MOVE_WAIT_MS = 150

export async function mouse(p: ActPage, point: [number, number], button: 'left' | 'right' | 'none', clicks: number): Promise<void> {
  const [x, y] = point
  // A page no window shows answers a lone move only when it next draws, five seconds on (measured on macOS): the move
  // is sent, and a press goes right behind it, which the page takes at once and which carries the move with it.
  const moved = p.link.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, p.sid).catch(() => undefined)
  if (button === 'none') return void (await Promise.race([moved, sleep(MOVE_WAIT_MS)]))
  for (let n = 1; n <= clicks; n++) {
    await p.link.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: n }, p.sid)
    await p.link.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: n }, p.sid)
  }
  await Promise.race([moved, sleep(MOVE_WAIT_MS)])
}

async function press(p: ActPage, combo: string): Promise<void> {
  const { modifiers, key } = parseKeyCombo(combo)
  const k = keyOf(key)
  const m = bits(modifiers)
  // a key with a modifier other than shift types no text
  const text = m & ~MODIFIER_BITS.shift ? undefined : k.text
  await p.link.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode, modifiers: m, ...(text ? { text, unmodifiedText: text } : {}) }, p.sid)
  await p.link.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode, modifiers: m }, p.sid)
}

const quote = (s: string, max = 40): string => JSON.stringify(s.length > max ? `${s.slice(0, max)}…` : s)

/** Polls the page until the condition holds, at most ten seconds. */
async function waitFor(p: ActPage, w: Extract<Step, { do: 'wait' }>, signal?: AbortSignal): Promise<string> {
  const deadline = performance.now() + Math.min(w.ms ?? WAIT_MAX_MS, WAIT_MAX_MS)
  if (w.text === undefined && w.gone === undefined && w.url === undefined) {
    await sleep(Math.min(w.ms ?? 0, WAIT_MAX_MS), signal)
    return `waited ${Math.min(w.ms ?? 0, WAIT_MAX_MS)} ms`
  }
  const probe = `(() => { const t = document.body ? document.body.innerText : ''; return [${JSON.stringify(w.text ?? null)} === null || t.includes(${JSON.stringify(w.text ?? '')}), ${JSON.stringify(w.gone ?? null)} === null || !t.includes(${JSON.stringify(w.gone ?? '')}), ${JSON.stringify(w.url ?? null)} === null || location.href.includes(${JSON.stringify(w.url ?? '')})].every(Boolean) })()`
  while (performance.now() < deadline && !signal?.aborted) {
    const r = await p.link.send<{ result: { value?: boolean } }>('Runtime.evaluate', { expression: probe, returnByValue: true }, p.sid).catch(() => ({ result: { value: false } }))
    if (r.result.value) return 'waited: it holds'
    await sleep(100, signal)
  }
  return refuse('timeout', 'waited 10 s: it never held')
}

/** One step, done; its line for the answer. */
export async function runStep(p: ActPage, s: Step, signal?: AbortSignal): Promise<string> {
  switch (s.do) {
    case 'click':
    case 'double_click':
    case 'right_click':
    case 'hover': {
      let point: [number, number]
      if (s.ref !== undefined) point = await centreOf(p, s.ref)
      else if (s.x !== undefined && s.y !== undefined) {
        point = [Math.round(s.x), Math.round(s.y)]
        await landsOn(p.link, await pageFrames(p.link, p.sid, p.oopifs), point, null, undefined, 'the browser')
      } else return refuse('action_unsupported', `${s.do} needs a ref, or x and y`)
      const label = s.do === 'hover' ? 'Hovered' : s.do === 'right_click' ? 'Right-clicked' : 'Pressed'
      p.pointer?.(point[0], point[1], label, s.ref)
      await mouse(p, point, s.do === 'hover' ? 'none' : s.do === 'right_click' ? 'right' : 'left', s.do === 'double_click' ? 2 : 1)
      return `${s.do} ${s.ref !== undefined ? `[${s.ref}]` : `${point[0]},${point[1]}`}`
    }
    case 'type':
    case 'fill': {
      if (s.ref !== undefined) {
        const point = await centreOf(p, s.ref)
        p.pointer?.(point[0], point[1], s.do === 'fill' ? 'Filled' : 'Typed in', s.ref)
        await onNode(p, s.ref, s.do === 'fill' ? `function () { ${ELEMENT} el.focus(); if (typeof el.select === "function") el.select(); else document.execCommand("selectAll") }` : `function () { ${ELEMENT} el.focus() }`)
      }
      // text goes in as text, never a key per character: a pasted value, a value no layout types
      if (s.text) await p.link.send('Input.insertText', { text: s.text }, p.sid)
      else if (s.do === 'fill') await press(p, 'Delete')
      return `${s.do} ${s.ref !== undefined ? `[${s.ref}] ` : ''}${quote(s.text)}`
    }
    case 'press': {
      const own = p.pressRefusal?.(s.key)
      if (own) refuse('action_unsupported', own)
      if (s.ref !== undefined) await onNode(p, s.ref, `function () { ${ELEMENT} el.focus() }`)
      await press(p, s.key)
      return `press ${s.key}${s.ref !== undefined ? ` in [${s.ref}]` : ''}`
    }
    case 'scroll': {
      const metrics = await p.link.send<{ cssVisualViewport: { clientWidth: number; clientHeight: number } }>('Page.getLayoutMetrics', {}, p.sid)
      const point: [number, number] = s.ref !== undefined ? await centreOf(p, s.ref) : [Math.round(metrics.cssVisualViewport.clientWidth / 2), Math.round(metrics.cssVisualViewport.clientHeight / 2)]
      const deltaY = s.deltaY ?? (s.deltaX ? 0 : Math.round(metrics.cssVisualViewport.clientHeight * 0.8))
      await p.link.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: point[0], y: point[1], deltaX: s.deltaX ?? 0, deltaY }, p.sid)
      return `scroll ${s.ref !== undefined ? `[${s.ref}] ` : ''}by ${deltaY}`
    }
    case 'select': {
      const chosen = await onNode<string[] | null>(
        p,
        s.ref,
        `function (wanted) {
          ${ELEMENT}
          if (el.tagName !== 'SELECT') return null
          const picked = []
          for (const o of el.options) {
            const hit = wanted.find((w) => w === o.value || w.trim() === o.label.trim())
            o.selected = hit !== undefined
            if (hit !== undefined) picked.push(hit)
          }
          el.dispatchEvent(new Event('input', { bubbles: true }))
          el.dispatchEvent(new Event('change', { bubbles: true }))
          return picked
        }`,
        [s.values]
      )
      if (chosen === null) refuse('action_unsupported', `[${s.ref}] is not a native select; click it open, then click the option`, { element: s.ref })
      // The page's own labels never reach this line (it comes before the untrusted mark): only the thread's own values
      // that the page says it picked, quoted and cut, or their count.
      const picked = Array.isArray(chosen) ? chosen.map(String) : []
      const matched = s.values.filter((v) => picked.includes(v.trim()) || picked.includes(v))
      if (!matched.length) refuse('action_unsupported', `[${s.ref}] has no option ${s.values.slice(0, 3).map((v) => quote(v)).join(', ')}`, { element: s.ref })
      const line = `select [${s.ref}] ${matched.map((v) => quote(v)).join(', ')}`
      return line.length <= 160 ? line : `select [${s.ref}] ${matched.length} options`
    }
    case 'wait':
      return waitFor(p, s, signal)
    case 'back':
      if (!p.history.back()) refuse('action_unsupported', 'there is no page to go back to')
      return 'back'
    case 'forward':
      if (!p.history.forward()) refuse('action_unsupported', 'there is no page to go forward to')
      return 'forward'
    case 'reload':
      p.history.reload()
      return 'reload'
    case 'upload': {
      if (!p.vetUpload || !p.nextChooser) return refuse('action_unsupported', 'this page takes no upload')
      const files = await p.vetUpload(s.paths)
      const names = files.map((f) => quote(f.slice(f.lastIndexOf('/') + 1))).join(', ')
      const node = nodeOf(p, s.ref)
      const input = await onNode<boolean>(p, s.ref, `function () { ${ELEMENT} return el.tagName === 'INPUT' && el.type === 'file' }`)
      if (input) {
        const read = await pageFrames(p.link, p.sid, p.oopifs)
        await p.link.send('DOM.setFileInputFiles', { files, backendNodeId: node.backend }, read.frames.find((c) => c.key === node.frame)?.sid ?? p.sid)
        return `upload [${s.ref}] ${names}`
      }
      // a button that opens the chooser: pressed, and the chooser it opens is answered with these files
      const opening = p.nextChooser(2_000)
      const point = await centreOf(p, s.ref)
      p.pointer?.(point[0], point[1], 'Uploaded to', s.ref)
      await mouse(p, point, 'left', 1)
      const chooser = await opening
      if (!chooser) return refuse('action_unsupported', `[${s.ref}] opened no file chooser`, { element: s.ref })
      await p.link.send('DOM.setFileInputFiles', { files, backendNodeId: chooser.backend }, chooser.sid || p.sid)
      return `upload [${s.ref}] ${names}`
    }
    case 'dialog': {
      if (!p.armDialog) return refuse('action_unsupported', 'this page answers no dialog')
      const accept = s.accept !== false
      await p.armDialog(accept, s.text)
      return `dialog: the next confirm or prompt is ${accept ? 'accepted' : 'cancelled'}`
    }
  }
}
