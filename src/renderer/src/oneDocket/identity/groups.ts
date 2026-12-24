/**
 * ProjectRail folds every row before it separates Work from code. A stale
 * linkId on a Work row can therefore make it lead a code group there.
 * Here only code enters linkIndex. Jobs group by sector even before the
 * linker clears an old stamp (F1 in shared/projectLinks.ts).
 */
import { jobKeyOf, soloCodeKey } from "@shared/workspaceKey";
import { aliasKeys, linkIndex } from "../../lib/linkedRail";
import type { WorkspaceMeta } from "../../lib/tcserver/types";

export type CodeKey = `code:${string}`;
export type JobKey = `job:${string}`;
export type WorkspaceKey = CodeKey | JobKey | "chats" | "workChats";
export type MemberRef = { host: string; workspaceId: string };

export type Computers = {
  /** Window environment IDs, as used by workspaceStore and workSwitch.hosts(). */
  primary: string;
  box: string | null;
  ownOrder: readonly string[];
  workOn: ReadonlySet<string>;
  /** An open connection. A remembered switch alone cannot serve a page. */
  reachable: ReadonlySet<string>;
  /** Window ID → wire ID, in particular for "local" and "web". */
  hostIds?: ReadonlyMap<string, string>;
};

export type GroupInput = Computers & {
  workspaces: readonly WorkspaceMeta[];
  sectors?: readonly { key: string; label: string; archivedAt?: number | null }[];
};

type Group = {
  label: string;
  copies: readonly WorkspaceMeta[];
};
export type CodeGroup = Group & {
  kind: "code";
  key: CodeKey;
  leader: WorkspaceMeta;
  path: string;
};
export type JobGroup = Group & {
  kind: "job";
  key: JobKey;
  home: WorkspaceMeta | null;
  /** He archived its sector: the job keeps its tab and its threads, and no list offers it for a new one. */
  retired?: true;
};
export type WorkspaceGroup = CodeGroup | JobGroup;

// The key's parts are the host's too (@shared/workspaceKey): Away asks a host by this key.
const singleCodeKey = soloCodeKey;
const codeKey = (row: WorkspaceMeta, host: string): CodeKey =>
  row.linkId ? `code:${row.linkId}` : singleCodeKey(host, row.id);
const jobKey: (row: WorkspaceMeta, host: string) => JobKey = jobKeyOf;

export function workspaceKey(row: WorkspaceMeta, host = row.environmentId): CodeKey | JobKey {
  if (row.kind === "work") return jobKey(row, host);
  return codeKey(row, host);
}

/** The caller supplies only the owner's computers (giver or own) in ownOrder. */
export function jobHome(copies: readonly WorkspaceMeta[], computers: Computers): WorkspaceMeta | null {
  const { box, primary, ownOrder, workOn, reachable } = computers;
  const order = [box, primary, ...ownOrder];
  // A mark names the wire host, even when this window calls it "local".
  // A stand-in cannot serve the job if its home is missing or the marks disagree.
  const marks = new Set(copies.flatMap((w) =>
    w.kind === "work" && w.home && order.includes(w.environmentId) ? [w.home] : [],
  ));
  if (marks.size > 1) return null;
  for (const env of order) {
    if (env === null || !workOn.has(env) || !reachable.has(env)) continue;
    if (marks.size && !marks.has(computers.hostIds?.get(env) ?? env)) continue;
    const copy = copies.find((w) => w.kind === "work" && w.environmentId === env && !w.home);
    if (copy) return copy;
  }
  return null;
}

const memberId = ({ host, workspaceId }: MemberRef): string => JSON.stringify([host, workspaceId]);

/** Scope native ids for the rail, which indexes by bare id. Reserve each
 * stamp for the oldest copy per computer even before a second one arrives. */
