import { describe, expect, it } from "vitest";
import {
  KEEP_HEIGHTS,
  forgetRowHeights,
  keepRowHeights,
  keptRowHeights,
  peekTranscriptScroll,
  saveTranscriptScroll,
  takeTranscriptScroll,
} from "./transcriptScrollMemory";

describe("transcript scroll memory", () => {
  it("round-trips a reader's place per session and clears it for a follower", () => {
    saveTranscriptScroll("s1", { anchor: { key: "a0", offset: 12 } });
    expect(peekTranscriptScroll("s1")).toEqual({ anchor: { key: "a0", offset: 12 } });
    expect(takeTranscriptScroll("s1")).toEqual({ anchor: { key: "a0", offset: 12 } });
    expect(takeTranscriptScroll("s1")).toBeUndefined();
    saveTranscriptScroll("s2", { anchor: { key: "b0", offset: 0 } });
    saveTranscriptScroll("s2", null);
    expect(peekTranscriptScroll("s2")).toBeUndefined();
    saveTranscriptScroll("", { anchor: { key: "b0", offset: 0 } });
    expect(peekTranscriptScroll("")).toBeUndefined();
  });
});

describe("kept row heights", () => {
  const some = (n: number) => new Map([["a0", n], ["a1", n + 1]]);

  it("answers a session's heights at the width they were measured at, and nothing at another", () => {
    const live = some(40);
    keepRowHeights("h1", 812.4, live);
    expect(keptRowHeights("h1", 812)).toEqual(some(40));
    expect(keptRowHeights("h1", 640)).toBeUndefined();
    expect(keptRowHeights("h2", 812)).toBeUndefined();
    // A copy: the pane's own map moving on changes nothing kept.
    live.set("a0", 99);
    expect(keptRowHeights("h1", 812)?.get("a0")).toBe(40);
    // No session, no width (a pane that never laid out) or no rows keeps nothing.
    keepRowHeights("", 812, some(1));
    keepRowHeights("h3", 0, some(1));
    keepRowHeights("h4", 812, new Map());
    expect(keptRowHeights("", 812)).toBeUndefined();
    expect(keptRowHeights("h3", 0)).toBeUndefined();
    expect(keptRowHeights("h4", 812)).toBeUndefined();
    forgetRowHeights("h1");
    expect(keptRowHeights("h1", 812)).toBeUndefined();
  });

  it("keeps the latest sessions only, the oldest kept dropped first", () => {
    for (let i = 0; i <= KEEP_HEIGHTS; i++) keepRowHeights(`lru${i}`, 800, some(i));
    expect(keptRowHeights("lru0", 800)).toBeUndefined();
    expect(keptRowHeights("lru1", 800)).toEqual(some(1));
    // Kept again, a session is the newest.
    keepRowHeights("lru1", 800, some(1));
    keepRowHeights("lru-next", 800, some(9));
    expect(keptRowHeights("lru1", 800)).toEqual(some(1));
    expect(keptRowHeights("lru2", 800)).toBeUndefined();
    for (let i = 0; i <= KEEP_HEIGHTS; i++) forgetRowHeights(`lru${i}`);
    forgetRowHeights("lru-next");
  });

  it("drops the sessions the store no longer holds, at the next keep", () => {
    keepRowHeights("gone", 800, some(1));
    keepRowHeights("held", 800, some(2));
    keepRowHeights("now", 800, some(3), (id) => id === "held");
    expect(keptRowHeights("gone", 800)).toBeUndefined();
    expect(keptRowHeights("held", 800)).toEqual(some(2));
    // The session being kept is the pane's own: its turn to be judged comes later.
    expect(keptRowHeights("now", 800)).toEqual(some(3));
  });
});
