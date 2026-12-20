import { Archive, Eye, ListChecks, ListPlus, MessageSquarePlus, Pause, Play, Square } from "../../../chrome/icons";
import type { MenuRow } from "../../../chrome/menuRows";
import type { EnvironmentStatus } from "../../../lib/connection/types";
import { pairWorkspaces, partnersOf } from "../../../lib/projectPairs";
import type { BatchState } from "@server/shared/contract-batch";
import type { ProjectMeta, SessionMeta } from "../../../lib/tcserver/types";
import type { SessionBatchResult } from "@server/shared/contract";
import { hasRunningTurn, type BatchAction } from "../../../lib/threadBatch";
import { THREAD_MENU_ICONS } from "../threadTypes";
import { sessionScopeOf } from "@shared/work/ids";

/**
 * The board's title-bar actions (docs/LAYOUT.md "Master"), pure: which
 * rows each switch reaches on every host, the menu's rows, the archive
 * confirm's copy, how an archive is split between the master's host and
 * the others, which hosts the add sheet offers and which of the project's
 * threads, on any host, the batch may adopt. The server decides the actual
 * set (`batch.archive`, `batch.adopt`); the counts here are what the
 * person reads before confirming.
 */

export type ArchiveWhich = "done" | "all";

/** What the host says of its batch that Archive done reads. */
export type BatchDone = Pick<BatchState, "done" | "blocked">;

/** A window's slot for a host ("local" for its own machine) as that host's own id; the slot itself where no one says. */
export type HostIdOf = (slot: string) => string;

/** Is this id (bare on the master's host, `<env>:<id>` on another) the row's? The host writes its own id for `<env>`,
 *  which is not this window's slot for a machine it calls "local": `hostIdOf` reads the row's slot as the host does. */
export const names = (id: string, meta: Pick<SessionMeta, "id" | "environmentId">, hostIdOf?: HostIdOf): boolean =>
  id === meta.id || id === `${meta.environmentId}:${meta.id}` || (!!hostIdOf && id === `${hostIdOf(meta.environmentId)}:${meta.id}`);

/** The rows Archive done takes: the ones the host counts done
 *  (`BatchState.done`, batch.ts's rule: done, or idle on a completed turn
 *  with no failure). An older host sends no list: then done or idle, less
 *  the child the batch's `blocked` names (one idle on a turn it never
 *  completed). A stopped or errored row stays either way. */
/** The count he sees is the host's eligibility list: the live pushed list merged with the press-time read
 *  (`batch.done`), never a frozen answer that hides a newer push (I R12-S1; the selection the same, R11-O1). The
 *  host re-checks eligibility at the act, so the union never archives more than it allows. */
export function mergeDone(batch: BatchDone | null | undefined, fresh: readonly string[] | null): BatchDone | null | undefined {
  if (!fresh) return batch;
  return { blocked: batch?.blocked ?? null, done: [...new Set([...(batch?.done ?? []), ...fresh])] };
}

export function doneRows<T extends { meta: Pick<SessionMeta, "id" | "environmentId" | "status"> }>(rows: readonly T[], batch?: BatchDone | null, hostIdOf?: HostIdOf): T[] {
  const listed = batch?.done;
  if (listed) return rows.filter((r) => listed.some((id) => names(id, r.meta, hostIdOf)));
  const blocked = batch?.blocked?.sessionId;
  return rows.filter((r) => (r.meta.status === "idle" || r.meta.status === "done") && !(blocked && names(blocked, r.meta, hostIdOf)));
}

/** The rows Resume all takes. */
export function pausedRows<T extends { meta: Pick<SessionMeta, "status"> }>(rows: readonly T[]): T[] {
  return rows.filter((r) => r.meta.status === "paused");
}

/** The rows Pause all takes: a running turn anywhere in their tree (the
 *  fleet switches' rule, lib/threadBatch.ts). */
export function pausableRows<T extends { meta: SessionMeta }>(rows: readonly T[]): T[] {
  return rows.filter((r) => hasRunningTurn(r.meta));
}

/** The ⋯ menu: the fleet switches for this batch, a row with nothing to act on disabled; the local Updates choice
 *  (Classic's: `updates` null leaves it out, as One Docket's page, whose header shows or hides its work log); then, for
 *  a key that may set them, the batch's steps ("When done…", the rules dialog: the board itself shows a step only while
 *  it runs or once it failed). */
