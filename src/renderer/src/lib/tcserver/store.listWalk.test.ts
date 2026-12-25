import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sessionPage } from "../../../../main/server/wire";
import { sessionStore, type Link } from "./store";
import { transcriptTailCache } from "./tailCache";
import type { EventRow, ServerPush, SessionMeta } from "./types";

/**
 * The list walked page by page while the host's threads go on moving: the pages are the host's own (`sessionPage`), so a
 * thread that starts working jumps ahead of the cursor just as it does there. What a push said during the walk stands.
 */

type Wire = Omit<SessionMeta, "environmentId">;

const wire = (id: string, updatedAt: number, over: Partial<Wire> = {}): Wire => ({
  id,
  parentId: null,
  projectId: null,
  workspaceId: null,
  threadType: null,
  planPath: null,
  provider: "claude",
  model: "claude-sonnet-5-5",
  reasoning: "medium",
  agentType: "implementer",
  title: id,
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
  updatedAt,
  ...over,
});

const ENV = "box";

class Host implements Link {
  environmentId = ENV;
  connected = true;
  readonly profile = "remote" as const;
  features: string[] = [];
  threads = new Map<string, Wire>();
  calls: { method: string; params: Record<string, unknown> }[] = [];
  /** This run of the host: a cursor of another run answers `reset`. */
  generation = "g1";
  /** This run's change log: the seq each thread last changed or left at. */
  private seq = 0;
  private log = new Map<string, number>();
  /** While set, each `session.list` ask waits here; the page is read when it is released. */
  asks: (() => void)[] | null = null;
  /** The page is read when it is asked for, and only its answer waits. */
  readAtAsk = false;
  private pushes = new Set<(push: ServerPush) => void>();
  private opens = new Set<() => void>();

  request<T>(method: string, params?: unknown): Promise<T> {
    const p = (params ?? {}) as Record<string, unknown>;
    this.calls.push({ method, params: p });
    if (method === "session.changes") {
      const since = [...this.log].filter(([, seq]) => seq > (p.afterSeq as number)).map(([id]) => id);
      return Promise.resolve({
        reset: p.generation !== undefined && p.generation !== this.generation,
        seq: this.seq,
        generation: this.generation,
        sessions: since.flatMap((id) => this.threads.get(id) ?? []),
        removed: since.filter((id) => !this.threads.has(id)),
      } as T);
    }
    if (method === "session.list") {
      const page = (): T =>
        sessionPage(
          [...this.threads.values()].filter((t) => t.archived === !!p.archived) as never,
          p.cursor as string | undefined,
          { maxRows: 2 },
        ) as T;
      const asks = this.asks;
      if (asks && this.readAtAsk) {
        const read = page();
        return new Promise<T>((resolve) => asks.push(() => resolve(read)));
      }
      return asks ? new Promise<T>((resolve) => asks.push(() => resolve(page()))) : Promise.resolve(page());
    }
    if (method === "session.events") {
      const sessionId = p.sessionId as string;
      const rows: EventRow[] = p.afterSeq ? [] : [{ sessionId, seq: 1, ts: 1, event: { type: "user-text", text: "hello" } }];
      return Promise.resolve({ rows, moreBefore: false, moreAfter: false, reset: false, subscribed: true } as T);
    }
    return Promise.resolve(null as T);
  }
  onPush(l: (push: ServerPush) => void): () => void {
    this.pushes.add(l);
    return () => this.pushes.delete(l);
  }
  onOpen(l: () => void): () => void {
    this.opens.add(l);
    return () => this.opens.delete(l);
  }
  onClose(): () => void {
    return () => {};
  }
  open(): void {
    for (const l of this.opens) l();
  }
  push(push: ServerPush): void {
    for (const l of this.pushes) l(push);
  }
  /** A thread changes on the host, which says so. */
  change(id: string, over: Partial<Wire>): void {
    this.set(id, over);
    this.push({ push: "session", session: this.threads.get(id)! } as ServerPush);
  }
  /** The same, unheard: the socket was down. */
  set(id: string, over: Partial<Wire>): void {
    this.threads.set(id, { ...this.threads.get(id)!, ...over });
    this.log.set(id, (this.seq += 1));
  }
  /** Gone, unheard. */
  lose(id: string): void {
    this.threads.delete(id);
    this.log.set(id, (this.seq += 1));
  }
  /** Another run of the host: its log starts over. */
  restart(): void {
    this.generation = "g2";
    this.seq = 0;
    this.log.clear();
  }
  remove(id: string): void {
    this.lose(id);
    this.push({ push: "session-removed", sessionIds: [id] } as ServerPush);
  }
}

let host: Host;
/** Answers one page asked for (the oldest ask, unless `at` says), and lets its walk ask for the next one. */
const answer = async (at = 0): Promise<void> => {
  await vi.waitFor(() => expect(host.asks!.length).toBeGreaterThan(at));
  host.asks!.splice(at, 1)[0]!();
  await new Promise((r) => setTimeout(r, 0));
};
/** Answers every page still to come of the walks in `walks`. */
const finish = async (...walks: Promise<unknown>[]): Promise<void> => {
  const asks = host.asks!;
  host.asks = null;
  for (const release of asks) release();
  await Promise.all(walks);
};
const ids = (): string[] => sessionStore.metas().map((m) => m.id).sort();
const working = (updatedAt: number): Partial<Wire> => ({ status: "running", updatedAt });

