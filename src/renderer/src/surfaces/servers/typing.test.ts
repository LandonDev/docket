import { afterEach, expect, it, vi } from "vitest";
import { CAST_PAUSE_MS, castTo, isTyping } from "./typing";

afterEach(() => vi.useRealTimers());

it("copies his keys and nothing a program asked his terminal for", () => {
  for (const key of ["a", "\r", "\u0003", "\u001b[A", "\u001bOP", "\u001b[1;5C", "\u001b[200~two\nlines\u001b[201~", "\u001b"]) expect(isTyping(key), JSON.stringify(key)).toBe(true);
  for (const own of ["\u001b[<0;12;4M", "\u001b[M !!", "\u001b[I", "\u001b[O", "\u001b]11;rgb:1111/1111/1111\u0007", "\u001b[24;80R", "\u001b[?1;2c", "\u001b[0n"]) expect(isTyping(own), JSON.stringify(own)).toBe(false);
  expect(isTyping(new Uint8Array([97]))).toBe(false);
});

it("ends once he has typed nothing for the pause, and never after it was stopped", () => {
  vi.useFakeTimers();
  const end = vi.fn();
  const stop = castTo.watch(end);
  vi.advanceTimersByTime(CAST_PAUSE_MS - 1);
  castTo.typed();
  vi.advanceTimersByTime(CAST_PAUSE_MS - 1);
  expect(end).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(end).toHaveBeenCalledTimes(1);
  stop();
  castTo.typed();
  vi.advanceTimersByTime(CAST_PAUSE_MS * 2);
  expect(end).toHaveBeenCalledTimes(1);
});
