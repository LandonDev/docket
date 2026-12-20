import type { JudgmentInput } from "@shared/modelTests";
import { chordKey } from "../../../lib/keys";

/**
 * The judging table's rules, apart from any screen: what a key does and how
 * a press changes a judgement. A rank per letter, 1 best; two letters on one
 * rank are a tie; a letter he leaves is not ranked yet; unusable stands in
 * for a rank. Every press is a whole judgement the host can keep as it is.
 */

export const EMPTY_JUDGMENT: JudgmentInput = { ranks: {}, picks: [], unusable: [], reason: "", notes: {} };

export function judgmentOf(saved: Partial<JudgmentInput> | null | undefined): JudgmentInput {
  return {
    ranks: { ...(saved?.ranks ?? {}) },
    picks: [...(saved?.picks ?? [])],
    unusable: [...(saved?.unusable ?? [])],
    reason: saved?.reason ?? "",
    notes: { ...(saved?.notes ?? {}) },
  };
}

/** Gives a letter a rank; the same rank again takes it off. A rank takes the letter out of unusable. */
export function rank(j: JudgmentInput, letter: string, place: number): JudgmentInput {
  const ranks = { ...j.ranks };
  if (ranks[letter] === place) delete ranks[letter];
  else ranks[letter] = place;
  return { ...j, ranks, unusable: j.unusable.filter((l) => l !== letter) };
}

/** Marks a letter unusable, or takes the mark off; the mark takes its rank away. */
export function unusable(j: JudgmentInput, letter: string): JudgmentInput {
  const marked = j.unusable.includes(letter);
  const ranks = { ...j.ranks };
  delete ranks[letter];
  return { ...j, ranks, unusable: marked ? j.unusable.filter((l) => l !== letter) : [...j.unusable, letter] };
}

/** Takes both the rank and the mark off a letter. */
export function clear(j: JudgmentInput, letter: string): JudgmentInput {
  const ranks = { ...j.ranks };
  delete ranks[letter];
  return { ...j, ranks, unusable: j.unusable.filter((l) => l !== letter) };
}

export type Mark = { rank: number } | "unusable" | null;
export const markOf = (j: JudgmentInput, letter: string): Mark =>
  j.unusable.includes(letter) ? "unusable" : j.ranks[letter] ? { rank: j.ranks[letter]! } : null;

/** Whether two letters or more share this letter's rank. */
export const tied = (j: JudgmentInput, letter: string): boolean => {
  const place = j.ranks[letter];
  return place !== undefined && Object.values(j.ranks).filter((r) => r === place).length > 1;
};

export const sameJudgment = (a: JudgmentInput, b: JudgmentInput): boolean => JSON.stringify(judgmentOf(a)) === JSON.stringify(judgmentOf(b));

export type KeyMove =
  | { move: "letter" | "test"; by: -1 | 1 }
  | { rank: number }
  | { unusable: true }
  | { clear: true }
  | { reason: true }
  | { reveal: true };

/** What a key does on the table, for a task of `letters` results; null leaves the key alone. */
export function keyMove(event: Parameters<typeof chordKey>[0] & Pick<KeyboardEvent, "key" | "shiftKey">, letters: number): KeyMove | null {
  // A chord (⌘, Ctrl, ⌥) is the app's, never the table's.
  if (chordKey(event)) return null;
  switch (event.key) {
    case "ArrowLeft":
      return { move: "letter", by: -1 };
    case "ArrowRight":
      return { move: "letter", by: 1 };
    case "ArrowUp":
      return { move: "test", by: -1 };
    case "ArrowDown":
      return { move: "test", by: 1 };
    case "x":
    case "X":
      return { unusable: true };
    case "Backspace":
    case "Delete":
    case "0":
      return { clear: true };
    case "r":
    case "R":
      return { reason: true };
    case "Enter":
      return event.shiftKey ? null : { reveal: true };
  }
  const n = Number(event.key);
  return Number.isInteger(n) && n >= 1 && n <= letters ? { rank: n } : null;
}

/** One step through a list that stops at its ends. */
export const step = (index: number, by: number, length: number): number => Math.max(0, Math.min(length - 1, index + by));

const ORDINAL = ["1st", "2nd", "3rd"];
export const ordinal = (n: number): string => ORDINAL[n - 1] ?? `${n}th`;
