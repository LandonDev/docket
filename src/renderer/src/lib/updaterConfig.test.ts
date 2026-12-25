import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { get, check, apply, message, ask } = vi.hoisted(() => ({
  get: vi.fn(),
  check: vi.fn(),
  apply: vi.fn(),
  message: vi.fn(),
  ask: vi.fn(),
}));

vi.mock("./native", () => ({
  ask,
  message,
  updates: { get, check, apply, onStatus: vi.fn() },
}));
vi.mock("./sounds", () => ({ announceUpdateAvailable: vi.fn() }));

import { runUpdateFlow } from "./updater";

const status = (over: Record<string, unknown> = {}) => ({
  current: "1.0.95",
  latest: null as string | null,
  notes: "",
  canApply: true,
  checked: true,
  phase: "idle",
  ...over,
});

describe("runUpdateFlow", () => {
  beforeEach(() => {
    get.mockResolvedValue(status());
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("tells a manual check about a failed probe once", async () => {
    check.mockRejectedValue(new Error("network failed"));

    await expect(runUpdateFlow(true)).resolves.toMatchObject({
      phase: "error",
      error: "network failed",
    });
    expect(message).toHaveBeenCalledOnce();
    // Worded, never the raw text (which stays in the snapshot and main's log).
    expect(message).toHaveBeenCalledWith(
      "Couldn't check for updates.\n\nDocket could not reach the update feed.",
      expect.anything(),
    );
  });

});
