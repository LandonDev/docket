/**
 * How many bytes are on their way at once (docs/agents/servers.md "Large files"). ssh2 lets a server send 2 MB before it
 * must wait for a word from here, and gives that word only once 1 MB came, so a link 40 ms long carried 25 MB/s however
 * wide it was. Here twice what the link holds is asked for: it starts at 2 MB and grows while the bytes come as fast as
 * they are asked for. No more, since what waits in the link delays all else on it.
 */
const FIRST = 2 * 1024 * 1024
export const PACE_MOST = 32 * 1024 * 1024
const LOOK_MS = 50

export class Pace {
  bytes = FIRST
  private since = performance.now()
  private took = 0

  /** `rttMs`: the link's round trip with nothing on it */
  constructor(
    private readonly rttMs: number,
    private readonly most = PACE_MOST
  ) {}

  came(n: number): void {
    this.took += n
    const now = performance.now()
    const ms = now - this.since
    if (ms < Math.max(LOOK_MS, this.rttMs)) return
    const holds = (this.took / ms) * this.rttMs
    this.bytes = Math.round(Math.min(this.most, Math.max(FIRST, this.bytes / 2, holds * 2)))
    this.since = now
    this.took = 0
  }
}

const wide = new WeakSet<object>()
interface InnerChannel {
  incoming?: { window: number }
  outgoing?: { id: number; state: string }
  readableLength?: number
  _client?: { _protocol: { channelWindowAdjust(id: number, bytes: number): void } }
}

/**
 * Lets a server send up to `room()` on this channel before it must wait. ssh2 has no setting for it: its own count of
 * the window is watched, and the server told of more as soon as a quarter of it is used (the package is pinned;
 * pace.test.ts holds this to it). What came and nobody read counts, so a slow reader is never buried. A session that
 * copies share is widened by the first of them.
 */
export function widen(channel: unknown, room: () => number): void {
  if (wide.has(channel as object)) return
  wide.add(channel as object)
  const ch = channel as InnerChannel
  const protocol = ch._client?._protocol
  // the OpenSSH fallback has windows of its own
  if (!ch.incoming || !ch.outgoing || !protocol) return
  const { outgoing } = ch
  let window = ch.incoming.window
  const set = (left: number): void => {
    window = left
    const want = room()
    if (want - left < want / 4 || (ch.readableLength ?? 0) > want / 2 || outgoing.state === 'closing' || outgoing.state === 'closed') return
    window = want
    protocol.channelWindowAdjust(outgoing.id, want - left)
  }
  Object.defineProperty(ch.incoming, 'window', { configurable: true, enumerable: true, get: () => window, set })
  set(window)
}
