/** The window's half of scripts/e2e-servers-terminal.ts: the app's own ServerTerminal over its own sockets, with the JSON link reduced to a POST. */
import { Terminal } from '@xterm/xterm'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import '../../src/renderer/src/index.css'
import { registry } from '../../src/renderer/src/lib/connection/registry'
import { ServerTerminal, TerminalVerb } from '../../src/renderer/src/surfaces/servers/ServerTerminal'
import { decodeFrame, FRAME } from '../../src/shared/servers/wire'

interface Pane {
  id: string
  shown: boolean
  drive: boolean
  agent?: boolean
  /** the box it is drawn in, when not the whole */
  width?: number
  height?: number
}

const call = async <T,>(method: string, params?: unknown): Promise<T> => {
  const res = await fetch('/call', { method: 'POST', body: JSON.stringify({ method, params }) })
  const said = (await res.json()) as { result?: T; error?: string }
  if (said.error) throw new Error(said.error)
  return said.result as T
}
let opened: (() => void)[] = []
let offline = false
const link = {
  get transport() {
    return offline ? null : { url: location.href.replace(/^http/, 'ws') }
  },
  request: call,
  onOpen: (fn: () => void) => (opened.push(fn), () => void (opened = opened.filter((x) => x !== fn)))
}
;(registry as unknown as { link(env: string): unknown }).link = () => link

/** When each output frame reached the window, by its text. */
const heard: { at: number; text: string }[] = []
let listening = false
const words = new TextDecoder()
const sockets: WebSocket[] = []
/** when the last key left */
let left = 0
const Native = window.WebSocket
window.WebSocket = class extends Native {
  constructor(url: string | URL, protocols?: string | string[]) {
    super(url, protocols)
    sockets.push(this)
    this.addEventListener('message', (e) => {
      if (!listening) return
      const at = performance.now()
      const f = decodeFrame(new Uint8Array(e.data as ArrayBuffer))
      if (f?.type === 'output' && f.bytes.length < 64) heard.push({ at, text: words.decode(f.bytes) })
    })
  }
  override send(data: Parameters<WebSocket['send']>[0]): void {
    if (listening && (data as Uint8Array)[0] === FRAME.input) left = performance.now()
    super.send(data)
  }
}

/** every xterm the page has opened, for the lines above its screen */
const terms: Terminal[] = []
const openTerm = Terminal.prototype.open
Terminal.prototype.open = function (el) {
  terms.push(this)
  openTerm.call(this, el)
}

let set: (panes: Pane[]) => void = () => {}
function App() {
  const [panes, setPanes] = useState<Pane[]>([])
  set = setPanes
  const shown = panes.filter((p) => p.shown)
  const across = shown.some((p) => p.width) ? undefined : Math.ceil(Math.sqrt(shown.length))
  return (
    <div className="grid h-full w-full gap-px bg-border" style={across ? { gridTemplateColumns: `repeat(${across}, minmax(0, 1fr))` } : { justifyContent: 'start', alignContent: 'start' }}>
      {panes.map((p, i) => (
        <div key={p.id} className={p.shown ? 'flex min-h-0 min-w-0 flex-col bg-background' : 'hidden'} style={{ width: p.width, height: p.height }} data-pane={p.id}>
          {p.agent !== undefined ? (
            <div className="flex h-9 shrink-0 items-center border-b border-border px-3 text-[13px]">
              <span className="flex-1">web-1</span>
              <TerminalVerb env="home" terminalId={p.id} agent={p.agent} />
            </div>
          ) : null}
          <ServerTerminal env="home" terminalId={p.id} drive={p.drive} shown={p.shown} focus={i === 0} label={`web-${i + 1}`} />
        </div>
      ))}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)

const rowsOf = (id: string): string => [...document.querySelectorAll(`[data-pane="${id}"] .xterm-rows > div`)].map((r) => r.textContent ?? '').join('\n').trimEnd()

const keys: { key: string; at: number; left: number | null; heard: number | null; drawn: number | null }[] = []
let last = new AbortController()
/** An xterm with nothing behind it, that writes each key back itself: what the browser alone takes to draw one. */
let alone: Terminal | null = null
const proof = {
  bare(on: boolean): void {
    alone?.dispose()
    alone = null
    document.getElementById('bare')?.remove()
    if (!on) return
    const el = Object.assign(document.createElement('div'), { id: 'bare' })
    el.dataset.pane = 'bare'
    el.style.cssText = 'position:fixed;inset:0;z-index:99;background:#fff'
    document.body.append(el)
    const term = new Terminal({ cols: 120, rows: 40, fontSize: 13, cursorBlink: true, allowTransparency: true })
    alone = term
    term.open(el)
    term.onData((d) => term.write(d))
    term.write('§')
    term.focus()
  },
  call,
  sockets,
  show: (panes: Pane[]) => flushSync(() => set(panes)),
  text: rowsOf,
  /** Every line the window holds of it, those above the screen too. */
  lines(id: string): string[] {
    const buffer = terms.findLast((t) => t.element?.closest(`[data-pane="${id}"]`))!.buffer.active
    return Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)!.translateToString(true))
  },
  /** The computer's link goes, and every socket with it; or comes back. */
  offline(on: boolean): void {
    offline = on
    if (on) for (const s of sockets) s.close()
    else for (const fn of opened) fn()
  },
  keys,
  heard,
  /** From here each key pressed in `id` is timed: to its echo's arrival, and to the row that holds it. */
  time(id: string): void {
    last.abort()
    last = new AbortController()
    listening = true
    keys.length = heard.length = 0
    const rows = document.querySelector(`[data-pane="${id}"] .xterm-rows`)!
    let typed = ''
    addEventListener('keydown', (e) => {
      if (e.key.length !== 1) return
      typed += e.key
      const key: (typeof keys)[number] = { key: typed, at: e.timeStamp, left: null, heard: null, drawn: null }
      keys.push(key)
      // the key has gone out by the time its press is done with; the terminal lets none of it bubble up here
      setTimeout(() => (key.left = left >= key.at ? left : null))
    }, { capture: true, signal: last.signal })
    const watching = new MutationObserver(() => {
      const now = performance.now()
      const text = rows.textContent ?? ''
      for (const k of keys) {
        if (k.drawn !== null || !text.includes(`§${k.key}`)) continue
        k.drawn = now
        k.heard = heard.find((h) => h.at >= k.at && h.text.includes(k.key.at(-1)!))?.at ?? null
      }
    })
    watching.observe(rows, { childList: true, subtree: true, characterData: true })
    last.signal.addEventListener('abort', () => watching.disconnect())
  }
}
Object.assign(window, { proof })
