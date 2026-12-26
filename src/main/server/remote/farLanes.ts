import { WebSocket } from 'ws'
import type { ServerFrame, ServerResponse } from '@shared/contract'
import { RELAY_HOST_QUERY } from '@shared/contract-relay'

/**
 * This main process's own lanes to computers it has no link to (docs/agents/several-computers.md "A window sees every
 * computer"). His computers link to the box alone, so a page or a media file of a thread on another of them has no
 * peer link to come over: it comes over a lane through the box, the one a window opens (`/ws?ticket=…&host=<id>`),
 * made with this computer's own key and held to the same gates there and at the far end. For reads only: a lane that
 * drops under a call is dialled once more and asked again.
 *
 * A lane opens on the first read, takes every read after it, and closes once it has had none for `LANE_IDLE_MS`.
 */

/** The box that carries lanes to a computer, as this process is linked to it now. */
export interface LaneCarrier {
  /** The route the open link was made on. */
  url: string
  ticket: () => Promise<{ ticket: string }>
}

export const LANE_IDLE_MS = 60_000
const LANE_OPEN_MS = 10_000

class LaneDropped extends Error {}

type Pending = { resolve: (value: unknown) => void; reject: (err: Error) => void; timer: NodeJS.Timeout }

class Lane {
  private readonly pending = new Map<string, Pending>()
  private seq = 0
  private idle: NodeJS.Timeout | null = null

  private constructor(
    private readonly ws: WebSocket,
    private readonly idleMs: number
  ) {}

  static open(url: string, host: string, idleMs: number, onClose: () => void): Promise<Lane> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url)
      const lane = new Lane(ws, idleMs)
      const fail = (err: Error): void => {
        clearTimeout(timer)
        reject(err)
        ws.terminate()
      }
      const timer = setTimeout(() => fail(new Error('the box did not open the way there in time')), LANE_OPEN_MS)
      ws.on('message', (data) => {
        let frame: ServerFrame
        try {
          frame = JSON.parse(String(data)) as ServerFrame
        } catch {
          return
        }
        if (!('push' in frame)) return lane.answered(frame)
        if (frame.push !== 'hello') return
        if (frame.environmentId !== host) return fail(new Error(`another computer answered: ${frame.environmentId}`))
        clearTimeout(timer)
        lane.rest()
        resolve(lane)
      })
      ws.on('error', fail)
      ws.on('close', (_code, reason) => {
        onClose()
        const why = reason.toString() || 'the lane closed'
        lane.drop(why)
        fail(new Error(why))
      })
    })
  }

  request<T>(method: string, params: unknown, timeoutMs: number): Promise<T> {
    if (this.ws.readyState !== WebSocket.OPEN) return Promise.reject(new LaneDropped('the lane closed'))
    if (this.idle) clearTimeout(this.idle)
    this.idle = null
    const id = `f${++this.seq}`
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        this.rest()
        reject(new Error('no answer in time'))
      }, timeoutMs)
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  close(): void {
    this.ws.close()
  }

  private answered(frame: ServerResponse): void {
    const p = this.pending.get(frame.id)
    if (!p) return
    this.pending.delete(frame.id)
    clearTimeout(p.timer)
    this.rest()
    if (frame.ok) p.resolve(frame.result)
    else p.reject(new Error(frame.error))
  }

  private rest(): void {
    if (this.pending.size > 0) return
    if (this.idle) clearTimeout(this.idle)
    this.idle = setTimeout(() => this.close(), this.idleMs)
    this.idle.unref()
  }

  private drop(why: string): void {
    if (this.idle) clearTimeout(this.idle)
    for (const p of this.pending.values()) {
      clearTimeout(p.timer)
      p.reject(new LaneDropped(why))
    }
    this.pending.clear()
  }
}

export class FarLanes {
  private readonly lanes = new Map<string, Promise<Lane>>()

  /** `carrier`: the box that lists the computer and says it is up; it throws what stands in the way otherwise. */
  constructor(
    private readonly carrier: (host: string) => Promise<LaneCarrier>,
    private readonly idleMs = LANE_IDLE_MS
  ) {}

  async read<T>(host: string, method: string, params: unknown, timeoutMs = 30_000): Promise<T> {
    try {
      return await (await this.lane(host)).request<T>(method, params, timeoutMs)
    } catch (err) {
      if (!(err instanceof LaneDropped)) throw err
      return (await this.lane(host)).request<T>(method, params, timeoutMs)
    }
  }

  close(): void {
    for (const lane of this.lanes.values()) void lane.then((l) => l.close(), () => undefined)
    this.lanes.clear()
  }

  private lane(host: string): Promise<Lane> {
    const held = this.lanes.get(host)
    if (held) return held
    const forget = (): void => {
      if (this.lanes.get(host) === lane) this.lanes.delete(host)
    }
    const dial = async (): Promise<Lane> => {
      const box = await this.carrier(host)
      const { ticket } = await box.ticket()
      return Lane.open(`${box.url}?ticket=${encodeURIComponent(ticket)}&${RELAY_HOST_QUERY}=${encodeURIComponent(host)}`, host, this.idleMs, forget)
    }
    const lane: Promise<Lane> = dial()
    this.lanes.set(host, lane)
    lane.catch(forget)
    return lane
  }
}
