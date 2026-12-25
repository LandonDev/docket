import type { ImportList, ImportTaken, Server, ServerPatch } from '@shared/contract-servers'
import type { FarKeys } from '@shared/servers/peer'
import { asServersError } from '@shared/servers/words'

/**
 * Hosts of an ssh config as servers of the list (docs/agents/servers.md "13. OpenSSH fallback and import"): only the
 * ones he picked and those they are reached through, and none twice, however often he imports.
 */
type Host = ImportList['hosts'][number]

export const withHave = (list: ImportList, env: string | null, servers: readonly Server[]): ImportList => ({ ...list, hosts: list.hosts.map((h) => ({ ...h, have: hadBy(h, env, servers)?.id ?? null })) })
/** Here already: by its name in that config, or as the same login of the same machine. */
const hadBy = (h: Host, env: string | null, servers: readonly Server[]): Server | undefined => {
  const there = servers.filter((s) => s.reachFrom === env)
  return there.find((s) => s.auth.by === 'openssh' && s.auth.configHost === h.configHost) ?? there.find((s) => s.host === h.host && s.port === h.port && (!h.user || s.user === h.user))
}

export interface ImportWays {
  env: string | null
  /** copies the key files into the service there; null: they stay where they are */
  keys: ((files: string[]) => Promise<FarKeys>) | null
  save(patch: ServerPatch): Promise<Server>
  sent(): Promise<void>
  trust(serverId: string, known: { type: string; fingerprint: string }): Promise<void>
  servers(): readonly Server[]
}

export async function importHosts(list: ImportList, picked: readonly string[], w: ImportWays): Promise<ImportTaken> {
  const by = new Map(list.hosts.map((h) => [h.configHost, h]))
  // what it goes through comes first
  const order: Host[] = []
  const add = (name: string): void => {
    const h = by.get(name)
    if (!h || order.includes(h)) return
    if (h.via) add(h.via)
    order.push(h)
  }
  for (const name of picked) add(name)

  const left: NonNullable<ImportTaken['left']> = picked.filter((name) => !by.has(name)).map((configHost) => ({ configHost, words: 'The ssh config names it no more' }))
  const plain = (h: Host): boolean => !h.needsOpenssh && h.keyFiles.length > 0
  const files = [...new Set(order.filter((h) => !h.have && plain(h)).flatMap((h) => h.keyFiles))]
  const copied = new Map(w.keys && files.length ? (await w.keys(files)).map((k) => [k.file, k]) : [])

  const made: Server[] = []
  const at = new Map<string, string>()
  const trust: [Server, NonNullable<Host['known']>[number]][] = []
  for (const h of order) {
    const had = h.have ?? hadBy(h, w.env, w.servers())?.id
    if (had) {
      at.set(h.configHost, had)
      continue
    }
    const say = (words: string): void => void left.push({ configHost: h.configHost, words })
    if (!h.user) {
      say('It names no login Docket can take')
      continue
    }
    const via = h.via ? at.get(h.via) : null
    if (via === undefined) {
      say(`${h.via}, which it goes through, was not added`)
      continue
    }
    const keys = plain(h) ? h.keyFiles.map((f) => copied.get(f)).filter((k) => k !== undefined) : []
    const key = keys.find((k) => k.keyId)
    const auth: ServerPatch['auth'] = key ? { by: 'key', keyId: key.keyId! } : list.own ? { by: 'openssh', configHost: h.configHost } : { by: 'password' }
    try {
      const server = await w.save({ name: h.configHost.slice(0, 80), host: h.host, port: h.port, user: h.user, auth, reachFrom: w.env, via })
      made.push(server)
      at.set(h.configHost, server.id)
      if (h.known?.[0]) trust.push([server, h.known[0]])
    } catch (err) {
      say(asServersError(err).words)
      continue
    }
    if (key && keys.length > 1) say(`Several keys fit. It uses ${nameOf(key.file)}`)
    else if (!key && keys[0]?.words) say(`${nameOf(keys[0].file)} was not copied. ${keys[0].words}`)
    else if (!key && !list.own) say(h.needsOpenssh ? 'Its login works from your own computer only' : 'It needs a key or a password')
  }
  if (made.length) await w.sent()
  for (const [server, known] of trust) await w.trust(server.id, known).catch(() => undefined)
  const now = w.servers()
  return { servers: made.map((s) => now.find((x) => x.id === s.id) ?? s), left }
}
const nameOf = (file: string): string => file.split(/[/\\]/).at(-1)!
