import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sessionStore, type Link } from "./store";
import { hydrateFromLaunchSnapshot, paintsFromLaunch, takeLaunchLayout } from "./launchSnapshotHydrate";
import type { EventRow, ServerPush, SessionMeta } from "./types";
import type { LaunchSnapshot } from "@server/shared/launchSnapshot";

/**
 * The launch snapshot's rows (lib/tcserver/launchSnapshotHydrate.ts, store.ts `paintFromLaunch`): the thread on
 * screen paints its newest rows before any socket, and the first load then asks only for what came after them.
 */
function meta(over: Partial<SessionMeta> = {}): SessionMeta {
  return {
    environmentId: "local",
    id: "s1",
    parentId: null,
    projectId: null,
    workspaceId: null,
    threadType: null,
    planPath: null,
    provider: "claude",
    model: "claude-sonnet-5-5",
    reasoning: "medium",
    agentType: "implementer",
    title: "One",
    cwd: "/repo",
    status: "idle",
    archived: false,
    pinned: false,
    permission: "edits",
    fast: false,
    ultrafast: false,
    context1m: false,
    busySince: null,
    pausedAt: null,
    frozenActiveElapsed: null,
    nativeId: null,
    createdAt: 1,
    updatedAt: 1,
    ...over,
  };
}

const row = (seq: number, event: EventRow["event"]): EventRow => ({ sessionId: "s1", seq, ts: 1_000 + seq, event });
/** `turns` turns of a prompt and its answer, seqs from `from`. */
const turns = (from: number, n: number): EventRow[] =>
  Array.from({ length: n }, (_, t) => [
    row(from + t * 2, { type: "user-text", text: `q${from + t * 2}` }),
    row(from + t * 2 + 1, { type: "assistant-text", text: `a${from + t * 2 + 1}`, delta: false, msgId: `m${from + t * 2}`, blockIndex: 0 }),
  ]).flat();

class FakeLink implements Link {
  environmentId = "local";
  profile = "local" as const;
  connected = true;
  metas: Omit<SessionMeta, "environmentId">[] = [];
  events: EventRow[] = [];
  asked: unknown[] = [];
  request<T>(method: string, params?: unknown): Promise<T> {
    if (method === "session.list") return Promise.resolve(((params as { archived?: boolean })?.archived ? [] : this.metas) as T);
    if (method === "session.events") {
      this.asked.push(params);
      const { afterSeq = 0, beforeSeq = Infinity } = params as { afterSeq?: number; beforeSeq?: number };
      return Promise.resolve(this.events.filter((r) => r.seq > afterSeq && r.seq < beforeSeq) as T);
    }
    return Promise.resolve(null as T);
  }
  onPush(_l: (push: ServerPush) => void): () => void {
    return () => {};
  }
  onOpen(): () => void {
    return () => {};
  }
  onClose(): () => void {
    return () => {};
  }
}

const wire = (m: SessionMeta): Omit<SessionMeta, "environmentId"> => {
  const { environmentId: _e, ...rest } = m;
  return rest;
};

beforeEach(() => sessionStore.reset());
afterEach(() => sessionStore.reset());

describe("paintFromLaunch", () => {
  it("shows the cached rows before any link, then loads only what follows them", async () => {
    expect(sessionStore.paintFromLaunch(meta(), turns(5, 2), false)).toBe(true);
    const painted = sessionStore.get("s1")!;
    expect(painted.blocks.map((b) => b.text)).toEqual(["q5", "a6", "q7", "a8"]);

    const link = new FakeLink();
    link.metas = [wire(meta())];
    link.events = [...turns(1, 2), ...turns(5, 3)];
    sessionStore.attach(link);
    await sessionStore.ready();
    await sessionStore.ensureLoaded("s1");
    expect(link.asked[0]).toEqual({ sessionId: "s1", afterSeq: 8, afterTs: 1_008 });
    expect(sessionStore.get("s1")!.blocks.map((b) => b.text)).toEqual(["q5", "a6", "q7", "a8", "q9", "a10"]);
  });

  it("with older rows on the host, folds them in behind the cached ones", async () => {
    sessionStore.paintFromLaunch(meta(), turns(5, 2), true);
    expect(sessionStore.isComplete("s1")).toBe(false);
    const link = new FakeLink();
    link.metas = [wire(meta())];
    link.events = [...turns(1, 2), ...turns(5, 2)];
    sessionStore.attach(link);
    await sessionStore.ready();
    await sessionStore.ensureLoaded("s1");
    await sessionStore.ensureComplete("s1");
    expect(sessionStore.get("s1")!.blocks.map((b) => b.text)).toEqual(["q1", "a2", "q3", "a4", "q5", "a6", "q7", "a8"]);
    expect(sessionStore.isComplete("s1")).toBe(true);
  });

  it("paints nothing over a thread that already has rows, and nothing from no rows", async () => {
    expect(sessionStore.paintFromLaunch(meta(), [], false)).toBe(false);
    expect(sessionStore.paintFromLaunch(meta(), turns(1, 1), false)).toBe(true);
    expect(sessionStore.paintFromLaunch(meta(), turns(5, 1), false)).toBe(false);
    expect(sessionStore.get("s1")!.blocks.map((b) => b.text)).toEqual(["q1", "a2"]);
  });
});

describe("hydrateFromLaunchSnapshot", () => {
  const snapshot = (windows: Record<string, unknown>): LaunchSnapshot => ({
    v: 1,
    version: "1.0.5",
    workOn: false,
    mirror: null,
    windows,
    threads: [{ meta: { ...wire(meta()) } as never, rows: turns(1, 1) as never, moreBefore: false }],
  });

  it("paints the threads and hands this window's layout to the boot once", () => {
    hydrateFromLaunchSnapshot(snapshot({ main: { tabs: [] } }), "main");
    expect(sessionStore.get("s1")!.blocks).toHaveLength(2);
    expect(paintsFromLaunch()).toBe(true);
    expect(takeLaunchLayout("w2")).toBeUndefined();
    expect(takeLaunchLayout("main")).toEqual({ tabs: [] });
    expect(takeLaunchLayout("main")).toBeUndefined();
  });

  it("a window with no saved layout, or no snapshot, waits for the server as before", () => {
    hydrateFromLaunchSnapshot(snapshot({ main: { tabs: [] } }), "w2");
    expect(paintsFromLaunch()).toBe(false);
    expect(takeLaunchLayout("w2")).toBeUndefined();
    hydrateFromLaunchSnapshot(null, "main");
    expect(paintsFromLaunch()).toBe(false);
  });
});
