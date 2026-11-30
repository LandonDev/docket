import { describe, expect, it, vi } from "vitest";

const warmed = vi.hoisted(() => ({ n: 0 }));
vi.mock("./data", () => ({ warmOverview: () => ((warmed.n += 1), Promise.resolve()) }));
vi.mock("./TrackerPage", () => ({ Head: () => null, View: () => null }));

import { warm } from "./index";

describe("the Projects row's intent", () => {
  it("reads the overview ahead on a hover or focus, and nothing at idle", () => {
    warm("idle");
    expect(warmed.n).toBe(0);
    warm("intent");
    expect(warmed.n).toBe(1);
  });
});
