import { CatalogHostSchema, type CatalogChange, type WorkspaceCatalog } from "@shared/contract-oneDocket";
import { keyOf, type CatalogKey } from "@shared/oneDocket/identity";
import type { CatalogHost, CatalogSnapshot, WorkspaceCopy } from "../catalog/types";

export type Workspace = WorkspaceCatalog["workspaces"][number];
export type Project = WorkspaceCatalog["projects"][number];
export type Row = Workspace | Project;

export const same = (a: CatalogKey, b: CatalogKey) => keyOf(a) === keyOf(b);
export const usable = (host: CatalogHost) =>
  host.state === "online" && !host.denied && !host.provisional && CatalogHostSchema.safeParse(host.host).success;

export function owner(snapshot: CatalogSnapshot, copy: WorkspaceCopy) {
  return snapshot.hosts.find((h) => h.host === copy.host && h.environmentId === copy.environmentId && usable(h));
}

// Projects in other workspaces and archived rows still occupy their slots.
function swap<T extends Row>(rows: T[], row: Row, other: Row) {
  const keys = rows.map((r) => r.key);
  const a = rows.indexOf(row as T),
    b = rows.indexOf(other as T);
  if (a < 0 || b < 0) throw new Error("The list changed. Choose the row again.");
  [keys[a], keys[b]] = [keys[b], keys[a]];
  return keys as T["key"][];
}

export function reorder(layout: WorkspaceCatalog, row: Row, other: Row): CatalogChange {
  return "workspaceKey" in row
    ? { type: "project.order", keys: swap(layout.projects, row, other) }
    : { type: "workspace.order", keys: swap(layout.workspaces, row, other) };
}

export function patch(row: Row, fields: Partial<Pick<Row, "label" | "archived" | "defaultHost" | "repoKeys">>): CatalogChange {
  return "workspaceKey" in row
    ? { type: "project.update", key: row.key, patch: fields }
    : { type: "workspace.update", key: row.key, patch: fields };
}

// A repo can have several parents. Only its own source row must retain it.
export function repositories(layout: WorkspaceCatalog, snapshot: CatalogSnapshot, row: Row) {
  const parent = "workspaceKey" in row ? row.workspaceKey : row.key;
  const members = new Set(row.repoKeys?.map(keyOf));
  const options = "workspaceKey" in row ? (layout.workspaces.find((w) => same(w.key, parent))?.repoKeys ?? []) : null;
  const native = new Map(snapshot.repos.map((r) => [keyOf(r.key), r]));
  const children = new Map<string, string[]>();
  if (!options)
    for (const p of layout.projects) {
      if (!same(p.workspaceKey, parent)) continue;
      for (const repo of p.repoKeys ?? []) {
        const id = keyOf(repo);
        const names = children.get(id) ?? [];
        names.push(p.label);
        children.set(id, names);
      }
    }
  return layout.aliases.flatMap(({ source, key }) => {
    if (source[0] !== "repo" && source[0] !== "repoLocal") return [];
    const id = keyOf(source);
    if (options && !options.some((r) => same(r, source))) return [];
    const repo = native.get(id);
    const names = children.get(id);
    const label = repo?.label ?? layout.workspaces.find((w) => same(w.key, key))?.label ?? "Unavailable";
    const locations = repo?.copies.map((c) => snapshot.hosts.find((h) => h.host === c.host)?.name ?? c.host).join(", ");
    const reason = same(key, row.key)
      ? "Source repo"
      : names?.length
        ? "Remove from " + names.join(", ") + " first"
        : !repo && !members.has(id)
          ? "Unavailable"
          : "";
    return [{ source, id, label, locations, reason }];
  });
}

export function unbound(snapshot: CatalogSnapshot) {
  const bound = new Set(snapshot.aliases.map((a) => keyOf(a.source)));
  const candidates = new Map([...snapshot.workspaces, ...snapshot.repos].map((w) => [keyOf(w.key), w]));
  return [...candidates.values()].filter(
    (w) => w.key[0] !== "workspace" && !bound.has(keyOf(w.key)) && w.copies.some((c) => owner(snapshot, c)),
  );
}

export function newProjects(layout: WorkspaceCatalog, snapshot: CatalogSnapshot, parent: Workspace) {
  const source = layout.aliases.find((a) => same(a.key, parent.key))?.source;
  if (!source) return [];
  const changes: Extract<CatalogChange, { type: "project.create" }>[] = [];
  for (const project of snapshot.projects) {
    const k = project.key;
    if (
      !same(project.workspaceKey, source) ||
      project.lifeosProjectId ||
      project.kind === "lifeos" ||
      k[0] === "catalogProject" ||
      k[0] === "lifeos"
    )
      continue;
    const key: NonNullable<(typeof changes)[number]["source"]> = k[0] === "projectLocal" ? [...k] : ["project", [...k[1]], k[2]];
    changes.push({
      type: "project.create",
      workspaceKey: parent.key,
      label: project.label,
      source: key,
      repoKeys: parent.repoKeys?.filter((repo) => project.repoKeys.some((r) => same(r, repo))),
    });
  }
  return changes;
}
