/**
 * A peer link at this machine's wake (peers.ts `PeerLink.wake`). Its socket may have lost its path in the sleep and
 * still read open; the link's own pings take 45 to 60 s to say so, and until then the phone and the other computers
 * reach nothing here through the box.
 *
 * The link is pinged at once. With nothing in for a second the host is asked for a ticket on a connection of its own.
 * A second socket would not do: the host holds one link a machine, and refuses a new one while the old answers
 * (`identity-twin`). A host that answers the ticket, asked after the ping, while the socket stays silent has lost
 * that socket: it is ended and the link dials as after any loss. A host that is stalled answers neither, and one out
 * of reach neither, so a slow link keeps its socket and the link's own pings judge it as before.
 */
export const PEER_WAKE_QUIET_MS = 1_000
/** Each further link asks for its ticket this much later. */
export const PEER_WAKE_STEP_MS = 150
/** A slice of the silence that ends later than this was the process held up, or asleep, and counts for nothing. */
const SLICE_MS = 250
const LATE_MS = 150
/** A host out of reach (no network yet) is asked again after this. */
export const PEER_WAKE_AGAIN_MS = 2_000
/** How long a link may take to come through before its end reads `none`. */
export const PEER_WAKE_END_MS = 30_000

export type PeerWoke = { as: 'alive' | 'redialled' | 'reset' | 'refused' | 'none'; ms: number }

export interface WakingPeer {
  /** False once a newer wake or a close took over. */
  current(): boolean
  /** The socket up now, null while none is. */
  socket(): object | null
  /** Frames, pings and pongs the live socket has heard. */
  heard(): number
  ping(): void
  /** The host answers over a connection of its own; throws when it does not. */
  reach(): Promise<void>
  refused(err: unknown): boolean
  /** End the socket: the link dials again by itself. */
  drop(): void
  /** No socket is up: dial now, giving up a dial from before the sleep. */
  dial(): void
}

export interface WakeClock {
  now(): number
  wait(ms: number): Promise<void>
}

const realClock: WakeClock = {
  now: () => Date.now(),
  wait: (ms) => new Promise((resolve) => void setTimeout(resolve, ms).unref())
}

export async function wakePeer(peer: WakingPeer, step = 0, clock: WakeClock = realClock): Promise<PeerWoke> {
  const woke = clock.now()
  const end = (as: PeerWoke['as']): PeerWoke => ({ as, ms: clock.now() - woke })
  const back = async (as: 'redialled' | 'reset', was: object | null): Promise<PeerWoke> => {
    while (peer.current() && clock.now() - woke < PEER_WAKE_END_MS) {
      const now = peer.socket()
      if (now && now !== was) return end(as)
      await clock.wait(50)
    }
    return end('none')
  }
  const socket = peer.socket()
  if (!socket) {
    peer.dial()
    return back('reset', null)
  }
  const before = peer.heard()
  const silent = (): boolean => peer.current() && peer.socket() === socket && peer.heard() === before
  /** Waits until the socket was silent for `ms` of this process's own running time; false when it spoke or went. */
  const quiet = async (ms: number): Promise<boolean> => {
    for (let left = ms; left > 0; ) {
      const slice = Math.min(SLICE_MS, left)
      const due = clock.now() + slice
      await clock.wait(slice)
      if (!silent()) return false
      if (clock.now() - due <= LATE_MS) left -= slice
    }
    return true
  }
  peer.ping()
  if (await quiet(PEER_WAKE_QUIET_MS + step * PEER_WAKE_STEP_MS)) {
    while (silent() && clock.now() - woke < PEER_WAKE_END_MS) {
      const asked = clock.now()
      try {
        await peer.reach()
      } catch (err) {
        if (peer.refused(err)) return end('refused')
        await clock.wait(PEER_WAKE_AGAIN_MS)
        continue
      }
      // The pong left before the ticket did, on another connection: it has as long again to come.
      if (await quiet(Math.max(SLICE_MS, clock.now() - asked))) {
        peer.drop()
        return back('redialled', socket)
      }
    }
  }
  if (!peer.current()) return end('none')
  if (peer.socket() === socket) return end(silent() ? 'none' : 'alive')
  return back('reset', socket)
}

/** `peer-wake link=alive:60,redialled:1820`: ends and ms, never a name. */
export const peerWakeLine = (ends: readonly PeerWoke[]): string => `peer-wake link=${ends.map((e) => `${e.as}:${Math.round(e.ms)}`).join(',')}`
