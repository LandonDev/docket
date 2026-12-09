// Send to thread… and Report to Docket: who a message may go to, the send, and the master that takes reports (rides talkChunk).
import type { ForwardResult } from "@shared/contract";
import { registry } from "./connection";
import { ConnectionLostError, TimeoutError } from "./connection/transport";
import { openSendToThread, type ForwardSource } from "./sendToThreadPort";
import { nameInLine } from "./hostWords";
import { queuedWords, steerFailureWords } from "./steerWords";
import * as serverCommands from "./tcserver/commands";
import { sessionStore } from "./tcserver/store";
import type { SessionMeta } from "./tcserver/types";
import { workspaceStore } from "./tcserver/workspaces";

export type { ForwardSource };

/** A thread a message may go to: a root thread, not archived, not the message's own. */
const takes = (meta: SessionMeta, sourceId: string): boolean => !meta.archived && !meta.parentId && meta.id !== sourceId;

/** How many threads the list holds past the masters: the newest, and a search reaches the rest. */
export const FORWARD_THREADS_SHOWN = 40;

/**
 * The picker's rows for a message of `sourceId`: the masters first, newest
 * first, then the other threads, newest first; any project, any computer.
 * With his words in the field, the threads whose title holds every word.
 * `mastersOnly`: the masters alone (the pick of the one that takes reports).
 * The order is taken once, as the picker opens (`order`), so no row moves
 * under the pointer while a busy thread's pushes arrive.
 */
export function forwardOrder(metas: readonly SessionMeta[], sourceId: string): string[] {
  const rows = metas.filter((meta) => takes(meta, sourceId)).sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
  return [...rows.filter((meta) => meta.isMaster), ...rows.filter((meta) => !meta.isMaster)].map((meta) => meta.id);
}

export function forwardRows(order: readonly string[], sourceId: string, query: string, mastersOnly = false): { masters: SessionMeta[]; threads: SessionMeta[] } {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const all = order.flatMap((id) => {
    const meta = sessionStore.metaOf(id);
    return meta && takes(meta, sourceId) ? [meta] : [];
  });
  const kept = all.filter((meta) => {
    const title = meta.title.toLowerCase();
    return words.every((word) => title.includes(word));
  });
  const masters = kept.filter((meta) => meta.isMaster);
  // The master that takes reports is picked among masters alone.
  const others = mastersOnly ? [] : kept.filter((meta) => !meta.isMaster);
  return { masters, threads: others.slice(0, FORWARD_THREADS_SHOWN) };
}

/** Where a thread runs, when that is not this window's own computer: "on the box". */
export function threadPlace(meta: Pick<SessionMeta, "environmentId">): string | null {
  if (meta.environmentId === registry.primaryEnvironmentId) return null;
  const name = registry.environment(meta.environmentId)?.name;
  return name ? `on ${nameInLine(name)}` : null;
}

/**
 * The files of the message that stay behind when it goes to `target`, by this window's reading of the host's rule: the
 * host carries them only to a thread on its own computer that may read the thread they came from. Across computers
 * they always stay. `filesLeftFor` asks the host itself where it can; this is its answer for an older host.
 */
export function filesLeft(source: ForwardSource, target: Pick<SessionMeta, "environmentId" | "scope" | "workspaceId">): string[] {
  if (!source.files?.length) return [];
  const from = sessionStore.metaOf(source.sessionId);
  const work = (meta: Pick<SessionMeta, "scope">) => meta.scope === "work";
  const rides =
    !!from &&
    source.seq !== undefined &&
    from.environmentId === target.environmentId &&
    work(from) === work(target) &&
    (!work(from) || from.workspaceId === target.workspaceId);
  return rides ? [] : source.files;
}

/** The files that stay behind, by the receiving host's own read verdict where it gives one (`forwardFiles`). */
export async function filesLeftFor(source: ForwardSource, target: SessionMeta): Promise<string[]> {
  if (!source.files?.length) return [];
  const from = sessionStore.metaOf(source.sessionId);
  const asks = !!from && source.seq !== undefined && from.environmentId === target.environmentId && !!registry.statusOf(target.environmentId).lastHello?.features?.includes("forwardFiles");
  if (!asks) return filesLeft(source, target);
  try {
    return await serverCommands.forwardFilesLeft(target.id, { sessionId: source.sessionId, seq: source.seq! });
  } catch {
    return filesLeft(source, target);
  }
}

/** Why a message did not go to a thread whose computer does not yet take one. */
export const FORWARD_NEEDS_UPDATE = "Couldn't send. Its computer needs an update first.";

/** `unconfirmed`: the request went out and no answer came (a lost link, the deadline); the host may have it, and its
 *  send takes no key that makes a repeat safe, so the press stays spent (the phone's `Unconfirmed`). */
