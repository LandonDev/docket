#!/usr/bin/env bun
// bun scripts/one-docket-tabs.ts /path/to/catalog.json
import { readFileSync } from "node:fs";
import type { HostKind } from "../src/shared/computerKind";
import type { WorkspaceLink } from "../src/shared/contract-work-links";
import type { WorkspaceMeta } from "../src/shared/domain";
import { workspaceIdentity, type WorkspaceTab } from "../src/renderer/src/oneDocket/identity";

// The database export omits git and createdAt and supplies its own environmentId.
type DumpWorkspace = Omit<WorkspaceMeta, "git" | "createdAt"> & Partial<Pick<WorkspaceMeta, "git" | "createdAt">>;

export type Computer = {
  environmentId?: string;
  "workspace.list": readonly DumpWorkspace[];
  "work.links.list"?: { links: readonly WorkspaceLink[] };
  "hosts.facts"?: {
    hosts: readonly { own?: boolean; environmentId: string; kind?: HostKind }[];
    order: readonly string[];
  };
};

export function tabsFromDump({ computers }: { computers: Record<string, Computer> }): readonly WorkspaceTab[] {
  const rows = Object.entries(computers).map(([key, data]) => ({
    key, data, id: data.environmentId ?? data["hosts.facts"]?.hosts.find((h) => h.own)?.environmentId ?? key,
  }));
  const box = rows.find((r) => r.key === "box");
  const primary = box ?? rows[0];
  if (!primary) return [];
  // "own" marks the answering host. Only kind says whose computer it is.
  const facts = primary.data["hosts.facts"];
  const mine = new Set(facts?.hosts.filter((h) => h.kind === "giver" || h.kind === "own").map((h) => h.environmentId));
  const ownOrder = [...new Set([...(facts?.order ?? []), ...mine])].filter((id) => mine.has(id));
  // The dump lacks work.get and the LifeOS directory. Use the answering copies for job names.
  const answering = new Set(rows.map((r) => r.id));
  return workspaceIdentity({
    primary: primary.id,
    box: box?.id ?? null,
    ownOrder,
    reachable: answering,
    workOn: answering,
    workspaces: rows.flatMap(({ data, id }) => data["workspace.list"].map((w) => ({
      ...w,
      environmentId: id,
      git: w.git ?? !!w.githubRepo,
      createdAt: w.createdAt ?? Number.MAX_SAFE_INTEGER,
    }))),
    links: rows.flatMap(({ data }) => data["work.links.list"]?.links ?? []),
  }).tabs;
}

if (import.meta.main) {
  const path = process.argv[2];
  if (!path) throw new Error("Usage: bun scripts/one-docket-tabs.ts /path/to/catalog.json");
  const tabs = tabsFromDump(JSON.parse(readFileSync(path, "utf8")));
  for (const tab of tabs) console.log(`${tab.job ? "job" : "code"}\t${tab.label}`);
}
