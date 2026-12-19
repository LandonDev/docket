import { realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * His own data, and an isolated copy's owner key (plan slice A1, src/main/server/localCaller.ts). Light on purpose:
 * main's entry reads it before the app is ready, to decide whether a debug port may open (harness.ts `debugPort`).
 *
 * The owner key is what a proof's script says on a copy's local socket to press as its owner, since the socket takes
 * no caller for the owner by the port alone. The launcher names it (`TEMP_CODE_OWNER_KEY`); the app never makes one,
 * writes one or shows one. It is taken only when all of these hold, so no host on his own data has one, whatever
 * its environment says:
 * - the launcher named a data folder (`TEMP_CODE_USER_DATA`);
 * - that folder is not his data (`hisOwnData`);
 * - the key is long enough to be no accident (16 characters).
 * A variable planted in his session (launchctl setenv) therefore gives nothing: the installed app names no folder,
 * and a launch that names his folder (`bun run dev:prod`, a planted `TEMP_CODE_USER_DATA`) runs on his data.
 */
export const OWNER_KEY_ENV = 'TEMP_CODE_OWNER_KEY'
const SHORTEST = 16
/** Every name the installed app's data folder has had (dataMove.ts, src/shared/appName.ts). */
const HIS_FOLDERS = ['Docket', 'TempCode', 'temp-code']
/** The box service's data folder by both its names (docs/box.md, scripts/box/docket-move.sh), link or not. */
export const BOX_DATA_DIRS = ['/srv/agents/temp-code-data', '/srv/agents/docket-data']

const realOr = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** Whether `userData` is his data: the installed app's folder by any of its names (on Windows under LOCALAPPDATA too), or the box's service folder, by name or real path. */
export function hisOwnData(userData: string, defaultUserData: string, localAppData: string | undefined = process.env.LOCALAPPDATA): boolean {
  const homes = [dirname(defaultUserData), ...(localAppData ? [localAppData] : [])]
  const his = [defaultUserData, ...homes.flatMap((home) => HIS_FOLDERS.map((name) => join(home, name))), ...BOX_DATA_DIRS]
  const real = realOr(userData)
  return his.some((dir) => userData === dir || real === realOr(dir))
}

export function ownerKeyFor(env: NodeJS.ProcessEnv, hisData: boolean): string | undefined {
  const key = env[OWNER_KEY_ENV]
  if (!env.TEMP_CODE_USER_DATA || hisData || !key || key.length < SHORTEST) return undefined
  return key
}

/**
 * Take the key out of the environment once read, so a copy's threads and children do not inherit it; put it back as
 * the app quits, so a relaunch (app.relaunch spawns at exit with the environment then) is the same copy's owner.
 */
export function holdOwnerKey(env: NodeJS.ProcessEnv, onQuit: (put: () => void) => void): void {
  const key = env[OWNER_KEY_ENV]
  if (!key) return
  delete env[OWNER_KEY_ENV]
  onQuit(() => {
    env[OWNER_KEY_ENV] = key
  })
}
