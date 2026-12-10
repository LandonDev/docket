import { DatabaseSync } from 'node:sqlite'
import { WebSocket } from 'ws'
import type { ReplaceState } from '../shared/hardware'
import type { ReplaceLink } from './copyChoice'
import { settingsOf } from './bootMirror'
import { environmentKey, listEnvironments, originOf } from './server/remote/environments'

/**
 * The copy's one road to its hosts before anything of the app runs (src/main/copyChoice.ts): the hosts this data
 * holds a plain key for, read from the database without opening it for writing, each asked over a short socket of
 * its own and closed again. A given or managed computer's key is sealed in its vault, which a copy cannot open, so it
 * has no road and is offered no replace.
 */

export interface HostRoad {
  name: string
  key: string
  urls: string[]
}

/** The hosts this data holds a plain key for; none when the database cannot be read. */
export function hostRoads(dbPath: string): HostRoad[] {
  let db: DatabaseSync | null = null
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const store = settingsOf(db)
    return listEnvironments(store)
      .map((env) => ({ name: env.name, key: environmentKey(store, env.id) ?? '', urls: env.routes.map((r) => r.url) }))
      .filter((road) => road.key && road.urls.length > 0)
  } catch {
    return []
  } finally {
    db?.close()
  }
}

/** One request on a socket of its own: a ticket from the key, the hello, the answer, closed. */
export async function askHost(url: string, key: string, method: string, params: unknown, capMs = 8_000): Promise<unknown> {
  const response = await fetch(`${originOf({ url })}/api/ticket`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, accept: 'application/json' },
    signal: AbortSignal.timeout(capMs)
  })
  if (!response.ok) throw new Error(`the host answered HTTP ${response.status}`)
  const { ticket } = (await response.json()) as { ticket?: string }
  if (!ticket) throw new Error('the host sent no ticket')
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${url}?ticket=${encodeURIComponent(ticket)}`)
    const timer = setTimeout(() => done(new Error('no answer in time')), capMs)
    const done = (err: Error | null, result?: unknown): void => {
      clearTimeout(timer)
      ws.removeAllListeners()
      ws.on('error', () => {})
      ws.close()
      if (err) reject(err)
      else resolve(result)
    }
    ws.on('error', (err) => done(err))
    ws.on('close', () => done(new Error('the host closed the link')))
    ws.on('message', (data) => {
      let frame: { push?: string; id?: string; ok?: boolean; result?: unknown; error?: string }
      try {
        frame = JSON.parse(String(data))
      } catch {
        return
      }
      if (frame.push === 'hello') ws.send(JSON.stringify({ id: 'replace', method, params }))
      else if (frame.id === 'replace') done(frame.ok ? null : new Error(frame.error ?? 'refused'), frame.result)
    })
  })
}

/** Ask each road in turn; the first answer wins. Throws the last failure when none answered. */
async function first(roads: HostRoad[], method: string, params: unknown, ask = askHost): Promise<unknown> {
  let last: unknown = new Error('no host to ask')
  for (const road of roads)
    for (const url of road.urls) {
      try {
        return await ask(url, road.key, method, params)
      } catch (err) {
        last = err
      }
    }
  throw last
}

/** The copy's replace link, or null where it has no road. */
export function replaceLink(
  roads: HostRoad[],
  me: { environmentId: string; hardware: string; model: string | null; name: string | null },
  ask = askHost
): ReplaceLink | null {
  if (roads.length === 0) return null
  return {
    state: async () => {
      const answer = (await first(roads, 'identity.replace.state', { environmentId: me.environmentId, hardware: me.hardware }, ask)) as { state?: ReplaceState }
      return answer?.state ?? 'none'
    },
    request: async () => {
      await first(roads, 'identity.replace.request', { environmentId: me.environmentId, hardware: me.hardware, model: me.model ?? undefined, name: me.name ?? undefined }, ask)
    }
  }
}
