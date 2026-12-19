import { readFileSync } from 'fs'
import { join } from 'path'

/**
 * Instance overrides for an isolated copy of the app: its own userData, a
 * CDP port, and an update feed of its own. Dev instances pass them through
 * the environment (CLAUDE.md). A packaged test build carries the same keys
 * inside its own package.json under `tempcodeHarness` (electron-builder's
 * extraMetadata, written by scripts/e2e-updater.ts): the updater's ShipIt
 * relaunches an installed bundle with a clean environment, and without the
 * baked block a relaunched test app would come up as a plain packaged app on
 * the real userData. A Windows test build (scripts/e2e-updater-win.ts) bakes
 * the same block for the same reason: the NSIS installer starts the updated
 * app, and nothing of the driver's environment reaches it. The environment
 * wins over the block; a build without the block has nothing to apply.
 */
export const HARNESS_KEYS = [
  'TEMP_CODE_USER_DATA',
  'TEMP_CODE_DEBUG_PORT',
  'TEMP_CODE_UPDATE_FEED',
  /** 'yes' or 'no': what every ask dialog answers, so a driver can get past
   *  the quit-while-busy question. Honored only with an isolated userData. */
  'TEMP_CODE_DIALOG_ANSWER',
  /** 'self': the instance takes code-only updates from its own server (server/codeHarness.ts). Honored only with an isolated userData. */
  'TEMP_CODE_CODE_HOST'
] as const

export type HarnessKey = (typeof HARNESS_KEYS)[number]
export type Harness = Partial<Record<HarnessKey, string>>

/** The `tempcodeHarness` block of a package.json; unknown keys are dropped.
 *  Numbers count (electron-builder coerces "9230" on the command line). */
export function pickHarness(raw: unknown): Harness {
  if (!raw || typeof raw !== 'object') return {}
  const out: Harness = {}
  for (const key of HARNESS_KEYS) {
    const value = (raw as Record<string, unknown>)[key]
    const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : ''
    if (text) out[key] = text
  }
  return out
}

export function bakedHarness(appPath: string): Harness {
  try {
    const pkg = JSON.parse(readFileSync(join(appPath, 'package.json'), 'utf8')) as {
      tempcodeHarness?: unknown
    }
    return pickHarness(pkg.tempcodeHarness)
  } catch {
    return {}
  }
}

/** Fill in every key the environment left unset. */
export function applyHarness(env: NodeJS.ProcessEnv, baked: Harness): void {
  for (const key of HARNESS_KEYS) {
    if (!env[key] && baked[key]) env[key] = baked[key]
  }
}

/**
 * The CDP port this boot opens, if any. Whoever holds the port drives the window, and so presses as him (it can ask
 * the window for its secret, localCaller.ts). So only an isolated instance opens one: a folder named in
 * TEMP_CODE_USER_DATA that is not his data (`hisData`, ownerKey.ts `hisOwnData`). The installed app, a planted
 * `TEMP_CODE_USER_DATA` that names his folder, and `bun run dev:prod` open none, whatever the environment says.
 */
export function debugPort(env: NodeJS.ProcessEnv, hisData: boolean): string | null {
  const port = env.TEMP_CODE_DEBUG_PORT
  if (!port || !env.TEMP_CODE_USER_DATA || hisData) return null
  return port
}

/** The switches that open a debugger on the window from the command line: never honoured on his data. */
export const DEBUG_SWITCHES = ['remote-debugging-port', 'remote-debugging-pipe'] as const

/** Beside a test build's userData: what the build says it is, for a proof to read. */
export const HARNESS_IDENTITY_FILE = 'harness-identity.json'

export interface HarnessIdentity {
  /** app.getName(): package.json's productName, else its name. The data folder follows it. */
  name: string
  /** The userData Electron picks with no override: the installed app's data dir. */
  defaultUserData: string
  execPath: string
  version: string
  pid: number
}

/** Written at every boot of a packaged copy whose userData its baked block names (the updater
 *  proofs across a rename read the OS-facing name and data path from it); anything else writes
 *  nothing. */
export function harnessIdentity(
  packaged: boolean,
  baked: Harness,
  env: NodeJS.ProcessEnv,
  self: HarnessIdentity
): { path: string; record: HarnessIdentity } | null {
  if (!packaged || !baked.TEMP_CODE_USER_DATA || env.TEMP_CODE_USER_DATA !== baked.TEMP_CODE_USER_DATA) return null
  return { path: join(baked.TEMP_CODE_USER_DATA, HARNESS_IDENTITY_FILE), record: self }
}
