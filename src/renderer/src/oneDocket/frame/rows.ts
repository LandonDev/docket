import { refKey, type WorkspaceRef } from "../navigation/routes";
import type { CatalogSnapshot } from "../ports";

export type Row = {
  target: WorkspaceRef;
  label: string;
  glyph: string;
  hostName: string;
  environmentId?: string;
  offline: boolean;
  count: number;
  choices?: Row[];
};

/** Only the catalog can join checkouts. Keep direct repo entry even for a job's linked repos. */
export function groupedRows(native: Row[], catalog: CatalogSnapshot | undefined, active: string): Row[] {
  if (!catalog) return native;
  const remaining = new Map(native.map((row) => [refKey(row.target), row]));
  const rows: Row[] = [];
  for (const group of [...catalog.workspaces, ...(catalog.repos ?? [])]) {
    const choices: Row[] = [];
    for (const copy of group.copies) {
      const key = refKey(copy);
      const row = remaining.get(key);
      if (row && remaining.delete(key)) choices.push(row);
    }
    const chosen = choices.find((row) => refKey(row.target) === active) ?? choices[0];
    if (!chosen || group.archived) continue;
    rows.push({
      ...chosen,
      label: group.label,
      offline: choices.every((c) => c.offline),
      count: choices.reduce((n, c) => n + c.count, 0),
      choices: choices.length > 1 ? choices : undefined,
    });
  }
  return rows.concat([...remaining.values()]);
}
