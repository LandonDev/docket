import { useEffect, useSyncExternalStore } from "react";
import type { WorkResult } from "@shared/contract-work-outbox";
import { NOT_UNDONE } from "@shared/work";
import { registry } from "../../lib/connection";

/**
 * A Work thread's Results as its right panel reads them
 * (`work.outbox.results`, docs/agents/work-outbox.md "Results"): one list per
 * thread asked about, from its host. No module-level effect: the right
 * panel imports this file for every user; the Outbox store (store.ts) feeds
 * it the `work.outbox.result` push.
 */

export type HostResult = WorkResult & { environmentId: string };

/** `error`: why the newest read failed, kept apart from a list that is empty; the rows already read stay. `reading`: a read is out (Retry spins and waits). */
type Entry = { environmentId: string; rows: HostResult[]; loaded: boolean; error: string | null; reading: boolean };
const results = new Map<string, Entry>();
const listeners = new Set<() => void>();
const EMPTY: Omit<Entry, "environmentId"> = { rows: [], loaded: false, error: null, reading: false };
const loading = new Set<string>();
const again = new Set<string>();

const tag = (environmentId: string, rows: WorkResult[]): HostResult[] => rows.map((row) => ({ ...row, environmentId }));

function changed(): void {
  for (const listener of listeners) listener();
}

/** A thread's list from its host; a second ask while one runs is read by one more after it. */
export function loadResults(environmentId: string, sessionId: string): void {
  if (loading.has(sessionId)) {
    again.add(sessionId);
    return;
  }
  loading.add(sessionId);
  // What was read stays on screen, its error too, while the next read is out.
  const was = results.get(sessionId);
  if (was) {
    results.set(sessionId, { ...was, reading: true });
    changed();
  }
  void registry
    .linkOf(environmentId)
    .request<{ results: WorkResult[] }>("work.outbox.results", { sessionId })
    .then(
      (answer) => void results.set(sessionId, { environmentId, rows: tag(environmentId, answer.results), loaded: true, error: null, reading: false }),
      (err: unknown) =>
        void results.set(sessionId, {
          environmentId,
          rows: results.get(sessionId)?.rows ?? [],
          loaded: true,
          error: (err instanceof Error ? err.message : String(err)) || "The host did not answer",
          reading: false,
        }),
    )
    .finally(() => {
      loading.delete(sessionId);
      changed();
      if (again.delete(sessionId)) loadResults(environmentId, sessionId);
    });
}

/** Whether a thread's Results are held from its host, read or on their way: nothing more need be asked. */
export const resultsHeld = (environmentId: string, sessionId: string): boolean => results.get(sessionId)?.environmentId === environmentId || loading.has(sessionId);

/** A thread's Results as another answer carried them (an Outbox detail's `work.outbox.get`): held as a read of its own. */
export function seedResults(environmentId: string, sessionId: string, rows: WorkResult[]): void {
  if (loading.has(sessionId)) return;
  results.set(sessionId, { environmentId, rows: tag(environmentId, rows), loaded: true, error: null, reading: false });
  changed();
}

/** A Work thread's Results, live; asked of its host once it is shown. A subagent's own thread gets its own. */
export function useResults(environmentId: string, sessionId: string, enabled: boolean): Omit<Entry, "environmentId"> {
  const read = () => results.get(sessionId) ?? EMPTY;
  const entry = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read,
    read,
  );
  useEffect(() => {
    if (enabled && results.get(sessionId)?.environmentId !== environmentId) loadResults(environmentId, sessionId);
  }, [enabled, environmentId, sessionId]);
  return entry;
}

/** What the right panel counts to list Results: its rows, or one while a read failed with none, so the error and Retry show. */
export const resultsListed = (r: Pick<Entry, "rows" | "error">): number => r.rows.length || (r.error ? 1 : 0);

/**
 * What an Undo of the row did, in one word: "Undone"; "Partly undone" when it left some things as they were and its
 * writers confirmed something went back; "Not undone" when they confirmed nothing did (`ref.went` false, Sol R6-S7);
 * "Undo unconfirmed" when no writer has confirmed anything and the outcome is still unknown (`ref.unresolved`, a way
 * back a stopped writer left open: Sol R9-S5) — the row claims nothing either way, and its Undo stands.
 * A row that left things is undone, or (`ref.partly`) kept for what was refused for now, whose Undo still stands. The
 * host marks what was left on the row (`ref.notUndone`); a host from before says it only in the row's words
 * (`NOT_UNDONE`, shared/work/acts.ts), and says nothing of `went`. Null while no Undo has said anything.
 */
