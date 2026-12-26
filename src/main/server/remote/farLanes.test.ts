import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocketServer, type WebSocket } from 'ws'
import type { AddressInfo } from 'node:net'
import { FarLanes, type LaneCarrier } from './farLanes'

/** A box that carries lanes: each socket is greeted as the computer its URL names, and `answer` speaks for that computer. */
class Box {
  readonly server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  readonly dialled: URL[] = []
  readonly sockets: WebSocket[] = []
  greetAs: string | null = null
  answer: (req: { id: string; method: string; params: unknown }, ws: WebSocket) => void = (req, ws) =>
    ws.send(JSON.stringify({ id: req.id, ok: true, result: { html: `<p>${req.method}</p>` } }))

  constructor() {
    this.server.on('connection', (ws, req) => {
      const url = new URL(req.url!, 'ws://box')
      this.dialled.push(url)
      this.sockets.push(ws)
      ws.on('message', (data) => this.answer(JSON.parse(String(data)), ws))
      ws.send(JSON.stringify({ push: 'hello', environmentId: this.greetAs ?? url.searchParams.get('host'), contract: 1 }))
    })
  }

  carrier(): LaneCarrier {
    return { url: `ws://127.0.0.1:${(this.server.address() as AddressInfo).port}/ws`, ticket: async () => ({ ticket: 't/1' }) }
  }
}

const open: { box: Box; lanes: FarLanes }[] = []
const made = async (idleMs?: number, carrier?: (box: Box) => LaneCarrier): Promise<{ box: Box; lanes: FarLanes }> => {
  const box = new Box()
  await new Promise((r) => box.server.once('listening', r))
  const lanes = new FarLanes(async () => (carrier ? carrier(box) : box.carrier()), idleMs)
  open.push({ box, lanes })
  return { box, lanes }
}
afterEach(() => {
  for (const { box, lanes } of open.splice(0)) {
    lanes.close()
    for (const ws of box.sockets) ws.terminate()
    box.server.close()
  }
})

describe('FarLanes', () => {
  it('reads over one lane to the computer, named on the box\'s address with its ticket', async () => {
    const { box, lanes } = await made()
    const reads = await Promise.all([1, 2, 3].map(() => lanes.read('env_pc', 'page.read', { sessionId: 's', pageId: 'p' })))
    expect(reads).toEqual([{ html: '<p>page.read</p>' }, { html: '<p>page.read</p>' }, { html: '<p>page.read</p>' }])
    expect(box.dialled).toHaveLength(1)
    expect(box.dialled[0]!.searchParams.get('host')).toBe('env_pc')
    expect(box.dialled[0]!.searchParams.get('ticket')).toBe('t/1')
  })

  it('keeps a lane for each computer', async () => {
    const { box, lanes } = await made()
    await lanes.read('env_pc', 'page.read', {})
    await lanes.read('env_mini', 'page.read', {})
    expect(box.dialled.map((u) => u.searchParams.get('host'))).toEqual(['env_pc', 'env_mini'])
  })

  it('says what the far computer refused, and asks once', async () => {
    const { box, lanes } = await made()
    const asked = vi.fn((req: { id: string }, ws: WebSocket) => ws.send(JSON.stringify({ id: req.id, ok: false, error: 'forbidden: page.read' })))
    box.answer = asked
    await expect(lanes.read('env_pc', 'page.read', {})).rejects.toThrow('forbidden: page.read')
    expect(asked).toHaveBeenCalledTimes(1)
  })

  it('dials again when a lane drops under a read, once', async () => {
    const { box, lanes } = await made()
    const answer = box.answer
    box.answer = (_req, ws) => {
      box.answer = answer
      ws.close(4010, 'host unreachable')
    }
    expect(await lanes.read('env_pc', 'page.read', {})).toEqual({ html: '<p>page.read</p>' })
    expect(box.dialled).toHaveLength(2)
    box.answer = (_req, ws) => ws.close(4010, 'host unreachable')
    await expect(lanes.read('env_pc', 'page.read', {})).rejects.toThrow('host unreachable')
    expect(box.dialled).toHaveLength(3)
  })

  it('closes a lane with no read for a while, and opens another for the next', async () => {
    const { box, lanes } = await made(30)
    await lanes.read('env_pc', 'page.read', {})
    await vi.waitFor(() => expect(box.sockets[0]!.readyState).toBe(3))
    expect(await lanes.read('env_pc', 'page.read', {})).toEqual({ html: '<p>page.read</p>' })
    expect(box.dialled).toHaveLength(2)
  })

  it('takes no answer from a computer it did not ask, and tries afresh after a failure', async () => {
    const { box, lanes } = await made()
    box.greetAs = 'env_other'
    await expect(lanes.read('env_pc', 'page.read', {})).rejects.toThrow('another computer answered: env_other')
    box.greetAs = null
    expect(await lanes.read('env_pc', 'page.read', {})).toEqual({ html: '<p>page.read</p>' })
  })

  it('says why no box carries it', async () => {
    const { lanes } = await made(undefined, () => {
      throw new Error('Gaming PC is offline')
    })
    await expect(lanes.read('env_pc', 'page.read', {})).rejects.toThrow('Gaming PC is offline')
  })
})
