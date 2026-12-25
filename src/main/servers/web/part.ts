import type { Duplex } from 'node:stream'
import type { ServerWeb } from '@shared/contract-servers'
import { accessFor, accessOf } from '@shared/servers/rules'
import type { ServerStream } from '@shared/servers/service'
import { StreamPair } from '@shared/servers/streamPair'
import { webClosed, webOpened, webPut } from '@shared/servers/web'
import { asServersError, ServersError } from '@shared/servers/words'
import { insideOf } from '../engine/inside'
import type { ServiceCtx, ServicePart } from '../parts'
import { drop, duplexOver, splice } from './duplex'
import { readPorts } from './ports'
import { probe } from './probe'

/**
 * Web apps through a server (docs/agents/servers.md "12. Web apps through a server"): the list, what answers at a port,
 * and the server's end of each connection. This service listens nowhere: the computers a row names do, and ask for a
 * `tcp` stream as a connection comes.
 */

/** With no connection for this long an open one closes: a port that listens for nobody is one more way in. */
export const WEB_IDLE_MS = 30 * 60_000
/** A page asked for while the line is down waits this long for it. */
const BACK_MS = 20_000

export class Webs {
  /** connections open now, by web app */
  private readonly live = new Map<string, Set<AbortController>>()
  private readonly used = new Map<string, number>()
  private readonly timer: NodeJS.Timeout

  constructor(
    private readonly svc: ServiceCtx,
    private readonly idleMs = WEB_IDLE_MS
  ) {
    // found again after a restart: each has its time from now
    for (const w of svc.state().web) if (w.open) this.used.set(w.id, svc.now())
    this.timer = setInterval(() => this.closeIdle(), Math.min(60_000, idleMs / 2))
    this.timer.unref()
  }

  touch(id: string): void {
    this.used.set(id, this.svc.now())
  }
  /** Open connections of one, for a test and the idle rule. */
  count(id: string): number {
    return this.live.get(id)?.size ?? 0
  }

  open(webId: string): () => ServerStream {
    const row = this.row(webId)
    if (!row?.open) throw new ServersError('not-found', { what: 'such web app' })
    return () => {
      const { near, far } = new StreamPair('tcp')
      const stop = new AbortController()
      const mine = this.live.get(webId) ?? new Set()
      this.live.set(webId, mine.add(stop))
      this.touch(webId)
      near.onClose(() => {
        mine.delete(stop)
        this.touch(webId)
        stop.abort(new ServersError('ended'))
      })
      void this.carry(row, near, stop.signal)
      return far
    }
  }

  private async carry(row: ServerWeb, near: ServerStream, signal: AbortSignal): Promise<void> {
    let far: Duplex
    try {
      const wait = AbortSignal.any([signal, AbortSignal.timeout(BACK_MS)])
      const conn = await (this.svc.reconnect ?? this.svc.connect)(row.serverId, wait)
      far = await conn.dial(row.host, row.port, signal)
    } catch (err) {
      if (signal.aborted) return near.close()
      // the wait's own end says nothing of why
      const why = (err as Error)?.name === 'TimeoutError' ? new ServersError('timed-out', { on: this.nameOf(row.serverId) }) : asServersError(err)
      this.failed(row.id, why.words)
      near.send({ type: 'end', end: { code: null, error: why.code, words: why.words } })
      near.close()
      return
    }
    this.failed(row.id, null)
    const page = duplexOver(near)
    splice(page, far)
    const end = (): void => [page, far].forEach(drop)
    if (signal.aborted) end()
    else signal.addEventListener('abort', end, { once: true })
  }

  /** After any change of the list: what was closed, or is shut to the thread that opened it, carries nothing more. */
  review(): void {
    const { web, servers, groups } = this.svc.state()
    const shut = (w: ServerWeb): boolean => {
      const server = servers.find((s) => s.id === w.serverId)
      return !server || (w.openedBy.who === 'agent' && accessFor(w.openedBy, server, groups) === 'off')
    }
    // his own stays open to him, and leaves the thread it was beside
    const off = (w: ServerWeb): boolean => w.openedBy.who !== 'agent' && !!w.sessionId && servers.some((s) => s.id === w.serverId && accessOf(s, groups) === 'off')
    const next = webClosed(web.some(off) ? web.map((w) => (off(w) ? { ...w, sessionId: null } : w)) : web, shut)
    if (next !== web) return this.svc.change({ web: next })
    for (const [id, streams] of this.live) {
      if (this.row(id)?.open) continue
      this.live.delete(id)
      for (const s of streams) s.abort(new ServersError('ended'))
    }
    for (const id of this.used.keys()) if (!this.row(id)?.open) this.used.delete(id)
  }

