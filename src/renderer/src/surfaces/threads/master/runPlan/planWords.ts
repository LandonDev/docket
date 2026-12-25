import type { ThreadType } from "../../../../lib/tcserver/types";
import type { PlanReview, RoundBegins } from "./planWire";

/**
 * The run plan's words: a kind of thread as he names it, when a round starts, what a thread waits for, a count. Pure,
 * so every word is tested without a DOM.
 */

/** A kind of thread in a plan: its type, or a master of its own batch. */
export type PlanKind = ThreadType | "master";

/** The kinds in the order a long round lists them: what he rules on first, then what is built on it. */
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

/** A round's place as its name: "Round 2". */
export const roundWord = (index: number): string => `Round ${index + 1}`;

/** Names in one phrase: "A", "A and B", "A and 2 more". */
export const namesWord = (names: readonly string[]): string =>
  names.length < 2 ? (names[0] ?? "") : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]} and ${names.length - 1} more`;

/**
 * When a round that has not started will. `above`: the plan begins once the batch above its master has. `asks`: the
 * plan waits for his word. `on`: the few threads that alone hold it, once the round before runs.
 */
export function startsWords(begins: RoundBegins, index: number, at: { above?: boolean; asks?: boolean; held?: boolean; on?: readonly string[] } = {}): string {
  if (at.held) return "On hold";
  if (index === 0) return at.above ? "With the batch above" : at.asks ? "On your word" : "Starting";
  if (begins === "press") return "On your word";
  if (at.on?.length && at.on.length <= 2) return `When ${namesWord(at.on)} ${at.on.length === 1 ? (begins === "landed" ? "lands" : "is done") : begins === "landed" ? "land" : "are done"}`;
  return begins === "landed" ? `When round ${index} lands` : `When round ${index} is done`;
}

const score = (n: number): string => String(Number(n.toFixed(2)));
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The review asked for on this very thread, as it reads after the name; null where none was. The batch's own bar is its rules' to say. */
export function reviewAsked(review: PlanReview | undefined): string | null {
  if (review?.mode !== "own") return null;
  if (review.recipe) return `${capital(review.recipe.replace(/[-_]+/g, " "))} review`;
  const seats = [review.opus ? `Opus ${score(review.opus)}` : null, review.sol ? `Sol ${score(review.sol)}` : null].filter(Boolean);
  return seats.length ? `review by ${seats.join(" and ")}` : null;
}

/** A name inside a sentence: "The box" reads "the box"; "iOS build" and "QA" stay. */
export const inSentence = (name: string): string => (/^([A-Z][a-z]|A )/.test(name) ? name.charAt(0).toLowerCase() + name.slice(1) : name);

/** What a thread waits for, after its name: "after Offline maps: storage", "after Hut bookings and 2 more". */
export const afterWords = (titles: readonly string[]): string | null => (titles.length ? `after ${namesWord(titles)}` : null);
