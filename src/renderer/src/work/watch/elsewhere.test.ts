import { describe, expect, it, vi } from "vitest";
import { dayTime } from "../../lib/duration";
import { elsewhereLine, noteSeat, resetElsewhere, seatCopyOf, withCopyLine } from "./elsewhere";
import { canvasItem } from "../canvas/testkit";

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
    expect(line).toMatchObject({ tone: "needs", word: "The box is not answering", detail: `A copy as of ${dayTime(copy.at, now)}`, action: { label: "Retry" }, wrap: true });
    expect(elsewhereLine(copy, null, async () => undefined, now).word).toBe("A copy");
  });

  it("says a Retry that could not read the file again, its reason after the copy's time", () => {
    const line = elsewhereLine(copy, { name: "the box", away: false }, async () => undefined, now, "The file was moved.");
    expect(line).toMatchObject({ tone: "failed", word: "Couldn't read it again", detail: `A copy as of ${dayTime(copy.at, now)}. The file was moved.` });
  });

  it("says a failed Retry over the holder away: his press's answer comes first", () => {
    const line = elsewhereLine(copy, { name: "the box", away: true }, async () => undefined, now, "The box is not answering.");
    expect(line).toMatchObject({ tone: "failed", word: "Couldn't read it again", detail: `A copy as of ${dayTime(copy.at, now)}. The box is not answering.` });
  });

  it("is one date for every view of one copy: a sibling's view of the item takes a Retry's new date", () => {
    resetElsewhere();
    const item = canvasItem("copy-1", { kind: "sheet" });
    noteSeat("local", "kid", "r1", { item, copy });
    noteSeat("local", "sib", "r7", { item, copy });
    noteSeat("local", "kid", "r1", { item, copy: { ...copy, at: copy.at + 3_600_000 } });
    expect(seatCopyOf("local", "sib", "r7")?.at).toBe(copy.at + 3_600_000);
    expect(seatCopyOf("local", "sib", "r1")).toBeNull();
    resetElsewhere();
  });

  it("folds the copy's time into a kind's own quiet line, and gives way to a kind's failure but not to the holder away", () => {
    const quiet = elsewhereLine(copy, null, async () => undefined, now);
    const readOnly = withCopyLine({ tone: "quiet", word: "Read only", detail: "Saved as .xlsb" }, quiet);
    expect(readOnly).toMatchObject({ tone: "quiet", word: "Read only", detail: `Saved as .xlsb. A copy as of ${dayTime(copy.at, now)}`, action: { label: "Retry" } });
    expect(withCopyLine({ tone: "failed", word: "LifeOS did not answer" }, quiet).word).toBe("LifeOS did not answer");
    const away = elsewhereLine(copy, { name: "the box", away: true }, async () => undefined, now);
    expect(withCopyLine({ tone: "failed", word: "LifeOS did not answer" }, away)).toBe(away);
    expect(withCopyLine(null, quiet)).toBe(quiet);
  });
});
