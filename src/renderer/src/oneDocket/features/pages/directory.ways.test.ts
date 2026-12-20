import { describe, expect, it, vi } from "vitest";

vi.mock("../../../work/views/registry", () => ({ rowOfView: () => null, workColumnViews: () => ({ daily: [] }), workViewRows: () => [], WORK_VIEWS: {} }));
vi.mock("../../../lib/workPlaces", () => ({ workPlaceRows: () => [] }));
vi.mock("../../../lib/native", () => ({ isWebMode: () => false }));

import { directory, matches, yourWays } from "./directory";

const labels = (ways: boolean): string[] => directory(false, false, false, false, ways).flatMap((group) => group.items.map((item) => item.label));

describe("Your ways in Pages", () => {
  it("is listed among Docket's pages only while its view is mounted to answer", () => {
    expect(labels(true)).toContain("Your ways");
    expect(labels(false)).not.toContain("Your ways");
  });

  it("is one row, found by its name, that opens through its door and not a route", () => {
    expect(labels(true).filter((label) => label === "Your ways")).toHaveLength(1);
    expect(yourWays.to).toBe("yourWays");
    expect(matches(yourWays, "ways")).toBe(true);
  });
});
