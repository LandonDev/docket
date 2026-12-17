#!/usr/bin/env bun
// bun scripts/one-docket-tabs.ts /path/to/catalog.json
import { readFileSync } from "node:fs";
import type { WorkspaceLink } from "../src/shared/contract-work-links";
import type { WorkspaceMeta } from "../src/shared/domain";
import { workspaceIdentity, type WorkspaceTab } from "../src/renderer/src/oneDocket/identity";

export type Computer = {
  "workspace.list": readonly WorkspaceMeta[];
  "work.links.list": { links: readonly WorkspaceLink[] };
  "hosts.facts": { hosts: readonly { own?: boolean; environmentId: string }[]; order: readonly string[] };
};

export function tabsFromDump({ computers }: { computers: Record<string, Computer> }): readonly WorkspaceTab[] {
  const rows = Object.entries(computers).map(([key, data]) => ({
    key, data, id: data["hosts.facts"].hosts.find((h) => h.own)?.environmentId ?? key,
  }));
  const box = rows.find((r) => r.key === "box");
  const primary = box ?? rows[0];
  if (!primary) return [];
  // The proof contains list replies from his own computers, no work.get
  // or LifeOS directory. Use the answering copies for fallback job names.
  const answering = new Set(rows.map((r) => r.id));
  return workspaceIdentity({
    primary: primary.id,
    box: box?.id ?? null,
    ownOrder: [...primary.data["hosts.facts"].order, ...answering],
    reachable: answering,
    workOn: answering,
    workspaces: rows.flatMap(({ data, id }) => data["workspace.list"].map((w) => ({ ...w, environmentId: id }))),
    links: rows.flatMap(({ data }) => data["work.links.list"].links),
  }).tabs;
}

if (import.meta.main) {
  const path = process.argv[2];
  if (!path) throw new Error("Usage: bun scripts/one-docket-tabs.ts /path/to/catalog.json");
  const tabs = tabsFromDump(JSON.parse(readFileSync(path, "utf8")));
  for (const tab of tabs) console.log(`${tab.job ? "job" : "code"}\t${tab.label}`);
}
