import type { OutboxItem } from "@shared/contract-work-outbox";
import { workErrorWords } from "../../lib/workErrorWords";

/**
 * A failure the Outbox shows, in his words (lib/workErrorWords.ts): a host's error that arrives inside an answer (a
 * failed row's reason, a press the host refused) is worded as any other, and one never written for him gives way to
 * the act's own line. A press changes something, so a lost answer reads as unknown, never as failed.
 */

/**
 * Why a held act did not go: a send whose outcome is unknown reads as unknown. A change to files (`file.act`) says what
 * did not happen in the host's own words and the presses its bar offers: "<Verb> again" or Discard, and, when it may
 * have happened, to look at the file first.
 */
export function itemFailWords(item: Pick<OutboxItem, "error" | "outcomeUnknown"> & Partial<Pick<OutboxItem, "kind" | "verb">>, host?: string): string {
  const why = workErrorWords(item.error ?? "", { host, write: item.outcomeUnknown === true });
  if (item.kind === "file.act") {
    const again = `${item.verb ?? "Try"} again`;
    if (item.outcomeUnknown) return `${why ? `${why} ` : ""}It may have happened: look at the file first, then press ${again} or Discard.`;
    return `${why || "The files did not change."} To try once more, press ${again}; to drop it, Discard.`;
  }
  return why || "It couldn't be sent";
}

/** What he pressed is done, and its thread did not wake for it (`threadError`): the thread itself says why in full. */
export function notWokenWords(threadError: string): string {
  return `Its thread did not start. ${/^this thread's folder (no longer exists|is gone)/.test(threadError) ? "Its folder is gone." : "Open it to see why."}`;
}

/** What he pressed ran, and a question it opened is still his to press: the host's own words (computer/run.ts `leftOpen`). */
export function leftWords(item: Pick<OutboxItem, "result">): string | null {
  const left = (item.result?.ref as { left?: unknown } | undefined)?.left;
  return typeof left === "string" && left ? left : null;
}

/** Why a press (send, discard, a grant, an undo) went wrong, else the act's own line. */
export function pressFailWords(err: unknown, otherwise: string, host?: string): string {
  return workErrorWords(err, { host, write: true }) || otherwise;
}
