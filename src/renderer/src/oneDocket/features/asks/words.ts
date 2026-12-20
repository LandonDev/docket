import { timesWords, type Ask, type AskState } from "@shared/askList";
import type { ThreadState } from "../../../components/ui/status";
import { dayShort, dayTime } from "../../../lib/duration";

/** An ask's state on the one status map (docs/DESIGN.md "Status vocabulary"): the glyph and tone of the thread state it stands nearest, with the ask's own word. */
export const STATE_MARK: Record<AskState, { state: ThreadState; word: string }> = {
  heard: { state: "queued", word: "Heard" },
  building: { state: "working", word: "Building" },
  review: { state: "watching", word: "In review" },
  landed: { state: "done", word: "Landed" },
  shipped: { state: "done", word: "Shipped" },
  dropped: { state: "stopped", word: "Dropped" },
};

/** Who says to drop an ask: the thread by its name, where it has one. */
export const proposalWords = (proposal: NonNullable<Ask["proposal"]>): string => `${proposal.thread?.title || "A thread"} says drop it`;

/**
 * A row's accessible name: its facts in order, said once. His words, where it stands, "in <release>" when it
 * shipped, and how often when he has said it more than once ("Plant cards the same height, Shipped in 1.0.540,
 * Twice"). The row's own text is hidden from a screen reader, so nothing is read twice.
 */
export function askName(ask: Ask): string {
  const mark = STATE_MARK[ask.state].word;
  const stands = ask.state === "shipped" && ask.release ? `${mark} in ${ask.release}` : ask.proposal ? `${mark}, ${proposalWords(ask.proposal)}` : mark;
  return [ask.words, stands, timesWords(ask.times)].filter(Boolean).join(", ");
}

/** What an ask's state is about, after its word: the release it is in, why it was dropped, the release it came back from. */
export function stateDetail(ask: Ask): string | undefined {
  if (ask.proposal) return proposalWords(ask.proposal);
  if (ask.state === "shipped") return ask.release ? `in ${ask.release}` : undefined;
  if (ask.state === "dropped") return ask.why;
  if (ask.state === "landed") return "not in a release yet";
  return ask.release ? `still wrong after ${ask.release}` : undefined;
}

/** The day he first said it, short enough for a column: the clock today, "Sun" this week, "Dec 5" before. */
export const sinceWords = (at: number, now: number): string => dayShort(at, now);
/** An instant in an ask's trail: "2:14 PM" today, "Mon 2:02 PM", "Dec 3, 9:12 AM". */
export const whenWords = (at: number, now: number): string => dayTime(at, now);

/** Every word of an ask a search may match. */
export function askMatches(ask: Ask, query: string): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const text = [ask.words, ask.thread?.title, ask.place?.name, ask.place?.project?.name, ask.release, ask.why, STATE_MARK[ask.state].word, ...ask.steps.map((step) => ("said" in step ? step.said : ""))]
    .join(" ")
    .toLowerCase();
  return terms.every((term) => text.includes(term));
}
