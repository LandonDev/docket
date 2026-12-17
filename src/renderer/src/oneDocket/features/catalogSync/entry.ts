import { CONTRACT_VERSION, WORKSPACE_CATALOG_FEATURE } from '@shared/capabilities'
import { CatalogHostSchema } from '@shared/contract-oneDocket'
import {
  registry,
  LOCAL_ENVIRONMENT_ID,
  WEB_ENVIRONMENT_ID
} from '../../../lib/connection/registry'
import { syncClient, type Connection, type CatalogSync } from './client'

/** Never route through a desktop or elect a replacement writer when the
 * selected box disconnects. A saved key change invalidates the old layout. */
export function boxConnection(): Connection {
  const boxes = registry
    .environmentsSnapshot()
    .filter((env) => !env.via && registry.statusOf(env.id).lastHello?.build?.headless)
  if (boxes.length !== 1) return { state: 'unsupported' }
  const env = boxes[0]
  const status = registry.statusOf(env.id)
  const link = registry.link(env.id)
  const hello = link?.transport?.hello ?? status.lastHello
  const local = env.id === LOCAL_ENVIRONMENT_ID
  if (
    !hello ||
    !hello.build?.headless ||
    !CatalogHostSchema.safeParse(hello.environmentId).success ||
    (!local && env.id !== WEB_ENVIRONMENT_ID && env.id !== hello.environmentId) ||
    hello.contract !== CONTRACT_VERSION ||
    !hello.features?.includes(WORKSPACE_CATALOG_FEATURE)
  )
    return { state: 'unsupported' }
  if (
    status.transport === 'unauthorized' ||
    !hello.caps.includes('admin') ||
    hello.caps.some((cap) => cap === 'device' || cap === 'own' || cap === 'pending') ||
    (!local && !hello.key?.id) ||
    (env.keyId && env.keyId !== hello.key?.id)
  )
    return { state: 'denied' }
  const identity = JSON.stringify([env.id, hello.environmentId, hello.key?.id])
  if (status.transport !== 'open' || !link?.connected || !link.transport)
    return { identity, state: 'offline' }
  return { identity, session: link.transport, link }
}

export function connect(): CatalogSync {
  const client = syncClient()
  const sync = () => client.select(boxConnection())
  const stops = new Map<string, () => void>()
  const offRegistry = registry.subscribe(sync)
  const offLinks = registry.onLink((link, event) => {
    stops.get(link.environmentId)?.()
    stops.delete(link.environmentId)
    if (event === 'added') {
      const open = link.onOpen(sync)
      const close = link.onClose(sync)
      stops.set(link.environmentId, () => {
        open()
        close()
      })
    }
    sync()
  })
  sync()
  return {
    ...client,
    dispose() {
      offRegistry()
      offLinks()
      for (const stop of stops.values()) stop()
      client.dispose()
    }
  }
}

export default { version: 1, id: 'catalogSync', connect } as const