/** Ten threads, newest first (t9 … t0), so five pages; each of `open` in a tab with its transcript read and cached. */
async function boot(open: string[]): Promise<void> {
  for (let i = 0; i < 10; i++) host.threads.set(`t${i}`, wire(`t${i}`, 100 + i));
  sessionStore.attach(host);
  await sessionStore.ready();
  for (const id of open) {
    await sessionStore.ensureLoaded(id, "open");
    sessionStore.openForSend(id);
    transcriptTailCache.put(ENV, id, [{ sessionId: id, seq: 1, ts: 1, event: { type: "user-text", text: "hello" } }], false);
  }
  // The host restarts: the window's cursor is of another run, so the next resync lists whole.
  host.restart();
  host.asks = [];
}

beforeEach(() => {
  sessionStore.reset();
  transcriptTailCache.clear();
  host = new Host();
});
afterEach(() => {
  sessionStore.reset();
  transcriptTailCache.clear();
});

describe("a thread that moves while the list is read", () => {
  it("a thread that starts working between two pages of five keeps its row, tab and transcript", async () => {
    await boot(["t0"]);
    const walk = sessionStore.resync(host);
    await answer();
    host.change("t0", working(200));
    await finish(walk);
    expect(ids()).toContain("t0");
    expect(sessionStore.metaOf("t0")?.status).toBe("running");
    expect(sessionStore.isOpen("t0")).toBe(true);
    expect(sessionStore.get("t0")?.loaded).toBe(true);
    expect(transcriptTailCache.has(ENV, "t0")).toBe(true);
  });

  it("costs no tab, no transcript and no read when a thread starts between every two pages", async () => {
    const moving = ["t0", "t1", "t2", "t3"];
    await boot(moving);
    const walk = sessionStore.resync(host);
    for (const [i, id] of moving.entries()) {
      await answer();
      host.change(id, working(200 + i));
    }
    await finish(walk);
    const tabsClosed = moving.filter((id) => !sessionStore.isOpen(id)).length;
    const transcriptsThrown = moving.filter((id) => !transcriptTailCache.has(ENV, id)).length;
    // The next push names each again, and he goes back to it.
    const before = host.calls.length;
    for (const id of moving) {
      host.change(id, { updatedAt: 300 });
      await sessionStore.ensureLoaded(id, "open");
    }
    const readsAgain = host.calls.slice(before).filter((c) => c.method === "session.events").length;
    expect({ tabsClosed, transcriptsThrown, readsAgain }).toEqual({ tabsClosed: 0, transcriptsThrown: 0, readsAgain: 0 });
  });

  it("an older page never overwrites what a push said since", async () => {
    await boot([]);
    host.readAtAsk = true;
    const walk = sessionStore.resync(host);
    await vi.waitFor(() => expect(host.asks).toHaveLength(1));
    host.change("t9", working(200));
    await finish(walk);
    expect(sessionStore.metaOf("t9")).toMatchObject({ status: "running", updatedAt: 200 });
  });

  it("a thread deleted during the walk stays gone, whatever an older page says", async () => {
    await boot(["t9"]);
    host.readAtAsk = true;
    const walk = sessionStore.resync(host);
    await vi.waitFor(() => expect(host.asks).toHaveLength(1));
    host.remove("t9");
    await finish(walk);
    expect(ids()).toEqual(["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"]);
    expect(sessionStore.isOpen("t9")).toBe(false);
  });

  it("the archived list brings back no thread deleted while it was read", async () => {
    await boot([]);
    host.threads.set("old", wire("old", 1, { archived: true }));
    host.readAtAsk = true;
    const read = sessionStore.ensureArchived(ENV);
    await vi.waitFor(() => expect(host.asks).toHaveLength(1));
    host.remove("old");
    await finish(read);
    expect(sessionStore.metaOf("old")).toBeNull();
  });

  it("a thread asked for by its id and deleted before the answer came stays gone", async () => {
    await boot([]);
    host.features = ["list.ids"];
    host.threads.set("old", wire("old", 1, { archived: true }));
    host.readAtAsk = true;
    const read = sessionStore.named("old");
    await vi.waitFor(() => expect(host.asks).toHaveLength(1));
    host.remove("old");
    await finish(read);
    expect(await read).toBeNull();
    expect(sessionStore.metaOf("old")).toBeNull();
  });

  it("a thread on no page and in no push is dropped, with its tab and transcript", async () => {
    await boot(["t0"]);
    host.lose("t0");
    await finish(sessionStore.resync(host));
    expect(ids()).not.toContain("t0");
    expect(sessionStore.isOpen("t0")).toBe(false);
    expect(transcriptTailCache.has(ENV, "t0")).toBe(false);
  });

  it("a word heard before the walk began protects nothing: a thread gone since is dropped", async () => {
    await boot([]);
    host.change("t0", working(200));
    host.lose("t0");
    await finish(sessionStore.resync(host));
    expect(ids()).not.toContain("t0");
  });

  it("a second walk that starts before the first ends does the dropping: the first may have missed what moved between them", async () => {
    await boot(["t0"]);
    let walking = true;
    const first = sessionStore.resync(host).finally(() => (walking = false));
    await answer();
    // The socket drops: t0 starts working and t1 goes, and no push says so. The new socket resyncs; the first walk's
    // next page is asked again on it and walks on.
    host.set("t0", working(200));
    host.lose("t1");
    host.open();
    await new Promise((r) => setTimeout(r, 0));
    // The first walk's second page, then the rest of it: its next ask is always the last one made.
    await answer(0);
    while (walking) await answer(host.asks!.length - 1);
    await first;
    expect(ids()).toContain("t0");
    expect(ids()).toContain("t1");
    expect(sessionStore.isOpen("t0")).toBe(true);
    await finish();
    await vi.waitFor(() => expect(ids()).not.toContain("t1"));
    expect(sessionStore.metaOf("t0")?.status).toBe("running");
    expect(sessionStore.isOpen("t0")).toBe(true);
    expect(transcriptTailCache.has(ENV, "t0")).toBe(true);
  });

  it("an ask for the archived threads that fails drops none of them, and the next resync lists whole again", async () => {
    for (const id of ["old", "older", "oldest", "gone"]) host.threads.set(id, wire(id, 10, { archived: true }));
    await boot([]);
    host.asks = null;
    await sessionStore.ensureArchived(ENV);
    await sessionStore.ensureLoaded("old", "open");
    sessionStore.openForSend("old");
    host.lose("gone");
    host.lose("t0");
    // The live list is read whole; the socket drops at the archive's second page.
    const request = host.request.bind(host);
    host.request = <T,>(method: string, params?: unknown) => {
      const p = params as { archived?: boolean; cursor?: string } | undefined;
      return method === "session.list" && p?.archived && p.cursor ? Promise.reject<T>(new Error("socket closed")) : request<T>(method, params);
    };
    await sessionStore.resync(host);
    expect(ids()).toEqual(expect.arrayContaining(["old", "older", "oldest", "gone"]));
    expect(sessionStore.isOpen("old")).toBe(true);
    expect(sessionStore.get("old")?.loaded).toBe(true);
    // The live list was heard: what it lacks goes.
    expect(ids()).not.toContain("t0");
    expect(sessionStore.cursorOf(ENV)?.generation).toBe("g1");
    host.request = request;
    await sessionStore.resync(host);
    expect(ids()).not.toContain("gone");
    expect(ids()).toEqual(expect.arrayContaining(["old", "older", "oldest"]));
    expect(sessionStore.isOpen("old")).toBe(true);
    expect(sessionStore.cursorOf(ENV)?.generation).toBe("g2");
  });

  it("a thread made here during the walk stays, before its push has come", async () => {
    await boot([]);
    const walk = sessionStore.resync(host);
    await answer();
    sessionStore.adopt({ ...wire("made", 200), environmentId: ENV }, { created: true });
    await finish(walk);
    expect(ids()).toContain("made");
  });

  it("a thread that moves to another computer while its old one's list is read stays there", async () => {
    await boot(["t9"]);
    const other = new Host();
    other.environmentId = "mac";
    other.threads.set("t9", wire("t9", 109));
    sessionStore.attach(other);
    await vi.waitFor(() => expect(sessionStore.listedEnvironmentIds()).toContain("mac"));
    host.push({ push: "session", session: host.threads.get("t9")! } as ServerPush);
    expect(sessionStore.metaOf("t9")?.environmentId).toBe(ENV);
    host.readAtAsk = true;
    const walk = sessionStore.resync(host);
    await vi.waitFor(() => expect(host.asks).toHaveLength(1));
    host.push({ push: "session-moved", sessionIds: ["t9"], to: "mac" } as ServerPush);
    await finish(walk);
    expect(sessionStore.metaOf("t9")?.environmentId).toBe("mac");
    expect(sessionStore.isOpen("t9")).toBe(true);
  });

  it("a walk that fails keeps no cursor: the next resync lists whole again", async () => {
    await boot([]);
    host.lose("t0");
    const request = host.request.bind(host);
    host.request = <T,>(method: string, params?: unknown) =>
      method === "session.list" && (params as { cursor?: string })?.cursor ? Promise.reject<T>(new Error("socket closed")) : request<T>(method, params);
    const failed = sessionStore.resync(host).catch(() => "failed");
    await answer();
    expect(await failed).toBe("failed");
    expect(sessionStore.cursorOf(ENV)?.generation).toBe("g1");
    host.request = request;
    await finish(sessionStore.resync(host));
    expect(ids()).not.toContain("t0");
    expect(sessionStore.cursorOf(ENV)?.generation).toBe("g2");
  });
});