  closeIdle(): void {
    const before = this.svc.now() - this.idleMs
    const web = this.svc.state().web
    const next = webClosed(web, (w) => !this.count(w.id) && (this.used.get(w.id) ?? w.openedAt) <= before)
    if (next !== web) this.svc.change({ web: next })
  }

  stop(): void {
    clearInterval(this.timer)
    for (const streams of this.live.values()) for (const s of streams) s.abort(new ServersError('ended'))
    this.live.clear()
  }

  row(id: string): ServerWeb | undefined {
    return this.svc.state().web.find((w) => w.id === id)
  }
  private failed(id: string, error: string | null): void {
    const row = this.row(id)
    if (row?.open && row.error !== error) this.svc.change({ web: webPut(this.svc.state().web, { ...row, error: error?.slice(0, 500) ?? null }) })
  }
  private nameOf(serverId: string): string {
    return this.svc.state().servers.find((s) => s.id === serverId)?.name ?? 'the server'
  }
}

const all = new WeakMap<ServiceCtx, Webs>()
export const websOf = (svc: ServiceCtx): Webs | undefined => all.get(svc)
const rowOf = (svc: ServiceCtx, id: string): ServerWeb => {
  const row = svc.state().web.find((w) => w.id === id)
  if (!row) throw new ServersError('not-found', { what: 'such web app' })
  return row
}

export const webPart: ServicePart = {
  id: 'web',
  methods: ['servers.web.open', 'servers.web.save', 'servers.web.close', 'servers.web.remove', 'servers.web.ports'],
  start: (svc) => {
    const webs = new Webs(svc)
    all.set(svc, webs)
    return () => webs.stop()
  },
  changed: (svc, patch) => {
    if (patch.web || patch.servers || patch.groups) all.get(svc)?.review()
  },
  stream: (ask, svc) => (ask.kind === 'tcp' ? (all.get(svc)?.open(ask.webId) ?? null) : null),
  handlers: {
    'servers.web.open': async (p, { by, signal }, svc) => {
      const server = svc.state().servers.find((s) => s.id === p.serverId)
      if (!server) throw new ServersError('not-found', { what: 'such server' })
      const host = p.host ?? '127.0.0.1'
      let scheme: ServerWeb['scheme']
      try {
        scheme = await probe(await svc.connect(p.serverId, signal), host, p.port, signal)
      } catch (err) {
        const e = asServersError(err)
        // the server is there and said no: what he wants to know is that nothing listens
        if (e.code === 'unreachable' && e.facts.on === `${host}:${p.port}`) throw new ServersError('unreachable', {}, `Nothing answers on port ${p.port} of ${p.host && p.host !== '127.0.0.1' ? `${p.host}, from ${server.name}` : server.name}.`)
        throw e
      }
      const row = webOpened(svc.state().web, p, by, { id: () => svc.id('web'), now: svc.now(), scheme })
      all.get(svc)?.touch(row.id)
      svc.change({ web: webPut(svc.state().web, row) })
      return row
    },
    'servers.web.save': ({ id, name }, _call, svc) => {
      const next = { ...rowOf(svc, id), name, kept: true }
      svc.change({ web: webPut(svc.state().web, next) })
      return next
    },
    'servers.web.close': ({ id }, _call, svc) => {
      rowOf(svc, id)
      svc.change({ web: webClosed(svc.state().web, (w) => w.id === id) })
      return null
    },
    'servers.web.remove': ({ id }, _call, svc) => {
      rowOf(svc, id)
      svc.change({ web: svc.state().web.filter((w) => w.id !== id) })
      return null
    },
    'servers.web.ports': async ({ serverId }, { signal }, svc) => {
      const { connections } = insideOf(svc)
      const conn = await connections.whole(serverId, signal)
      const { shell } = await connections.facts(conn)
      const server = svc.state().servers.find((s) => s.id === serverId)
      return { ports: await readPorts(conn, shell, signal, server?.port ?? 22) }
    }
  }
}
