import { describe, expect, it } from "vitest";
import {
  timeFilterStart,
} from "./sessionFilters";

describe("timeFilterStart", () => {
  it("starts today at local midnight", () => {
    const now = new Date("2026-08-25T15:00:00").getTime();
    expect(timeFilterStart("today", now)).toBe(
      new Date("2026-08-25T00:00:00").getTime(),
    );
  });
});
