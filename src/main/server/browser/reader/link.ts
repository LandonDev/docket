import type { WebContents } from 'electron'
import type { ComputerError } from '@shared/computer/protocol'

/**
 * The one transport the browser reader speaks: the DevTools protocol's `send`, its events and its end. The box's
 * Chromium answers it over a socket (`Cdp`, work/browser/box/cdp.ts, which fits this as it is); a desktop page over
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
  let closed = false
  const end = (): void => {
    if (closed) return
    closed = true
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
      const hear = (_e: unknown, m: string, params: Record<string, unknown>, sessionId?: string): void => {
        if (m === method) fn(params, sessionId || undefined)
      }
      dbg.on('message', hear)
      return () => dbg.off('message', hear)
    },
    onClose(fn) {
      if (fn) closers.add(fn)
    }
  }
}
