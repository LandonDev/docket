import { newestRound, pickOf, roundsOf, type LooksThread, type ThreadLooks } from "@shared/looks";
import { boardLine } from "./prototypeBoard";

/**
 * The Prototypes place's rules (docs/LAYOUT.md "Prototypes"): which threads
 * it lists and in what order, and the one line each says of itself. Pure,
 * so the page, its preview and its tests read the same rules.
 */

/** A thread as the place reads it. */
export type PlaceThread = LooksThread & {
  id: string;
  environmentId: string;
  title: string;
  threadType?: string | null;
  parentId?: string | null;
  projectId?: string | null;
  masterId?: string | null;
  startedBy?: string | null;
  archived?: boolean;
  updatedAt?: number;
};

export type PlaceRow = {
  thread: PlaceThread;
  doc: ThreadLooks;
  /** When its newest look was pinned: what "newest first" sorts on. */
  at: number;
  /** Its state in the thread's own words: "Showing you 4 looks", "Picked B". */
  line: string | null;
  rounds: number;
  /** The looks he picked, each with the thread that builds it. */
  builds: { lookId: string; threadId: string }[];
  /** The master whose batch it is in, else whoever started it, by its title; null when this window does not know it. */
  from: string | null;
};

/** A project's prototype threads that have pinned a look, the one with the newest look first. */
export function placeRows(
  threads: readonly PlaceThread[],
  docOf: (thread: PlaceThread) => ThreadLooks | undefined,
  projectIds: ReadonlySet<string>,
  titleOf: (threadId: string) => string | null = () => null,
): PlaceRow[] {
  const rows: PlaceRow[] = [];
  for (const thread of threads) {
    if (thread.threadType !== "prototype" || thread.parentId || !thread.projectId || !projectIds.has(thread.projectId)) continue;
    const doc = docOf(thread);
    if (!doc?.looks.length) continue;
    rows.push({
      thread,
      doc,
      at: doc.looks.reduce((latest, look) => Math.max(latest, look.at), 0),
      line: boardLine(thread, doc),
      rounds: newestRound(doc.looks),
      builds: doc.looks.flatMap((look) => {
        const pick = pickOf(doc, look.id);
        return pick ? [{ lookId: look.id, threadId: pick.threadId }] : [];
      }),
      from: titleOf(thread.masterId ?? thread.startedBy ?? "") || null,
    });
  }
  return rows.sort((a, b) => b.at - a.at || a.thread.id.localeCompare(b.thread.id));
}

/** "3 rounds": said only past the first. */
export const roundsWords = (rounds: number): string => (rounds > 1 ? `${rounds} rounds` : "");

/** How many looks a row holds across its rounds. */
export const looksIn = (doc: ThreadLooks): number => roundsOf(doc.looks).reduce((n, round) => n + round.looks.length, 0);
