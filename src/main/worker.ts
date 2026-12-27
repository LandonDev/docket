import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isHeadless } from './headless'

/**
 * A worker: a Linux host with no window that runs threads for the home box and is home to nothing
 * (docs/agents/linux-workers.md). `isHeadless` says how the process runs; `isHomeBox` says whether it is the home,
 * and every decision about homes, claims, wants, keys, relays and the phone's digest asks that one.
 *
 * What makes a host a worker, any one of them:
 * - `TEMP_CODE_WORKER=1`, which the kit's service file sets;
 * - the marker file in its data folder, there whatever it holds: a damaged marker is still a worker;
 * - its own record of having been set up by a link (`joined`): a home box never is, so a worker that lost both of
 *   the others is one still, and gets its marker back.
 * Nothing takes the marker away: a computer Remove cut off stays a worker with no box, never a second home. A home
 * box has none of the three and needs no setting.
 */
export const WORKER_ENV = 'TEMP_CODE_WORKER'
export const WORKER_FILE = 'worker'

/** The settings rows a set-up computer has (devices/given.ts, devices/setup/useLink.ts, devices/binding of its box). */
const JOINED_KEYS = ['devices.given', 'devices.setup'] as const

let worker = process.env[WORKER_ENV] === '1'

export interface WorkerFacts {
  dataDir: string
  getSetting(key: string): string | null
  /** The giver's pins stand in this host's vault. */
  pinned?: boolean
  env?: NodeJS.ProcessEnv
  headless?: boolean
}

/** Read at boot, before anything asks: whether this host is a worker, its marker written when only the rest said so. */
export function readWorker(f: WorkerFacts): boolean {
  const env = f.env ?? process.env
  const file = join(f.dataDir, WORKER_FILE)
  const marked = existsSync(file)
  const joined = f.pinned === true || JOINED_KEYS.some((key) => !!f.getSetting(key))
  // An instance playing a Mac or a PC in a proof is a desktop, whatever it joined.
  const played = env.TEMP_CODE_BUILD_PLATFORM?.trim()
  worker = (f.headless ?? isHeadless(env)) && (!played || played === 'linux') && (env[WORKER_ENV] === '1' || marked || joined)
  if (worker && !marked) {
    try {
      writeFileSync(file, 'This computer runs threads for its home box and is home to nothing.\n', { mode: 0o600 })
    } catch (err) {
      console.log(`[worker] the marker was not written (${(err as Error).message})`)
    }
  }
  return worker
}

export const isWorker = (): boolean => worker

/** The one host with no window that is home: settings, claims, wants, the relay, the digest. Never a worker. */
export const isHomeBox = (): boolean => !worker && isHeadless()

/** Tests alone. */
export function setWorkerForTest(on: boolean): void {
  worker = on
}
