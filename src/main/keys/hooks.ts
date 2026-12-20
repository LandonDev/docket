import { AskBook } from './asks'
import { KeysBroker } from './broker'
import { GrantBook } from './grants'
import { OnePasswordCli } from './onePassword'
import { SecretBook } from './scrub'
import { SignInSetting } from './setting'
import { StandInKeys, withSite } from './standIn'

/**
 * The keys broker's state on this computer, one of each: the broker (made on first use), his card's asks, his grants,
 * and the values Docket typed for each thread. Main's browser IPC answers the card from here; the browser tools ask
 * through it. All of it is memory only.
 */

export interface KeysState {
  broker(): KeysBroker
  asks: AskBook
  grants: GrantBook
  secrets: SecretBook
  /** his switch: off by default, never on the box */
  setting: SignInSetting
  /** whether sign-in is offered here now */
  enabled(): boolean
}

/**
 * The stand-in, never his 1Password: only an unpackaged build on data of its own asks for it (a test or a proof).
 * `packaged` is Electron's `app.isPackaged`, passed in so this file loads without Electron.
 */
export function wantsStandIn(env: NodeJS.ProcessEnv, packaged: boolean): boolean {
  return !packaged && !!env['TEMP_CODE_USER_DATA'] && env['TEMP_CODE_KEYS_STAND_IN'] === '1'
}

export function makeKeys(standIn: boolean, setting: SignInSetting = new SignInSetting(null)): KeysState {
  let broker: KeysBroker | null = null
  return {
    setting,
    enabled: () => setting.enabled(),
    // a proof names its fixture's exact origin for the stand-in's shop item (TEMP_CODE_KEYS_STAND_IN_SITE)
    broker: () => (broker ??= new KeysBroker(standIn ? new StandInKeys(withSite(process.env['TEMP_CODE_KEYS_STAND_IN_SITE'])) : new OnePasswordCli())),
    asks: new AskBook(),
    grants: new GrantBook(),
    secrets: new SecretBook()
  }
}

/** Set by main (src/main/browserViews.ts) on a computer with Docket's window; null on the box and before boot. */
export const keysHooks: { current: KeysState | null } = { current: null }
