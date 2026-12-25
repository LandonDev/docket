import type { Server, ServerPair, ServersParams } from '@shared/contract-servers'
import { aliasFor } from '@shared/servers/rules'
import { asServersError, ServersError } from '@shared/servers/words'
import { insideOf } from '../engine/inside'
import { fingerprintOf } from '../keys/material'
import { inTurn } from '../keys/turns'
import type { PartCall, ServerConnection, ServiceCtx } from '../parts'
import { letIn, letInToAsk, letOut, limitsOf, limitTo, NearEnd, whyNot } from './farEnd'
import { serverOf } from './lend'

/**
 * Lasting links (docs/agents/servers.md "11. Links between servers"): each has a row he sees and one of ours, `Ends`,
 * which says what still stands on either server. A row that is gone while an end still stands is work owed: it is done
 * when that server is next connected.
 */

/** A link is tried this often, so that he hears it broke before he needs it. */
export const WATCH_EVERY_MS = 6 * 3_600_000
const TICK_MS = 60_000
/** What a server that goes gets, to have its links taken off. */
const LEAVING_MS = 12_000

interface Ends {
  id: string
  from_id: string
  to_id: string
  alias: string
  public_key: string | null
  from_left: number
  to_left: number
}

export class Links {
  /** when each was last tried, whether it failed then, and the identity of the second server it was tried with */
  private readonly tried = new Map<string, { at: number; missed: boolean; as: string | null }>()
  private readonly timer: NodeJS.Timeout
  private busy = false

  constructor(
    private readonly svc: ServiceCtx,
    tickMs = TICK_MS
  ) {
    svc.db.exec('CREATE TABLE IF NOT EXISTS pair_ends (id TEXT PRIMARY KEY, from_id TEXT NOT NULL, to_id TEXT NOT NULL, alias TEXT NOT NULL, public_key TEXT, from_left INTEGER NOT NULL, to_left INTEGER NOT NULL) STRICT')
    if (svc.state().pairs.some((p) => p.state === 'making'))
      svc.change({ pairs: svc.state().pairs.map((p) => (p.state === 'making' ? { ...p, state: 'failed', error: 'Servers was restarted before it was made. Remove it and link them again.' } : p)) })
    this.timer = setInterval(() => void this.tick(), tickMs)
    this.timer.unref()
  }
  stop(): void {
    clearInterval(this.timer)
  }

  async add(p: ServersParams<'servers.pairs.add'>, { by, signal }: PartCall): Promise<ServerPair> {
    const { svc } = this
    const [from, to] = [serverOf(svc, p.fromId), serverOf(svc, p.toId)]
    if (from.id === to.id) throw new ServersError('bad-request', { detail: 'a server needs no link to itself' })
    const taken = svc.state().pairs.filter((x) => x.fromId === from.id).map((x) => x.alias)
    const alias = p.alias ?? aliasFor(to.name, taken)
    if (taken.includes(alias)) throw new ServersError('exists', { what: alias, on: from.name })
    const row: ServerPair = {
      id: svc.id('pair'),
      fromId: from.id,
      toId: to.id,
      alias,
      host: p.host ?? to.host,
      port: p.port ?? to.port,
      onlyFrom: null,
      command: p.command ?? null,
      fingerprint: null,
      state: 'making',
      error: null,
      checkedAt: null,
      createdBy: by,
      createdAt: svc.now()
    }
    const [a, b] = await Promise.all([this.shelled(from, signal), svc.connect(to.id, signal)])
    const onB = (await this.shell(to, b)) === 'posix'
    if (!onB && (p.onlyFrom || /[^\x20-\x7e]/.test(p.command ?? ''))) throw new ServersError('failed', {}, `${to.name} runs Windows, where Docket cannot ${p.onlyFrom ? 'limit a link to one address' : 'keep a command with letters beyond ASCII'}.`)
    const known = this.known(to)
    // a link of that name he removed while this server was away: its files go before new ones come
    for (const e of this.all()) if (e.from_id === from.id && e.from_left && !svc.state().pairs.some((x) => x.id === e.id)) await this.cleanEnd(e, 'from').catch(() => {})
    svc.change({ pairs: [...svc.state().pairs, row] })
    this.keep({ id: row.id, from_id: from.id, to_id: to.id, alias, public_key: null, from_left: 1, to_left: 0 })
    const near = new NearEnd(a, from.name, alias, signal)
    let made = false
    try {
      const publicKey = await inTurn(svc, from.id, () => near.make(`docket-${aliasFor(from.name, [])}-to-${alias}`))
      made = true
      // written down before the line is: whatever happens next, it is known what to look for there
      svc.db.prepare('UPDATE pair_ends SET public_key = ?, to_left = 1 WHERE id = ?').run(publicKey, row.id)
      row.fingerprint = fingerprintOf(Buffer.from(publicKey.split(' ')[1], 'base64'))
      await inTurn(svc, from.id, () => near.configure({ alias, host: row.host, port: row.port, user: to.user }, known))
      if (p.onlyFrom) {
        await inTurn(svc, to.id, () => letInToAsk(b, to.name, publicKey))
        const seen = await near.from()
        if ('said' in seen) throw new ServersError('failed', {}, whyNot(seen.said, from.name, to.name, row))
        row.onlyFrom = seen.address
        await inTurn(svc, to.id, () => limitTo(b, to.name, publicKey, limitsOf(row)))
      } else await inTurn(svc, to.id, () => letIn(b, to.name, publicKey, limitsOf(row)))
      const said = await near.attempt()
      if (said) throw new ServersError('failed', {}, whyNot(said, from.name, to.name, row))
    } catch (err) {
      const why = asServersError(err)
      // a name that was taken is somebody else's there: nothing of ours stands on it
      if (!made) this.done(row.id, 'from')
      const left = made ? await this.clean(row.id) : []
      this.patch(row.id, null)
      signal.throwIfAborted()
      throw left.length ? new ServersError(why.code, {}, `${why.words} Docket could not clean up on ${left.join(' and ')}, and does so when it next reaches it.`) : why
    }
    const ready = this.patch(row.id, { ...row, state: 'ready', checkedAt: svc.now() })
    // one of the two was removed as it was made: what stands is owed, and the clock sees to it
    if (!ready) throw new ServersError('failed', { what: 'The link', detail: 'one of the servers was removed or moved meanwhile' })
    this.mark(ready, false)
    return ready
  }

