import type { ProjectMeta } from "../../../lib/tcserver/types";
import type { WorkspaceIdentity } from "../../identity";
import type { Ask, Made } from "./model";
import type { ResourcesPlace } from "./place";

/** Every copy of a tab (its job and its repos), asked as its own computer names it. */
export function placeAsks(identity: Pick<WorkspaceIdentity, "tabs">, place: Pick<ResourcesPlace, "tab">): Ask[] {
  const tab = identity.tabs.find((each) => each.key === place.tab);
  if (!tab) return [];
  const groups = [tab.job, ...tab.code].filter((g) => !!g);
  const seen = new Set<string>();
  const asks: Ask[] = [];
  for (const group of groups) {
    for (const copy of group.copies) {
      const key = copy.environmentId + "\u0000" + copy.id;
      if (seen.has(key)) continue;
      seen.add(key);
      asks.push({ environmentId: copy.environmentId, scope: { workspace: copy.id } });
    }
  }
  return asks;
}

/** A master's computer, and every computer that holds a thread of its batch. */
export function masterAsks(masterId: string, environmentId: string, metas: readonly { masterId?: string | null; environmentId: string }[]): Ask[] {
  const hosts = new Set([environmentId]);
  for (const meta of metas) if (meta.masterId === masterId) hosts.add(meta.environmentId);
  return [...hosts].map((env) => ({ environmentId: env, scope: { master: masterId } }));
}

const SEP = "\u0001";

/**
 * The names a row's house can take, as one string: the masters (a thread that is one, or that a thread names as its
 * master) and the projects, each with its computer. A session push that changes no such name leaves it equal, so
 * the screen's `houseOf` and every row stay as they were.
 */
export function houseKey(
  metas: readonly { id: string; environmentId: string; title: string; isMaster?: boolean; masterId?: string | null }[],
  projects: readonly Pick<ProjectMeta, "id" | "environmentId" | "name">[],
): string {
  const named = new Set<string>();
  for (const m of metas) if (m.masterId) named.add(m.environmentId + SEP + m.masterId);
  const parts: string[] = [];
  for (const m of metas) if (m.isMaster || named.has(m.environmentId + SEP + m.id)) parts.push(["m", m.environmentId, m.id, m.title || "Untitled thread"].join(SEP));
  for (const p of projects) parts.push(["p", p.environmentId, p.id, p.name].join(SEP));
  return parts.sort().join("\u0000");
}

/** Where a row is housed, said in a wider scope: its master's name, else its project's, else nothing. */
export function houseOfKey(key: string): (row: Pick<Made, "house" | "environmentId">) => string | null {
  const names = new Map<string, string>();
  for (const part of key ? key.split("\u0000") : []) {
    const [kind, env, id, name] = part.split(SEP);
    names.set([kind, env, id].join(SEP), name ?? "");
  }
  return (row) => {
    const { masterId, projectId } = row.house;
    return (masterId && names.get(["m", row.environmentId, masterId].join(SEP))) || (projectId && names.get(["p", row.environmentId, projectId].join(SEP))) || null;
  };
}
