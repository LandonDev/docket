import { listedTools } from '../app-mcp-bridge.mjs'
import { AddonExposure } from '../../src/main/server/addons/exposure'
import { configureAddonScope, hasAddons, type ScopeStore } from '../../src/main/server/addons/scope'
import type { SessionMeta } from '../../src/shared/events'
import type { AddonRow } from '../../src/shared/contract-addons'

/** Offline, just the part a grant can change. Exercise registration with schemas
 * much larger than the whole budget. No model, credentials or app data. */
export function firstGrant(granted: boolean, multiple = false) {
  const catalogs = [{ name: 'cosmic-admin', count: 140 }, ...(multiple ? [{ name: 'slack', count: 25 }] : [])]
  const rows = catalogs.map(({ name }) => ({ name, id: name, enabled: true, workspaceId: null } as AddonRow))
  const sets = catalogs.map(({ name, count }) => Array.from({ length: count }, (_, i) => ({
    name: 'tracker_lookup_' + i,
    exposed: name + '__tracker_lookup_' + i,
    description: 'read'.repeat(1000),
    inputSchema: { type: 'object' }
  })))
  const off = () => () => {}
  const store: ScopeStore & { onChange: typeof off } = {
    list: () => rows,
    status: () => Object.fromEntries(rows.map((row, i) => [row.id, { state: 'ready' as const, tools: sets[i].length, at: 1 }])),
    tools: id => ({ tools: sets[rows.findIndex(r => r.id === id)] }),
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