  /** Signs in over it. His own press says at once what it finds; the clock's is told only when it fails twice. */
  async test(id: string, signal?: AbortSignal, watched = false): Promise<ServerPair> {
    const { svc } = this
    const pair = this.row(id)
    if (pair.state === 'making') return pair
    const [from, to] = [serverOf(svc, pair.fromId), serverOf(svc, pair.toId)]
    const a = await svc.connect(from.id, signal)
    const near = new NearEnd(a, from.name, pair.alias, signal)
    // Docket's own way to the second may be shut while the first one's is open
    const reached = await svc.connect(to.id, signal).then(() => true, () => false)
    if (reached) await inTurn(svc, from.id, () => near.know(this.known(to)))
    const said = await near.attempt()
    const missed = this.tried.get(id)?.missed ?? false
    this.mark(pair, said !== null)
    if (!said) {
      if (pair.state === 'failed' && watched) svc.note({ by: { who: 'service' }, act: 'link-works', serverId: from.id, what: to.name, outcome: 'ok' })
      return this.patch(id, { state: 'ready', error: null, checkedAt: svc.now() }) ?? pair
    }
    if (watched && !missed) return pair
    const error = whyNot(said, from.name, to.name, pair).slice(0, 500)
    if (watched && pair.state !== 'failed') svc.note({ by: { who: 'service' }, act: 'link-failed', serverId: from.id, what: to.name, outcome: 'failed', why: error })
    return this.patch(id, { state: 'failed', error }) ?? pair
  }

  async remove(id: string, anyway = false): Promise<null> {
    const pair = this.row(id)
    if (pair.state === 'making') throw new ServersError('failed', { what: 'Removing the link', detail: 'it is still being made' })
    const left = await this.clean(id)
    if (left.length && !anyway) {
      const error = `Docket could not take the key off ${left.join(' and ')}.`
      this.patch(id, { state: 'failed', error })
      throw new ServersError('failed', {}, error)
    }
    this.patch(id, null)
    return null
  }

  /** A server goes, or becomes another machine: its links go from both ends while it can still be reached. */
  async leaving(serverId: string): Promise<void> {
    const { svc } = this
    const mine = svc.state().pairs.filter((p) => p.fromId === serverId || p.toId === serverId)
    const late = new Promise<'late'>((r) => setTimeout(() => r('late'), LEAVING_MS).unref())
    await Promise.all(
      mine.map(async (p) => {
        await Promise.race([this.clean(p.id).catch(() => {}), late])
        const ends = this.ends(p.id)
        const here = p.fromId === serverId ? 'from' : 'to'
        if (!ends?.[`${here}_left`]) return
        // it is not coming back under this name: he is told what still stands there
        svc.note({ by: { who: 'service' }, act: 'link-left', serverId, what: here === 'from' ? `~/.ssh/docket-${p.alias} on ${serverOf(svc, serverId).name}` : `docket-…-to-${p.alias} in the list of keys on ${serverOf(svc, serverId).name}`, outcome: 'failed' })
        this.done(p.id, here)
      })
    )
    const gone = new Set(mine.map((p) => p.id))
    if (gone.size) svc.change({ pairs: svc.state().pairs.filter((p) => !gone.has(p.id)) })
  }

