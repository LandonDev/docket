import type { ThreadState } from "../../components/ui/status";

/** A need he cleared by hand still waits. Its row says so in the plain muted word, with no amber, until the
 *  thread's status moves or a new need shows (docs/agents/one-docket.md "Clearing a Needs you"). */
export const CLEARED_WORD = "Waiting";

/** The state and word a mark draws: `cleared` is a waiting thread whose every need he cleared. */
export function needMark(state: ThreadState, cleared: boolean | undefined): { state: ThreadState; word?: string } {
  return cleared && state === "waiting" ? { state: "queued", word: CLEARED_WORD } : { state };
}