export function boardMenuItems(counts: { pausable: number; paused: number; done: number; all: number }, may: { rules?: boolean } = {}, updates: boolean | null = true): MenuRow[] {
  const tail: MenuRow[] = [
    ...(updates === null ? [] : [{ kind: "item", id: "updates", label: updates ? "Hide updates" : "Show updates", icon: Eye } as const]),
    ...(may.rules ? [{ kind: "item", id: "rules", label: "When done…", icon: ListChecks } as const] : []),
  ];
  return [
    { kind: "item", id: "pause", label: "Pause all…", icon: Pause, disabled: counts.pausable === 0 },
    { kind: "item", id: "resume", label: "Resume all", icon: Play, disabled: counts.paused === 0 },
    { kind: "sep" },
    { kind: "item", id: "archive-done", label: "Archive done…", icon: Archive, disabled: counts.done === 0 },
    { kind: "item", id: "archive-all", label: "Archive all…", icon: Archive, disabled: counts.all === 0 },
    ...(tail.length ? [{ kind: "sep" } as const, ...tail] : []),
  ];
}

/** The + menu: a new thread, or one the project already has; a row the key may not use is not drawn
 *  (the thread menu's batch-new and batch-adopt, one name each). Then, for a key that may send the master a
 *  message, the two orders that start many: Plan each… and Build each… (boardOrders.ts `eachWords`). */
export function addMenuItems(candidates: number, may: { create: boolean; adopt: boolean; order?: boolean } = { create: true, adopt: true }): MenuRow[] {
  const adds: MenuRow[] = [
    ...(may.create ? [{ kind: "item", id: "new", label: "New batch thread…", icon: MessageSquarePlus } as const] : []),
    ...(may.adopt ? [{ kind: "item", id: "adopt", label: "Add existing thread…", icon: ListPlus, disabled: candidates === 0 } as const] : []),
  ];
  if (!may.order) return adds;
  return [
    ...adds,
    ...(adds.length ? [{ kind: "sep" } as const] : []),
    { kind: "item", id: "plan-each", label: "Plan each…", icon: THREAD_MENU_ICONS.planning },
    { kind: "item", id: "build-each", label: "Build each…", icon: THREAD_MENU_ICONS.implementation },
  ];
}

const SELECTION_ROWS: readonly { action: BatchAction; label: string; icon: typeof Pause }[] = [
  { action: "pause", label: "Pause…", icon: Pause },
  { action: "resume", label: "Resume", icon: Play },
  { action: "stop", label: "Stop…", icon: Square },
];

/** A right-click on one of several selected rows: the fleet switches over the selection, as the bar at the board's
 *  foot has them. A switch with nothing to act on is disabled; all are held while every host of theirs is away.
 *  Archive done is not here (I R14-S1): it is the batch's own act — the host's whole eligibility list, wider than
 *  any selection — so it lives in Batch actions alone, where its count means what it says. */
export function selectionMenuItems(counts: Record<BatchAction, number>, held: string | null = null): MenuRow[] {
  return SELECTION_ROWS.map(({ action, label, icon }) => ({
    kind: "item",
    id: `selection:${action}`,
    label,
    icon,
    ...(held ? { disabled: true, reason: held } : counts[action] === 0 ? { disabled: true } : {}),
  }));
}

/** The switch a pick in the selection's menu names, or null. */
export function selectionPick(pick: string): BatchAction | null {
  return SELECTION_ROWS.find(({ action }) => pick === `selection:${action}`)?.action ?? null;
}

const threads = (n: number) => (n === 1 ? "thread" : "threads");

/** The archive confirm: the live count in the title, what happens in the body. No clean-up clause (I R15):
 *  a batch archive never deletes anything. */
export function archiveCopy(which: ArchiveWhich, count: number): { title: string; body: string; confirmLabel: string } {
  const title = which === "done" ? `Archive ${count} done ${threads(count)}?` : `Archive all ${count} ${threads(count)}?`;
  const body =
    which === "done"
      ? "The master stays."
      : "Running threads stop first; the master stays.";
  return { title, body, confirmLabel: `Archive ${count}` };
}

/**
 * The project's unarchived root threads, on any host, that are in no batch
 * and are no master themselves, oldest first. On another host the project
 * is its paired copy (`pairedProjectIds`: the same repo, else the same
 * folder name, lib/projectPairs.ts), so a thread there has that copy's id.
 * A Work master with no project (a Work chat of a job, or one in Work
 * Chats) is offered its own job's Work threads with no project, on its
 * host; the host's fence judges each one again (work/scope.ts `batchMayHold`).
 */