  /** Each minute: what is owed to a server that is connected, and links whose time has come. One at a time. */
  async tick(): Promise<void> {
    if (this.busy) return
    this.busy = true
    const { svc } = this
    try {
      const { pairs, servers, live } = svc.state()
      const ready = (id: string): boolean => live.some((l) => l.serverId === id && l.state === 'ready')
      for (const e of this.all()) {
        if (pairs.some((p) => p.id === e.id)) continue
        for (const [end, id] of [['from', e.from_id], ['to', e.to_id]] as const) {
          if (!e[`${end}_left`]) continue
          if (!servers.some((s) => s.id === id)) this.done(e.id, end)
          else if (ready(id)) await this.cleanEnd(e, end).catch(() => {})
        }
      }
      for (const p of pairs) {
        const as = svc.state().hostKeys.find((k) => k.serverId === p.toId)
        const was = this.tried.get(p.id)
        // an identity he accepted since: what the first knows of the second is old, and is mended by a test
        const turned = !!was && !!as && !as.changed && was.as !== null && was.as !== as.trusted.fingerprint
        const due = svc.now() - (was?.at ?? p.checkedAt ?? 0) > (was?.missed && p.state === 'ready' ? TICK_MS * 5 : WATCH_EVERY_MS)
        if (p.state === 'making' || !this.ends(p.id) || !(turned || due)) continue
        // a first server that is away says nothing of the link
        await this.test(p.id, AbortSignal.timeout(90_000), true).catch(() => this.mark(p, was?.missed ?? false))
      }
    } finally {
      this.busy = false
    }
  }

  // ── inside ──────────────────────────────────────────────────────────────

  private row(id: string): ServerPair {
    const pair = this.svc.state().pairs.find((p) => p.id === id)
    if (!pair) throw new ServersError('not-found', { what: 'such link' })
    return pair
  }
  private patch(id: string, patch: Partial<ServerPair> | null): ServerPair | null {
    const { pairs } = this.svc.state()
    const was = pairs.find((p) => p.id === id)
    const now = was && patch ? { ...was, ...patch } : null
    if (was) this.svc.change({ pairs: pairs.flatMap((p) => (p.id !== id ? [p] : now ? [now] : [])) })
    if (!patch) this.tried.delete(id)
    return now
  }
  private mark(p: Pick<ServerPair, 'id' | 'toId'>, missed: boolean): void {
    this.tried.set(p.id, { at: this.svc.now(), missed, as: this.svc.state().hostKeys.find((k) => k.serverId === p.toId)?.trusted.fingerprint ?? null })
  }

  private keep(e: Ends): void {
    this.svc.db.prepare('INSERT INTO pair_ends (id, from_id, to_id, alias, public_key, from_left, to_left) VALUES (?, ?, ?, ?, ?, ?, ?)').run(e.id, e.from_id, e.to_id, e.alias, e.public_key, e.from_left, e.to_left)
  }
  private ends(id: string): Ends | undefined {
    return this.svc.db.prepare('SELECT * FROM pair_ends WHERE id = ?').get(id) as unknown as Ends | undefined
  }
  private all(): Ends[] {
    return this.svc.db.prepare('SELECT * FROM pair_ends').all() as unknown as Ends[]
  }
  private done(id: string, end: 'from' | 'to'): void {
    this.svc.db.prepare(`UPDATE pair_ends SET ${end}_left = 0 WHERE id = ?`).run(id)
    this.svc.db.prepare('DELETE FROM pair_ends WHERE id = ? AND from_left = 0 AND to_left = 0').run(id)
  }

  /** Takes it off both servers, the way in first; answers the names of those that still have a part of it. */
  private async clean(id: string): Promise<string[]> {
    const e = this.ends(id)
    const left: string[] = []
    for (const end of ['to', 'from'] as const)
      if (e?.[`${end}_left`]) await this.cleanEnd(e, end).catch(() => left.push(this.svc.state().servers.find((s) => s.id === (end === 'to' ? e.to_id : e.from_id))?.name ?? 'a server that was removed'))
    return left
  }
  private async cleanEnd(e: Ends, end: 'from' | 'to'): Promise<void> {
    const id = end === 'from' ? e.from_id : e.to_id
    const signal = AbortSignal.timeout(20_000)
    await inTurn(this.svc, id, async (server) => {
      const conn = await this.svc.connect(id, signal)
      if (end === 'from') await new NearEnd(conn, server.name, e.alias, signal).drop()
      else if (e.public_key) await letOut(conn, server.name, e.public_key)
    })
    this.done(e.id, end)
  }

  private async shell(server: Server, conn: ServerConnection): Promise<string> {
    if (server.facts) return server.facts.os === 'Windows' ? 'windows' : 'posix'
    return (await insideOf(this.svc).connections.facts(conn as never)).facts.os === 'Windows' ? 'windows' : 'posix'
  }
  private async shelled(server: Server, signal: AbortSignal): Promise<ServerConnection> {
    const conn = await this.svc.connect(server.id, signal)
    if ((await this.shell(server, conn)) !== 'posix') throw new ServersError('failed', {}, `${server.name} runs Windows, and Docket makes links from other systems alone.`)
    return conn
  }
  /** Every host key the second is known by, as a line of known_hosts without its name: ssh there may ask for another kind than Docket does. */
  private known(server: Server): string[] {
    const keys = [...insideOf(this.svc).connections.hostKeys(server.id).values()]
    if (!keys.length) throw new ServersError('failed', {}, `Docket does not hold the identity of ${server.name}. Test it first.`)
    return keys.map((k) => `${k.subarray(4, 4 + k.readUInt32BE(0)).toString('latin1')} ${k.toString('base64')}`)
  }
}

