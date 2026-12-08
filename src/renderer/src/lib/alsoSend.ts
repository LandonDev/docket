// Also send to: one message of his, delivered to other masters as his own message on each (rides talkChunk).
import { registry } from "./connection";
import { FORWARD_NEEDS_UPDATE } from "./forward";
import { nameInLine } from "./hostWords";
import { preparePrompt } from "./promptPreparation";
import { queuedWords, steerFailureWords } from "./steerWords";
import * as serverCommands from "./tcserver/commands";
import { sessionStore } from "./tcserver/store";
import type { SessionMeta } from "./tcserver/types";

/**
 * The masters a master's composer may also send to: every pinned master the
 * window knows, on any host and in any project, but this one, archived ones
 * and subagents; by name, so no row moves under the pointer while the list
 * is open and a busy master's every push re-sorts nothing.
 */
export function otherMasters(metas: readonly SessionMeta[], selfId: string): SessionMeta[] {
  return metas
    .filter((meta) => meta.isMaster && !meta.archived && !meta.parentId && meta.id !== selfId)
    .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

/** A turn is open on the thread: the copy goes into it, as the composer's own steer does. */
const MID_TURN = new Set(["running", "starting", "waiting"]);

/** Why a copy did not go to a thread picked as a master and archived or unpinned since. */
export const NO_LONGER_A_MASTER = "Couldn't send. It is no longer a master.";
/** The host's word for the same (forward.ts NO_LONGER_A_MASTER). */
const MASTER_GONE = "no longer a master";

export type AlsoSent = {
  /** Sent: into the open turn, or as a turn of its own. */
  sent: SessionMeta[];
  /** Waiting in the thread's queue: a paused thread's goes when he continues it, a busy one's at its turn's end. */
  held: SessionMeta[];
  failed: { meta: SessionMeta | null; id: string; words: string }[];
};

/**
 * The same words to each thread, each on its own host and each his own
 * message there, sent as that thread's own composer would send it: into an
 * open turn as a steer, into a paused thread's queue, and to any other
 * (idle, watching, stopped, failed) as a turn of its own. The host judges
 * it (`session.alsoSend`): it takes the copy only while the thread is still
 * an unarchived master, and says whether it went in or waits in the queue
 * (a paused thread, a compaction ahead of it). An older host, which cannot
 * judge it, gets no copy: Send to thread's words say it needs an update. No
 * files. One thread failing stops no other.
 */
export async function alsoSend(ids: readonly string[], text: string): Promise<AlsoSent> {
  type Miss = AlsoSent["failed"][number];
  const each = await Promise.all(
    ids.map(async (id): Promise<{ sent: SessionMeta } | { held: SessionMeta } | { missed: Miss }> => {
      let meta = sessionStore.metaOf(id);
      let live = !!meta && MID_TURN.has(meta.status);
      try {
        if (!meta) throw new Error("unknown thread");
        const prompt = await preparePrompt(meta.environmentId, text);
        // Read again after the wait: a master wakes on a report at any moment, and one archived or unpinned since
        // he picked it gets no copy (a send would bring an archived thread back).
        meta = sessionStore.metaOf(id) ?? meta;
        live = MID_TURN.has(meta.status);
        if (!meta.isMaster || meta.archived) return { missed: { meta, id, words: NO_LONGER_A_MASTER } };
        // A host that cannot check the thread is still a master would bring one archived since back: no copy goes there.
        if (!registry.statusOf(meta.environmentId).lastHello?.features?.includes("alsoSend")) return { missed: { meta, id, words: FORWARD_NEEDS_UPDATE } };
        const answer = await serverCommands.alsoSendTo(id, prompt);
        return answer.kind === "queued" ? { held: meta } : { sent: meta };
      } catch (error) {
        // The host's own refusal: archived or unpinned on another device since he picked it.
        if (error instanceof Error && error.message.includes(MASTER_GONE)) return { missed: { meta, id, words: NO_LONGER_A_MASTER } };
        return { missed: { meta, id, words: steerFailureWords(error, live) } };
      }
    }),
  );
  // In the order he picked them, whichever host answered first.
  return {
    sent: each.flatMap((one) => ("sent" in one ? [one.sent] : [])),
    held: each.flatMap((one) => ("held" in one ? [one.held] : [])),
    failed: each.flatMap((one) => ("missed" in one ? [one.missed] : [])),
  };
}

/** "Also sent to Unification Master and LifeOS Master", "Also sent to 3 masters". */
export function alsoSentWords(sent: readonly Pick<SessionMeta, "title">[]): string {
  if (sent.length === 1) return `Also sent to ${sent[0].title}`;
  if (sent.length === 2) return `Also sent to ${sent[0].title} and ${sent[1].title}`;
  return `Also sent to ${sent.length} masters`;
}

/** The picked masters by name as one comma run ("Unification Master, LifeOS Master"), from their NUL-joined titles; counted when the window knows none by name. */
export function alsoNames(titles: string, count: number): string {
  const names = titles.split("\u0000").filter(Boolean);
  return names.length > 0 ? names.join(", ") : `${count} ${count === 1 ? "master" : "masters"}`;
}

/** Where a master in the picker runs, when that is not this window's own computer: "on the box". */
export function masterPlace(meta: Pick<SessionMeta, "environmentId">): string | null {
  if (meta.environmentId === registry.primaryEnvironmentId) return null;
  const name = registry.environment(meta.environmentId)?.name;
  return name ? `on ${nameInLine(name)}` : null;
}

/**
 * `alsoSend`, then one toast that says where the copies went, one for each
 * paused thread that holds its copy, and one for each thread that did not
 * take its copy, in the steer's own failure words.
 */
export async function alsoSendTold(ids: readonly string[], text: string): Promise<AlsoSent> {
  const result = await alsoSend(ids, text);
  const { loadToast } = await import("../components/ui/toaster");
  const toast = await loadToast();
  if (result.sent.length > 0) toast(alsoSentWords(result.sent));
  for (const meta of result.held) toast(`${meta.title}: ${queuedWords(meta)}`);
  for (const miss of result.failed) toast.error(miss.meta ? `${miss.meta.title}: ${miss.words}` : miss.words);
  return result;
}
