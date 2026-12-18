import type { Look } from "../features/layout";
import { projectName } from "../../lib/paths";
import { normalizeProjectPath } from "../../lib/recents";
import { loadTabGroupColors, loadTabGroupCustomColors, loadTabGroupLogos, loadTabGroupMascots, resolveTabGroupLabel } from "../../lib/tabGroups";
import { moveSavedOrder, type MemberRef, type WorkspaceIdentity, type WorkspaceKey, type WorkspaceTab } from "../identity";

export type Row = {
  key: WorkspaceTab["key"];
  label: string;
  glyph: string;
  look?: Look;
  repoId?: string;
  detail?: string;
  offline: boolean;
  count: number;
  running: number;
};

/** Identity already folded linked copies and put each repo in its jobs.
 * Fall back to a native key only for a look the user already chose. */
export function workspaceRows(
  identity: WorkspaceIdentity,
  visible: ReadonlySet<string>,
  online: ReadonlySet<string>,
  counts: ReadonlyMap<WorkspaceKey, number>,
  labels: Record<string, string>,
  running?: ReadonlyMap<WorkspaceKey, number>,
): Row[] {
  const customized = new Set([
    ...Object.keys(loadTabGroupLogos()), ...Object.keys(loadTabGroupMascots()),
    ...Object.keys(loadTabGroupColors()), ...Object.keys(loadTabGroupCustomColors()),
  ]);
  const rows: Row[] = [];
  const names = new Set<string>();
  const repeated = new Set<string>();
  for (const tab of identity.tabs) {
    const group = tab.job ?? tab.code[0]!;
    const row = group.kind === "job" ? group.home ?? group.copies[0]! : group.leader;
    if (!visible.has(normalizeProjectPath(row.path))) continue;
    const label = tab.job || row.linkId ? tab.label : resolveTabGroupLabel(row.id, labels, tab.label);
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
      running: running?.get(tab.key) ?? 0,
    });
  }
  for (const row of rows) if (!repeated.has(row.label)) delete row.detail;
  return rows;
}

// Remember the opening positions even while a copy is missing. Only a new
// key needs a slot. Reading a thread or receiving a push never moves one.
export function workspaceOrder(
  previous: readonly WorkspaceKey[],
  rows: readonly Row[],
  identity: WorkspaceIdentity,
  activity: readonly { updatedAt: number; row: { workspace: MemberRef | null } }[],
): readonly WorkspaceKey[] {
  const known = previous.some(key => identity.moves.has(key)) ? moveSavedOrder(previous, identity.moves) : previous;
  const seen = new Set(known);
  const added = rows.filter(row => !seen.has(row.key));
  if (!added.length) return known;

  const latest = new Map<WorkspaceKey, number>();
  for (const { updatedAt, row } of activity) {
    if (!row.workspace) continue;
    for (const tab of identity.tabsFor(row.workspace)) {
      latest.set(tab.key, Math.max(latest.get(tab.key) ?? 0, updatedAt));
    }
  }
  added.sort((a, b) =>
    (latest.get(b.key) ?? 0) - (latest.get(a.key) ?? 0) ||
    a.label.localeCompare(b.label) || a.key.localeCompare(b.key),
  );
  return insertNewTabs(known, added.map(row => row.key));
}

// Pages can also list jobs without a visible tab. Keep those at the end.
export function inWorkspaceOrder<T>(order: readonly WorkspaceKey[], items: readonly T[], key: (item: T) => WorkspaceKey): T[] {
  const pending = new Map(items.map(item => [key(item), item]));
  const sorted: T[] = [];
  for (const address of order) {
    const item = pending.get(address);
    if (item !== undefined) sorted.push(item);
    pending.delete(address);
  }
  return [...sorted, ...pending.values()];
}

// An explicit order can mix jobs and repos. Keep its missing keys too:
// the window on another computer may still have those tabs.
export function tabOrder(saved: readonly WorkspaceKey[], opening: readonly WorkspaceKey[]): readonly WorkspaceKey[] {
  if (!saved.length) return opening;
  const known = new Set(saved);
  return insertNewTabs(saved, opening.filter(key => !known.has(key)));
}

// Each computer can deliver its list separately. Keep the existing mix
// and put new jobs after the last job, even if repos arrived first.
function insertNewTabs(known: readonly WorkspaceKey[], added: readonly WorkspaceKey[]) {
  if (!added.length) return known;
  const end = known.findLastIndex(key => key.startsWith("job:")) + 1;
  const jobs = added.filter(key => key.startsWith("job:"));
  const repos = added.filter(key => key.startsWith("code:"));
  return [...known.slice(0, end), ...jobs, ...known.slice(end), ...repos];
}

// As on the classic rail, only replace the slots that took part in the
// move. Hidden, overflow and absent members keep their places.
export function reorderSlots(order: readonly WorkspaceKey[], keys: readonly string[], next: readonly string[]) {
  const slots = new Set(keys);
  if (slots.size !== next.length || new Set(next).size !== next.length || next.some(key => !slots.has(key))) return order;
  const before = order.filter(key => slots.has(key));
  if (before.length !== keys.length || before.some((key, i) => keys[i] !== key)) return order;
  let index = 0;
  return order.map(key => slots.has(key) ? next[index++] as WorkspaceKey : key);
}