export type Forwarded = { ok: true; target: SessionMeta; kind: ForwardResult["kind"] } | { ok: false; words: string; unconfirmed?: true };

/**
 * One message into `targetId` as his own, asked of that thread's computer
 * (`session.forward`). A message of a thread on the same computer goes by
 * its row, which the computer reads itself; one from another computer, or
 * one whose row this window does not know, goes with its words.
 */
export async function forwardMessage(targetId: string, source: ForwardSource, words: string, report = false): Promise<Forwarded> {
  const target = sessionStore.metaOf(targetId);
  const from = sessionStore.metaOf(source.sessionId);
  if (!target || target.archived) return { ok: false, words: "Couldn't send. That thread is gone." };
  const hello = registry.statusOf(target.environmentId).lastHello;
  if (hello && !hello.features?.includes("forward")) return { ok: false, words: FORWARD_NEEDS_UPDATE };
  const far = from?.environmentId !== target.environmentId;
  try {
    const answer = await serverCommands.forwardTo(targetId, {
      words: words.trim(),
      from: {
        sessionId: source.sessionId,
        ...(source.seq !== undefined ? { seq: source.seq } : {}),
        // What only this window holds of a thread on another computer, and the words of a row it cannot name.
        ...(far ? { environmentId: from ? sessionStore.hostIdOf(from.environmentId) : "", title: from?.title ?? "", work: from?.scope === "work" } : {}),
        ...(far || source.seq === undefined || source.whole ? { text: source.text, ...(source.wrote ? { wrote: source.wrote } : {}), ...(source.forward !== undefined ? { forward: source.forward } : {}) } : {}),
      },
      ...(report ? { report: true } : {}),
    });
    return { ok: true, target, kind: answer.kind };
  } catch (error) {
    if (mayHaveReached(error)) return { ok: false, unconfirmed: true, words: `${target.title} may have it: its computer stopped answering. Look there before you send it again.` };
    return { ok: false, words: steerFailureWords(error, false) };
  }
}

/** The request left this window and its answer never came: a closed socket after the send, or the deadline. A socket
 *  that was down before the send ("not connected") sent nothing. */
const mayHaveReached = (error: unknown): boolean =>
  error instanceof TimeoutError || (error instanceof ConnectionLostError && error.message === "connection closed");

/** "Sent to TempCode Core", "Reported to TempCode Core"; where the host queued it (a paused thread, a compaction
 *  ahead of it), where it waits. */
export function forwardedWords(sent: Extract<Forwarded, { ok: true }>, report: boolean): string {
  if (sent.kind === "queued") return `${sent.target.title}: ${queuedWords(sent.target)}`;
  return `${report ? "Reported" : "Sent"} to ${sent.target.title}`;
}

/** `forwardMessage`, then one toast that says where it went or why it did not; a send that did not go opens the
 *  picker again on the same thread with his line, so nothing he wrote is lost; one that may have reached the host
 *  says so and opens nothing, so a second press cannot put it in twice. */
export async function forwardTold(targetId: string, source: ForwardSource, words: string, report = false): Promise<Forwarded> {
  const result = await forwardMessage(targetId, source, words, report);
  const { loadToast } = await import("../components/ui/toaster");
  const toast = await loadToast();
  if (result.ok) toast(forwardedWords(result, report));
  else if (result.unconfirmed) toast(result.words);
  else {
    toast.error(result.words);
    if (sessionStore.metaOf(targetId)) openSendToThread({ kind: report ? "report" : "send", source, again: { targetId, words } });
  }
  return result;
}

/**
 * The master that takes "Report to Docket": the pick kept on the one set of
 * thread defaults (`reportTo`, one copy for every computer), while the
 * window still knows that thread and it is a master, not archived. Null:
 * the next report asks.
 */
export function reportTarget(): SessionMeta | null {
  const to = workspaceStore.defaultsAt(registry.primaryEnvironmentId, null)?.defaults.reportTo;
  const meta = to ? sessionStore.metaOf(to.sessionId) : null;
  return meta && meta.isMaster && !meta.archived ? meta : null;
}

/** Keeps `target` as the master reports go to, laid on the newest set the window holds. */
export async function saveReportTarget(target: Pick<SessionMeta, "id" | "environmentId">): Promise<void> {
  const environmentId = registry.primaryEnvironmentId;
  const scope = workspaceStore.defaultsAt(environmentId, null) ?? (await workspaceStore.loadDefaults(environmentId, null));
  // By the host's own id, which every computer and the phone know it by; this window's name for it ("local") is its own.
  await workspaceStore.saveDefaults(environmentId, null, { ...scope.defaults, reportTo: { environmentId: sessionStore.hostIdOf(target.environmentId), sessionId: target.id } });
}
