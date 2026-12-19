import { randomBytes } from 'node:crypto'

/**
 * A proof's press as the owner, on an isolated copy (src/main/ownerKey.ts, src/main/server/localCaller.ts).
 *
 * The app's local socket takes no caller for the owner by the port alone: a socket that proves nothing reads and
 * operates, and every answer, send, grant, link and setting is refused it. On his own data only his window and
 * his paired devices prove it. On an isolated copy (one launched with `TEMP_CODE_USER_DATA` on a folder that is
 * not his) the launcher may name an owner key in `TEMP_CODE_OWNER_KEY`, and a socket that says it presses as the
 * copy's owner:
 *
 *   import { asOwner, ownerEnv } from './lib/ownerKey'
 *   spawn(electron, args, { env: { ...process.env, ...ownerEnv(), TEMP_CODE_USER_DATA: dir } })
 *   const ws = asOwner(new WebSocket(`ws://127.0.0.1:${port}/`))
 *
 * `ownerKey()` makes this process's key once and keeps it in `process.env`, so a child launched with the
 * script's environment inherits it and every helper here agrees on it. A script whose many sockets are opened in
 * many places calls `ownerSockets()` once at its top instead: every contract socket it then opens with the global
 * `WebSocket` on this machine says the key by itself.
 *
 * The key is no secret worth guarding: a copy is not his data, and anyone with a shell on the machine reads its
 * files. It exists so a proof can show the wall standing (a bare socket refused) and still press (its own socket).
 */
export const OWNER_KEY_ENV = 'TEMP_CODE_OWNER_KEY'

/** This run's owner key: the one its shell named, else made now and kept for every child and socket of the run. */
export function ownerKey(): string {
  return (process.env[OWNER_KEY_ENV] ||= randomBytes(24).toString('hex'))
}

/** The variable a launch needs for the copy to take this run's key. */
export const ownerEnv = (): Record<string, string> => ({ [OWNER_KEY_ENV]: ownerKey() })

/** The frame a socket says to be the copy's owner (src/shared/windowProof.ts `#owner`). */
export const ownerFrame = (): string => `#owner ${ownerKey()}`

type Sayer = { readyState: number; send(data: string): void }
type Listens = Sayer & { addEventListener?: (type: 'open', listener: () => void) => void; on?: (type: 'open', listener: () => void) => unknown }

/**
 * Say the key on a socket, before anything the caller sends: now when it is open, else at its open, ahead of the
 * caller's own open listeners (call this right after `new WebSocket`). Works on the global WebSocket and on `ws`'s.
 */
export function asOwner<T extends Sayer>(ws: T): T {
  const say = (): void => ws.send(ownerFrame())
  const socket = ws as unknown as Listens
  if (ws.readyState === 1) say()
  else if (typeof socket.addEventListener === 'function') socket.addEventListener('open', say)
  else socket.on?.('open', say)
  return ws
}

/** A contract socket of an app on this machine: loopback, at the root path. Never a debugger's, a ticket's, a video's or an editor's. */
const HOST_SOCKET = /^ws:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+\/?(\?thread=[^&]*)?$/

let wrapped = false
/**
 * From here on, every contract socket this process opens on this machine with the global `WebSocket` says the key
 * at its open. For a script that opens them in many places; a `ws` package socket still takes `asOwner`.
 */
export function ownerSockets(): void {
  ownerKey()
  if (wrapped) return
  wrapped = true
  const Base = globalThis.WebSocket
  class OwnerSocket extends Base {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols)
      if (HOST_SOCKET.test(String(url))) asOwner(this)
    }
  }
  globalThis.WebSocket = OwnerSocket as typeof WebSocket
}
