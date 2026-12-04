import { WebSocket } from 'ws'

/** A window's socket to a host: one request at a time or many, each answered by its id. */
export interface PairedWindow {
  ws: WebSocket
  request: (method: string, params?: unknown) => Promise<{ ok: boolean; result?: unknown; error?: string }>
  close: () => void
}

/**
 * A window paired to a host the way his Mac's window is (docs/agents/remote-access.md "Pairing"): a pairing made by an
 * admin key, redeemed as a desktop's key (`client: 'desktop'`), a ticket, then `/ws` on the host's fixed-port
 * listener, so every request meets the listener's capability door and path fence. Never a unix socket, `tc-local` or
 * the loopback socket, which skip both. `origin` is the listener's (`http://127.0.0.1:<remote port>`).
 */
export async function pairedWindow(origin: string, adminKey: string, o: { name: string; caps: string[] }): Promise<PairedWindow> {
  const post = async (path: string, body: unknown, key?: string): Promise<any> => {
    const res = await fetch(origin + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body) })
    const json = await res.json()
    if (!res.ok) throw new Error(`${path} answered ${res.status}: ${JSON.stringify(json)}`)
    return json
  }
  const pairing = await post('/api/pairings', { name: o.name, audience: 'client', caps: o.caps }, adminKey)
  const { key } = await post('/api/pair', { code: pairing.code, kind: 'key', client: 'desktop' })
  const { ticket } = await post('/api/ticket', {}, key)
  const ws = new WebSocket(`${origin.replace(/^http/, 'ws')}/ws?ticket=${encodeURIComponent(ticket)}`)
  const pending = new Map<string, (frame: any) => void>()
  let next = 1
  ws.on('message', (d) => {
    const frame = JSON.parse(String(d)) as { id?: string }
    if (frame.id) pending.get(frame.id)?.(frame)
  })
  await new Promise<void>((resolve, reject) => (ws.once('open', () => resolve()), ws.once('error', reject)))
  return {
    ws,
    request: (method, params = {}) =>
      new Promise((resolve) => {
        const id = String(next++)
        pending.set(id, (frame) => (pending.delete(id), resolve(frame)))
        ws.send(JSON.stringify({ id, method, params }))
      }),
    close: () => ws.close()
  }
}
