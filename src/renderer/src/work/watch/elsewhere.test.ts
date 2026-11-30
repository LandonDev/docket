import { describe, expect, it, vi } from "vitest";
import { dayTime } from "../../lib/duration";
import { elsewhereLine } from "./elsewhere";

/** A copy of another computer's file, as its item's line says it. */
describe("a copy's line", () => {
  const copy = { host: "env_mac", at: Date.UTC(2026, 10, 30, 20, 4) };
  const now = copy.at + 60_000;

  it("is quiet while its holder answers: a copy, as of when, and Retry", async () => {
    const retry = vi.fn(async () => undefined);
    const line = elsewhereLine(copy, { name: "Landon's Mac", away: false }, retry, now);
    expect(line).toMatchObject({ tone: "quiet", word: "A copy", detail: `as of ${dayTime(copy.at, now)}` });
    await line.action!.run();
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("names the holder while its link is down, with the copy's time and Retry, and only then", () => {
    const line = elsewhereLine(copy, { name: "the box", away: true }, async () => undefined, now);
    expect(line).toMatchObject({ tone: "failed", word: "The box is not answering", detail: `Copy from ${dayTime(copy.at, now)}`, action: { label: "Retry" }, wrap: true });
    expect(elsewhereLine(copy, null, async () => undefined, now).word).toBe("A copy");
  });
});