export function adoptCandidates(
  metas: readonly SessionMeta[],
  master: Pick<SessionMeta, "id" | "environmentId" | "projectId" | "workspaceId" | "scope">,
  pairedProjectIds: ReadonlySet<string> = new Set(),
): SessionMeta[] {
  const job = !master.projectId && sessionScopeOf(master) === "work";
  if (!master.projectId && !job) return [];
  const projectIds = new Set([master.projectId, ...pairedProjectIds]);
  return metas
    .filter(
      (m) =>
        m.id !== master.id &&
        (job
          ? !m.projectId && sessionScopeOf(m) === "work" && m.environmentId === master.environmentId && (m.workspaceId ?? null) === (master.workspaceId ?? null)
          : !!m.projectId && projectIds.has(m.projectId)) &&
        !m.parentId &&
        !m.archived &&
        !m.masterId &&
        !m.isMaster,
    )
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** The ids of the project's copies on the other hosts: the same GitHub
 *  repo, else the same folder name (lib/projectPairs.ts), the seam the add
 *  sheet's host choices use too. */
export function pairedProjectIds(
  master: Pick<SessionMeta, "environmentId" | "cwd">,
  workspaces: Parameters<typeof pairWorkspaces>[0],
  projects: readonly Pick<ProjectMeta, "id" | "environmentId" | "cwd">[],
): Set<string> {
  const strip = (path: string) => path.replace(/\/+$/, "");
  const partners = partnersOf(pairWorkspaces(workspaces), master.environmentId, master.cwd);
  const ids = new Set<string>();
  for (const partner of partners) {
    const project = projects.find((p) => p.environmentId === partner.environmentId && strip(p.cwd) === strip(partner.cwd));
    if (project) ids.add(project.id);
  }
  return ids;
}

/** The id a thread of another host goes by on the master's host: the
 *  `<envId>:<sessionId>` form every cross-host supervision tool routes by
 *  (CLAUDE.md "Threads on the Mac from the box"); a thread at home keeps
 *  its own id. `hostIdOf`: where the id is read by the host or its master
 *  (an order's words), `<envId>` is the host's own id, never this window's
 *  slot for it. */
export function batchThreadId(meta: Pick<SessionMeta, "id" | "environmentId">, master: Pick<SessionMeta, "environmentId">, hostIdOf: HostIdOf = (slot) => slot): string {
  // A row may name its host by this window's slot or by the host's own id (the batch's list): one machine either way.
  const host = hostIdOf(meta.environmentId);
  return host === hostIdOf(master.environmentId) ? meta.id : `${host}:${meta.id}`;
}

/** The ids a timeline fact may name a row by, to the row's own id: bare on the master's host, `<slot>:<id>`, and
 *  `<host's own id>:<id>` (the host names a thread of this machine by its id, never this window's "local", R1-S7). */
export function openableIds(rows: readonly { id: string; environmentId: string }[], hostIdOf: HostIdOf): Map<string, string> {
  const ids = new Map<string, string>();
  for (const r of rows) {
    ids.set(r.id, r.id);
    ids.set(`${r.environmentId}:${r.id}`, r.id);
    ids.set(`${hostIdOf(r.environmentId)}:${r.id}`, r.id);
  }
  return ids;
}

/** The hosts the add sheet may start a child on: the master's own, and
 *  every other saved host whose link is open, the master's first; `web`
 *  (the browser's own slot) never. */
export function linkedHosts<T extends { id: string; name: string }>(
  environments: readonly T[],
  statusOf: (id: string) => Pick<EnvironmentStatus, "transport"> | undefined,
  master: Pick<SessionMeta, "environmentId">,
): T[] {
  return environments
    .filter((e) => e.id !== "web" && (e.id === master.environmentId || statusOf(e.id)?.transport === "open"))
    .sort((a, b) => (a.id === master.environmentId ? -1 : b.id === master.environmentId ? 1 : 0));
}

/** What the board says after an archive of what the host did not archive (`batch.archive`'s `away`, `unknown` and
 *  `left`), as toasts, "Title: Detail": a thread only taken out of the batch (its host out of reach, or an older host
 *  that cannot say whether it started there), and a thread at work again when its turn came, which stays. Never
 *  "archived" for any of them. */
export function archiveToasts(result: Pick<SessionBatchResult, "away" | "left" | "unknown"> | null | undefined, titleOf: (id: string) => string): { title: string; description: string }[] {
  const words: { title: string; description: string }[] = [];
  const away = (result?.away ?? []).map(titleOf);
  if (away.length) {
    const one = away.length === 1;
    words.push({ title: "Out of the batch", description: `${away.join(", ")}: ${one ? "its host is out of reach; Docket tries to archive it there when the host answers, if at rest" : "their hosts are out of reach; Docket tries to archive them there when the hosts answer, if at rest"}` });
  }
  const unknown = (result?.unknown ?? []).map(titleOf);
  if (unknown.length) words.push({ title: "Out of the batch", description: `${unknown.join(", ")}: ${unknown.length === 1 ? "its host runs an older Docket, so whether it started there is unknown" : "their hosts run an older Docket, so whether they started there is unknown"}` });
  const left = (result?.left ?? []).map(titleOf);
  if (left.length) words.push({ title: "Still in the batch", description: `${left.join(", ")}: ${left.length === 1 ? "it is" : "they are"} at work again, so not archived` });
  return words;
}
