import { PORTS_OFFER } from '@shared/contract-ports'
import { MOVE_FEATURE, PROJECT_MOVE_FEATURE, PROJECT_THREAD_FEATURE } from '@shared/moveFeature'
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
export const hostOffers = (has: { addonSignIn: boolean; video: boolean }, platform: NodeJS.Platform = process.platform): string[] => [
  ...crossHostOffers(),
  ...hostDevicesOffers(platform),
  ...macPublishOffers(platform),
  ...addonSignInOffers(has.addonSignIn),
  ...relayOffers(),
  ...videoOffers(has.video),
  PORTS_OFFER,
  MOVE_FEATURE,
  PROJECT_THREAD_FEATURE,
  PROJECT_MOVE_FEATURE
]
