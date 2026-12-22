import type { ReviewRule } from "@server/shared/standingRules";
import type { ThreadType } from "../../../../lib/tcserver/types";
import type { PlanReview, RoundBegins } from "./planWire";

/**
 * The run plan card's words (plans/r7-run-plan.md, look A of reports/r7-run-plan-card-looks.md): a kind of thread as
 * he names it, when a round starts, the review a thread gets, a count. Pure, so every word is tested without a DOM.
 */

/** A kind of thread in a plan: its type, or a master of its own batch. */
export type PlanKind = ThreadType | "master";

/** The kinds in the order a round lists them: what he rules on first, then what is built on it. */
export const KIND_ORDER: readonly PlanKind[] = ["prototype", "research", "planning", "project-plan", "implementation", "orchestration", "chat", "master"];

const KIND_WORDS: Record<PlanKind, { one: string; many: string }> = {
  prototype: { one: "Look", many: "Looks" },
  research: { one: "Research", many: "Research" },
  planning: { one: "Plan", many: "Plans" },
  "project-plan": { one: "Project plan", many: "Project plans" },
  implementation: { one: "Build", many: "Builds" },
  orchestration: { one: "Orchestration", many: "Orchestrations" },
  chat: { one: "Chat", many: "Chats" },
  master: { one: "Master", many: "Masters" },
};

export const kindWord = (kind: PlanKind, n = 1): string => (n === 1 ? KIND_WORDS[kind].one : KIND_WORDS[kind].many);

export const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** "10 looks", "3 research", "1 build": a kind's count inside a sentence. */
export const kindCount = (kind: PlanKind, n: number): string => `${n} ${kindWord(kind, n).toLowerCase()}`;

/** A round's place as its name: "Round 2". */
export const roundWord = (index: number): string => `Round ${index + 1}`;

/**
 * When a round that has not started will: the first with Start, a later one when the round before is done (it has
 * landed, or is at rest: the host's rule, one word here) or on his word. `above`: the plan begins by itself once the
 * batch above its master has.
 */
export function startsWords(begins: RoundBegins, index: number, above = false): string {
  if (index === 0) return above ? "When the batch above begins" : "With Start";
  return begins === "press" ? "On your word" : `When round ${index} is done`;
}

const score = (n: number): string => String(Number(n.toFixed(2)));

/** A review bar as he says it: "Opus at 9", both seats as "Opus 9, Sol 8", none as "No review". */
function barWords(bar: Pick<ReviewRule, "opus" | "sol" | "rounds"> | null): string {
  if (!bar || bar.rounds === 0) return "No review";
  if (bar.opus > 0 && bar.sol > 0) return `Opus ${score(bar.opus)}, Sol ${score(bar.sol)}`;
  if (bar.opus > 0) return `Opus at ${score(bar.opus)}`;
  if (bar.sol > 0) return `Sol at ${score(bar.sol)}`;
  return "No review";
}

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The review one thread gets: none, a named review ("Council"), its own bar, or the batch's. */
export function reviewWords(review: PlanReview | undefined, bar: ReviewRule | null): string {
  if (review?.mode === "none") return "No review";
  if (review?.mode === "own") {
    if (review.recipe) return capital(review.recipe.replace(/[-_]+/g, " "));
    return barWords({ opus: review.opus ?? bar?.opus ?? 0, sol: review.sol ?? bar?.sol ?? 0, rounds: review.rounds ?? bar?.rounds ?? 1 });
  }
  // The host resolves the batch's bar onto the thread (`ThreadView.review`): its numbers win over the window's read.
  if (review?.mode === "rules" && review.opus !== undefined) return barWords({ opus: review.opus, sol: review.sol ?? 0, rounds: review.rounds ?? 1 });
  return barWords(bar);
}

/** A review inside a sentence: "no review", "council"; a reviewer's name keeps its capital ("Opus at 9"). */
export const reviewInSentence = (words: string): string => (/^(Opus|Sol)\b/.test(words) ? words : inSentence(words));

/** A name after the first in a comma sentence: "Update the box" reads "update the box"; "iOS build" and "QA" stay. */
export const inSentence = (name: string): string => (/^[A-Z][a-z]/.test(name) ? name.charAt(0).toLowerCase() + name.slice(1) : name);

/** What a thread waits for, after its name: "after Offline maps: storage", "after Hut bookings: payment and 2 more". */
export function afterWords(titles: readonly string[]): string | null {
  if (titles.length === 0) return null;
  return titles.length === 1 ? `after ${titles[0]}` : `after ${titles[0]} and ${titles.length - 1} more`;
}
