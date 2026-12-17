import { projectName } from "../../lib/paths";
import { normalizeProjectPath } from "../../lib/recents";
import { resolveTabGroupLabel } from "../../lib/tabGroups";
import type { WorkspaceIdentity, WorkspaceKey, WorkspaceTab } from "../identity";

export type Row = {
  key: WorkspaceTab["key"];
  label: string;
  glyph: string;
  detail?: string;
  offline: boolean;
  count: number;
};

/** Identity already folded linked copies and put each repo in its jobs.
 * Keep a copy's native id only for the rail's existing workspace glyph. */
export function workspaceRows(
  identity: WorkspaceIdentity,
  visible: ReadonlySet<string>,
  online: ReadonlySet<string>,
  counts: ReadonlyMap<WorkspaceKey, number>,
  labels: Record<string, string>,
): Row[] {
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
      glyph: row.id,
      detail: repos.join(", ") || row.sector || projectName(row.path),
      offline: group.kind === "job" ? !group.home : !group.copies.some(copy => online.has(copy.environmentId)),
      count: counts.get(tab.key) ?? 0,
    });
  }
  for (const row of rows) if (!repeated.has(row.label)) delete row.detail;
  return rows;
}
