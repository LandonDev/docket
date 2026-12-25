import { existsSync } from 'node:fs'
import { serversWords, ServersError } from '@shared/servers/words'
import { codeOf } from '@shared/servers/service'
import type { ServersServiceState, ServersState } from '@shared/contract-servers'
import { connectService, endService, type ServersClient } from './client'
import type { ServicePlace } from './place'

/** What the app gives this host to reach its service: where it lives, how to start it, and which one this Docket carries. */
export interface ServiceRuntime {
  place: ServicePlace
  /** starts the service, detached from this process; absent where root keeps it */
  launch?(): void
  /** ends one that no longer answers; true when it was ours and is told to go */
  kill?(): boolean
  /** true when the service that runs was started from Docket.app itself, as 1.0.571 did: macOS then opens no Docket beside it (macProgram.ts) */
  inTheWay?(): boolean
  /** `code:…` of the service this Docket carries (service.ts `codeFeature`); null: not known, so nothing is out of date */
  carried(): string | null
}

/** The waits between tries, then the last for ever. */
const AGAIN_MS = [100, 250, 500, 1_000, 2_000, 5_000, 10_000]
/** A service that was told to end has this long to go. */
const END_MS = 5_000
/** A service that was started and does not answer is started again after this long. */
const LAUNCH_AGAIN_MS = 15_000
/** One that ran this long was well: the waits begin anew when it goes. */
const STEADY_MS = 30_000

/** Nothing that ending the service would cut: no open terminal, no command and no copy on its way (a lent key lives in the first two). */
export const nothingOpen = (s: ServersState): boolean =>
  !s.terminals.some((t) => t.state === 'open') && !s.runs.some((r) => r.state === 'running') && !s.transfers.some((t) => t.state === 'running' || t.state === 'queued')

/**
 * This host's one hold on its Servers service (docs/agents/servers.md "3. Host side"): it finds it, starts it where it
 * may, opens the connection again when it drops, and replaces it when this Docket carries another and nothing is open.
 * It closes nothing of the service's when Docket ends: the next Docket finds it.
 */
export class ServiceLink {
  private client: ServersClient | null = null
  private trying: Promise<ServersClient> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private tries = 0
  private launchedAt = 0
  /** it answered once: a socket that is gone since is a service that is away, not one never set up */
  private seen = false
  private shut = false
  /** ended for an update of the app: nothing starts it again from here */
  private held = false
  private said: ServersServiceState
  /** the code that ran when it was last replaced: the same again means whoever keeps it has no newer one */
  private replaced: string | null = null
  private replacing = false
  /** the service on the line was started from Docket.app itself (`ServiceRuntime.inTheWay`) */
  private inTheWay = false
  /** replaced once: where no copy can be made the next one is in the way too, and stays */
  private movedOut = false

  constructor(
    private readonly runtime: ServiceRuntime | null,
    private readonly me: { build: string; env: string },
    private readonly on: { client(c: ServersClient): void; lost(): void; change(): void; busy(): boolean; log(line: string): void }
  ) {
    this.said = this.face('absent', serversWords('not-set-up'))
  }

  private face(state: ServersServiceState['state'], why: string | null): ServersServiceState {
    return { state, why, build: null, updateWaits: false, startedAt: null }
  }
  private say(next: ServersServiceState): void {
    if (JSON.stringify(next) === JSON.stringify(this.said)) return
    this.said = next
    this.on.change()
  }

  service(): ServersServiceState {
    return this.said
  }
  now(): ServersClient | null {
    return this.client
  }
  /** Whether a service was ever here: then Docket connects at its own start, to hear what waits and what ended. */
  known(): boolean {
    return !!this.runtime && existsSync(this.runtime.place.by === 'unit' ? this.runtime.place.socket : this.runtime.place.dir)
  }

  /** Whether one is set up here, or may be started: what `need` can hope for. */
  possible(): boolean {
    return !!this.runtime && !this.shut && (this.runtime.place.by === 'docket' || this.known())
  }

  /** The service, connected and started where that is needed, or the plain reason why not. */
  need(): Promise<ServersClient> {
    if (this.client) return Promise.resolve(this.client)
    if (!this.runtime || this.shut) return Promise.reject(new ServersError('not-set-up'))
    if (this.held) return Promise.reject(new ServersError('service-away'))
    return (this.trying ??= this.attempt().finally(() => (this.trying = null)))
  }

