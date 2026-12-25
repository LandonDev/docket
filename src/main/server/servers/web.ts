import { createServer, type Server, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import type { ServersState, ServerWeb, WebSeat } from '@shared/contract-servers'
import type { ForwardedPort, PortBinding } from '@shared/contract-ports'
import { threadPlace } from '@shared/servers/peer'
import type { ServerStream } from '@shared/servers/service'
import { wantedPort, webSite } from '@shared/servers/web'
import { asServersError } from '@shared/servers/words'
import { duplexOver, splice } from '../../servers/web/duplex'
import { allocate, portIsFree } from '../remote/macPorts'

/**
 * Where an open web app answers (docs/agents/servers.md "12. Web apps through a server"). Home reads its rows and makes
 * them true: on this computer it listens itself, on 127.0.0.1 and nowhere else; to another of his it offers the port as
 * it offers a dev server's (remote/portForward.ts), to that one computer alone. Each connection is a `tcp` stream of
 * the service that reaches the server, wherever it runs. A row says `open` through a restart, so its port is back with
 * Docket.
 */

/** How this host's ports reach the computers linked to it. */
export interface WebPorts {
  /** the lists may have moved */
  refresh(): void
  /** what that computer bound; null while it has said nothing */
  seat(env: string, id: string): Pick<PortBinding, 'macPort' | 'error'> | null
  /** it is linked, and takes ports */
  takes(env: string): boolean
  onSeat(fn: () => void): void
}
export interface WebDoorsDeps {
  env: string
  /** the rows to make true: none on a computer that is not home */
  state(): Pick<ServersState, 'web' | 'servers'>
  open(webId: string): Promise<ServerStream>
  nameOf(env: string): string
  ports: WebPorts | null
  /** a seat moved */
  changed(): void
  log(line: string): void
}

interface Door {
  server: Server
  port: number | null
  error: string | null
  sockets: Set<Socket>
  ready: Promise<void>
}

const forwardId = (webId: string): string => `web:${webId}`

export class WebDoors {
  private readonly doors = new Map<string, Door>()
  /** the number each had here, asked for again */
  private readonly last = new Map<string, number>()
  private shut = false
  private readonly waiting = new Set<() => void>()

  constructor(private readonly deps: WebDoorsDeps) {
    deps.ports?.onSeat(() => this.moved())
  }

  private rows(): ServerWeb[] {
    return this.shut ? [] : this.deps.state().web.filter((w) => w.open)
  }
  private moved(): void {
    this.deps.changed()
    for (const fn of [...this.waiting]) fn()
  }

  /** After any change of the rows. */
  sync(): void {
    const here = new Set(this.rows().filter((w) => w.on.includes(this.deps.env)).map((w) => w.id))
    for (const [id, door] of [...this.doors]) if (!here.has(id)) this.close(id, door)
    for (const id of here) if (!this.doors.has(id)) this.listen(id)
    this.deps.ports?.refresh()
    for (const fn of [...this.waiting]) fn()
  }

  private listen(id: string): void {
    const row = this.rows().find((w) => w.id === id)!
    const door: Door = { server: createServer({ allowHalfOpen: true, pauseOnConnect: true }, (s) => void this.accept(id, door, s)), port: null, error: null, sockets: new Set(), ready: Promise.resolve() }
    this.doors.set(id, door)
    const taken = new Set([...this.doors.values()].flatMap((d) => d.port ?? []))
    door.ready = allocate(door.server, wantedPort(row.port), { prefer: this.last.get(id), taken, isFree: portIsFree }).then((port) => {
      if (this.doors.get(id) !== door) return void door.server.close()
      door.server.on('error', (err) => this.deps.log(`a web app's port: ${err.message}`))
      door.port = port
      if (port === null) door.error = `No free port near ${row.port} on this computer.`
      else this.last.set(id, port)
      this.moved()
    })
  }
  private async accept(id: string, door: Door, socket: Socket): Promise<void> {
    socket.on('error', () => socket.destroy())
    if (this.doors.get(id) !== door) return void socket.destroy()
    socket.setNoDelay(true)
    door.sockets.add(socket)
    socket.once('close', () => door.sockets.delete(socket))
    try {
      const far = await this.dial(id)
      if (socket.destroyed) far.destroy()
      else splice(socket, far)
    } catch (err) {
      this.deps.log(`a web app's connection: ${asServersError(err).code}`)
      socket.destroy()
    }
  }
  private close(id: string, door: Door): void {
    this.doors.delete(id)
    door.server.close()
    for (const s of door.sockets) s.destroy()
  }

  /** One connection to it, through its server. */
  async dial(webId: string): Promise<Duplex> {
    return duplexOver(await this.deps.open(webId))
  }
  dialForward(id: string): Promise<Duplex> {
    return this.dial(id.slice(forwardId('').length))
  }

  /** What one linked computer is offered: the web apps opened on it. */
  offersFor(env: string): ForwardedPort[] {
    const { servers } = this.deps.state()
    return this.rows()
      .filter((w) => w.on.includes(env))
      .map((w) => {
        const server = servers.find((s) => s.id === w.serverId)?.name ?? 'Server'
        return { id: forwardId(w.id), port: wantedPort(w.port), label: `${server}:${w.port}`, title: w.name ?? server, sessionId: w.sessionId && threadPlace(w.sessionId).id, runId: null, web: { site: webSite(w, servers), scheme: w.scheme } }
      })
  }
  /** This computer's own, for the browser's fence (lookPorts.ts): each filed under the thread it is open beside. */
  held(): { id: string; macPort: number; sessionId: string | null; web: ForwardedPort['web'] }[] {
    const offers = this.offersFor(this.deps.env)
    return [...this.doors].flatMap(([id, d]) => {
      const row = offers.find((o) => o.id === forwardId(id))
      return row && d.port !== null ? [{ id: `here-${row.id}`, macPort: d.port, sessionId: row.sessionId, web: row.web }] : []
    })
  }

  seats(w: ServerWeb): WebSeat[] {
    if (!w.open) return []
    return w.on.map((env) => {
      if (env === this.deps.env) {
        const door = this.doors.get(w.id)
        return { env, port: door?.port ?? null, error: door?.error ?? null }
      }
      const { ports } = this.deps
      if (!ports?.takes(env)) return { env, port: null, error: `${this.deps.nameOf(env)} is not connected to Docket.` }
      const said = ports.seat(env, forwardId(w.id))
      return { env, port: said?.macPort ?? null, error: said?.error ? `No free port near ${w.port} on ${this.deps.nameOf(env)}.` : null }
    })
  }

  /** The row once `env` answers for it or says why it does not. */
  async settled(row: ServerWeb, env: string, ms: number): Promise<ServerWeb> {
    const read = (): ServerWeb => {
      const w = this.deps.state().web.find((x) => x.id === row.id) ?? row
      return { ...w, at: this.seats(w) }
    }
    const done = (w: ServerWeb): boolean => w.at.some((a) => a.env === env && (a.port !== null || a.error !== null))
    if (!done(read()))
      await new Promise<void>((resolve) => {
        const end = (): void => {
          clearTimeout(late)
          this.waiting.delete(look)
          resolve()
        }
        const look = (): void => void (done(read()) && end())
        const late = setTimeout(end, ms)
        this.waiting.add(look)
      })
    const w = read()
    // it took the list and bound nothing: the switch of its own that lets this host's ports in is off
    return done(w) ? w : { ...w, at: [...w.at.filter((a) => a.env !== env), { env, port: null, error: `${this.deps.nameOf(env)} did not open the port. “Its dev sites open here” may be off in its Settings.` }] }
  }

  stop(): void {
    this.shut = true
    for (const [id, door] of [...this.doors]) this.close(id, door)
  }
}
