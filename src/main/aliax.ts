import { app, net, safeStorage, session } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { configure, isLive, readMarker, type Role } from 'aliax-core'
import { notifyAccountsChanged } from './aliaxPages'
import { statsHost } from './aliax/stats/statsService'
import { isHeadless } from './headless'
import { gateway } from './server/gateway'
import { onAddonSecretSaved } from './server/addons/grants'
import { addonGrantsHook } from './server/addons/addonGrants'
import { ADDON_SERVICE } from '@shared/addonGrant'
import { usageAnswers, usageSamples } from './server/usageSamples'
import { accountSyncHooks } from './server/remote/accountSync'
import { renewCodexSignIn } from './server/codexRenew'
import { fakeProviderRewrite, Upstream } from './server/upstream'
import { secretsModeFor } from './aliax/vaultMode'
import { ensureSafeStorageItem } from './aliax/keychainItem'
import { keepLaunchFactsIn } from './server/launchFacts'

/** An isolated instance (TEMP_CODE_USER_DATA) may keep its own vault, so a test never reads the real one. */
const ISOLATED_VAULT = process.env.TEMP_CODE_USER_DATA ? process.env.TEMP_CODE_ALIAX_DATA_DIR : undefined

/** The vault the installed apps share, whatever this instance opens. */
export const SHARED_ALIAX_DATA_DIR = join(app.getPath('appData'), 'aliax')

/** Aliax's own userData: the vault, settings and usage cache both apps share. */
export const ALIAX_DATA_DIR = ISOLATED_VAULT || SHARED_ALIAX_DATA_DIR

export const aliaxInstalled = (): boolean => existsSync(join(ALIAX_DATA_DIR, 'profiles.json'))

/**
 * Owner only while this very process holds the gateway marker. An isolated
 * instance may say TEMP_CODE_GATEWAY_ROLE=owner to refresh its own vault's
 * tokens without claiming the marker (the e2e's fake provider needs that).
 */
export function gatewayRole(): Role {
  if (process.env.TEMP_CODE_USER_DATA && process.env.TEMP_CODE_GATEWAY_ROLE === 'owner') return 'owner'
  const m = readMarker()
  return m?.pid === process.pid && m.owner === 'temp-code' && isLive(m) ? 'owner' : 'standby'
}

/**
 * TEMP_CODE_FAKE_PROVIDERS=<origin>, isolated instances only: every call the
 * core makes to a provider goes to that origin instead, so an e2e can rotate
 * tokens and answer usage without a real account.
 */
export const FAKE_PROVIDERS = (process.env.TEMP_CODE_USER_DATA ? process.env.TEMP_CODE_FAKE_PROVIDERS : undefined) || null

/** A provider URL as this instance reaches it: itself, or the fake provider's when one stands in. */
export const providerUrl = fakeProviderRewrite(FAKE_PROVIDERS)

/**
 * The connections every provider call rides (src/main/server/upstream.ts):
 * api.anthropic.com on keep-alive pools per account, everything else on
 * Chromium's stack through `net.fetch` (Cloudflare refuses Node's TLS on
 * chatgpt.com) with Chromium's own pool and `ses.preconnect`. Made once,
 * before aliax-core is configured, so the gateway's forward and the
 * pre-connects share the sockets.
 */
let upstreamInstance: Upstream | null = null
export function upstream(): Upstream {
  if (!upstreamInstance) {
    upstreamInstance = new Upstream({
      chromiumFetch: (input, init) => net.fetch(input, init),
      chromiumRequest: (options) => net.request(options),
      chromiumPreconnect: (origin) => session.defaultSession.preconnect({ url: origin, numSockets: 1 }),
      rewrite: providerUrl
    })
  }
  return upstreamInstance
}

/**
 * Point aliax-core at Aliax's data. On macOS secrets open with the same
 * Keychain item Electron's safeStorage made for Aliax, so the first read
 * prompts once for "aliax Safe Storage"; a denied prompt leaves the vault
 * locked, never broken. A Mac that never ran Aliax has no such item: it is
 * made here, before the first read, the way safeStorage would (aliax/keychainItem.ts). A Linux host has no Keychain and no Aliax app, and
 * an isolated vault has no Keychain item: both seal with their own key file
 * (<dataDir>/vault.key, mode 0600), the same bytes under a different lock.
 * On Windows that key file's password is sealed by safeStorage (DPAPI, this
 * user alone), and a plain key from before is migrated once (aliax/vaultMode.ts).
 * `environmentId` is what every profile's owner is compared to (sync.ts).
 */
export function configureAliax(environmentId?: string): void {
  // The accounts picture and the doctor's rows a launch answers before their reads come back (launchFacts.ts).
  keepLaunchFactsIn(() => app.getPath('userData'))
  const secrets = secretsModeFor(process.platform, !!ISOLATED_VAULT, safeStorage)
  const item = ensureSafeStorageItem(secrets)
  if (item === 'made' || item === 'failed') console.warn('[vault]', item === 'made' ? 'made the Keychain item for a Mac that never ran Aliax' : 'could not make the missing Keychain item')
  configure({
    dataDir: ALIAX_DATA_DIR,
    fetch: (input, init) => upstream().fetch(input, init),
    secrets,
    appName: 'temp-code',
    environmentId,
    // The embedded Stats page reads what Aliax's would: every fresh usage
    // sample and app event lands in our stats store (never on a headless host:
    // it has no window, so nothing could read them), and a switch or
    // failover redraws the Accounts page in every window. Vault writes and
    // a consumer's ask go to the account sync once the server made it.
    hooks: {
      onUsageSample: (s) => {
        if (!isHeadless()) statsHost().sample(s.service, s.account, s.label, s.usedPercent, s.resetsAt, s.periodMs)
        usageSamples.current?.(s.service, s.account, { label: s.label, usedPercent: s.usedPercent, resetsAt: s.resetsAt, periodMs: s.periodMs })
      },
      onUsageAnswer: (a) => usageAnswers.current?.(a.service, a.account, a.windows.map((w) => w.label)),
      onAppEvent: (kind, service, account, detail) => {
        if (!isHeadless()) statsHost().appEvent(kind, service, account, detail)
      },
      onAccountsChanged: notifyAccountsChanged,
      onSecretSaved: (service, name, origin) => {
        // The gateway's own process asks again for that service's credentials; it routes no add-on grant.
        if (service !== ADDON_SERVICE) gateway()?.credentialsChanged(service)
        // An add-on's grant reaches its downstream client at once (addons/grants.ts), and its keeper
        // and view follow every save, a copy that landed by sync included (addons/addonGrants.ts).
        onAddonSecretSaved(service, name)
        if (service === ADDON_SERVICE) addonGrantsHook.current?.onSaved(name)
        accountSyncHooks.current?.onSecretSaved(service, name, origin)
      },
      askOwner: (service, name, owner) => accountSyncHooks.current?.askOwner(service, name, owner) ?? Promise.resolve(null),
      // The provider refused the sign-in the host's own Codex CLI holds: the CLI renews it, never us (codexRenew.ts).
      renewLive: (service) => (service === 'codex' ? renewCodexSignIn() : Promise.resolve(false))
    },
    role: gatewayRole
  })
}
