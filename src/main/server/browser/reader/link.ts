import type { WebContents } from 'electron'
import type { ComputerError } from '@shared/computer/protocol'

/**
 * The one transport the browser reader speaks: the DevTools protocol's `send`, its events and its end. The box's
 * Chromium answers it over a pipe (`Cdp`, box/cdp.ts and reader/pipeLink.ts); a desktop page over
 * Electron's own debugger (`debuggerLink`). A session id of '' or none is the page itself; a frame of another site is
 * its own child session (`Target.setAutoAttach {flatten}`).
 */
export interface CdpLink {
  send<T = Record<string, unknown>>(method: string, params?: Record<string, unknown>, sessionId?: string, timeoutMs?: number): Promise<T>
  on(method: string, fn: (params: Record<string, unknown>, sessionId: string | undefined) => void): () => void
  onClose(fn?: () => void): void
}

/** A reader's refusal: the computer protocol's error, told to the thread as it stands. */
export class ReaderRefusal extends Error {
  constructor(readonly error: ComputerError) {
    super(error.message)
  }
}
export const refuse = (kind: ComputerError['kind'], message: string, more: Partial<ComputerError> = {}): never => {
  throw new ReaderRefusal({ kind, message, ...more })
}

/**
 * A desktop page's debugger as a `CdpLink`. The debugger is attached by its owner (the page's fence holds it for the
 * page's life and closes the page if another takes it); this only speaks over it. A call that runs past its time
 * answers an error; the page goes on.
 */
export function debuggerLink(contents: WebContents): CdpLink {
  const dbg = contents.debugger
  const closers = new Set<() => void>()
  const listeners = new Map<string, Set<(params: Record<string, unknown>, sessionId: string | undefined) => void>>()
  let closed = false
  const hear = (_e: unknown, m: string, params: Record<string, unknown>, sessionId?: string): void => {
    const set = listeners.get(m)
    if (!set) return
    const sid = sessionId || undefined
    for (const fn of [...set]) fn(params, sid)
  }
  dbg.on('message', hear)
  const end = (): void => {
    if (closed) return
    closed = true
    dbg.off('message', hear)
    listeners.clear()
    for (const fn of closers) fn()
  }
  dbg.once('detach', end)
  contents.once('destroyed', end)
  return {
    send<T>(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeoutMs = 30_000): Promise<T> {
      if (closed || contents.isDestroyed()) return Promise.reject(new Error('the page is gone'))
      let timer: NodeJS.Timeout | undefined
      const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`${method} did not answer in time`)), timeoutMs)))
      return Promise.race([dbg.sendCommand(method, params, sessionId || undefined) as Promise<T>, late]).finally(() => clearTimeout(timer))
    },
    on(method, fn) {
      let set = listeners.get(method)
      if (!set) {
        set = new Set()
        listeners.set(method, set)
      }
      set.add(fn)
      return () => {
        set?.delete(fn)
        if (set?.size === 0) listeners.delete(method)
      }
    },
    onClose(fn) {
      if (fn) closers.add(fn)
    }
  }
}
