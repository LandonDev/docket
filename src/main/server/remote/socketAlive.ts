/** What the check needs of a `ws` socket. */
export interface PingSocket {
  readyState: number
  ping: () => void
  once: (event: 'pong', listener: () => void) => unknown
  off: (event: 'pong', listener: () => void) => unknown
}

const OPEN = 1

/**
 * Whether a socket's far end answers a ping within `withinMs` (peerCalls.ts `register`: a live twin, or the dead
 * socket a computer that woke left behind). A socket that is not open, or whose ping cannot be sent, is not alive.
 */
export function socketAnswers(ws: PingSocket, withinMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (ws.readyState !== OPEN || typeof ws.ping !== 'function') return resolve(false)
    const done = (alive: boolean): void => {
      clearTimeout(timer)
      ws.off('pong', onPong)
      resolve(alive)
    }
    const onPong = (): void => done(true)
    const timer = setTimeout(() => done(false), withinMs)
    ws.once('pong', onPong)
    try {
      ws.ping()
    } catch {
      done(false)
    }
  })
}
