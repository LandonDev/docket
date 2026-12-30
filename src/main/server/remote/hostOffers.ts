import { BROWSER_PAGES_OFFER } from '@shared/contract-browsercall'
import { PORTS_OFFER } from '@shared/contract-ports'
import { JOB_ADOPT_FEATURE, JOB_CODE_MOVE_FEATURE, MOVE_FEATURE, PROJECT_MOVE_FEATURE, PROJECT_THREAD_FEATURE } from '@shared/moveFeature'
import { addonSignInOffers } from '../addons/signInPeer'
import { hostDevicesOffers } from '../devices/hostDevices'
import { videoOffers } from '../video/publisher'
import { crossHostOffers } from './crossHostThreads'
import { macPublishOffers } from './macPublish'
import { relayOffers } from './relayServe'

/**
 * What this host offers in `peer.register` beside the bridge's own (macBridge.ts `bridgeOffers`): one list, so the
 * test beside it can hold the fullest registration against the request's cap (contract-macbridge.ts
 * `PEER_OFFERS_MAX`). An offer added anywhere else is an offer that test never counts.
 */
export const hostOffers = (has: { addonSignIn: boolean; video: boolean; pages?: boolean }, platform: NodeJS.Platform = process.platform): string[] => [
  ...crossHostOffers(),
  ...hostDevicesOffers(platform),
  ...macPublishOffers(platform),
  ...addonSignInOffers(has.addonSignIn),
  ...relayOffers(),
  ...videoOffers(has.video),
  // pages open here, so a box thread may drive one (docs/agents/browser.md "A page on another computer")
  ...(has.pages ? [BROWSER_PAGES_OFFER] : []),
  PORTS_OFFER,
  MOVE_FEATURE,
  PROJECT_THREAD_FEATURE,
  PROJECT_MOVE_FEATURE,
  JOB_ADOPT_FEATURE,
  JOB_CODE_MOVE_FEATURE
]
