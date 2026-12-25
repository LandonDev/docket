import type { Server, ServerActor } from '@shared/contract-servers'
import { accessFor } from '@shared/servers/rules'
import { ServersError } from '@shared/servers/words'
import { insideOf } from '../engine/inside'
import { openStoredKey } from '../keys/signIn'
import type { ServiceCtx } from '../parts'
import { LentAgent, type LentServer } from './agent'
import { sayOn } from './script'

/** A key lent for as long as one session lives: `agent` goes to `exec({lend})`, `done` ends it. */
export interface Loan {
  agent: LentAgent
  done(): void
}

export const serverOf = (svc: ServiceCtx, id: string): Server => {
  const server = svc.state().servers.find((s) => s.id === id)
  if (!server) throw new ServersError('not-found', { what: 'such server' })
  return server
}
const no = (words: string): never => {
  throw new ServersError('failed', {}, words)
}
/** The refused uses of one loan that the record tells of, one a minute: a server that asks without end must not wash the rest out of it. */
const TOLD_EVERY_MS = 60_000

/** `ssh` names the connection it signs in on since this version, and without that a lent key could not be kept to one server. */
const NAMES_SINCE = [8, 9] as const
export const namesItself = (said: string): boolean => {
  const m = /OpenSSH[A-Za-z_]*_(\d+)\.(\d+)/.exec(said)
  return !!m && (Number(m[1]) > NAMES_SINCE[0] || (Number(m[1]) === NAMES_SINCE[0] && Number(m[2]) >= NAMES_SINCE[1]))
}

/**
 * Lends the keys of `to` to one session on `fromId`. Refused whole, in words, where a key could not be lent or could
 * not be kept to its server; the agent itself then holds every single use to that (agent.ts).
 */
export async function lendTo(svc: ServiceCtx, fromId: string, to: readonly string[], by: ServerActor, signal?: AbortSignal): Promise<Loan> {
  const from = serverOf(svc, fromId)
  const chosen = [...new Set(to)].map((id) => serverOf(svc, id))
  if (chosen.some((s) => s.id === fromId)) no(`${from.name} needs no key to itself.`)
  const keys = chosen.map((s) => (s.auth.by === 'key' ? openStoredKey(svc, s.auth.keyId) : no(`Docket signs in to ${s.name} with ${s.auth.by === 'password' ? 'a password' : 'your own SSH agent'}, and only a key it keeps can be lent. Give ${s.name} one first.`)))
  const { connections } = insideOf(svc)
  const [version] = await Promise.all([
    svc.connect(fromId, signal).then((conn) => sayOn(conn, from.name, 'ssh -V 2>&1', { signal })),
    // its host keys, all of them: a program there may ask for another kind than Docket did
    ...chosen.map((s) => svc.connect(s.id, signal))
  ])
  if (!namesItself(version)) {
    const has = /OpenSSH\S*?_(\d+\.\d+)/.exec(version)?.[1]
    no(`${from.name} ${has ? `has ssh ${has}` : 'has no OpenSSH'}. Before 8.9 ssh does not say which server a key is used for, so a lent key could not be kept to ${chosen.map((s) => s.name).join(' and ')}. Link them for good instead.`)
  }
  for (const s of chosen) apart(svc, s, chosen)

  let refusedAt = 0
  let quiet = 0
  const servers = chosen.map((s, i): LentServer => ({ serverId: s.id, user: s.user, key: keys[i], hostKeys: () => new Set(connections.hostKeys(s.id).keys()) }))
  const nameOf = (id: string | null): string => svc.state().servers.find((s) => s.id === id)?.name ?? 'another server'
  const agent = new LentAgent({
    to: servers,
    shut: (id) => {
      const then = chosen.find((s) => s.id === id)!
      const now = svc.state().servers.find((s) => s.id === id)
      if (!now || (['host', 'port', 'user', 'via'] as const).some((k) => now[k] !== then[k])) return 'it was removed or pointed elsewhere since'
      return accessFor(by, now, svc.state().groups) === 'off' ? 'agents may not use it now' : null
    },
    used: (id) => svc.note({ by, act: 'lend', serverId: fromId, what: nameOf(id), outcome: 'ok' }),
    refused: (id, why) => {
      if (svc.now() - refusedAt < TOLD_EVERY_MS) return void quiet++
      const before = quiet ? `; ${quiet} more since the last line` : ''
      refusedAt = svc.now()
      quiet = 0
      svc.note({ by, act: 'lend-refused', serverId: fromId, what: id ? `to ${nameOf(id)}` : '', outcome: 'failed', why: `${why}${before}` })
    }
  })
  return { agent, done: () => agent.end() }
}

export const LEND_BOTH = ' Lend both, or give each its own host key.'
/**
 * Two machines made from one image may share a host key, and then nothing in SSH tells them apart: a sign-in made for
 * one would pass at the other. Said before anything is lent. Two rows of one address are one machine.
 */
function apart(svc: ServiceCtx, server: Server, chosen: readonly Server[]): void {
  const { servers } = svc.state()
  const mine = insideOf(svc).connections.hostKeys(server.id)
  const twin = svc.state().hostKeys.flatMap((k) => (k.serverId !== server.id && mine.has(k.trusted.fingerprint) ? servers.filter((s) => s.id === k.serverId) : [])).find((s) => !(s.host === server.host && s.port === server.port && s.via === server.via) && !chosen.includes(s))
  if (twin) no(`${server.name} and ${twin.name} show the same identity, so a key lent for one could open the other.${LEND_BOTH}`)
}
