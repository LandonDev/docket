import { PAUSE_ALL_BODY, type BatchAction, type BatchScope } from "./threadBatch";

// The fleet confirm's words. Only the confirm dialog reads them, and it
// rides the dialogs chunk, so they stay out of the first paint.

const VERB: Record<BatchAction, { imperative: string; past: string; noun: string }> = {
  pause: { imperative: "Pause", past: "Paused", noun: "running" },
  resume: { imperative: "Resume", past: "Resumed", noun: "paused" },
  stop: { imperative: "Stop", past: "Stopped", noun: "running" },
  archiveDone: { imperative: "Archive", past: "Archived", noun: "finished" },
};

/** Where the action reaches, as the confirm's clause. */
export function scopePhrase(scope: BatchScope): string {
  switch (scope.kind) {
    case "all":
      return "everywhere";
    case "host":
      return `on ${scope.name}`;
    case "project":
    case "projects":
      return `in ${scope.name}`;
    // He picked them himself: the count says which. A named list says where.
    case "threads":
      return scope.name ? `in ${scope.name}` : "";
  }
}

const threads = (n: number) => (n === 1 ? "thread" : "threads");

export type BatchConfirmCopy = {
  title: string;
  body: string;
  confirmLabel: string;
  danger: boolean;
};

/**
 * The confirm dialog's words for a count computed live: "Pause 15 running
 * threads on the box?". `queued` is how many of the count are queued
 * threads, which Stop and Archive done remove from the queue rather than
 * stop or archive. No clean-up clause (I R15): a batch archive never
 * deletes anything.
 */
export function batchConfirm(
  action: BatchAction,
  count: number,
  scope: BatchScope,
  queued = 0,
): BatchConfirmCopy {
  const v = VERB[action];
  const phrase = scopePhrase(scope);
  // A scope with no words of its own leaves no space before the question mark.
  const where = phrase ? ` ${phrase}` : "";
  // The board's own word for a thread its host counts done.
  // A master board's own pick, not a place's whole list.
  const picked = scope.kind === "threads" && !scope.name;
  const noun = picked && action === "archiveDone" ? "done" : v.noun;
  if (count === 0) {
    return {
      title: `Nothing to ${v.imperative.toLowerCase()}${where}`,
      body: `No ${noun} ${threads(2)}${where} right now.`,
      confirmLabel: v.imperative,
      danger: false,
    };
  }
  const acting = count - queued;
  const removal = queued > 0 ? `remove ${queued} from the queue` : null;
  const title =
    removal && acting === 0
      ? `Remove ${queued} ${threads(queued)} from the queue${where}?`
      : removal
        ? `${v.imperative} ${acting} ${noun} ${threads(acting)} and ${removal}${where}?`
        : `${v.imperative} ${count} ${noun} ${threads(count)}${where}?`;
  const body =
    removal && acting === 0
      ? "They have not started, so nothing is lost."
      : action === "pause"
        ? PAUSE_ALL_BODY
        : action === "stop"
          ? "Their turns end now; each keeps its history."
          : picked
            ? "The master stays."
            : "Idle, read and waiting on nothing.";
  return {
    title,
    body,
    confirmLabel: `${removal && acting === 0 ? "Remove" : v.imperative} ${count}`,
    // Red only for Stop: archiving loses nothing.
    danger: action === "stop",
  };
}
