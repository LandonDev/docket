import { workErrorWords } from "./workErrorWords";

/**
 * A press that failed, in words: a refusal the host words for a thread (a
 * paused one) by its own sentence, a known one as `workErrorWords` says it,
 * else one fixed line. Never the thrown text with its ids and sockets.
 */
export function errorLine(err: unknown): string {
  const text = (err instanceof Error ? err.message : String(err ?? "")).replace(/\s+/g, " ").trim();
  if (/\bis manually paused\b/i.test(text)) return "This thread is paused. Resume it, then try again.";
  return workErrorWords(text) || "That did not go through. Try again.";
}