export type UndoneWord = "Undone" | "Partly undone" | "Not undone" | "Undo unconfirmed";
export const undoneWord = (row: Pick<WorkResult, "undoneAt" | "summary"> & { ref?: unknown }): UndoneWord | null => {
  const ref = row.ref as { partly?: unknown; notUndone?: unknown; went?: unknown; unresolved?: unknown } | null | undefined;
  const left = ref?.notUndone === true || row.summary.includes(NOT_UNDONE);
  if (!left) return row.undoneAt ? "Undone" : null;
  if (!row.undoneAt && ref?.partly !== true) return null;
  if (ref?.went !== true && ref?.unresolved === true) return "Undo unconfirmed";
  return ref?.went === false ? "Not undone" : "Partly undone";
};

/** A row's words split at what its Undo left: the row's own words, and the detail line with the right word ("Undo unconfirmed: …" while no writer confirms anything, Sol R10-S2). */
export const resultLines = (row: Pick<WorkResult, "undoneAt" | "summary"> & { ref?: unknown }): { title: string; line: string | null } => {
  const cut = row.summary.indexOf(NOT_UNDONE);
  const title = cut >= 0 ? row.summary.slice(0, cut) : row.summary;
  const reason = cut >= 0 ? row.summary.slice(cut + NOT_UNDONE.length) : "";
  const word = undoneWord(row);
  return { title, line: word && word !== "Undone" && reason ? (row.undoneAt ? reason : `${word}: ${reason}`) : null };
};

/** The thread toast after an Undo: the word with the row's own reason, never a claim while the outcome is unknown (Sol R10-S2). */
export const undoToastWords = (done: Pick<WorkResult, "undoneAt" | "summary"> & { ref?: unknown }): string => {
  const cut = done.summary.indexOf(NOT_UNDONE);
  const reason = cut >= 0 ? done.summary.slice(cut + NOT_UNDONE.length) : "";
  const title = cut >= 0 ? done.summary.slice(0, cut) : done.summary;
  return `${undoneWord(done) ?? "Undone"}: ${reason || title}`;
};

export async function undoResult(row: HostResult): Promise<WorkResult> {
  // A batch that ran with no card says how many acts this window drew: one that grew since is not undone on this press.
  const batch = (row.ref as { batch?: unknown } | null)?.batch;
  const done = await registry.linkOf(row.environmentId).request<WorkResult>("work.outbox.undo", { id: row.id, ...(Array.isArray(batch) && batch.length ? { shown: batch.length } : {}) });
  applyResult(row.environmentId, done);
  return done;
}

/** Every write since a time on one host (the return from Away). */
export async function resultsSince(environmentId: string, since: number): Promise<HostResult[]> {
  const answer = await registry.linkOf(environmentId).request<{ results: WorkResult[] }>("work.outbox.results", { since });
  return tag(environmentId, answer.results);
}

/**
 * Each root's Results moved, as heard here: the push of one made or undone (`env|root`), and a host whose link came back
 * (it may have missed some). A reader of what threads made (a project's Files, projects/kit.tsx) asks again at a move.
 */
