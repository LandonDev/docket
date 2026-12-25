import type { Server } from '@shared/contract-servers'
import { ServersError } from '@shared/servers/words'
import type { ServiceCtx } from '../parts'

/** Two entries of his list may be one login of one machine. */
export const loginOf = (s: Server): string => JSON.stringify([s.host, s.port, s.user, s.via, s.reachFrom])

const lines = new WeakMap<object, Map<string, Promise<unknown>>>()
/** One change of a login's own files at a time, whichever part makes it. The server is read again when its turn comes: it may have moved. */
export function inTurn<T>(svc: ServiceCtx, serverId: string, fn: (server: Server) => Promise<T>): Promise<T> {
  const server = (): Server => {
    const s = svc.state().servers.find((x) => x.id === serverId)
    if (!s) throw new ServersError('not-found', { what: 'such server' })
    return s
  }
  const waiting = lines.get(svc.db) ?? new Map<string, Promise<unknown>>()
  lines.set(svc.db, waiting)
  const login = loginOf(server())
  const run = (): Promise<T> => Promise.resolve().then(() => fn(server()))
  const mine = (waiting.get(login) ?? Promise.resolve()).then(run, run)
  waiting.set(login, mine)
  void mine.catch(() => {}).finally(() => waiting.get(login) === mine && waiting.delete(login))
  return mine
}