  private async attempt(): Promise<ServersClient> {
    const { place, launch } = this.runtime!
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    // a started service takes a moment to listen: this call waits for it, later ones are told
    const until = Date.now() + (launch ? 10_000 : 0)
    for (;;) {
      try {
        return this.take(await connectService(place.socket, this.me))
      } catch (err) {
        const away = err instanceof ServersError && err.code === 'service-away'
        if (err instanceof ServersError && err.code === 'service-old') {
          this.say(this.face('old', err.words))
          throw err
        }
        if (away && place.by === 'unit' && !existsSync(place.socket)) {
          // no socket: never installed, or its unit is down. Either way there is nothing to wait for but the next ask
          const code = this.seen ? 'service-away' : 'not-set-up'
          this.say(this.face(this.seen ? 'away' : 'absent', serversWords(code)))
          if (this.seen) this.later()
          throw new ServersError(code)
        }
        if (away && launch) {
          if (Date.now() - this.launchedAt > LAUNCH_AGAIN_MS) {
            this.launchedAt = Date.now()
            this.say(this.face('starting', null))
            this.on.log('starting the Servers service')
            launch()
          }
          if (Date.now() < until && !this.shut && !this.held) {
            await new Promise((r) => setTimeout(r, 50))
            continue
          }
        }
        const busy = err instanceof Error && err.message.startsWith('service-busy')
        const words = busy ? 'Another program on this computer holds Servers. Docket is trying again.' : serversWords('service-away')
        if (busy && this.said.why !== words) this.on.log('the Servers service is held by another program')
        this.say(this.face('away', words))
        this.later()
        throw new ServersError('service-away', {}, words)
      }
    }
  }

  private take(client: ServersClient): ServersClient {
    if (this.shut) {
      client.close()
      throw new ServersError('service-away')
    }
    this.client = client
    this.inTheWay = !this.movedOut && !!this.runtime!.inTheWay?.()
    const since = Date.now()
    this.seen = true
    client.onLost(() => {
      if (this.client !== client) return
      this.client = null
      // one that went is started at once; one that keeps going, after longer and longer waits
      this.launchedAt = 0
      if (Date.now() - since > STEADY_MS) this.tries = 0
      this.say(this.face('away', serversWords('service-away')))
      this.on.lost()
      this.later()
    })
    this.say(this.ready(client))
    this.on.client(client)
    this.look()
    return client
  }

  private ready(client: ServersClient): ServersServiceState {
    const w = client.welcome()
    return { state: 'ready', why: null, build: w.build, updateWaits: this.outdated(client), startedAt: w.startedAt }
  }
  private outdated(client: ServersClient): boolean {
    const runs = codeOf(client.welcome().features)
    if (this.inTheWay) return true
    const carried = this.runtime!.carried()
    return !!runs && !!carried && runs !== carried && runs !== this.replaced
  }

  private later(): void {
    if (this.timer || this.shut || this.held) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.need().catch(() => undefined)
    }, AGAIN_MS[Math.min(this.tries++, AGAIN_MS.length - 1)])
    this.timer.unref?.()
  }

  /** Replaces a service this Docket carries another of, once nothing is open and no call is on its way; asked at each change. On the box it goes by itself when root has put other code in place (engine/run.ts). */
  look(): void {
    const c = this.client
    if (this.runtime?.place.by === 'unit') return
    if (!c || this.replacing || !this.outdated(c) || this.on.busy() || !nothingOpen(c.state())) return
    this.on.log('replacing the Servers service: nothing is open')
    void this.replace().catch((err: unknown) => this.on.log(`the Servers service was not replaced: ${(err as Error).message}`))
  }

  private async replace(): Promise<void> {
    const c = this.client
    this.replacing = true
    try {
      this.replaced = c ? codeOf(c.welcome().features) : null
      this.movedOut = true
      await this.stop()
      this.launchedAt = 0
      await this.need()
    } finally {
      this.replacing = false
    }
  }

  /** Ends it and waits until its connection is gone; one that does not answer is ended by its process, where it is ours. */
  private async stop(): Promise<void> {
    const c = this.client
    if (!c) {
      if (this.said.state !== 'old' && this.said.state !== 'away') return
      if (!(await endService(this.runtime!.place.socket, this.me))) this.runtime!.kill?.()
      return
    }
    const gone = new Promise<boolean>((resolve) => {
      c.onLost(() => resolve(true))
      setTimeout(() => resolve(false), END_MS).unref?.()
    })
    await c.end().catch(() => undefined)
    if (await gone) return
    this.runtime!.kill?.()
    c.close()
    if (this.client === c) {
      this.client = null
      this.on.lost()
    }
  }

  /** `servers.service.restart`, his press: started where it did not run, else ended with all it holds and started again. */
  async restart(): Promise<ServersServiceState> {
    if (!this.runtime) throw new ServersError('not-set-up')
    if (this.client || this.said.state === 'old' || this.said.state === 'away') await this.replace()
    else await this.need()
    return this.said
  }

  /**
   * The app itself is about to be replaced: the service runs from the same program, so it must go first. Told by its
   * process, since the caller cannot wait; nothing here starts it again, and the next Docket does.
   */
  endForInstall(): void {
    if (this.runtime?.place.by !== 'docket') return
    this.held = true
    if (this.timer) clearTimeout(this.timer)
    if (!this.runtime.kill?.()) void this.client?.end().catch(() => undefined)
  }

  /**
   * Docket quits, and waits for nothing: what must end with it is told now. That is the service at a quit that puts a
   * downloaded release in (`installs`), as Restart to update ends it, and one beside which no Docket could be opened
   * again: a Mac's installer waits for that one too.
   */
  leaving(installs: boolean): void {
    if (installs || this.runtime?.inTheWay?.()) this.endForInstall()
  }

  /** Docket ends; the service goes on. */
  close(): void {
    this.shut = true
    if (this.timer) clearTimeout(this.timer)
    this.client?.close()
    this.client = null
  }
}
