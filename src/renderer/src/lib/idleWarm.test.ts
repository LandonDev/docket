import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ recents: [] as { path: string; openedAt: number }[], projectCwd: "/code/a", queued: [] as string[], warmed: [] as string[] }));
vi.mock("../stores/project", () => ({ projectStore: { getState: () => ({ recents: state.recents, projectCwd: state.projectCwd }) } }));
vi.mock("../surfaces/chunks", () => ({ settingsChunk: { name: "settings" } }));
vi.mock("./lazyChunk", () => ({ preloadWhenIdle: (chunk: { name: string }) => void state.queued.push(chunk.name) }));
vi.mock("./tcserver/workspaces", () => ({
  workspaceStore: { getSnapshot: () => ({ workspaces: [] }) },
  workspaceByPath: (_: unknown, path: string) => (path.startsWith("/work") ? { kind: "work" } : { kind: undefined }),
}));
vi.mock("./placeIntent", () => ({ warmPlace: (path: string) => void state.warmed.push(path) }));

import { IDLE_WARM_AFTER_MS, jobToWarm, warmAtIdle } from "./idleWarm";

beforeEach(() => {
  vi.useFakeTimers();
  state.queued = [];
  state.warmed = [];
});
afterEach(() => vi.useRealTimers());

describe("the idle warm", () => {
  it("picks the most recent Work job that is not on screen", () => {
    state.recents = [
      { path: "/work/old", openedAt: 1 },
      { path: "/code/b", openedAt: 9 },
      { path: "/work/new", openedAt: 5 },
    ];
    state.projectCwd = "/code/a";
    expect(jobToWarm()).toBe("/work/new");
    state.projectCwd = "/work/new";
    expect(jobToWarm()).toBe("/work/old");
    state.recents = [{ path: "/code/b", openedAt: 9 }];
    expect(jobToWarm()).toBeNull();
  });

  it("runs once a launch, after the first paint: Settings' chunk in the queue, then the job's place", async () => {
    state.recents = [{ path: "/work/new", openedAt: 5 }];
    state.projectCwd = "/code/a";
    warmAtIdle();
    warmAtIdle();
    expect(state.queued).toEqual([]);
    await vi.advanceTimersByTimeAsync(IDLE_WARM_AFTER_MS);
    expect(state.queued).toEqual(["settings"]);
    await vi.runAllTimersAsync();
    expect(state.warmed).toEqual(["/work/new"]);
  });
});
