import { z } from "zod";
import { keyOf, type CatalogKey, type ProjectKey, type RepoKey } from "@shared/oneDocket/identity";
import type { CatalogProject, CatalogSnapshot, CatalogWorkspace } from "./types";

// 07 validates ownership and revision on the box. Only consume the fields needed
// for display. No shared record may supply a checkout, host state or Work link.
const id = z.string().min(1).max(200);
const repo = z.union([z.tuple([z.literal("repo"), id]), z.tuple([z.literal("repoLocal"), id, id])]);
const workspace = z.tuple([z.literal("workspace"), id]);
const project = z.tuple([z.literal("catalogProject"), id]);
const nativeWorkspace = z.union([repo, z.tuple([z.literal("job"), id, id])]);
const nativeProject = z.union([
  z.tuple([z.literal("projectLocal"), id, id]),
  z.tuple([z.literal("project"), repo, id]),
  z.tuple([z.literal("lifeos"), id, id, id]),
]);
const fields = { label: z.string().min(1).max(500), archived: z.boolean().optional() };
const schema = z.object({
  version: z.literal(1),
  revision: z.number().int().nonnegative().safe(),
  workspaces: z.array(z.object({ ...fields, key: workspace, repoKeys: z.array(repo).max(500).optional() })).max(5000),
  projects: z.array(z.object({ ...fields, key: project, workspaceKey: workspace, repoKeys: z.array(repo).max(500).optional() })).max(20000),
  aliases: z.array(z.union([z.object({ source: nativeWorkspace, key: workspace }), z.object({ source: nativeProject, key: project })])).max(50000),
});
export type SharedCatalog = z.input<typeof schema>;

export function applyShared(native: CatalogSnapshot, value: unknown): CatalogSnapshot {
  const parsed = schema.safeParse(value);
  if (!parsed.success) return native;
  const shared = parsed.data;
  if (shared.revision === 0 && !shared.workspaces.length && !shared.projects.length && !shared.aliases.length) return native;
  const placed = new Map<string, CatalogWorkspace>();
  const projects = new Map<string, CatalogProject>();
  const nativeRows = new Map([...native.workspaces, ...native.repos, ...native.projects].map((r) => [keyOf(r.key), r]));
  const canonical = new Map(native.aliases.map((a) => [keyOf(a.source), a.key]));
  const bindings = new Map<string, CatalogKey>();
  const sources = new Map<string, Map<string, CatalogKey>>();
  for (const alias of shared.aliases) {
    const from = keyOf(alias.source);
    const nativeKey = canonical.get(from) ?? alias.source;
    const source = keyOf(nativeKey);
    const key = keyOf(alias.key);
    const prior = bindings.get(source);
    if (prior && keyOf(prior) !== key) return native;
    bindings.set(source, alias.key);
    if (!sources.has(key)) sources.set(key, new Map());
    sources.get(key)!.set(source, nativeKey);
  }
  const members = (key: CatalogKey): (CatalogWorkspace | CatalogProject)[] =>
    [...(sources.get(keyOf(key))?.keys() ?? [])].flatMap((s) => nativeRows.get(s) ?? []);
  const projectKeys = new Map<string, ProjectKey[]>();
  for (const row of shared.workspaces) {
    const id = keyOf(row.key);
    if (placed.has(id)) return native;
    const rows = members(row.key).filter((r): r is CatalogWorkspace => "job" in r);
    const jobs = rows.filter((w) => w.job);
    if (jobs.length > 1) return native;
    const keys: ProjectKey[] = [];
    projectKeys.set(id, keys);
    // Catalog membership is independent of the job's current explicit links.
    // An offline source may have no rows yet. Keep its identity without inventing a copy.
    const repoKeys = row.repoKeys ?? [...(sources.get(id)?.values() ?? [])].filter((k): k is RepoKey => k[0] === "repo" || k[0] === "repoLocal");
    const copies = rows.flatMap((w) => w.copies);
    placed.set(id, {
      ...row,
      job: jobs[0]?.job ?? null,
      repoKeys,
      copies,
      projectKeys: keys,
      state: rows.find((w) => w.state === "online")?.state ?? rows[0]?.state ?? "offline",
    });
  }
  for (const row of shared.projects) {
    const id = keyOf(row.key);
    const parent = placed.get(keyOf(row.workspaceKey));
    if (!parent || projects.has(id)) return native;
    const allowed = new Set(parent.repoKeys.map(keyOf));
    const repoKeys: RepoKey[] = row.repoKeys ?? [];
    if (repoKeys.some((k) => !allowed.has(keyOf(k)))) return native;
    const rows = members(row.key).filter((r): r is CatalogProject => "kind" in r);
    for (const source of rows) {
      const bound = bindings.get(keyOf(source.workspaceKey));
      if (!bound || keyOf(bound) !== keyOf(parent.key)) return native;
    }
    projects.set(id, { ...row, kind: "catalog", copies: rows.flatMap((r) => r.copies), repoKeys, lifeosProjectId: null });
    projectKeys.get(keyOf(parent.key))!.push(row.key);
  }
  for (const key of sources.keys()) if (!projects.has(key) && !placed.has(key)) return native;
  const unbound = (row: { key: CatalogKey }): boolean => !bindings.has(keyOf(row.key));
  for (const p of native.projects.filter(unbound)) {
    const parent = bindings.get(keyOf(p.workspaceKey));
    if (parent) projectKeys.get(keyOf(parent))?.push(p.key);
  }
  return {
    ...native,
    revision: shared.revision,
    nativeProjects: native.projects,
    workspaces: [...placed.values(), ...native.workspaces.filter(unbound)],
    projects: [...projects.values(), ...native.projects.filter(unbound)],
    aliases: [...shared.aliases, ...native.aliases.map((a) => ({ source: a.source, key: bindings.get(keyOf(a.key)) ?? a.key }))],
  };
}
