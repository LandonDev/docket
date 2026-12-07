// Also send to: one message of his, delivered to other masters as his own message on each (rides talkChunk).
import { registry } from "./connection";
import { nameInLine } from "./hostWords";
import { preparePrompt } from "./promptPreparation";
import { steerFailureWords } from "./steerWords";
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

/** Why a question did not go to a master whose host does not yet wrap one. */
export const ASK_NEEDS_UPDATE = "Couldn't ask. Its computer needs an update first.";

export type AlsoSent = {
  /** Sent: into the open turn, or as a turn of its own. */
  sent: SessionMeta[];
  /** Waiting in a paused thread's queue: it goes when he continues it. */
  held: SessionMeta[];
  failed: { meta: SessionMeta | null; id: string; words: string }[];
};

/**
 * The same words to each thread, each on its own host and each his own
 * message there, sent as that thread's own composer would send it: into an
 * open turn by `queue.add` with `steer` (then `queue.steer` where the host
 * only queued it behind an open card), into a paused thread's queue, and to
 * any other (idle, watching, stopped, failed) as a turn of its own by
 * `session.send`. No files. One thread failing stops no other.
 */
export async function alsoSend(ids: readonly string[], text: string, opts: { ask?: boolean } = {}): Promise<AlsoSent> {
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
        // An older host would send the question on as an order: it gets no copy, and the toast says why. Read after
        // the wait above, which may be what brought its link up.
        const hello = registry.statusOf(meta.environmentId).lastHello;
        if (opts.ask && hello && !hello.features?.includes("ask")) return { missed: { meta, id, words: ASK_NEEDS_UPDATE } };
        if (meta.status === "paused") {
          await serverCommands.queueAdd(id, prompt, [], {}, false, opts.ask);
          return { held: meta };
        }
        if (!live) {
          await serverCommands.sendTo(id, prompt, opts.ask);
          return { sent: meta };
        }
        const added = await serverCommands.queueAdd(id, prompt, [], {}, true, opts.ask);
        if (added.kind === "queued") await serverCommands.queueSteer(id, added.item.id);
        return { sent: meta };
      } catch (error) {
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
export async function alsoSendTold(ids: readonly string[], text: string, opts: { ask?: boolean } = {}): Promise<AlsoSent> {
  const result = await alsoSend(ids, text, opts);
  const { loadToast } = await import("../components/ui/toaster");
  const toast = await loadToast();
  if (result.sent.length > 0) toast(alsoSentWords(result.sent));
  for (const meta of result.held) toast(`${meta.title}: Queued until it continues`);
  for (const miss of result.failed) toast.error(miss.meta ? `${miss.meta.title}: ${miss.words}` : miss.words);
  return result;
}
