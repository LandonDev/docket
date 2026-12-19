import { dirname, join } from 'node:path'
import { isProdData } from './server/processGuard'

/**
 * An isolated copy's owner key (plan slice A1, src/main/server/localCaller.ts): what a proof's script says on the
 * copy's local socket to press as its owner, since the socket no longer takes a caller for him by the port alone.
 *
 * The launcher names the key (`TEMP_CODE_OWNER_KEY`); the app never makes one, writes one or shows one. It is taken
 * only when all of these hold, so no host on his own data has one, whatever its environment says:
 * - the launcher named a data folder (`TEMP_CODE_USER_DATA`);
 * - that folder is not his own data: neither the installed app's folder under any name it has had, on either of
 *   Windows' two places, nor the box's service folder, each by name or by real path (`hisOwnData`);
 * - the key is long enough to be no accident (16 characters).
 * A variable planted in his session (launchctl setenv) therefore gives nothing: the installed app names no folder,
 * and a launch that names the installed app's folder (`bun run dev:prod`) runs on his data and takes no key.
 */
export const OWNER_KEY_ENV = 'TEMP_CODE_OWNER_KEY'
const SHORTEST = 16
/** Every name the installed app's data folder has had (dataMove.ts, src/shared/appName.ts). */
const HIS_FOLDERS = ['Docket', 'TempCode', 'temp-code']

/** Whether `userData` is his own data: the installed app's folder by any of its names, or the box's service folder. */
export function hisOwnData(userData: string, defaultUserData: string, localAppData: string | undefined = process.env.LOCALAPPDATA): boolean {
  const homes = [dirname(defaultUserData), ...(localAppData ? [localAppData] : [])]
  return isProdData(userData, defaultUserData) || homes.some((home) => HIS_FOLDERS.some((name) => isProdData(userData, join(home, name))))
}

export function ownerKeyFor(env: NodeJS.ProcessEnv, hisData: boolean): string | undefined {
  const key = env[OWNER_KEY_ENV]
  if (!env.TEMP_CODE_USER_DATA || hisData || !key || key.length < SHORTEST) return undefined
  return key
}
