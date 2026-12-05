import type { SessionStatus } from "../lib/tcserver/types";

/** The delete confirm's one line: a thread still at work stops first, a
 *  queued one never starts. */
export function deleteBody(status: SessionStatus | undefined): string {
  const live = status === "running" || status === "starting" || status === "waiting" || status === "watching" || status === "paused";
  if (live) return "It stops first, and its transcript is gone for good.";
  if (status === "queued") return "It leaves the queue unstarted, and its transcript is gone for good.";
  return "Its transcript is gone for good.";
}

/** The one confirm a thread's delete asks, wherever it starts: the thread
 *  menu's dialog (chrome/DeleteThreadDialog.tsx, in the dialogs chunk) and the
 *  app's own delete (App.tsx `confirmAction`). Apart from the dialog so the
 *  app's first paint carries the words alone. */
export function deleteThreadWords(title: string, status: SessionStatus | undefined): { title: string; body: string; action: string } {
  return { title: `Delete ${title}?`, body: deleteBody(status), action: "Delete thread" };
}
