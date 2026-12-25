import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { codeFeature } from '@shared/servers/service'
import { openDoor, type Door } from '../door'
import { openSecretStore, type Protection } from '../keys/secretStore'
import { ServersEngine, type EngineOptions } from './service'

/**
 * The process around the engine (docs/agents/servers.md "The process"): one service a folder, its socket, and when it
 * goes. It outlives the Docket that started it. It ends when Docket asks, when its unit is stopped, and by
 * itself in three cases: its folder is gone, nobody has used it for `LINGER_MS`, or, kept by systemd, root has put
 * other code in its file and nothing is open.
 */

/** With no Docket connected and nothing open, a service nobody keeps goes after this long; the next Docket starts one. */
export const LINGER_MS = 10 * 60_000
const LOOK_MS = 30_000
/** Faults nobody caught: one is a bug in one session and ends no other; this many in a minute, and it starts afresh. */
const FAULTS_MOST = 20

export interface RunOptions {
  dir: string
  socket: string
  /** the box: its group may open the socket too */
  mode?: number
  build: string
  /** the file this code was read from: its hash is what Docket compares */
  file: string
  /** systemd keeps it: it never goes for want of use */
  stay: boolean
  protection(dir: string): Protection
  /** ends the process */
  exit(code: number): void
  log(line: string): void
  lingerMs?: number
  lookMs?: number
  limits?: EngineOptions['limits']
}
export interface Running {
  engine: ServersEngine
  door(): Door
  stop(): Promise<void>
}

export const hashOf = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex')

export async function runService(o: RunOptions): Promise<Running> {
  const mine = hashOf(o.file)
  const { log } = o
  let stopping: Promise<void> | null = null
  let door: Door
  const stop = (): Promise<void> =>
    (stopping ??= (async () => {
      clearInterval(look)
      await door.close().catch(() => {})
      await engine.stop()
      log('ended')
    })())
  const leave = (why: string): void => {
    if (stopping) return
    log(why)
    void stop().finally(() => o.exit(0))
  }
  // refuses the folder when another service holds it
  const engine = new ServersEngine({
    dir: o.dir,
    build: o.build,
    features: [codeFeature(mine)],
    secrets: ({ db, dir }) => openSecretStore({ db, dir, protection: o.protection(dir) }),
    onEnd: () => leave('Docket asked it to end'),
    log,
    limits: o.limits
  })
  const open = (): Promise<Door> => openDoor(engine, o.socket, { mode: o.mode, log })
  try {
    door = await open()
  } catch (err) {
    await engine.stop()
    throw err
  }
  log(`Servers ${o.build} (${codeFeature(mine)}) listens at ${o.socket}, process ${process.pid}`)

  let used = Date.now()
  let changed: string | null = null
  const look = setInterval(() => {
    if (!existsSync(o.dir)) return leave('its folder is gone')
    const busy = door.held() || engine.inUse
    if (busy) used = Date.now()
    if (!o.stay) {
      if (Date.now() - used > (o.lingerMs ?? LINGER_MS)) return leave('nobody uses it')
    } else {
      // root replaced its file: systemd starts the new one as soon as this ends nothing of his
      try {
        const now = hashOf(o.file)
        // the same twice, so a file half written is no reason to go
        if (now !== mine && now === changed && !engine.inUse) return leave('its file holds newer code')
        changed = now
      } catch {
        // being replaced right now
      }
    }
    // a cleaner of the temp folder takes a socket's file, and nobody could connect again
    if (process.platform !== 'win32' && !door.held() && !existsSync(o.socket)) {
      const lost = door
      void lost
        .close()
        .then(open)
        .then((next) => void (door = next))
        .catch((err: Error) => log(`its socket did not open again: ${err.message}`))
    }
  }, o.lookMs ?? LOOK_MS)
  return { engine, door: () => door, stop }
}

/** Signals and faults, for the process that is nothing but the service. */
export function guardProcess(running: Running, log: (line: string) => void, exit: (code: number) => void): void {
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void running.stop().finally(() => exit(0)))
  // closing the terminal it was started from ends nothing
  if (process.platform !== 'win32') process.on('SIGHUP', () => {})
  let faults: number[] = []
  const fault = (err: unknown): void => {
    const at = Date.now()
    log(`fault: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`)
    faults = [...faults.filter((t) => at - t < 60_000), at]
    if (faults.length >= FAULTS_MOST) void running.stop().finally(() => exit(1))
  }
  process.on('uncaughtException', fault)
  process.on('unhandledRejection', fault)
}
