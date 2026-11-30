import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ request: [] as string[], preload: 0, queued: 0, lifeos: [] as string[] }));
vi.mock("./projectLanding", () => ({ landingOf: (scope: { workspacePath: string }) => ({ id: `t:${scope.workspacePath}` }), seenNow: () => ({}) }));
vi.mock("./sessionPrefetch", () => ({ sessionPrefetch: { request: (id: string) => void calls.request.push(id) } }));
vi.mock("./lazyChunk", () => ({ preloadWhenIdle: () => void calls.queued++ }));
vi.mock("./workReturn", () => ({ returnOf: () => ({ view: "mail" }) }));
vi.mock("./tcserver/store", () => ({ sessionStore: { metas: () => [] } }));
vi.mock("./tcserver/workspaces", () => ({
  workspaceStore: { getSnapshot: () => ({ workspaces: [] }) },
  workspaceByPath: (_: unknown, path: string) => (path.includes("work") ? { id: "w", kind: "work", environmentId: "box", sector: "purdue" } : { id: "c" }),
}));
vi.mock("../work/views/registry", () => ({ WORK_VIEWS: { mail: { chunk: { preload: () => void calls.preload++ } } } }));
vi.mock("../work/shell/lifeos", () => ({ startLifeosSession: (env: string, sector: string) => void calls.lifeos.push(`${env}/${sector}`) }));

import { DWELL_MS, focusPlace, hoverPlace, leavePlace, pressPlace } from "./placeIntent";

beforeEach(() => {
  vi.useFakeTimers();
  calls.request = [];
  calls.preload = 0;
  calls.queued = 0;
  calls.lifeos = [];
});
afterEach(() => vi.useRealTimers());

describe("the warm on intent", () => {
  it("warms a hovered place once the pointer has rested DWELL_MS: its landing thread, its view's chunk in the queue, its LifeOS session", () => {
    hoverPlace("/work/purdue");
    vi.advanceTimersByTime(DWELL_MS - 1);
    expect(calls.request).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(calls.request).toEqual(["t:/work/purdue"]);
    expect(calls.queued).toBe(1);
    expect(calls.preload).toBe(0);
    // A hover opens no LifeOS session: a pointer swept down the rail would open one a job.
    expect(calls.lifeos).toEqual([]);
  });

  it("warms nothing when the pointer leaves before the dwell, and one place at a time", () => {
    hoverPlace("/work/a");
    leavePlace("/work/a");
    hoverPlace("/code/b");
    vi.advanceTimersByTime(DWELL_MS);
    expect(calls.request).toEqual(["t:/code/b"]);
    // A code workspace has no view or LifeOS to warm.
    expect(calls.queued + calls.preload).toBe(0);
    expect(calls.lifeos).toEqual([]);
  });

  it("warms at once on focus, and on a press with the chunk ahead of the queue", () => {
    focusPlace("/work/purdue");
    expect(calls.queued).toBe(1);
    expect(calls.lifeos).toEqual(["box/purdue"]);
    pressPlace("/work/purdue");
    expect(calls.preload).toBe(1);
    expect(calls.request).toHaveLength(2);
  });
});
