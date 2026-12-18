/**
 * A proof's light or dark, seeded where the app keeps it: each workspace's
 * `scheme` in the workspace layout record (lib/workspaceScheme.ts), set over
 * the window's own link. The window follows the host's push, so no reload.
 *
 * `schemeSource` gives a page expression (a promise) for `page.eval`:
 * every job on every linked host takes `work`, every repo `code`, and
 * `keys` names single workspaces by their layout key (`workspaceKeyOf`).
 */
export type Theme = 'dark' | 'light'

export function schemeSource({ code, work, keys = {} }: { code?: Theme; work?: Theme; keys?: Record<string, Theme> }): string {
  return `(async () => {
    const registry = window.__docket.registry;
    const link = registry.primary();
    const by = { code: ${JSON.stringify(code ?? null)}, work: ${JSON.stringify(work ?? null)} };
    const schemes = {};
    // Every linked host's workspaces, each under its own wire id; the record lives on the window's own host.
    const hosts = by.code || by.work ? registry.links().filter((each) => each.connected) : [];
    for (const each of hosts) {
      const wire = each === link || ['local', 'web'].includes(each.environmentId)
        ? (await each.request('remote.status', {})).environmentId : each.environmentId;
      for (const row of await each.request('workspace.list')) {
        const job = row.kind === 'work';
        const value = job ? by.work : by.code;
        if (!value) continue;
        const key = job ? (row.sector ? 'job:' + row.sector : 'job:' + wire + ':' + row.id)
          : (row.linkId ? 'code:' + row.linkId : 'code:' + wire + ':' + row.id);
        schemes[key] = value;
      }
    }
    Object.assign(schemes, ${JSON.stringify(keys)});
    const at = Date.now();
    const workspaces = Object.fromEntries(Object.entries(schemes).map(([key, value]) => [key, { scheme: { value, at } }]));
    await link.request('workspaceLayout.set', { workspaceLayout: { workspaces } });
    localStorage.removeItem('docket.motion');
    return Object.keys(workspaces).length;
  })()`
}