function codeRail(rows: readonly WorkspaceMeta[], primary: string) {
  const idOf = (w: WorkspaceMeta): string => JSON.stringify([w.id, w.environmentId]);
  const slot = (w: WorkspaceMeta): string => JSON.stringify([w.environmentId, w.linkId]);
  const code = rows.filter((w) => w.kind !== "work");
  const oldest = new Map<string, WorkspaceMeta>();
  for (const w of code) {
    if (!w.linkId) continue;
    const prev = oldest.get(slot(w));
    if (!prev || w.createdAt < prev.createdAt || (w.createdAt === prev.createdAt && w.id < prev.id)) {
      oldest.set(slot(w), w);
    }
  }
  const original = new Map(code.map((w) => [idOf(w), w]));
  const rail = code.map((w) => ({
    ...w, id: idOf(w), linkId: oldest.get(slot(w)) === w ? w.linkId : null,
  }));
  const { copies } = linkIndex(rail, primary);
  const aliases = aliasKeys(rail, primary);
  return (w: WorkspaceMeta, host: string): CodeGroup => {
    const id = idOf(w);
    const leader = original.get(aliases.workspaceId(id))!;
    return {
      kind: "code",
      key: oldest.get(slot(w)) === w ? codeKey(w, host) : singleCodeKey(host, w.id),
      label: leader.name,
      leader,
      path: leader.path,
      copies: copies.get(id)?.map((copy) => original.get(copy.id)!) ?? [w],
    };
  };
}

export type WorkspaceGroups = {
  groups: ReadonlyMap<CodeKey | JobKey, WorkspaceGroup>;
  moves: ReadonlyMap<WorkspaceKey, CodeKey | JobKey>;
  wireHost(host: string): string;
  groupFor(ref: MemberRef): WorkspaceGroup | undefined;
};

export function workspaceGroups(input: GroupInput): WorkspaceGroups {
  const { workspaces, primary, hostIds, sectors } = input;
  const wireHost = (host: string): string => hostIds?.get(host) ?? host;
  const codeGroup = codeRail(workspaces, primary);
  const jobs = new Map<JobKey, WorkspaceMeta[]>();
  const groups = new Map<CodeKey | JobKey, WorkspaceGroup>();
  const byMember = new Map<string, WorkspaceGroup>();
  const moves = new Map<WorkspaceKey, CodeKey | JobKey>();
  for (const w of workspaces) {
    const host = wireHost(w.environmentId);
    if (w.kind === "work") {
      const key = jobKey(w, host);
      const beforeHello = jobKey(w, w.environmentId);
      if (beforeHello !== key) moves.set(beforeHello, key);
      const copies = jobs.get(key) ?? [];
      copies.push(w);
      jobs.set(key, copies);
      continue;
    }
    if (byMember.has(memberId({ host, workspaceId: w.id }))) continue;
    const group = codeGroup(w, host);
    groups.set(group.key, group);
    for (const copy of group.copies) {
      const host = wireHost(copy.environmentId);
      byMember.set(memberId({ host, workspaceId: copy.id }), group);
      const solo = singleCodeKey(host, copy.id);
      if (group.key !== solo) moves.set(solo, group.key);
      // Hello and the linker can arrive in either order. Move straight to the current key.
      if (host !== copy.environmentId) moves.set(singleCodeKey(copy.environmentId, copy.id), group.key);
    }
  }
  for (const [key, copies] of jobs) {
    const home = jobHome(copies, input);
    const row = home ?? copies[0];
    const sector = sectors?.find((s) => s.key === row.sector);
    const label = sector?.label ?? row.name;
    const group: JobGroup = { kind: "job", key, label, copies, home, ...(sector?.archivedAt != null ? { retired: true as const } : {}) };
    groups.set(key, group);
    for (const w of copies) byMember.set(memberId({ host: wireHost(w.environmentId), workspaceId: w.id }), group);
  }
  function groupFor({ host, workspaceId }: MemberRef): WorkspaceGroup | undefined {
    return byMember.get(memberId({ host: wireHost(host), workspaceId }));
  }
  return { groups, moves, wireHost, groupFor };
}
