import { SECURE_WHAT, type AimTarget } from "@shared/aim";
import type { TargetWhy } from "@shared/aimTarget";

/**
 * The sheet's words (docs/agents/capture.md "The sheet"): what was under a
 * mark as a row reads it, where a capture goes, and why one did not.
 */

/** What a mark was, as its row reads: the engine's line with a capital, an area by its size alone. */
export function whatWords(what: string): string {
  if (what === SECURE_WHAT) return "A password field";
  const area = /^area (\d+ × \d+)\b/.exec(what);
  if (area) return `Area ${area[1]}`;
  return what.charAt(0).toUpperCase() + what.slice(1);
}

/** A whole window's row. */
export const windowWords = (w: { app: string; title: string }): string => (w.title ? `${w.app} — ${w.title}` : w.app);

export function targetWords(target: AimTarget): string {
  if (target.kind === "thread") return target.title;
  return target.kind === "new-thread" ? `New thread in ${target.workspace}` : "New chat";
}

/** Why a thread leads the list, at its row's end; a recent one says nothing. */
export function whyWords(why: TargetWhy | undefined): string | null {
  if (why === "last") return "Last time";
  if (why === "made") return "Made this";
  if (why === "open") return "Open now";
  if (why === "master") return "Master";
  return null;
}

/**
 * Why a send did not go, in one line that ends with what he still has: the capture. A code from this computer
 * (`session.ts`, `send.ts`) is worded here; words that are already his to read (an upload's reason) pass through.
 */
const STOPPED = "Capture stopped before the picture was taken";

export function failWords(why: string, computer?: string): string {
  const said: Record<string, string> = {
    picture: "The picture could not be taken",
    engine: STOPPED,
    stalled: STOPPED,
    sleep: STOPPED,
    lock: STOPPED,
    session: STOPPED,
    displays: STOPPED,
    "refused-app": "That app is never captured",
    silent: `${computer ?? "That computer"} did not answer`,
    unreachable: `${computer ?? "That computer"} is out of reach`,
    "no-target": "Pick where it goes",
    undelivered: "The thread did not take the message",
  };
  const words = said[why] ?? why;
  return `Not sent. ${words}.`.replace(/\.\.$/, ".");
}

/** What an aim he asked for was refused for, and the press that mends it. */
export function refusedWords(why: string): { line: string; pane: string | null } {
  if (why === "screen-recording") return { line: "Capture needs Screen Recording to see other apps", pane: "Open Settings" };
  if (why === "accessibility") return { line: "Capture needs Accessibility to take your clicks", pane: "Open Settings" };
  if (why === "refused-app") return { line: "That app is never captured", pane: null };
  if (why === "picture") return { line: "The picture could not be taken", pane: null };
  if (["engine", "stalled", "sleep", "lock", "session", "displays"].includes(why)) return { line: STOPPED, pane: null };
  return { line: "Capture cannot start on this computer", pane: null };
}
