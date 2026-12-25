import { describe, expect, it } from "vitest";
import {
  CONTEXT_WARN_RATIO,
  contextPercent,
  contextRatio,
  contextTone,
  compactedAt,
  contextTooltip,
  dropContextWindow,
  formatTokens,
  isCompacting,
  steerAfterCompacting,
  mergeContextUsage,
} from "./contextUsage";

describe("contextRatio", () => {
  it("divides used by the window", () => {
    expect(contextRatio({ used: 128_000, window: 256_000 })).toBe(0.5);
  });

  it("has no ratio without a window", () => {
    expect(contextRatio({ used: 128_000 })).toBeNull();
    expect(contextRatio(undefined)).toBeNull();
  });

  it("clamps a window overrun to full rather than overflowing the ring", () => {
    expect(contextRatio({ used: 300_000, window: 256_000 })).toBe(1);
  });

  it("rejects nonsense readings", () => {
    expect(contextRatio({ used: -5, window: 100 })).toBeNull();
    expect(contextRatio({ used: 10, window: 0 })).toBeNull();
  });
});

describe("contextPercent", () => {
  it("rounds to whole percent", () => {
    expect(contextPercent({ used: 176_000, window: 256_000 })).toBe(69);
  });
});

describe("formatTokens", () => {
  it("keeps small counts exact", () => {
    expect(formatTokens(0)).toBe("0");
    expect(formatTokens(980)).toBe("980");
  });

  it("abbreviates thousands and millions", () => {
    expect(formatTokens(1_000)).toBe("1K");
    expect(formatTokens(1_500)).toBe("1.5K");
    expect(formatTokens(176_000)).toBe("176K");
    expect(formatTokens(1_000_000)).toBe("1M");
    expect(formatTokens(1_200_000)).toBe("1.2M");
  });
});

describe("contextTooltip", () => {
  it("reads like the composer hover", () => {
    expect(contextTooltip({ used: 176_000, window: 256_000 })).toEqual({
      headline: "69% context used",
      detail: "176K / 256K tokens",
    });
  });

  it("omits the denominator when the window is unknown", () => {
    expect(contextTooltip({ used: 176_000 })).toEqual({
      headline: "Context used",
      detail: "176K tokens",
    });
  });
});

describe("mergeContextUsage", () => {
  it("replaces the level instead of accumulating", () => {
    const first = mergeContextUsage(undefined, { used: 30_000 });
    expect(mergeContextUsage(first, { used: 45_000 })).toEqual({
      used: 45_000,
    });
  });

  it("keeps a window reported on an earlier message", () => {
    const seeded = mergeContextUsage(undefined, {
      used: 10_000,
      window: 200_000,
    });
    expect(mergeContextUsage(seeded, { used: 20_000 })).toEqual({
      used: 20_000,
      window: 200_000,
    });
  });

  it("keeps the level when only a window arrives", () => {
    const seeded = mergeContextUsage(undefined, { used: 10_000 });
    expect(mergeContextUsage(seeded, { window: 200_000 })).toEqual({
      used: 10_000,
      window: 200_000,
    });
  });

  it("drops back down after the harness compacts", () => {
    const full = mergeContextUsage(undefined, {
      used: 190_000,
      window: 200_000,
    });
    expect(mergeContextUsage(full, { used: 40_000 })).toEqual({
      used: 40_000,
      window: 200_000,
    });
  });
});

describe("dropContextWindow", () => {
  it("keeps the level but forgets the model-specific window", () => {
    expect(dropContextWindow({ used: 30_000, window: 1_000_000 })).toEqual({
      used: 30_000,
    });
  });

  it("passes through nothing", () => {
    expect(dropContextWindow(undefined)).toBeUndefined();
  });

  it("leaves the ring hidden until the next turn re-reports", () => {
    expect(contextRatio(dropContextWindow({ used: 30_000, window: 200_000 }))).toBeNull();
  });
});

describe("contextTone", () => {
  it("is muted until 90% of the way to the compaction point and amber from there, never red", () => {
    expect(CONTEXT_WARN_RATIO).toBe(0.9);
    // A 200k window compacts at 157K, a 1M one at 850K (shared/compaction.ts).
    expect(contextTone(0, 200_000)).toBe("text-muted-foreground");
    expect(contextTone(141_299, 200_000)).toBe("text-muted-foreground");
    expect(contextTone(141_300, 200_000)).toBe("text-warning");
    expect(contextTone(764_999, 1_000_000)).toBe("text-muted-foreground");
    expect(contextTone(765_000, 1_000_000)).toBe("text-warning");
    expect(contextTone(1_000_000, 1_000_000)).toBe("text-warning");
  });

  it("is amber from 90% of the way to a thread's own ceiling, where that is under its window's point", () => {
    expect(contextTone(359_999, 1_000_000, "claude", 400_000)).toBe("text-muted-foreground");
    expect(contextTone(360_000, 1_000_000, "claude", 400_000)).toBe("text-warning");
    // A 200k window's own point is lower, and his own chat has no ceiling.
    expect(contextTone(141_300, 200_000, "claude", 400_000)).toBe("text-warning");
    expect(contextTone(764_999, 1_000_000, "claude", Infinity)).toBe("text-muted-foreground");
  });

  it("stays muted for Antigravity, which nothing compacts by itself; every other harness keeps the amber", () => {
    expect(contextTone(1_000_000, 1_048_576, "antigravity")).toBe("text-muted-foreground");
    expect(contextTone(900_000, 1_000_000, "claude")).toBe("text-warning");
    expect(contextTone(900_000, 1_000_000, "codex")).toBe("text-warning");
  });
});

describe("compactedAt", () => {
  it("reads the fold's last compaction time, and null for a projection without one", () => {
    expect(compactedAt({ thread: { compactedAt: 1_234 } })).toBe(1_234);
    expect(compactedAt({ thread: {} })).toBeNull();
    expect(compactedAt(null)).toBeNull();
  });
});

describe("isCompacting", () => {
  it("reads the fold's compacting flag, and false for a projection without one", () => {
    expect(isCompacting({ thread: { compacting: true } })).toBe(true);
    expect(isCompacting({ thread: { compacting: false } })).toBe(false);
    expect(isCompacting({ thread: {} })).toBe(false);
    expect(isCompacting(undefined)).toBe(false);
  });
});

describe("steerAfterCompacting", () => {
  const compacting = { thread: { compacting: true } };
  it("is a steer at sent while the thread compacts", () => {
    expect(steerAfterCompacting({ state: "sent" }, compacting)).toBe(true);
  });
  it("is not once read, nor when nothing compacts", () => {
    expect(steerAfterCompacting({ state: "received" }, compacting)).toBe(false);
    expect(steerAfterCompacting({ state: "sent" }, { thread: {} })).toBe(false);
    expect(steerAfterCompacting(undefined, compacting)).toBe(false);
  });
});
