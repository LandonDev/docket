import { useConvex } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { useEffect, useState } from "react";
import type { ToastApi } from "../../components/ui/toaster";

const get = makeFunctionReference<"query">("calendarOps:get");

/** LifeOS's own row for a calendar change: `queued` and `sending` until Google has it, then `done` or `failed`. */
type Op = { status?: string; kind?: string; error?: string; video?: string } | null | undefined;
/** What of LifeOS's client the watch needs. */
export interface OpWatcher {
  watchQuery(query: typeof get, args: { id: string }): { onUpdate(cb: () => void): () => void; localQueryResult(): unknown };
}

/** Where LifeOS's row says the change stands: on its way (or not read yet), done, or refused with its reason. */
export type OpOutcome = { status: "pending" } | { status: "done" } | { status: "failed"; reason: string };

/** The row's status as an outcome, read the same by the toast and a mail chat card. */
export function outcomeOf(row: Op, refused = "Google refused it."): OpOutcome {
  if (row?.status === "done") return { status: "done" };
  if (row?.status === "failed") return { status: "failed", reason: row.error || refused };
  return { status: "pending" };
}

const sameOutcome = (a: OpOutcome, b: OpOutcome): boolean => a.status === b.status && (a.status !== "failed" || a.reason === (b as { reason: string }).reason);

/**
 * The calendar change `id` as LifeOS's row says it stands now, read through the Convex client around it; null for no
 * id. A row that cannot be read keeps the last outcome read (pending at first): nothing is said done before LifeOS
 * says so.
 */
export function useOpOutcome(id: string | null): OpOutcome | null {
  const client = useConvex() as unknown as OpWatcher | undefined;
  const [read, setRead] = useState<{ id: string; outcome: OpOutcome } | null>(null);
  useEffect(() => {
    if (!id || !client) return;
    const watch = client.watchQuery(get, { id });
    const take = (): void => {
      try {
        const outcome = outcomeOf(watch.localQueryResult() as Op);
        setRead((was) => (was?.id === id && sameOutcome(was.outcome, outcome) ? was : { id, outcome }));
      } catch {
        // LifeOS refused the query: the last outcome read stands.
      }
    };
    const off = watch.onUpdate(take);
    take();
    return off;
  }, [id, client]);
  if (!id) return null;
  return read?.id === id ? read.outcome : { status: "pending" };
}

/** How long the toast waits on LifeOS before it says where the event stands instead. */
export const ADD_WAIT_MS = 45_000;

/** What the toast says while the change waits, once it is done, if it fails, and if no answer comes. */
export interface AddedWords {
  waiting: string;
  done: string;
  failed: string;
  queued: string;
  queuedNote: string;
  /** a refusal's reason when the calendar gave none */
  refused?: string;
  /** said under `done` when the calendar made the meeting without the video link asked for */
  noLink?: string;
}

/** A new event's words, Agenda's own; a caller with other news (a meeting moved) passes its own `words`. */
export function addedWords(title: string, invites: boolean): AddedWords {
  return {
    waiting: invites ? `Sending invites: ${title}` : `Adding ${title}`,
    done: invites ? `Invites sent: ${title}` : `Added ${title}`,
    failed: `${title} was not added`,
    queued: `${title} is queued in LifeOS`,
    queuedNote: "It shows on Agenda once Google has it.",
  };
}

/**
 * One toast for a new event, saying only what is true when it is said. His Add queues the change in LifeOS; Google
 * writes it a moment later, or refuses it. The toast once read "Invites sent" at the queue, and a refusal after was
 * told nowhere. It reads "Adding …" until LifeOS's row is `done` ("Added …", "Invites sent: …") or `failed` (the
 * reason), and "Queued in LifeOS" if no answer comes in `ADD_WAIT_MS`. Returns the stop.
 */
export function tellAdded(client: OpWatcher, toast: ToastApi, op: { id: string; title: string; invites: boolean; words?: AddedWords; /** the words by the kind of change LifeOS queued (`create`, `update`), once its row says which */ wordsFor?: (kind: string | undefined) => AddedWords }, waitMs = ADD_WAIT_MS): () => void {
  const id = `event-added:${op.id}`;
  let w = op.words ?? addedWords(op.title, op.invites);
  toast.loading(w.waiting, { id });
  const watch = client.watchQuery(get, { id: op.id });
  let off: () => void = () => undefined;
  const stop = (): void => {
    clearTimeout(timer);
    off();
  };
  const timer = setTimeout(() => {
    stop();
    toast.message(w.queued, { id, description: w.queuedNote });
  }, waitMs);
  const read = (): void => {
    let row: Op;
    try {
      row = watch.localQueryResult() as Op;
    } catch {
      // The row could not be read (LifeOS refused the query): the wait's own line says where the event stands.
      return;
    }
    // The caller's words were its guess of the change; LifeOS's row says which it queued, and the toast follows that.
    if (op.wordsFor && row?.kind) {
      const said = w.waiting;
      w = op.wordsFor(row.kind);
      if (w.waiting !== said && row.status !== "done" && row.status !== "failed") toast.loading(w.waiting, { id });
    }
    const outcome = outcomeOf(row, w.refused);
    if (outcome.status === "done") {
      stop();
      toast.success(w.done, { id, ...(row?.video === "refused" && w.noLink ? { description: w.noLink } : {}) });
    } else if (outcome.status === "failed") {
      stop();
      toast.error(w.failed, { id, description: outcome.reason });
    }
  };
  off = watch.onUpdate(read);
  read();
  return stop;
}
