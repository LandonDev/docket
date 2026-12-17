import { projectName } from "../../lib/paths";
import { normalizeProjectPath } from "../../lib/recents";
import { loadTabGroupColors, loadTabGroupCustomColors, loadTabGroupLogos, loadTabGroupMascots, resolveTabGroupLabel } from "../../lib/tabGroups";
import type { MemberRef, WorkspaceIdentity, WorkspaceKey, WorkspaceTab } from "../identity";

export type Row = {
  key: WorkspaceTab["key"];
  label: string;
  glyph: string;
  repoId?: string;
  detail?: string;
  offline: boolean;
  count: number;
};

/** Identity already folded linked copies and put each repo in its jobs.
 * Fall back to a native key only for a look the user already chose. */
export function workspaceRows(
  identity: WorkspaceIdentity,
  visible: ReadonlySet<string>,
  online: ReadonlySet<string>,
  counts: ReadonlyMap<WorkspaceKey, number>,
  labels: Record<string, string>,
  activity: readonly { updatedAt: number; row: { workspace: MemberRef | null } }[] = [],
): Row[] {
  const customized = new Set([
    ...Object.keys(loadTabGroupLogos()), ...Object.keys(loadTabGroupMascots()),
    ...Object.keys(loadTabGroupColors()), ...Object.keys(loadTabGroupCustomColors()),
  ]);
  const latest = new Map<WorkspaceKey, number>();
  for (const { updatedAt, row } of activity) {
    if (!row.workspace) continue;
    for (const tab of identity.tabsFor(row.workspace)) {
      latest.set(tab.key, Math.max(latest.get(tab.key) ?? 0, updatedAt));
    }
  }
  const rows: Row[] = [];
  const names = new Set<string>();
  const repeated = new Set<string>();
  for (const tab of identity.tabs) {
    const group = tab.job ?? tab.code[0]!;
    const row = group.kind === "job" ? group.home ?? group.copies[0]! : group.leader;
    if (!visible.has(normalizeProjectPath(row.path))) continue;
    const label = tab.job ? tab.label : resolveTabGroupLabel(row.id, labels, tab.label);
    if (names.has(label)) repeated.add(label);
    names.add(label);
    const repos = tab.code.map(code => code.leader.githubRepo || projectName(code.path));
    rows.push({
      key: tab.key,
      label,
      glyph: customized.has(tab.key) ? tab.key : group.copies.find(copy => customized.has(copy.id))?.id ?? tab.key,
      repoId: group.kind === "code" ? row.id : undefined,
      detail: repos.join(", ") || row.sector || projectName(row.path),
      offline: group.kind === "job" ? !group.home : !group.copies.some(copy => online.has(copy.environmentId)),
      count: counts.get(tab.key) ?? 0,
    });
  }
  for (const row of rows) if (!repeated.has(row.label)) delete row.detail;
  return rows.sort((a, b) =>
    Number(b.key.startsWith("job:")) - Number(a.key.startsWith("job:")) ||
    (latest.get(b.key) ?? 0) - (latest.get(a.key) ?? 0) ||
    a.label.localeCompare(b.label) || a.key.localeCompare(b.key),
  );
}
