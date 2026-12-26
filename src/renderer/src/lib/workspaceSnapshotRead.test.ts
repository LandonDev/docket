import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The saved layout at boot (lib/sessionStore.ts): the read's socket deadline starts only once main has answered
 * the port, and a read that failed holds the slot's saves, so a slow server boot never costs him his tabs.
 */
type Listener = () => void;
function fakeLink(saved: unknown) {
  const opens = new Set<Listener>();
  const link = {
    connected: false,
    asked: [] as string[],
    request: async (method: string) => {
      link.asked.push(method);
      return method === "workspace.getSnapshot" ? saved : null;
    },
    onOpen: (fn: Listener) => (opens.add(fn), () => void opens.delete(fn)),
    open() {
      link.connected = true;
      for (const fn of [...opens]) fn();
    },
  };
  return link;
}

const SAVED = { tabs: ["t1", "t2"], activeTabId: "t2" };

async function boot(link: ReturnType<typeof fakeLink>) {
  let answerPort!: (port: number) => void;
  const port = new Promise<number>((resolve) => (answerPort = resolve));
  const asks = { port: 0 };
  vi.stubGlobal("window", { api: { getServerPort: () => (asks.port++, port), win: { slot: "main" } } });
  vi.resetModules();
  const native = await import("./native");
  native.bindServer({ linkOf: () => link });
  const store = await import("./sessionStore");
  return { store, answerPort, asks };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the saved layout at boot", () => {
  it("a server that takes 20 s to answer the port leaves the saved layout untouched and restores it", async () => {
    const link = fakeLink(SAVED);
    const { store, answerPort, asks } = await boot(link);
    const read = store.loadWorkspaceSnapshot();
    await vi.advanceTimersByTimeAsync(20_000);
    // nothing asked, no deadline run out, while main has not answered the port
    expect(link.asked).toEqual([]);
    answerPort(4321);
    await vi.advanceTimersByTimeAsync(0);
    link.open();
    await expect(read).resolves.toEqual(SAVED);
    expect(link.asked).toEqual(["workspace.getSnapshot"]);
    expect(store.workspaceSnapshotReadFailed()).toBe(false);
    await store.saveWorkspaceSnapshot(SAVED);
    expect(link.asked).toEqual(["workspace.getSnapshot", "workspace.setSnapshot"]);
    expect(asks.port).toBe(1);
  });

  it("a read that fails is not an empty slot: the slot's saves are held, its layout never written over", async () => {
    const link = fakeLink(SAVED);
    const { store, answerPort } = await boot(link);
    const read = store.loadWorkspaceSnapshot();
    const failed = expect(read).rejects.toThrow("server not connected");
    answerPort(4321);
    // the socket never opens: the read's own deadline runs out
    await vi.advanceTimersByTimeAsync(15_000);
    await failed;
    expect(store.workspaceSnapshotReadFailed()).toBe(true);
    link.open();
    await store.saveWorkspaceSnapshot({ tabs: [], activeTabId: null });
    expect(link.asked).toEqual([]);
  });

  it("the launch snapshot's layout answers at once, asks main nothing, and leaves the slot's saves open", async () => {
    const link = fakeLink({ tabs: ["old"] });
    const { store, answerPort, asks } = await boot(link);
    const hydrate = await import("./tcserver/launchSnapshotHydrate");
    hydrate.hydrateFromLaunchSnapshot({ v: 1, version: "1", workOn: false, mirror: null, windows: { main: SAVED }, threads: [] }, "main");
    await expect(store.loadWorkspaceSnapshot()).resolves.toEqual(SAVED);
    expect(asks.port).toBe(0);
    expect(store.workspaceSnapshotReadFailed()).toBe(false);
    answerPort(4321);
    link.open();
    await store.saveWorkspaceSnapshot(SAVED);
    expect(link.asked).toEqual(["workspace.setSnapshot"]);
  });

  it("a layout the host refuses is said in the stall log once an hour and at quit, with no names, and the next save goes on", async () => {
    const link = fakeLink(null);
    const { store, answerPort } = await boot(link);
    answerPort(4321);
    link.open();
    // A host of an older version stops at 2 MB, this one at 16: the window hears the same words.
    const take = link.request;
    link.request = async (method) => {
      await take(method);
      throw new Error("workspace snapshot is too large");
    };
    const { registry } = await import("./connection");
    const lines: string[] = [];
    vi.spyOn(registry.primary(), "request").mockImplementation((async (method: string, params: { line: string }) => (method === "stall.report" && lines.push(params.line), null)) as never);
    const big = { tabs: [{ id: "a private title" }, {}], activeTabId: "" };
    await expect(store.saveWorkspaceSnapshot(big)).rejects.toThrow("too large");
    await expect(store.saveWorkspaceSnapshot(big)).rejects.toThrow("too large");
    expect(lines).toEqual([`layout-not-saved at=change bytes=${JSON.stringify(big).length} tabs=2 error=workspace-snapshot-is-too-large`]);
    await expect(store.saveWorkspaceSnapshot(big, true)).rejects.toThrow("too large");
    vi.advanceTimersByTime(60 * 60_000);
    await expect(store.saveWorkspaceSnapshot(big)).rejects.toThrow("too large");
    expect(lines.map((line) => line.split(" ")[1])).toEqual(["at=change", "at=quit", "at=change"]);
    link.request = take;
    await store.saveWorkspaceSnapshot(SAVED);
    expect(lines).toHaveLength(3);
  });
});
