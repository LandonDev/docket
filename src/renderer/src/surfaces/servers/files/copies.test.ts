import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerTransfer } from "@shared/contract-servers";
import { copiesInOrder, copiesSum, copyMark, copyName, copyRoute, leftWords, percentOf, speedWords } from "./copyWords";
import { fakeComputer, fakeServers, OWNER } from "./files.testkit";
import { listShown, resetWatch, seeCopies, watchCopy } from "./watch";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }));
vi.mock("../../../components/ui/toaster", () => ({ loadToast: async () => toast }));
const notice = vi.hoisted(() => ({ show: vi.fn(async () => undefined) }));
vi.mock("../../../lib/native", () => ({ systemNotice: notice }));

const copy = (over: Partial<ServerTransfer> = {}): ServerTransfer => ({
  id: "t1", from: [{ at: "server", serverId: "server_a", file: "/srv/dump.sql" }], to: { at: "server", serverId: "server_c", file: "/srv" }, route: "through", shape: "tar", state: "running", waitId: null, clash: "ask", clashes: [],
  bytes: 50e6, totalBytes: 200e6, files: 0, totalFiles: 1, now: null, bytesPerSecond: 5e6, error: null, by: OWNER, startedAt: 1_000, endedAt: null, ...over,
});

describe("a copy's words", () => {
  it("say what goes where, how fast and how long still", () => {
    const { servers } = fakeServers().fake.state();
    const names = { servers, computers: [fakeComputer({}).computer] };
    expect([copyName(copy()), copyRoute(copy(), names), percentOf(copy()), leftWords(copy())]).toEqual(["dump.sql", "web-1 to staging", 25, "30 s left"]);
    expect(copyRoute(copy({ from: [{ at: "computer", env: "env_mac", file: "/a" }, { at: "computer", env: "env_mac", file: "/b" }] }), names)).toBe("this Mac to staging");
    expect(copyRoute(copy({ to: { at: "server", serverId: "gone", file: "/" } }), names)).toBe("web-1 to a server that is gone");
    // only where the two could not meet, and so never for a small file
    expect(copyRoute(copy({ route: "through", routeWhy: "web-1 could not reach staging." }), names)).toBe("web-1 to staging, through Docket");
    expect(copyRoute(copy({ route: "through", routeWhy: null }), names)).toBe("web-1 to staging");
    expect(speedWords(copy({ bytesPerSecond: 5 * 1024 * 1024 }))).toBe("5.0 MB/s");
    expect([leftWords(copy({ bytesPerSecond: 100_000 })), leftWords(copy({ bytesPerSecond: 20_000 })), leftWords(copy({ totalBytes: null }))]).toEqual(["25 min left", "2 h 5 min", ""]);
  });
  it("say what holds one, and what the whole list comes to", () => {
    expect(copyMark(copy({ state: "clash", clashes: ["a", "b"] }))).toMatchObject({ state: "waiting", word: "Needs you", detail: "2 names are already there" });
    expect(copyMark(copy({ error: "The line is down." }))).toMatchObject({ word: "Waiting", detail: "The line is down." });
    const all = [copy({ id: "a", state: "done", startedAt: 9_000 }), copy({ id: "b" }), copy({ id: "c", state: "clash" }), copy({ id: "d", state: "failed" })];
    expect(copiesSum(all)).toBe("1 copying, 1 needs you, 1 failed");
    expect(copiesSum([all[0]!])).toBe("All done");
    expect(copiesInOrder(all).map((t) => t.id)).toEqual(["b", "c", "a", "d"]);
  });
});

describe("a copy he turned away from", () => {
  let transfers: ServerTransfer[];
  const call = vi.fn(async () => ({ transfers, servers: fakeServers().fake.state().servers }));
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    resetWatch();
  });
  afterEach(() => {
    resetWatch();
    vi.useRealTimers();
  });
  it("is told of when it ends, in the window and by the system, and is asked for no longer", async () => {
    const hide = listShown();
    transfers = [copy()];
    watchCopy(call as never, transfers[0]!);
    await vi.advanceTimersByTimeAsync(10_000);
    // the list on screen says it all
    expect(call).not.toHaveBeenCalled();
    hide();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(call).toHaveBeenCalledTimes(1);
    transfers = [copy({ state: "done", endedAt: 31_000 })];
    await vi.advanceTimersByTimeAsync(3_000);
    expect(toast.success).toHaveBeenCalledWith("Copied “dump.sql”", { description: "It is on staging now." });
    expect(notice.show).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(call).toHaveBeenCalledTimes(2);
  });
  it("says a name that is taken once, and what failed", async () => {
    transfers = [copy({ state: "clash", clashes: ["dump.sql"] })];
    watchCopy(call as never, copy());
    await vi.advanceTimersByTimeAsync(9_000);
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success.mock.calls[0]![0]).toBe("“dump.sql” waits for you");
    transfers = [copy({ state: "failed", error: "The disk is full." })];
    await vi.advanceTimersByTimeAsync(3_000);
    expect(toast.error).toHaveBeenCalledWith("Could not copy “dump.sql”", { description: "The disk is full." });
  });
  it("leaves a short one he watched unsaid", () => {
    listShown();
    watchCopy(call as never, copy());
    seeCopies({ transfers: [copy({ state: "done", endedAt: 3_000 })], servers: [] });
    expect(notice.show).not.toHaveBeenCalled();
  });
});
