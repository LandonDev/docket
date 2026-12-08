import { describe, expect, it } from "vitest";
import { resetClock } from "./resetClock";

describe("resetClock (R4-S7)", () => {
  // A Wednesday at 10:00 in the reader's zone, and resets at 15:10 that day, the next day and a week on.
  const now = new Date(2026, 11, 9, 10, 0).getTime();
  const at = (days: number) => new Date(2026, 11, 9 + days, 15, 10).getTime();

  it("says a reset on a 12-hour clock in a locale whose own clock is 24-hour, today and on a later day", () => {
    expect(resetClock(at(0), now, "en-GB")).toMatch(/^3:10\s?pm$/i);
    expect(resetClock(at(1), now, "en-GB")).toMatch(/^Thu,? 3:10\s?pm$/i);
    expect(resetClock(at(8), now, "en-GB")).toMatch(/3:10\s?pm$/i);
  });

  it("is unchanged where the locale already writes 12 hours", () => {
    expect(resetClock(at(0), now, "en-US")).toMatch(/^3:10\sPM$/);
    expect(resetClock(at(1), now, "en-US")).toMatch(/^Thu 3:10\sPM$/);
  });
});
