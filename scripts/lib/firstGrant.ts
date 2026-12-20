import { listedTools } from '../app-mcp-bridge.mjs'
import { AddonExposure } from '../../src/main/server/addons/exposure'
import { configureAddonScope, hasAddons, type ScopeStore } from '../../src/main/server/addons/scope'
import type { SessionMeta } from '../../src/shared/events'
import type { AddonRow } from '../../src/shared/contract-addons'

/** Offline, just the part a grant can change. Exercise registration with schemas
 * much larger than the whole budget. No model, credentials or app data. */
export function firstGrant(granted: boolean) {
  const row = { name: 'tracker', id: 'stand-in', enabled: true, workspaceId: null } as AddonRow
  const tools = Array.from({ length: 140 }, (_, i) => ({
    name: 'get_record_' + i,
    exposed: 'tracker__get_record_' + i,
    description: 'read'.repeat(1000),
    inputSchema: { type: 'object' }
  }))
  const off = () => () => {}
  const store: ScopeStore & { onChange: typeof off } = {
    list: () => [row],
    status: () => ({ [row.id]: { state: 'ready', tools: tools.length, at: 1 } }),
    tools: () => ({ tools }),
    onChange: off
  }
  configureAddonScope({ scopeOf: () => 'job', isWork: () => true, forWork: () => false, granted: () => granted })
  const exposure = new AddonExposure({ store, host: store, workspaceOf: () => 'job', call: async () => ({ content: [] }) })
  try {
    const names: string[] = []
    exposure.attach({ id: 'first', scope: 'work' } as SessionMeta, {
      registerTool(name, config) {
        if (!config._meta?.['anthropic/searchHint'] || config._meta['anthropic/alwaysLoad']) throw new Error('Inline add-on schema: ' + name)
        names.push('mcp__app__' + name)
        return { remove() {} }
      }
    })
    const bridge = (master: boolean) =>
      Buffer.byteLength(JSON.stringify(listedTools('token', hasAddons(store, 'job'), true, false, master, false, false, false, false, true)))
    return { deferred: names.length, claudeNames: Buffer.byteLength(names.join('\n')), bridge: bridge(false), master: bridge(true) }
  } finally {
    exposure.dispose()
    configureAddonScope(null)
  }
}
