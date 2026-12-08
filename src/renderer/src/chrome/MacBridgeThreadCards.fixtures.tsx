import type { MacBridgeRequest } from '@server/shared/contract-macbridge'
import { macBridgeStore } from '../lib/macBridge'

/** ui:preview: a box thread's computer card waiting on this Mac. */
const card: MacBridgeRequest = {
  id: 'c1',
  environmentId: 'env_box',
  hostName: 'box',
  sessionId: 's1',
  threadTitle: 'Lunch invite',
  kind: 'computer',
  method: 'mac.computer',
  computer: { app: 'TextEdit', window: 'Untitled', actions: ['click button "Save"', 'type "Lunch on Friday?"'] },
  createdAt: 1,
  expiresAt: 600_000,
  status: 'pending'
}
/** A box thread's code card on this Mac: Enter code… opens CodeAskDialog (its own fixtures). */
const code: MacBridgeRequest = {
  id: 'c2',
  environmentId: 'env_box',
  hostName: 'box',
  sessionId: 's2',
  threadTitle: 'Sign in to Cloudflare',
  kind: 'computer',
  method: 'mac.computer',
  computer: { app: 'Google Chrome', window: 'Cloudflare', actions: [] },
  code: { app: 'Google Chrome', site: 'Cloudflare', field: 'text field "Code"', picture: { path: '/mac/computer/bridged/0004.jpg', width: 930, height: 1280 } },
  createdAt: 2,
  expiresAt: 600_000,
  status: 'pending'
}
macBridgeStore.setState({ requests: { c1: card, c2: code } })

export default [
  { name: 'A computer card', props: { environmentId: 'env_box', sessionId: 's1' } },
  { name: 'A code card', props: { environmentId: 'env_box', sessionId: 's2' } }
]