const rootMoves = new Map<string, number>();
const hostBacks = new Map<string, number>();
/** Each host's last move of any root's, or its link back. */
const hostMoves = new Map<string, number>();
let moves = 0;
/** What has moved, as one number: a store's snapshot. */
export const resultsMoves = (): number => moves;
/** A root's Results as far as this window heard: a new stamp after each of its changes. */
export const resultsStamp = (environmentId: string, rootId: string): string => `${rootMoves.get(`${environmentId}|${rootId}`) ?? 0}.${hostBacks.get(environmentId) ?? 0}`;
/** A host's Results as far as this window heard, whichever root moved (an archived one this window does not hold too). */
export const resultsHostStamp = (environmentId: string): string => String(hostMoves.get(environmentId) ?? 0);
export function subscribeResults(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * Results a view holds apart from a thread's list (the return from Away), by host and id: the row the view was given
 * (`seed`), the newest the host told of it since (`row`), when a push last told it (`heard`, a `moves` stamp), and the
 * read that last told it (`read`), while something follows it (`useLiveResult`).
 */
const followed = new Map<string, { count: number; seed: HostResult; row: HostResult | null; heard: number; read: number }>();
/** Reads of followed Results, numbered as they begin (`read` above: Sol R7-S6). */
let reads = 0;
const followKey = (environmentId: string, id: string): string => `${environmentId}|${id}`;

/** One Result as the host tells it now: the row given, until a push or a read says more (a batch grown, an Undo elsewhere). */
export function useLiveResult(row: HostResult): HostResult {
  const key = followKey(row.environmentId, row.id);
  useEffect(() => {
    const f = followed.get(key) ?? { count: 0, seed: row, row: null, heard: 0, read: 0 };
    f.count++;
    followed.set(key, f);
    return () => {
      f.count--;
      if (!f.count) followed.delete(key);
    };
  }, [key]);
  const read = () => followed.get(key)?.row ?? row;
  return useSyncExternalStore(subscribeResults, read, read);
}

/**
 * Results read again from their host, by id, into the one cache pushes write (`applyResult`), so every view of them
 * follows: the return from Away's list as Review opens and when their host's link comes back, and a row whose press
 * was refused for what changed since it was drawn (Sol R6-S6). Each row is asked for by its id, however many newer
 * Results the host holds (Sol R7-S6). An answer is dropped for a row a push told of while it was asked (that push is
 * newer), and for one a read begun after it has told already: reads keep the order they began in, apart from pushes.
 */
export async function rereadResults(environmentId: string, rows: readonly Pick<HostResult, "id">[]): Promise<void> {
  const ids = [...new Set(rows.map((r) => r.id))];
  if (!ids.length) return;
  const asked = moves;
  const read = ++reads;
  for (let at = 0; at < ids.length; at += 500) {
    const part = ids.slice(at, at + 500);
    const answer = await registry.linkOf(environmentId).request<{ results: WorkResult[] }>("work.outbox.results", { ids: part, limit: 500 });
    const wanted = new Set(part);
    for (const fresh of answer.results) {
      const f = followed.get(followKey(environmentId, fresh.id));
      if (!wanted.has(fresh.id) || (f && (f.heard > asked || f.read > read))) continue;
      applyResult(environmentId, fresh, read);
    }
  }
}

/** A Result read again from its host (a press refused for what changed since the view drew it): into every view of it. */
export const refreshResult = (row: HostResult): Promise<void> => rereadResults(row.environmentId, [row]);

/**
 * A result the host made or undid: into the list of its root thread and of the thread that wrote it, where loaded. A
 * push is told apart from a read (`read`, the read's number: `rereadResults`), so neither order stands for the other.
 */
export function applyResult(environmentId: string, result: WorkResult, read?: number): void {
  const row = { ...result, environmentId };
  moves++;
  const follow = followed.get(followKey(environmentId, result.id));
  if (follow) {
    follow.row = row;
    if (read === undefined) follow.heard = moves;
    else follow.read = read;
  }
  rootMoves.set(`${environmentId}|${result.rootId}`, moves);
  hostMoves.set(environmentId, moves);
  for (const sessionId of new Set([result.rootId, result.sessionId])) {
    const entry = results.get(sessionId);
    if (!entry || entry.environmentId !== environmentId) continue;
    const at = entry.rows.findIndex((r) => r.id === result.id);
    const rows = at >= 0 ? entry.rows.map((r, i) => (i === at ? row : r)) : [row, ...entry.rows];
    results.set(sessionId, { ...entry, rows });
  }
  changed();
}

/** A host's link came back: what it made while the socket was down is read again, and what a view follows of it. */
export function reloadResults(environmentId: string): void {
  moves++;
  hostBacks.set(environmentId, moves);
  hostMoves.set(environmentId, moves);
  changed();
  for (const [sessionId, entry] of results) if (entry.environmentId === environmentId) loadResults(environmentId, sessionId);
  const mine = [...followed.values()].map((f) => f.row ?? f.seed).filter((r) => r.environmentId === environmentId);
  void rereadResults(environmentId, mine).catch(() => undefined);
}

/** Test seam. */
export function resetResults(): void {
  results.clear();
  loading.clear();
  again.clear();
  rootMoves.clear();
  hostBacks.clear();
  hostMoves.clear();
  changed();
}
