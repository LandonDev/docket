import { describe, expect, it } from "vitest";
import {
  mergeHistorySummary,
  replaceProjectHistory,
} from "./sessionHistory";
import type { SessionSummary } from "./sessionStore";

function summary(
  id: string,
  cwd: string,
  updatedAt = 1,
): SessionSummary {
  return {
    id,
    cwd,
    harness: "cursor",
    model: "gpt-5",
    runtimeMode: "supervised",
    title: `cursor · ${id}`,
    createdAt: updatedAt,
    updatedAt,
    additions: 0,
    deletions: 0,
  };
}

describe("replaceProjectHistory", () => {
  it("swaps one project's rows and keeps the others cached", () => {
    const current = [
      summary("a1", "/tmp/project-a", 3),
      summary("b1", "/tmp/project-b", 2),
    ];
    const next = replaceProjectHistory(current, "/tmp/project-a", [
      summary("a2", "/tmp/project-a", 5),
    ]);
    expect(next.map((row) => row.id).sort()).toEqual(["a2", "b1"]);
  });

});

describe("pinned sessions", () => {
  it("keeps pinned sessions above newer unpinned ones", () => {
    const current = [
      summary("new", "/tmp/project-a", 20),
      { ...summary("pin", "/tmp/project-a", 5), pinned: true },
    ];
    const next = mergeHistorySummary(
      current,
      summary("new", "/tmp/project-a", 30),
    );
    expect(next.map((row) => row.id)).toEqual(["pin", "new"]);
  });

  it("preserves pin when an incoming summary omits it", () => {
    const current = [
      { ...summary("pin", "/tmp/project-a", 5), pinned: true },
    ];
    const next = mergeHistorySummary(
      current,
      summary("pin", "/tmp/project-a", 9),
    );
    expect(next[0]).toMatchObject({ id: "pin", pinned: true, updatedAt: 9 });
  });

  it("returns an unpinned session to recency order", () => {
    const current = [
      { ...summary("pin", "/tmp/project-a", 5), pinned: true },
      summary("new", "/tmp/project-a", 20),
    ];
    const next = mergeHistorySummary(current, {
      ...summary("pin", "/tmp/project-a", 5),
      pinned: false,
    });
    expect(next.map((row) => row.id)).toEqual(["new", "pin"]);
    expect(next.find((row) => row.id === "pin")?.pinned).toBe(false);
  });

});
