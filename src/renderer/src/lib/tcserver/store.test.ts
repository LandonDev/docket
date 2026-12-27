import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyFold, foldEvent } from "./fold";
import { pageTowardJump, pendingTranscriptJump, requestTranscriptJump, takeTranscriptJump } from "../transcriptJump";
import { newSession } from "../session";
import { COLD_OPEN_TAIL_ROWS, KEEP_RECENT, RECENT_ROW_BUDGET, applyMeta, metaEqual, rootMetaOf, sessionFromMeta, sessionStore, type Link } from "./store";
import { ConnectionLostError, TimeoutError } from "../connection";
import type { EventRow, ServerPush, SessionMeta } from "./types";
// The pending-approval index reads approvals through lib/approvalToast.ts, which installs itself on load.
import "../approvalToast";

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
    title: "claude · implementer",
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

function wireMeta(over: Partial<SessionMeta> = {}): Omit<SessionMeta, "environmentId"> {
  const { environmentId: _environmentId, ...wire } = meta(over);
  return wire;
}

const row = (sessionId: string, seq: number, event: EventRow["event"]): EventRow => ({
  sessionId,
  seq,
  ts: 1_000 + seq,
  event,
});

class FakeLink implements Link {
  environmentId = "local";
  profile = "local" as const;
  connected = true;
  calls: { method: string; params: unknown; options?: { retry?: boolean } }[] = [];
  metas: Omit<SessionMeta, "environmentId">[] = [];
  events = new Map<string, EventRow[]>();
  /** Rows per page at most, as a byte cap would cut them; 0 is no cap. */
  pageCap = 0;
  /** When set, head (beforeSeq) fetches wait on it. */
  holdHead: Promise<void> | null = null;
  /** When set, a resume or tail fetch waits on it. */
  holdEvents: Promise<void> | null = null;
  /** The next resume or tail fetches fail with these, in order. */
  eventErrors: Error[] = [];
  private pushListeners = new Set<(push: ServerPush) => void>();
  private openListeners = new Set<() => void>();

  /** Archived metas, served only to a `session.list` that asks for them. */
  archivedMetas: Omit<SessionMeta, "environmentId">[] = [];
  /** What the host says it can do; none is an older host, which drops `session.list`'s ids. */
  features?: string[];

  request<T>(method: string, params?: unknown, options?: { retry?: boolean }): Promise<T> {
    this.calls.push({ method, params, ...(options ? { options } : {}) });
    if (method === "session.list") {
      const p = (params ?? {}) as { archived?: boolean; projectId?: string; scope?: string; ids?: string[] };
      if (p.ids && this.features?.includes("list.ids")) {
        const all = [...this.metas, ...this.archivedMetas];
        const named = all.filter((m) => p.ids!.includes(m.id));
        return Promise.resolve(all.filter((m) => named.includes(m) || named.some((one) => one.parentId === m.id)) as T);
      }
      if (!p.archived) return Promise.resolve(this.metas as T);
      return Promise.resolve(
        this.archivedMetas.filter((m) => (!p.projectId || m.projectId === p.projectId) && (!p.scope || m.scope === p.scope)) as T,
      );
    }
    if (method === "session.events") {
      const { sessionId, afterSeq = 0, beforeSeq = Infinity, tail } = params as {
        sessionId: string;
        afterSeq?: number;
        beforeSeq?: number;
        tail?: number;
      };
      let rows = (this.events.get(sessionId) ?? []).filter((r) => r.seq > afterSeq && r.seq < beforeSeq);
      const { limit } = params as { limit?: number };
      // The host reads 4 MiB pages: `pageCap` cuts a page short of `limit` the way bytes do.
      if (limit) rows = rows.slice(0, this.pageCap ? Math.min(limit, this.pageCap) : limit);
      if (tail) {
        // Row budget, as the server counts it: a prompt or a message is a row.
        const starts = rows.filter((r) => r.event.type === "user-text" || r.event.type === "assistant-text").slice(-(tail + 1));
        if (starts.length === tail + 1) rows = rows.filter((r) => r.seq > starts[0].seq && r.seq >= starts[1].seq);
      }
      const result = rows as T;
      if (beforeSeq !== Infinity && this.holdHead) return this.holdHead.then(() => result);
      if (beforeSeq === Infinity) {
        const error = this.eventErrors.shift();
        if (this.holdEvents) return this.holdEvents.then(() => (error ? Promise.reject(error) : result));
        if (error) return Promise.reject(error);
      }
      return Promise.resolve(result);
    }
    return Promise.resolve(null as T);
  }
  onPush(l: (push: ServerPush) => void): () => void {
    this.pushListeners.add(l);
    return () => this.pushListeners.delete(l);
  }
  onOpen(l: () => void): () => void {
    this.openListeners.add(l);
    return () => this.openListeners.delete(l);
  }
  onClose() {
    return () => {};
  }
  push(push: ServerPush): void {
    for (const l of this.pushListeners) l(push);
  }
  reopen(): void {
    for (const l of this.openListeners) l();
  }
  method(name: string): number {
    return this.calls.filter((c) => c.method === name).length;
  }
}

let link: FakeLink;

beforeEach(() => {
  link = new FakeLink();
  sessionStore.reset();
});

afterEach(() => {
  sessionStore.reset();
});

describe("sessionFromMeta / applyMeta", () => {
  it("maps provider, model, policy, status", () => {
    const s = sessionFromMeta(meta({ permission: "auto", status: "running", reasoning: "high" }));
    expect(s.harness).toBe("claude");
    expect(s.model).toBe("claude:sonnet-5.5");
    expect(s.runtimeMode).toBe("full-access");
    expect(s.busy).toBe(true);
    expect(s.modelSettings.effort).toBe("high");
  });

  it("a server-side ultrafast change lands in the model settings like fast does", () => {
    const prev = meta();
    const local = sessionFromMeta(prev);
    const next = applyMeta(local, prev, { ...prev, ultrafast: true });
    expect(next.modelSettings.ultrafast).toBe("true");
    const back = applyMeta(next, { ...prev, ultrafast: true }, { ...prev, fast: true });
    expect(back.modelSettings).toMatchObject({ fast: "true", ultrafast: "false" });
  });

  it("only applies the fields that changed, keeping local edits", () => {
    const prev = meta();
    const local = { ...sessionFromMeta(prev), title: "typed title", modelSettings: { effort: "max" }, pendingSwitch: undefined, inboxCard: undefined };
    const next = applyMeta(local, prev, { ...prev, status: "running", nativeId: "abc" });
    expect(next.title).toBe("typed title");
    expect(next.modelSettings.effort).toBe("max");
    expect(next.busy).toBe(true);
    expect(next.providerSessionId).toBe("abc");
  });

  it("carries the thread fields across", () => {
    const m = meta({
      threadType: "planning",
      planPath: "/repo/.temp-code/plan-s1.md",
      parentId: null,
      agentType: "implementer",
      status: "running",
      busySince: 50,
      activity: "Editing a.ts",
      activityKind: "edit",
      tasks: { done: 1, total: 3, current: "Running tests" },
    });
    const s = sessionFromMeta(m);
    expect(s.threadType).toBe("planning");
    expect(s.planPath).toBe("/repo/.temp-code/plan-s1.md");
    expect(s.status).toBe("running");
    expect(s.busySince).toBe(50);
    expect(s.activityKind).toBe("edit");
    expect(s.tasks).toEqual({ done: 1, total: 3, current: "Running tests" });
    const same = applyMeta(s, m, { ...m, tasks: { done: 1, total: 3, current: "Running tests" } });
    expect(same.tasks).toBe(s.tasks);
    const moved = applyMeta(s, m, { ...m, tasks: { done: 2, total: 3, current: null }, activity: null });
    expect(moved.tasks?.done).toBe(2);
    expect(moved.activity).toBeNull();
  });

  it("a draft adopts the thread fields the server minted", async () => {
    sessionStore.attach(link);
    await sessionStore.ready();
    const draft = newSession("local", "claude", "/repo", undefined, undefined, { threadType: "planning" });
    sessionStore.mutate([draft]);
    expect(sessionStore.get(draft.id)?.threadType).toBe("planning");
    sessionStore.adopt(meta({ id: draft.id, threadType: "planning", planPath: "/repo/.temp-code/plan-x.md" }), { created: true });
    expect(sessionStore.get(draft.id)?.planPath).toBe("/repo/.temp-code/plan-x.md");
  });

  it("a layout stub for a thread the host has listed takes the meta's fields, so a restored master keeps its board", async () => {
    link.metas = [wireMeta({ id: "m2", title: "Master", isMaster: true, status: "watching", threadType: "chat" })];
    sessionStore.attach(link);
    await sessionStore.ready();
    expect(sessionStore.get("m2")?.isMaster).toBe(true);
    // The active tab's load failed at boot (the socket was not open), so the
    // layout restored the pane on a stub: the view stays the host's thread.
    const stub = { ...newSession("local", "claude", "/srv/work"), id: "m2", title: "Master" };
    sessionStore.mutate([stub]);
    const view = sessionStore.get("m2");
    expect(view?.isMaster).toBe(true);
    expect(view?.status).toBe("watching");
    expect(view?.threadType).toBe("chat");
    // A later meta that changes nothing else never has to re-send the flag.
    link.push({ push: "session", session: wireMeta({ id: "m2", title: "Master", isMaster: true, status: "watching", threadType: "chat", updatedAt: 10 }) } as ServerPush);
    expect(sessionStore.get("m2")?.isMaster).toBe(true);
  });

  it("a layout stub follows the host whose list adopts it", async () => {
    sessionStore.attach(link);
    await sessionStore.ready();
    // A pane restored from the saved layout before the box listed it: the
    // stub says local, the box answers for the thread.
    const stub = { ...newSession("local", "claude", "/srv/work"), id: "m1" };
    sessionStore.mutate([stub]);
    expect(sessionStore.get("m1")?.environmentId).toBe("local");
    const box = new FakeLink();
    box.environmentId = "env_box";
    box.metas = [wireMeta({ id: "m1", cwd: "/srv/work" })];
    sessionStore.attach(box);
    await vi.waitFor(() => expect(sessionStore.get("m1")?.environmentId).toBe("env_box"));
    expect(sessionStore.environmentOf("m1")).toBe("env_box");
    sessionStore.detach("env_box");
  });
});

describe("sessionStore", () => {
  it("openForSend opens a chat the open set lost, and answers nothing for one the store never held", () => {
    const chat = { ...newSession("local", "claude", "/repo"), id: "docked" };
    sessionStore.mutate([chat]);
    // The idle sweep's write: the chat has no tab, so it leaves the open set while its entry stays.
    sessionStore.mutate([]);
    expect(sessionStore.getSnapshot()).toEqual([]);
    expect(sessionStore.openForSend("docked")?.id).toBe("docked");
    expect(sessionStore.getSnapshot().map((s) => s.id)).toEqual(["docked"]);
    // Open already: the same session, and no second entry.
    expect(sessionStore.openForSend("docked")).toBe(sessionStore.getSnapshot()[0]);
    expect(sessionStore.getSnapshot()).toHaveLength(1);
    expect(sessionStore.openForSend("never")).toBeUndefined();
  });

  it("lists metas on connect without opening them", async () => {
    link.metas = [wireMeta(), wireMeta({ id: "s2", title: "two" })];
    sessionStore.attach(link);
    await sessionStore.ready();
    expect(sessionStore.metas().map((m) => m.id)).toEqual(["s1", "s2"]);
    expect(sessionStore.getSnapshot()).toEqual([]);
    expect(sessionStore.isDraft("s1")).toBe(false);
    expect(sessionStore.isDraft("nope")).toBe(true);
  });

  it("loads a transcript lazily, once, and subscribes", async () => {
    link.metas = [wireMeta()];
    link.events.set("s1", [
      row("s1", 1, { type: "user-text", text: "hi" }),
      row("s1", 2, { type: "assistant-text", text: "yo", delta: false, msgId: "m", blockIndex: 0 }),
      row("s1", 3, { type: "turn-complete" }),
    ]);
    sessionStore.attach(link);
    await sessionStore.ready();
    await Promise.all([sessionStore.ensureLoaded("s1"), sessionStore.ensureLoaded("s1")]);
    expect(link.method("session.subscribe")).toBe(1);
    expect(link.method("session.events")).toBe(1);
    const s = sessionStore.get("s1")!;
    expect(s.blocks.map((b) => b.role)).toEqual(["user", "assistant"]);
    expect(s.busy).toBe(false);
  });

  it("an equal session push schedules no flush: 100 identical pushes notify no listener", async () => {
    link.metas = [wireMeta({ status: "running", title: "Streaming" })];
    sessionStore.attach(link);
    await sessionStore.ready();
    await new Promise((r) => setTimeout(r, 30));
    const onMeta = vi.fn();
    const onAny = vi.fn();
    const offMeta = sessionStore.onMetaChange(onMeta);
    const offAny = sessionStore.subscribe(onAny);
    const before = sessionStore.metas();
    for (let i = 0; i < 100; i++) link.push({ push: "session", session: wireMeta({ status: "running", title: "Streaming" }) });
    link.push({ push: "sessions", sessions: [wireMeta({ status: "running", title: "Streaming" })] } as ServerPush);
    await new Promise((r) => setTimeout(r, 50));
    expect(onMeta).not.toHaveBeenCalled();
    expect(onAny).not.toHaveBeenCalled();
    expect(sessionStore.metas()).toBe(before);
    // A changed field still lands, once per frame.
    link.push({ push: "session", session: wireMeta({ status: "running", title: "Renamed" }) });
    await new Promise((r) => setTimeout(r, 50));
    expect(onMeta).toHaveBeenCalledTimes(1);
    expect(sessionStore.metaOf("s1")?.title).toBe("Renamed");
    offMeta();
    offAny();
  });

  it("drafts open through mutate and adopt their server meta on create", async () => {
    sessionStore.attach(link);
    await sessionStore.ready();
    const draft = newSession("local", "claude", "/repo");
    sessionStore.mutate([draft]);
    expect(sessionStore.isDraft(draft.id)).toBe(true);
    expect(sessionStore.metas()).toEqual([]);
    sessionStore.appendOptimisticUser(draft.id, "first");
    expect(sessionStore.get(draft.id)!.blocks[0].pending).toBe(true);
    expect(sessionStore.get(draft.id)!.busy).toBe(true);
    sessionStore.adopt(meta({ id: draft.id, status: "running" }), { created: true });
    expect(sessionStore.isDraft(draft.id)).toBe(false);
    expect(link.method("session.subscribe")).toBe(1);
    expect(link.method("session.events")).toBe(0);
    link.push({ push: "event", row: row(draft.id, 1, { type: "user-text", text: "first" }) });
    expect(sessionStore.get(draft.id)!.blocks).toHaveLength(1);
    expect(sessionStore.get(draft.id)!.blocks[0].pending).toBeUndefined();
  });

  it("an adopted thread whose host stored its brief before answering loads, and the brief folds in", async () => {
    sessionStore.attach(link);
    await sessionStore.ready();
    // plan.implement stored the build's first row before it answered.
    link.events.set("build", [row("build", 1, { type: "user-text", text: "Implement the plan." })]);
    sessionStore.adopt(meta({ id: "build", title: "Ship it", status: "queued" }));
    await vi.waitFor(() => expect(sessionStore.get("build")?.load.phase).toBe("loaded"));
    expect(link.method("session.events")).toBe(1);
    expect(sessionStore.get("build")!.blocks.map((b) => b.text)).toEqual(["Implement the plan."]);
    expect(sessionStore.get("build")!.load.empty).toBe(false);
  });

  it("a send stamps the click (sentAt); a steer into the open turn keeps it; the settle clears it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(10_000);
      link.metas = [wireMeta({ status: "idle" })];
      sessionStore.attach(link);
      await sessionStore.ready();
      sessionStore.mutate([sessionStore.get("s1")!]);
      sessionStore.appendOptimisticUser("s1", "go");
      expect(sessionStore.get("s1")!.sentAt).toBe(10_000);
      link.push({ push: "session", session: wireMeta({ status: "running", busySince: 10_200 }) });
      expect(sessionStore.get("s1")!.sentAt).toBe(10_000);
      vi.setSystemTime(14_000);
      sessionStore.appendOptimisticUser("s1", "and also this");
      expect(sessionStore.get("s1")!.sentAt).toBe(10_000);
      link.push({ push: "session", session: wireMeta({ status: "idle", busySince: null }) });
      expect(sessionStore.get("s1")!.sentAt).toBeUndefined();
      // A send after a failure starts a clock of its own.
      link.push({ push: "session", session: wireMeta({ status: "error" }) });
      vi.setSystemTime(20_000);
      sessionStore.appendOptimisticUser("s1", "again");
      expect(sessionStore.get("s1")!.sentAt).toBe(20_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a message the host holds in the queue behind a start it owes shows once, as the queued item: its bubble goes at the queue push, and none comes back when the item is removed (R35-S3)", async () => {
    link.metas = [wireMeta({ status: "queued" })];
    sessionStore.attach(link);
    await sessionStore.ready();
    sessionStore.mutate([sessionStore.get("s1")!]);
    sessionStore.appendOptimisticUser("s1", "the correction");
    link.push({ push: "queue", sessionId: "s1", items: [{ id: "q1", text: "the correction", ts: 1 }] } as never);
    expect(sessionStore.get("s1")!.blocks.filter((b) => b.role === "user").map((b) => b.text)).toEqual([]);
    link.push({ push: "queue", sessionId: "s1", items: [] } as never);
    expect(sessionStore.get("s1")!.blocks.filter((b) => b.role === "user").map((b) => b.text)).toEqual([]);
  });

  it("waitIdle resolves when the turn settles", async () => {
    link.metas = [wireMeta({ status: "running" })];
    sessionStore.attach(link);
    await sessionStore.ready();
    sessionStore.mutate([sessionStore.get("s1")!]);
    let settled = false;
    const wait = sessionStore.waitIdle("s1").then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    link.push({ push: "session", session: wireMeta({ status: "idle" }) });
    await wait;
    expect(settled).toBe(true);
  });

  it("closing a session in the updater keeps its transcript cached", async () => {
    link.metas = [wireMeta()];
    link.events.set("s1", [row("s1", 1, { type: "user-text", text: "hi" })]);
    sessionStore.attach(link);
    await sessionStore.ready();
    await sessionStore.ensureLoaded("s1");
    sessionStore.mutate([sessionStore.get("s1")!]);
    sessionStore.mutate((prev) => prev.filter((s) => s.id !== "s1"));
    expect(sessionStore.getSnapshot()).toEqual([]);
    expect(sessionStore.get("s1")!.blocks).toHaveLength(1);
    await sessionStore.ensureLoaded("s1");
    expect(link.method("session.events")).toBe(1);
  });

  it("a removal from one environment never drops the copy another environment holds", async () => {
    const box = new FakeLink();
    box.environmentId = "env_box";
    link.metas = [wireMeta()];
    sessionStore.attach(link);
    await sessionStore.ready();
    box.metas = [wireMeta({ title: "on the box" })];
    sessionStore.attach(box);
    await vi.waitFor(() => expect(sessionStore.environmentOf("s1")).toBe("env_box"));
    link.push({ push: "session-removed", sessionIds: ["s1"] });
    expect(sessionStore.metaOf("s1")?.title).toBe("on the box");
    box.push({ push: "session-removed", sessionIds: ["s1"] });
    expect(sessionStore.metaOf("s1")).toBeNull();
  });

  it("session-moved re-points an open thread to its new host and resumes it after its last seq", async () => {
    const box = new FakeLink();
    box.environmentId = "env_box";
    link.metas = [wireMeta()];
    link.events.set("s1", [row("s1", 1, { type: "user-text", text: "hi" }), row("s1", 2, { type: "assistant-text", text: "hello", delta: false })]);
    sessionStore.attach(link);
    sessionStore.attach(box);
    await sessionStore.ready();
    await sessionStore.ensureLoaded("s1");
    sessionStore.mutate([sessionStore.get("s1")!]);
    box.events.set("s1", [...link.events.get("s1")!, row("s1", 3, { type: "user-text", text: "on the box now" })]);
    const heard: string[][] = [];
    sessionStore.onSessionMoved((ids, from, to) => heard.push([...ids, from, to]));
    link.push({ push: "session-moved", id: "s1", sessionIds: ["s1"], to: "env_box" });
    link.push({ push: "session-removed", sessionIds: ["s1"] });
    expect(heard).toEqual([["s1", "local", "env_box"]]);
    expect(sessionStore.environmentOf("s1")).toBe("env_box");
    expect(sessionStore.getSnapshot().map((x) => x.id)).toEqual(["s1"]);
    await vi.waitFor(() => expect(sessionStore.get("s1")!.blocks).toHaveLength(3));
    const resumed = box.calls.find((c) => c.method === "session.events")?.params as { afterSeq: number };
    expect(resumed.afterSeq).toBe(2);
    expect(box.method("session.subscribe")).toBe(1);
    expect(link.calls.some((c) => c.method === "session.unsubscribe")).toBe(true);
  });

  it("a host's own id finds the environment that answers as it (the desktop's server is `local`)", async () => {
    sessionStore.connect({
      onLink: () => () => {},
      statusOf: (id: string) => ({ lastHello: id === "local" ? { environmentId: "env_mac_real" } : null }),
    });
    sessionStore.attach(link);
    expect(sessionStore.attachedEnvironmentFor("env_mac_real")).toBe("local");
    expect(sessionStore.hostIdOf("local")).toBe("env_mac_real");
    expect(sessionStore.attachedEnvironmentFor("env_other")).toBeUndefined();
  });

  it("folds live edits per session and path, keeping the first start", () => {
    sessionStore.attach(link);
    const edit = (over: Record<string, unknown>) =>
      ({ push: "live-edit", cwd: "/repo", sessionIds: ["s1"], edit: { path: "a.ts", kind: "changed", diff: "-a\n+b", adds: 1, dels: 1, ts: 10, ...over } }) as ServerPush;
    link.push(edit({}));
    link.push(edit({ diff: null, adds: undefined, dels: undefined, ts: 20, settled: true }));
    const state = sessionStore.liveEditsOf("s1")["a.ts"];
    expect(state).toMatchObject({ path: "a.ts", adds: 1, dels: 1, diff: "-a\n+b", state: "settled", startedTs: 10, ts: 20 });
    expect(sessionStore.liveEditsOf("nope")).toEqual({});
  });

  it("a live-edits push of 2,000 items lands in one pass: one copy per session, one notify, the same state as item by item", () => {
    sessionStore.attach(link);
    type Item = { sessionIds: string[]; edit: { path: string; kind: "changed"; diff: string | null; adds?: number; dels?: number; bytes?: number; burst?: boolean; settled?: boolean; ts: number } };
    // The old per-item fold, the reference: copy the map, write, evict the first key past 500.
    const reference = (items: Item[], start: Record<string, Record<string, unknown>> = {}): Record<string, Record<string, unknown>> => {
      const maps = { ...start };
      for (const { sessionIds, edit } of items) {
        for (const sid of sessionIds) {
          const cur = { ...(maps[sid] ?? {}) } as Record<string, Record<string, unknown> | undefined>;
          const prev = cur[edit.path];
          cur[edit.path] = { path: edit.path, kind: edit.kind, adds: edit.adds ?? prev?.adds, dels: edit.dels ?? prev?.dels, diff: edit.diff ?? prev?.diff ?? null, bytes: edit.bytes, burst: edit.burst, state: edit.settled ? "settled" : "editing", startedTs: prev?.startedTs ?? edit.ts, ts: edit.ts };
          const keys = Object.keys(cur);
          if (keys.length > 500) delete cur[keys[0]!];
          maps[sid] = cur as Record<string, unknown>;
        }
      }
      return maps;
    };
    // 2,000 items over 600 paths: every path edited more than once, diffs dropped and carried, two owners each.
    const items: Item[] = Array.from({ length: 2_000 }, (_, i) => ({
      sessionIds: ["writer", "root"],
      edit: { path: `src/f${(i * 7) % 600}.ts`, kind: "changed", diff: i % 3 ? `+line ${i}` : null, adds: i % 4 ? i % 9 : undefined, dels: i % 5 ? 1 : undefined, bytes: i, burst: i % 2 === 0 || undefined, settled: i % 11 === 0 || undefined, ts: 1_000 + i },
    }));
    const heard = vi.fn();
    const off = sessionStore.onLiveEdit(heard);
    const copies = vi.spyOn(Object, "fromEntries");
    link.push({ push: "live-edits", items: items.map((item) => ({ cwd: "/repo", ...item })) } as ServerPush);
    expect(copies).toHaveBeenCalledTimes(2);
    copies.mockRestore();
    expect(heard).toHaveBeenCalledTimes(1);
    const want = reference(items);
    for (const sid of ["writer", "root"]) {
      const got = sessionStore.liveEditsOf(sid);
      // The newest 500 paths, in the order they first landed, each with its last state and carried fields.
      expect(Object.keys(got)).toEqual(Object.keys(want[sid]!));
      expect(Object.keys(got)).toHaveLength(500);
      expect(got).toEqual(want[sid]);
    }
    // A later lone live-edit goes through the same pass and carries the path's fields on.
    const path = Object.keys(want.root!)[499]!;
    link.push({ push: "live-edit", cwd: "/repo", sessionIds: ["root"], edit: { path, kind: "changed", diff: null, ts: 9_999 } } as ServerPush);
    expect(heard).toHaveBeenCalledTimes(2);
    expect(sessionStore.liveEditsOf("root")[path]).toMatchObject({ startedTs: (want.root![path] as { startedTs: number }).startedTs, diff: (want.root![path] as { diff: string | null }).diff, ts: 9_999 });
    off();
  });

  it("raises onSessionAdded for new top-level sessions pushed after boot, once", async () => {
    link.metas = [wireMeta({ id: "boot" })];
    sessionStore.attach(link);
    const added: string[] = [];
    sessionStore.onSessionAdded((m) => added.push(m.id));
    await sessionStore.ready();
    await Promise.resolve();
    link.push({ push: "session", session: wireMeta({ id: "boot", status: "running" }) });
    link.push({ push: "session", session: wireMeta({ id: "child", parentId: "boot" }) });
    link.push({ push: "session", session: wireMeta({ id: "old", archived: true }) });
    link.push({ push: "session", session: wireMeta({ id: "new", threadType: "implementation" }) });
    link.push({ push: "session", session: wireMeta({ id: "new", status: "running" }) });
    sessionStore.adopt(meta({ id: "new" }));
    sessionStore.adopt(meta({ id: "made" }));
    expect(added).toEqual(["new", "made"]);
  });

  it("requestOpen raises onOpenRequested for a known session, never onSessionAdded", async () => {
    link.metas = [wireMeta({ id: "boot" })];
    sessionStore.attach(link);
    const added: string[] = [];
    const asked: string[] = [];
    sessionStore.onSessionAdded((m) => added.push(m.id));
    sessionStore.onOpenRequested((m) => asked.push(m.id));
    await sessionStore.ready();
    sessionStore.requestOpen("boot");
    sessionStore.requestOpen("nope");
    expect(asked).toEqual(["boot"]);
    expect(added).toEqual([]);
  });

  it("requestOpen skips no one: an archived or child thread still comes forward", async () => {
    link.metas = [wireMeta({ id: "old", archived: true }), wireMeta({ id: "kid", parentId: "old" })];
    sessionStore.attach(link);
    const asked: string[] = [];
    sessionStore.onOpenRequested((m) => asked.push(m.id));
    await sessionStore.ready();
    sessionStore.requestOpen("old");
    sessionStore.requestOpen("kid");
    expect(asked).toEqual(["old", "kid"]);
  });

});

describe("M4 store fixes", () => {
  it("re-subscribes every open session after a reconnect", async () => {
    link.metas = [wireMeta(), wireMeta({ id: "s2" })];
    sessionStore.attach(link);
    await sessionStore.ready();
    await sessionStore.ensureLoaded("s1");
    await sessionStore.ensureLoaded("s2");
    expect(link.method("session.subscribe")).toBe(2);
    link.reopen();
    await new Promise((r) => setTimeout(r, 0));
    expect(link.method("session.subscribe")).toBe(4);
  });

  it("projects the tree flags off the meta", async () => {
    link.metas = [wireMeta({ treeCanContinue: true, treeHasLiveWork: true, treeHasPaused: false, treeFrozenActiveElapsed: 42 })];
    sessionStore.attach(link);
    await sessionStore.ready();
    await sessionStore.ensureLoaded("s1");
    expect(sessionStore.get("s1")).toMatchObject({ treeCanContinue: true, treeHasLiveWork: true, treeHasPaused: false, treeFrozenActiveElapsed: 42 });
    link.push({ push: "session", session: wireMeta({ treeCanContinue: false, treeHasLiveWork: false, treeHasPaused: true, treeFrozenActiveElapsed: null }) });
    expect(sessionStore.get("s1")).toMatchObject({ treeCanContinue: false, treeHasPaused: true, treeFrozenActiveElapsed: null });
  });
});

describe("context reading", () => {
  const compacted = (seq: number): EventRow =>
    row("s1", seq, { type: "compaction", phase: "done", trigger: "auto", preTokens: 180_000, postTokens: 4_400 });

  it("the meta's persisted reading beats the log's last compaction", async () => {
    link.metas = [wireMeta({ context: { tokens: 120_000, window: 200_000 } })];
    link.events.set("s1", [
      row("s1", 1, { type: "user-text", text: "q" }),
      compacted(2),
      row("s1", 3, { type: "assistant-text", text: "a", delta: false, msgId: "m", blockIndex: 0 }),
      row("s1", 4, { type: "turn-complete" }),
    ]);
    sessionStore.attach(link);
    await sessionStore.ready();
    expect(sessionStore.get("s1")?.context).toEqual({ used: 120_000, window: 200_000 });
    await sessionStore.ensureComplete("s1");
    expect(sessionStore.get("s1")?.context).toEqual({ used: 120_000, window: 200_000 });
    // A live compaction is reported through the meta too; the fold's number does not jump the queue.
    link.push({ push: "event", row: compacted(5) });
    expect(sessionStore.get("s1")?.context).toEqual({ used: 120_000, window: 200_000 });
    link.push({ push: "session", session: wireMeta({ context: { tokens: 4_400, window: 200_000 } }) });
    expect(sessionStore.get("s1")?.context).toEqual({ used: 4_400, window: 200_000 });
  });

  it("without a meta reading the fold's compaction count fills in", async () => {
    link.metas = [wireMeta()];
    link.events.set("s1", [row("s1", 1, { type: "user-text", text: "q" }), compacted(2), row("s1", 3, { type: "turn-complete" })]);
    sessionStore.attach(link);
    await sessionStore.ready();
    await sessionStore.ensureComplete("s1");
    expect(sessionStore.get("s1")?.context).toEqual({ used: 4_400 });
  });
});

describe("M4b projections", () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));
  it("keeps the id list and shells stable through event pushes and busy flips", async () => {
    link.metas = [wireMeta({ title: "one" }), wireMeta({ id: "s2", title: "two" })];
    sessionStore.attach(link);
    await sessionStore.ready();
    await sessionStore.ensureLoaded("s1");
    await sessionStore.ensureLoaded("s2");
    sessionStore.mutate(() => [sessionStore.get("s1")!, sessionStore.get("s2")!]);
    const ids = sessionStore.getIds();
    const shells = sessionStore.getShells();
    expect([...ids]).toEqual(["s1", "s2"]);
    expect(shells.map((s) => s.title)).toEqual(["one", "two"]);
    expect(shells[0]).not.toHaveProperty("blocks");

    link.push({ push: "event", row: row("s1", 1, { type: "user-text", text: "q" }) });
    await new Promise((r) => setTimeout(r, 30));
    link.push({ push: "session", session: wireMeta({ title: "one", status: "running" }) });
    await tick();
    expect(sessionStore.get("s1")!.busy).toBe(true);
    expect(sessionStore.getIds()).toBe(ids);
    expect(sessionStore.getShells()).toBe(shells);

    // A shell field changing swaps only that shell.
    link.push({ push: "session", session: wireMeta({ title: "renamed", status: "running" }) });
    await tick();
    const next = sessionStore.getShells();
    expect(next).not.toBe(shells);
    expect(next[0].title).toBe("renamed");
    expect(next[1]).toBe(shells[1]);
    expect(sessionStore.getIds()).toBe(ids);

    // A change further down keeps every shell before it.
    link.push({ push: "session", session: wireMeta({ id: "s2", title: "two again" }) });
    await tick();
    const later = sessionStore.getShells();
    expect(later).not.toBe(next);
    expect(later[0]).toBe(next[0]);
    expect(later[1].title).toBe("two again");
    expect(later).toHaveLength(2);

    // Closing a session changes both.
    sessionStore.mutate((prev) => prev.filter((s) => s.id !== "s2"));
    expect([...sessionStore.getIds()]).toEqual(["s1"]);
    expect(sessionStore.getShells()).toHaveLength(1);
  });
});

describe("tail-first load", () => {
  /** `turns` user turns of three rows each: prompt, final text, turn-complete. */
  const log = (turns: number): EventRow[] => {
    const rows: EventRow[] = [];
    for (let t = 0; t < turns; t++) {
      rows.push(row("s1", t * 3 + 1, { type: "user-text", text: `q${t}` }));
      rows.push(row("s1", t * 3 + 2, { type: "assistant-text", text: `a${t}`, delta: false, msgId: `m${t}`, blockIndex: 0 }));
      rows.push(row("s1", t * 3 + 3, { type: "turn-complete" }));
    }
    return rows;
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it("paints the last COLD_OPEN_TAIL_ROWS rows first and folds the head behind them with stable ids", async () => {
    link.metas = [wireMeta()];
    link.events.set("s1", log(200));
    let release: () => void = () => {};
    link.holdHead = new Promise((r) => (release = r));
    sessionStore.attach(link);
    await sessionStore.ready();
    await sessionStore.ensureLoaded("s1");
    const tail = sessionStore.get("s1")!;
    expect(tail.loaded).toBe(true);
    expect(sessionStore.isComplete("s1")).toBe(false);
    expect(tail.blocks).toHaveLength(COLD_OPEN_TAIL_ROWS);
    expect(tail.blocks[0]).toMatchObject({ role: "user", text: "q170" });
    const tailIds = tail.blocks.map((b) => b.id);
    const calls = link.calls.filter((c) => c.method === "session.events").map((c) => c.params);
    expect(calls).toEqual([
      { sessionId: "s1", afterSeq: 0, tail: COLD_OPEN_TAIL_ROWS },
      { sessionId: "s1", afterSeq: 0, beforeSeq: 511, limit: 4000 },
    ]);
    requestTranscriptJump("s1", 24);
    const jump = pendingTranscriptJump("s1")!;
    expect(pageTowardJump(jump, sessionStore)).toBe(true);
    await tick();
    expect(pendingTranscriptJump("s1")).toBe(jump);
    release();
    await sessionStore.ensureComplete("s1");
    expect(pageTowardJump(jump, sessionStore)).toBe(false);
    expect(takeTranscriptJump("s1")).toBe(jump);
    const whole = sessionStore.get("s1")!;
    expect(whole.blocks).toHaveLength(400);
    expect(whole.blocks.slice(400 - COLD_OPEN_TAIL_ROWS).map((b) => b.id)).toEqual(tailIds);
    expect(whole.blocks[0]).toMatchObject({ role: "user", text: "q0" });
    expect(sessionStore.isComplete("s1")).toBe(true);
    expect(link.method("session.events")).toBe(2);
    // lastSeq is the log's end: a reconnect replays nothing.
    link.reopen();
    await tick();
    expect(link.calls.filter((c) => c.method === "session.events").at(-1)?.params).toEqual({ sessionId: "s1", afterSeq: 600, afterTs: 1_600 });
  });

  it.each([false, true])("keeps one of 200 partial previews per call and every persisted row while a head is open (completed: %s)", async (completed) => {
    const history = log(200);
    link.metas = [wireMeta()];
    link.events.set("s1", history);
    let release: () => void = () => {};
    link.holdHead = new Promise((r) => (release = r));
    sessionStore.attach(link);
    await sessionStore.ready();
    await sessionStore.ensureLoaded("s1");
    const arrived: EventRow[] = [];
    const push = (r: EventRow) => {
      arrived.push(r);
      link.push({ push: "event", row: r });
    };
    for (let i = 0; i < 200; i++) {
      push({ ...row("s1", -1, { type: "tool-call", callId: "call1", name: "Bash", input: { command: `echo ${i}` }, partial: true }), ephemeral: true });
      if (i === 50) push(row("s1", 601, { type: "tool-call", callId: "call2", name: "Read", input: { file_path: "/repo/a.ts" } }));
      if (i === 100) push(row("s1", 602, { type: "assistant-text", text: "between previews", delta: false }));
    }
    // The history buffer is private; inspect its retained rows without adding a production API.
    const entry = (sessionStore as unknown as { entries: Map<string, { head: { since: EventRow[] } | null }> }).entries.get("s1")!;
    const since = entry.head!.since;
    expect(since.filter((r) => r.ephemeral)).toEqual([arrived.at(-1)]);
    const tailStart = history.length - (COLD_OPEN_TAIL_ROWS / 2) * 3;
    expect(since.filter((r) => !r.ephemeral)).toEqual([...history.slice(tailStart), ...arrived.filter((r) => !r.ephemeral)]);
    if (completed) {
      push(row("s1", 603, { type: "tool-call", callId: "call1", name: "Bash", input: { command: "echo done" } }));
      push(row("s1", 604, { type: "tool-result", callId: "call1", output: "done" }));
      expect(since.filter((r) => !r.ephemeral)).toEqual([...history.slice(tailStart), ...arrived.filter((r) => !r.ephemeral)]);
    }
    release();
    await sessionStore.ensureComplete("s1");
    const expected = [...history, ...arrived].reduce((state, r) => foldEvent(state, r, "/repo"), emptyFold());
    expect(sessionStore.get("s1")!.blocks).toEqual(expected.blocks);
    expect(sessionStore.get("s1")!.thread).toEqual(expected.thread);
    expect(entry.head).toBeNull();
  });

});

describe("meta push coalescing", () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it("reports changed ids once per flush with old and new ancestors, including removed sessions", async () => {
    link.metas = [wireMeta({ id: "a", parentId: "c1" }), wireMeta({ id: "nested", parentId: "a" })];
    sessionStore.attach(link);
    await sessionStore.ready();
    const changed = vi.fn();
    const off = sessionStore.onMetaChange(changed);
    link.push({ push: "session", session: wireMeta({ id: "a", parentId: "c2" }) });
    link.push({ push: "session", session: wireMeta({ id: "nested", parentId: "a", title: "Fresh" }) });
    expect(sessionStore.ancestorsOf("nested")).toEqual(["nested", "a", "c2"]);
    expect(sessionStore.childrenOf("c1")).toEqual([]);
    expect(sessionStore.childrenOf("c2").map((m) => m.id)).toEqual(["a"]);
    await flush();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(changed.mock.calls[0][0].ids).toEqual(new Set(["a", "nested"]));
    expect(changed.mock.calls[0][0].affected).toEqual(new Set(["a", "c1", "c2", "nested"]));
    link.push({ push: "session-removed", sessionIds: ["nested", "a"] });
    await flush();
    expect(changed.mock.calls[1][0].ids).toEqual(new Set(["nested", "a"]));
    expect(changed.mock.calls[1][0].affected).toEqual(new Set(["nested", "a", "c2"]));
    expect(sessionStore.childrenOf("a")).toEqual([]);
    expect(sessionStore.childrenOf("c2")).toEqual([]);
    off();
  });

  it("keeps child order through reparenting and draft adoption, and ignores identical metas", async () => {
    sessionStore.mutate([{ ...newSession("local", "claude", "/repo"), id: "draft" }]);
    link.metas = [wireMeta({ id: "first", parentId: "c" }), wireMeta({ id: "second", parentId: "c" })];
    sessionStore.attach(link);
    await sessionStore.ready();
    link.push({ push: "session", session: wireMeta({ id: "first", parentId: "elsewhere" }) });
    link.push({ push: "session", session: wireMeta({ id: "first", parentId: "c" }) });
    link.push({ push: "session", session: wireMeta({ id: "draft", parentId: "c" }) });
    expect(sessionStore.childrenOf("c").map((m) => m.id)).toEqual(["draft", "first", "second"]);
    await flush();
    const changed = vi.fn();
    const off = sessionStore.onMetaChange(changed);
    link.push({ push: "session", session: wireMeta({ id: "first", parentId: "c" }) });
    await flush();
    // An identical meta changes nothing, so no flush tells anyone.
    expect(changed).not.toHaveBeenCalled();
    off();
    sessionStore.reset();
    expect(sessionStore.childrenOf("c")).toEqual([]);
  });

  it("finds a subagent's top thread, none when a parent is missing, and stops at a cycle", async () => {
    link.metas = [
      wireMeta({ id: "top", projectId: "p1" }),
      wireMeta({ id: "kid", parentId: "top" }),
      wireMeta({ id: "grandkid", parentId: "kid" }),
      wireMeta({ id: "orphan", parentId: "gone" }),
      wireMeta({ id: "x", parentId: "y" }),
      wireMeta({ id: "y", parentId: "x" }),
    ];
    sessionStore.attach(link);
    await sessionStore.ready();
    expect(rootMetaOf("grandkid")?.id).toBe("top");
    expect(rootMetaOf("top")?.id).toBe("top");
    expect(rootMetaOf("orphan")).toBeNull();
    expect(rootMetaOf("x")?.id).toBe("y");
  });

  it("stops ancestor walks at a cycle and drops indexed edges when a host detaches", async () => {
    link.metas = [wireMeta({ id: "a", parentId: "b" }), wireMeta({ id: "b", parentId: "a" })];
    sessionStore.attach(link);
    await sessionStore.ready();
    expect(sessionStore.ancestorsOf("a")).toEqual(["a", "b"]);
    expect(sessionStore.childrenOf("a").map((m) => m.id)).toEqual(["b"]);
    sessionStore.detach("local");
    expect(sessionStore.childrenOf("a")).toEqual([]);
    expect(sessionStore.childrenOf("b")).toEqual([]);
  });

  it("a hidden page, which paints no frames, still tells meta listeners: the Dock badge hears a minimized window's news", async () => {
    link.metas = [wireMeta()];
    sessionStore.attach(link);
    await sessionStore.ready();
    // frames come only while visible; a minimized window gets none
    let visibility = "visible";
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("document", { get visibilityState() { return visibility; } });
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal("cancelAnimationFrame", (id: number) => { delete frames[id - 1]; });
    try {
      const changed = vi.fn();
      const off = sessionStore.onMetaChange(changed);
      // the frame asked for while visible never comes once the page hides
      link.push({ push: "session", session: wireMeta({ title: "One" }) });
      expect(frames).toHaveLength(1);
      visibility = "hidden";
      link.push({ push: "session", session: wireMeta({ title: "Two", updatedAt: 2 }) });
      await flush();
      expect(changed).toHaveBeenCalledTimes(1);
      expect(sessionStore.metas().find((m) => m.id === "s1")?.title).toBe("Two");
      link.push({ push: "session", session: wireMeta({ title: "Three", updatedAt: 3 }) });
      await flush();
      expect(changed).toHaveBeenCalledTimes(2);
      expect(frames).toHaveLength(1);
      off();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("metaOf and metas() read the newest push at once, and metas() is stable between changes", async () => {
    link.metas = [wireMeta()];
    sessionStore.attach(link);
    await sessionStore.ready();
    const before = sessionStore.metas();
    expect(sessionStore.metas()).toBe(before);
    link.push({ push: "session", session: wireMeta({ title: "fresh", updatedAt: 9 }) });
    expect(sessionStore.metaOf("s1")?.title).toBe("fresh");
    const after = sessionStore.metas();
    expect(after).not.toBe(before);
    expect(after[0].title).toBe("fresh");
    expect(sessionStore.metas()).toBe(after);
    link.push({ push: "session-removed", sessionIds: ["s1"] });
    expect(sessionStore.metaOf("s1")).toBeNull();
    expect(sessionStore.metas()).toEqual([]);
  });

  it("a synchronous bump from a local action delivers the pending meta notification with it", async () => {
    link.metas = [wireMeta()];
    sessionStore.attach(link);
    await sessionStore.ready();
    let metaCalls = 0;
    sessionStore.onMetaChange(() => metaCalls++);
    link.push({ push: "session", session: wireMeta({ title: "pushed" }) });
    expect(metaCalls).toBe(0);
    sessionStore.mutate([sessionStore.get("s1")!]);
    expect(metaCalls).toBe(1);
    await flush();
    expect(metaCalls).toBe(1);
  });

  it("event pushes are no longer flushed early by a meta push", async () => {
    link.metas = [wireMeta()];
    sessionStore.attach(link);
    await sessionStore.ready();
    await sessionStore.ensureLoaded("s1");
    sessionStore.mutate([sessionStore.get("s1")!]);
    let storeCalls = 0;
    sessionStore.subscribe(() => storeCalls++);
    link.push({ push: "event", row: row("s1", 1, { type: "user-text", text: "q" }) });
    link.push({ push: "session", session: wireMeta({ status: "running" }) });
    link.push({ push: "event", row: row("s1", 2, { type: "assistant-text", text: "a", delta: true, msgId: "m", blockIndex: 0 }) });
    expect(storeCalls).toBe(0);
    await flush();
    expect(storeCalls).toBe(1);
    expect(sessionStore.get("s1")!.blocks).toHaveLength(2);
  });
});

describe("archived metas on demand", () => {
  it("the boot list carries no archived threads; ensureArchived fetches one project's", async () => {
    link.metas = [wireMeta({ id: "live", projectId: "p1" })];
    link.archivedMetas = [
      wireMeta({ id: "old1", projectId: "p1", archived: true }),
      wireMeta({ id: "old2", projectId: "p2", archived: true }),
    ];
    sessionStore.attach(link);
    await sessionStore.ready();
    expect(sessionStore.metas().map((m) => m.id)).toEqual(["live"]);
    expect(link.calls.filter((c) => c.method === "session.list")).toHaveLength(1);
    await sessionStore.ensureArchived("local", "p1");
    await sessionStore.ensureArchived("local", "p1");
    expect(sessionStore.metas().map((m) => m.id).sort()).toEqual(["live", "old1"]);
    expect(link.calls.filter((c) => c.method === "session.list")).toHaveLength(2);
    // a resync re-lists the loaded scope and keeps it
    await sessionStore.resync(link);
    expect(sessionStore.metas().map((m) => m.id).sort()).toEqual(["live", "old1"]);
  });

  it("ensureArchivedWork fetches the archived Work threads alone, once, and a resync keeps them", async () => {
    link.metas = [];
    link.archivedMetas = [
      wireMeta({ id: "loose", scope: "work", archived: true }),
      wireMeta({ id: "filed", scope: "work", projectId: "p9", archived: true }),
      wireMeta({ id: "code", projectId: "p1", archived: true }),
    ];
    sessionStore.attach(link);
    await sessionStore.ready();
    expect(sessionStore.archivedWorkLoaded("local")).toBe(false);
    await sessionStore.ensureArchivedWork("local");
    await sessionStore.ensureArchivedWork("local");
    expect(sessionStore.archivedWorkLoaded("local")).toBe(true);
    expect(sessionStore.metas().map((m) => m.id).sort()).toEqual(["filed", "loose"]);
    expect(link.calls.filter((c) => c.method === "session.list" && (c.params as { scope?: string } | undefined)?.scope === "work")).toHaveLength(1);
    await sessionStore.resync(link);
    expect(sessionStore.metas().map((m) => m.id).sort()).toEqual(["filed", "loose"]);
  });

  it("an archived meta that arrived by push survives a resync", async () => {
    link.metas = [wireMeta({ id: "a" })];
    sessionStore.attach(link);
    await sessionStore.ready();
    link.push({ push: "session", session: wireMeta({ id: "a", archived: true }) });
    link.metas = [];
    await sessionStore.resync(link);
    expect(sessionStore.metaOf("a")?.archived).toBe(true);
    // once its scope is listed and it is gone, it goes
    await sessionStore.ensureArchived("local");
    await sessionStore.resync(link);
    expect(sessionStore.metaOf("a")).toBeNull();
  });
});

describe("a thread the live lists lack", () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const archivedAsks = (l: FakeLink) =>
    l.calls.filter((c) => c.method === "session.list" && (c.params as { archived?: boolean } | undefined)?.archived);

  it("ensureMeta asks the owning host first and never a disconnected one", async () => {
    const box = new FakeLink();
    box.environmentId = "box";
    box.archivedMetas = [wireMeta({ id: "x", archived: true })];
    const down = new FakeLink();
    down.environmentId = "down";
    down.connected = false;
    sessionStore.attach(link);
    sessionStore.attach(box);
    sessionStore.attach(down);
    await sessionStore.ready();
    // The reference names the box: the box answers and nobody else is asked.
    expect((await sessionStore.ensureMeta("x", "box"))?.environmentId).toBe("box");
    expect(archivedAsks(box)).toHaveLength(1);
    expect(archivedAsks(box)[0].options).toEqual({ retry: false });
    expect(archivedAsks(link)).toHaveLength(0);
    expect(down.calls).toHaveLength(0);
    // An id nobody holds: every connected host once, with no retry; the one down never.
    expect(await sessionStore.ensureMeta("nobody")).toBeNull();
    expect(archivedAsks(link)).toHaveLength(1);
    expect(archivedAsks(link)[0].options).toEqual({ retry: false });
    expect(down.calls).toHaveLength(0);
  });

  describe("threads named by their id", () => {
    const idsAsked = (from: FakeLink): (string[] | undefined)[] => archivedAsks(from).map((c) => (c.params as { ids?: string[] }).ids);
    const archive = (...ids: string[]) => ids.map((id) => wireMeta({ id, title: `Title of ${id}`, archived: true }));
    const boot = async (...links: FakeLink[]) => {
      for (const each of links) sessionStore.attach(each);
      await sessionStore.ready();
    };

    it("go in one ask a host, once, after its list, and never to a host that takes no id", async () => {
      link.features = ["list.ids"];
      link.metas = [wireMeta({ id: "live" })];
      link.archivedMetas = archive("x", "y", "z");
      const older = new FakeLink();
      older.environmentId = "older";
      older.archivedMetas = archive("w");
      sessionStore.want(["x"]);
      await boot(link, older);
      await vi.waitFor(() => expect(sessionStore.metaOf("x")?.title).toBe("Title of x"));
      sessionStore.want(["x", "live", "box:y", "w"]);
      sessionStore.want(["z", "y"]);
      await vi.waitFor(() => expect(sessionStore.metaOf("z")).not.toBeNull());
      sessionStore.want(["w", "z"]);
      await flush();
      expect(idsAsked(link)).toEqual([["x"], ["y", "w", "z"]]);
      expect(archivedAsks(older)).toHaveLength(0);
      expect(sessionStore.metasNamed().map((m) => m.id).sort()).toEqual(["live", "x", "y", "z"]);
      expect(sessionStore.metas().map((m) => m.id)).toEqual(["live"]);
    });

    it("one nothing asked for is told from one held, on its way or asked for and not there (unaskedNames.ts)", async () => {
      link.features = ["list.ids"];
      link.metas = [wireMeta({ id: "live" })];
      link.archivedMetas = archive("old");
      const asleep = new FakeLink();
      asleep.environmentId = "asleep";
      asleep.connected = false;
      sessionStore.attach(asleep);
      await boot(link);
      expect(sessionStore.unlisted()).toEqual({ reached: 0, off: 1 });
      expect(["live", "old", "gone"].map((id) => sessionStore.heldOrAskedFor(id))).toEqual([true, false, false]);
      sessionStore.want(["box:old", "gone"]);
      expect(["old", "box:gone", "other"].map((id) => sessionStore.heldOrAskedFor(id))).toEqual([true, true, false]);
      await sessionStore.ensureMeta("nowhere");
      expect(sessionStore.heldOrAskedFor("other")).toBe(true);
    });

    it("a thread to open still lists the whole archive, of a host that takes an id and of an older one alike", async () => {
      for (const features of [["list.ids"], undefined]) {
        sessionStore.reset();
        link = new FakeLink();
        link.features = features;
        link.archivedMetas = archive("old", "other");
        await boot(link);
        expect((await sessionStore.ensureMeta("old"))?.id).toBe("old");
        expect(archivedAsks(link).map((c) => c.params)).toEqual([{ archived: true }]);
        expect(sessionStore.metas()).toHaveLength(2);
      }
    });

    it("a list named by many asks at most 200 ids at a time, one ask after another, however many hosts there are", async () => {
      link.features = ["list.ids"];
      const all = Array.from({ length: 450 }, (_, i) => `t${i}`);
      link.archivedMetas = archive(...all);
      const other = new FakeLink();
      other.environmentId = "other";
      other.features = ["list.ids"];
      await boot(link, other);
      let under = 0;
      let most = 0;
      const answer = link.request.bind(link);
      link.request = async <T>(method: string, params?: unknown, options?: { retry?: boolean }): Promise<T> => {
        most = Math.max(most, (under += 1));
        await flush();
        under -= 1;
        return answer<T>(method, params, options);
      };
      sessionStore.want(all);
      await vi.waitFor(() => expect(sessionStore.metaOf("t449")).not.toBeNull());
      expect(idsAsked(link).map((ids) => ids!.length)).toEqual([200, 200, 50]);
      expect(idsAsked(other).map((ids) => ids!.length)).toEqual([200, 200, 50]);
      expect(most).toBe(1);
    });

    it("rows that scroll past while an ask is out gather for the next one, ten asks a second at most", async () => {
      vi.useFakeTimers();
      try {
        link.features = ["list.ids"];
        const all = Array.from({ length: 300 }, (_, i) => `t${i}`);
        link.archivedMetas = archive(...all);
        sessionStore.attach(link);
        await vi.advanceTimersByTimeAsync(0);
        // Five rows a frame for a second.
        for (let i = 0; i < 300; i += 5) {
          sessionStore.want(all.slice(i, i + 5));
          await vi.advanceTimersByTimeAsync(16);
        }
        await vi.advanceTimersByTimeAsync(200);
        expect(sessionStore.metaOf("t299")).not.toBeNull();
        expect(idsAsked(link).length).toBeLessThanOrEqual(11);
        expect(idsAsked(link).flat()).toEqual(all);
      } finally {
        vi.useRealTimers();
      }
    });

    it("one no host has is asked for once a host; a new host and a host listed again are asked for it again", async () => {
      vi.useFakeTimers();
      try {
        link.features = ["list.ids"];
        sessionStore.attach(link);
        await vi.advanceTimersByTimeAsync(0);
        for (let i = 0; i < 50; i++) {
          sessionStore.want(["nobody", "nowhere"]);
          await vi.advanceTimersByTimeAsync(1_000);
        }
        expect(idsAsked(link)).toEqual([["nobody", "nowhere"]]);
        const later = new FakeLink();
        later.environmentId = "later";
        later.features = ["list.ids"];
        later.archivedMetas = archive("nobody");
        sessionStore.attach(later);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(idsAsked(later)).toEqual([["nobody", "nowhere"]]);
        expect(sessionStore.metaOf("nobody")?.environmentId).toBe("later");
        expect(idsAsked(link)).toHaveLength(1);
        // The same host on a new link lists whole, and what is still not here is asked again.
        const again = new FakeLink();
        again.features = ["list.ids"];
        sessionStore.attach(again);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(idsAsked(again)).toEqual([["nowhere"]]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("whose ask failed on a socket that stayed up are asked for once more, in one ask, and then left", async () => {
      vi.useFakeTimers();
      try {
        link.features = ["list.ids"];
        link.archivedMetas = archive("x", "y");
        sessionStore.attach(link);
        await vi.advanceTimersByTimeAsync(0);
        const answer = link.request.bind(link);
        let refusals = 1;
        link.request = <T>(method: string, params?: unknown, options?: { retry?: boolean }): Promise<T> => {
          const kept = answer<T>(method, params, options);
          return (params as { ids?: string[] } | undefined)?.ids && refusals-- > 0 ? Promise.reject(new Error("no answer yet")) : kept;
        };
        sessionStore.want(["x", "y"]);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(idsAsked(link)).toEqual([["x", "y"], ["x", "y"]]);
        expect(sessionStore.metaOf("y")).not.toBeNull();
        refusals = 9;
        sessionStore.want(["z"]);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(archivedAsks(link)).toHaveLength(4);
      } finally {
        vi.useRealTimers();
      }
    });

    it("on screen are asked for again after a whole list: a new title lands, one its host names no more goes, and nothing off screen is asked for", async () => {
      link.features = ["list.ids"];
      link.archivedMetas = archive("a", "b", "off", ...Array.from({ length: 2_000 }, (_, i) => `hit${i}`));
      await boot(link);
      const release = sessionStore.hold(["off"]);
      sessionStore.hold(["a", "local:b", "nobody"]);
      await vi.waitFor(() => expect(sessionStore.metaOf("b")).not.toBeNull());
      release();
      // A search's archived hits, however many.
      await sessionStore.namedBy("local", Array.from({ length: 2_000 }, (_, i) => `hit${i}`));
      const before = archivedAsks(link).length;
      link.archivedMetas = [wireMeta({ id: "a", title: "Renamed", archived: true })];
      await sessionStore.resync(link);
      expect(sessionStore.metaOf("b")).not.toBeNull();
      await vi.waitFor(() => expect(sessionStore.metaOf("a")?.title).toBe("Renamed"));
      expect(idsAsked(link).slice(before).map((ids) => [...ids!].sort())).toEqual([["a", "b", "nobody"]]);
      await vi.waitFor(() => expect(sessionStore.metaOf("b")).toBeNull());
      // No word came of these: their rows stay.
      expect(sessionStore.metaOf("off")).not.toBeNull();
      expect(sessionStore.metaOf("hit1999")).not.toBeNull();
    });

    it("off screen while its host listed whole again, a thread is asked for once more when it is named again, and then no more", async () => {
      link.features = ["list.ids"];
      link.archivedMetas = archive("a");
      await boot(link);
      sessionStore.hold(["a"])();
      await vi.waitFor(() => expect(sessionStore.metaOf("a")?.title).toBe("Title of a"));
      link.archivedMetas = [wireMeta({ id: "a", title: "Renamed", archived: true }), ...archive("pushed")];
      // An archived row that came by a push: nothing asked for it by its id, so nothing does now.
      link.push({ push: "session", session: link.archivedMetas[1]! });
      const before = archivedAsks(link).length;
      await sessionStore.resync(link);
      await flush();
      expect(archivedAsks(link)).toHaveLength(before);
      sessionStore.hold(["a", "pushed"])();
      await vi.waitFor(() => expect(sessionStore.metaOf("a")?.title).toBe("Renamed"));
      sessionStore.hold(["a", "pushed"]);
      await flush();
      expect(idsAsked(link).slice(before)).toEqual([["a"]]);
    });

    it("one on screen that its host names no more is asked of the other hosts, which were not asked while it was here", async () => {
      link.features = ["list.ids"];
      link.archivedMetas = archive("a");
      const other = new FakeLink();
      other.environmentId = "other";
      other.features = ["list.ids"];
      await boot(link);
      sessionStore.hold(["a"]);
      await vi.waitFor(() => expect(sessionStore.metaOf("a")).not.toBeNull());
      sessionStore.attach(other);
      await sessionStore.ready();
      await flush();
      expect(archivedAsks(other)).toHaveLength(0);
      other.archivedMetas = archive("a");
      link.archivedMetas = [];
      await sessionStore.resync(link);
      await vi.waitFor(() => expect(sessionStore.metaOf("a")?.environmentId).toBe("other"));
      expect(idsAsked(other)).toEqual([["a"]]);
    });

    it("on screen by the hundred go one ask after another when a host lists whole again, and an open one never goes for it", async () => {
      link.features = ["list.ids"];
      const all = Array.from({ length: 450 }, (_, i) => `t${i}`);
      link.archivedMetas = archive(...all);
      await boot(link);
      sessionStore.hold(all);
      await vi.waitFor(() => expect(sessionStore.metaOf("t449")).not.toBeNull());
      await sessionStore.ensureLoaded("t7");
      const before = archivedAsks(link).length;
      let under = 0;
      let most = 0;
      const answer = link.request.bind(link);
      link.request = async <T>(method: string, params?: unknown, options?: { retry?: boolean }): Promise<T> => {
        const byId = !!(params as { ids?: string[] } | undefined)?.ids;
        if (byId) most = Math.max(most, (under += 1));
        await flush();
        if (byId) under -= 1;
        return answer<T>(method, params, options);
      };
      link.archivedMetas = archive(...all.slice(8));
      await sessionStore.resync(link);
      await vi.waitFor(() => expect(sessionStore.metaOf("t6")).toBeNull());
      await vi.waitFor(() => expect(idsAsked(link).slice(before).map((ids) => ids!.length)).toEqual([200, 200, 50]));
      expect(most).toBe(1);
      expect(sessionStore.metaOf("t7")).not.toBeNull();
      expect(sessionStore.metaOf("t8")).not.toBeNull();
    });

    it("stay when the whole list's ask for them fails, and when their host was put back to an older build", async () => {
      link.features = ["list.ids"];
      link.archivedMetas = archive("a");
      await boot(link);
      sessionStore.want(["a"]);
      await vi.waitFor(() => expect(sessionStore.metaOf("a")).not.toBeNull());
      const answer = link.request.bind(link);
      link.request = <T>(method: string, params?: unknown, options?: { retry?: boolean }): Promise<T> =>
        (params as { ids?: string[] } | undefined)?.ids ? Promise.reject(new Error("no answer")) : answer<T>(method, params, options);
      sessionStore.hold(["a"]);
      await sessionStore.resync(link);
      await flush();
      expect(sessionStore.metaOf("a")).not.toBeNull();
      link.request = answer;
      link.features = undefined;
      const asks = archivedAsks(link).length;
      await sessionStore.resync(link);
      expect(sessionStore.metaOf("a")).not.toBeNull();
      expect(archivedAsks(link)).toHaveLength(asks);
    });

    it("a caller that waits hears as soon as one host has it, whatever another does", async () => {
      link.features = ["list.ids"];
      link.archivedMetas = archive("x");
      const stuck = new FakeLink();
      stuck.environmentId = "stuck";
      stuck.features = ["list.ids"];
      await boot(stuck, link);
      stuck.request = () => new Promise(() => {});
      expect((await sessionStore.named("x", "local"))?.title).toBe("Title of x");
    });

    it("a caller that waits is answered by an older host's archive, as before, and only when no other has the thread", async () => {
      link.features = ["list.ids"];
      link.archivedMetas = archive("x");
      const older = new FakeLink();
      older.environmentId = "older";
      older.archivedMetas = archive("y");
      await boot(link, older);
      expect((await sessionStore.named("x"))?.environmentId).toBe("local");
      expect(archivedAsks(older)).toHaveLength(0);
      expect((await sessionStore.named("y", "older"))?.environmentId).toBe("older");
      expect(archivedAsks(older).map((c) => c.params)).toEqual([{ archived: true }]);
    });
  });

  it("a thread asked for by its id alone is known to be gone once each host answered for it, and no other is", async () => {
    link.features = ["list.ids"];
    sessionStore.attach(link);
    await sessionStore.ready();
    expect(await sessionStore.named("deleted")).toBeNull();
    expect(sessionStore.everyHostListed("deleted")).toBe(true);
    expect(sessionStore.everyHostListed("another")).toBe(false);
    expect(archivedAsks(link).map((c) => c.params)).toEqual([{ archived: true, ids: ["deleted"] }]);
  });

  it("every host listed: only once each connected host answered its whole list, archived too; one down keeps it false", async () => {
    expect(sessionStore.everyHostListed("deleted")).toBe(false);
    sessionStore.attach(link);
    await sessionStore.ready();
    expect(sessionStore.everyHostListed("deleted")).toBe(false);
    expect(await sessionStore.ensureMeta("deleted")).toBeNull();
    expect(sessionStore.everyHostListed("deleted")).toBe(true);
    const down = new FakeLink();
    down.environmentId = "down";
    down.connected = false;
    sessionStore.attach(down);
    expect(await sessionStore.ensureMeta("deleted")).toBeNull();
    expect(sessionStore.everyHostListed("deleted")).toBe(false);
  });

  it("a provisional entry its host lists without is asked after, never settled as a draft: the archived meta fills it, and it loads once a pane shows it", async () => {
    const emptyLoads: number[] = [];
    // A tab restored before the host listed: an archived plan kept open.
    sessionStore.provisional("old", "local", { cwd: "/repo", projectId: "p1", workspaceId: null });
    sessionStore.subscribe(() => {
      const shown = sessionStore.get("old");
      if (shown?.load?.phase === "loaded" && shown.blocks.length === 0) emptyLoads.push(Date.now());
    });
    link.archivedMetas = [wireMeta({ id: "old", title: "Plan: ship", archived: true })];
    link.events.set("old", [row("old", 1, { type: "user-text", text: "plan it" })]);
    sessionStore.attach(link);
    await sessionStore.ready();
    await vi.waitFor(() => expect(sessionStore.get("old")?.title).toBe("Plan: ship"));
    await flush();
    expect(asksOf("old")).toEqual([]);
    void sessionStore.ensureLoaded("old", "pane");
    await vi.waitFor(() => expect(sessionStore.get("old")?.load?.phase).toBe("loaded"));
    expect(sessionStore.get("old")?.blocks.map((b) => b.text)).toEqual(["plan it"]);
    expect(sessionStore.get("old")?.load?.empty).toBe(false);
    // It was never a loaded thread with no rows on the way: no new-chat screen.
    expect(emptyLoads).toEqual([]);
    expect(sessionStore.isDraft("old")).toBe(false);
  });

  /** What a thread's own messages and queue cost: the calls that name it. */
  const asksOf = (id: string): string[] => link.calls.filter((c) => (c.params as { sessionId?: string } | undefined)?.sessionId === id).map((c) => c.method);

  it("a saved tab the lists lacked is as any thread not loaded: the same marks at a turn, an ask and a finish, and the same calls at its open, its queue among them", async () => {
    link.metas = [wireMeta({ id: "known", title: "one", readAt: 1 })];
    link.archivedMetas = [wireMeta({ id: "saved", title: "one", readAt: 1, archived: true })];
    for (const id of ["known", "saved"]) link.events.set(id, [row(id, 1, { type: "user-text", text: "go" })]);
    sessionStore.provisional("saved", "local", { cwd: "/elsewhere", projectId: null, workspaceId: null, title: "one" });
    sessionStore.attach(link);
    await sessionStore.ready();
    await vi.waitFor(() => expect(sessionStore.isProvisional("saved")).toBe(false));
    const seen = (id: string) => {
      const { id: _id, archived: _archived, ...meta } = sessionStore.metaOf(id)!;
      const s = sessionStore.get(id)!;
      return { meta, title: s.title, cwd: s.cwd, busy: s.busy, loaded: !!s.loaded, phase: s.load?.phase, blocks: s.blocks.length };
    };
    expect(seen("saved")).toEqual(seen("known"));
    for (const over of [{ status: "running" }, { status: "waiting" }, { status: "idle" }] as const) {
      for (const id of ["known", "saved"]) link.push({ push: "session", session: wireMeta({ id, title: "one", readAt: 1, updatedAt: 5, ...over }) });
      await flush();
      expect(seen("saved")).toEqual(seen("known"));
      expect(seen("saved")).toMatchObject({ meta: { status: over.status, updatedAt: 5, readAt: 1 }, loaded: false });
    }
    expect([asksOf("known"), asksOf("saved")]).toEqual([[], []]);
    for (const id of ["known", "saved"]) await sessionStore.ensureLoaded(id, "pane");
    await flush();
    expect(asksOf("saved")).toEqual(asksOf("known"));
    expect(asksOf("saved")).toEqual(expect.arrayContaining(["session.events", "queue.list"]));
    expect(sessionStore.get("saved")?.blocks.map((b) => b.text)).toEqual(["go"]);
  });

  it("three deleted tabs read gone before anything of them is asked, whether a pane shows one or not", async () => {
    for (const id of ["a", "b", "c"]) sessionStore.provisional(id, "local");
    void sessionStore.ensureLoaded("b", "pane");
    sessionStore.attach(link);
    await sessionStore.ready();
    await vi.waitFor(() => expect(["a", "b", "c"].map((id) => sessionStore.get(id)?.load?.phase)).toEqual(["gone", "gone", "gone"]));
    expect(["a", "b", "c"].flatMap(asksOf)).toEqual([]);
  });

  it("a provisional entry a pane asked for before its host listed loads when the list fills its meta, never slow with nothing on its way", async () => {
    // A thread opened by id (a link, a notice, an open right after a reload) before the window's list has come back.
    sessionStore.provisional("early", "local");
    void sessionStore.ensureLoaded("early", "pane");
    link.metas = [wireMeta({ id: "early", title: "Early" })];
    link.events.set("early", [row("early", 1, { type: "user-text", text: "count the cones" })]);
    sessionStore.attach(link);
    await sessionStore.ready();
    await vi.waitFor(() => expect(sessionStore.get("early")?.load?.phase).toBe("loaded"));
    expect(sessionStore.get("early")?.blocks.map((b) => b.text)).toEqual(["count the cones"]);
  });

  it("a provisional entry no pane asked for is filled by the list and left unloaded", async () => {
    sessionStore.provisional("parked", "local");
    link.metas = [wireMeta({ id: "parked", title: "Parked" })];
    link.events.set("parked", [row("parked", 1, { type: "user-text", text: "later" })]);
    sessionStore.attach(link);
    await sessionStore.ready();
    await vi.waitFor(() => expect(sessionStore.get("parked")?.title).toBe("Parked"));
    expect(link.calls.some((call) => call.method === "session.events" && (call.params as { sessionId: string }).sessionId === "parked")).toBe(false);
  });

  it("a provisional entry no host knows reads gone once its host listed and answered its archived set", async () => {
    sessionStore.provisional("ghost", "local");
    sessionStore.attach(link);
    await sessionStore.ready();
    await vi.waitFor(() => expect(sessionStore.get("ghost")?.load?.phase).toBe("gone"));
    expect(archivedAsks(link)).toHaveLength(1);
  });

  it("a provisional entry that moved fills from the host that has it now", async () => {
    const box = new FakeLink();
    box.environmentId = "box";
    box.archivedMetas = [wireMeta({ id: "moved", title: "Moved", archived: true })];
    sessionStore.provisional("moved", "local");
    sessionStore.attach(link);
    sessionStore.attach(box);
    await sessionStore.ready();
    await vi.waitFor(() => expect(sessionStore.metaOf("moved")?.environmentId).toBe("box"));
    expect(sessionStore.get("moved")?.title).toBe("Moved");
  });

  it("a provisional entry whose host is down keeps loading, reads slow, and resolves when the host lists", async () => {
    vi.useFakeTimers();
    try {
      const box = new FakeLink();
      box.environmentId = "box";
      box.connected = false;
      sessionStore.provisional("far", "box");
      sessionStore.attach(link);
      sessionStore.attach(box);
      // Nobody waits for it: nothing is slow, however long the host is away.
      await vi.advanceTimersByTimeAsync(60_000);
      expect(sessionStore.get("far")?.load?.phase).toBe("loading");
      void sessionStore.ensureLoaded("far", "pane");
      const since = sessionStore.get("far")?.load?.since;
      expect(since).toBe(Date.now());
      await vi.advanceTimersByTimeAsync(8_000);
      expect(sessionStore.get("far")?.load?.phase).toBe("slow");
      expect(sessionStore.isProvisional("far")).toBe(true);
      box.connected = true;
      box.archivedMetas = [wireMeta({ id: "far", title: "Far", archived: true })];
      box.events.set("far", [row("far", 1, { type: "user-text", text: "go" })]);
      box.reopen();
      await vi.advanceTimersByTimeAsync(50);
      expect(sessionStore.get("far")?.load?.phase).toBe("loaded");
      expect(sessionStore.get("far")?.blocks.map((b) => b.text)).toEqual(["go"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a provisional entry fills on the meta and reads gone when nobody knows it", async () => {
    sessionStore.attach(link);
    await sessionStore.ready();
    const here = { cwd: "/where/i/am", projectId: "p-here", workspaceId: null };
    const shown = sessionStore.provisional("late", "local", here);
    expect(shown.load?.phase).toBe("loading");
    expect(shown.cwd).toBe("/where/i/am");
    expect(sessionStore.isProvisional("late")).toBe(true);
    // Never a draft to create, and never asked for a transcript it cannot name.
    expect(sessionStore.metaOf("late")).toBeNull();
    // The meta lands: the entry is the thread, whole.
    link.push({ push: "session", session: wireMeta({ id: "late", title: "The real one", cwd: "/repo", projectId: "p1" }) });
    await flush();
    expect(sessionStore.isProvisional("late")).toBe(false);
    const filled = sessionStore.get("late")!;
    expect(filled.title).toBe("The real one");
    expect(filled.cwd).toBe("/repo");
    expect(filled.projectId).toBe("p1");
    expect(filled.load?.phase).toBe("loading");
    expect(sessionStore.metaOf("late")?.id).toBe("late");
    // Another that no host knows reads gone.
    sessionStore.provisional("ghost", "local");
    sessionStore.markGone("ghost");
    expect(sessionStore.get("ghost")?.load?.phase).toBe("gone");
    // markGone never touches a thread the store knows.
    sessionStore.markGone("late");
    expect(sessionStore.get("late")?.load?.phase).toBe("loading");
  });
});

describe("the mounted set", () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));
  /** `n` settled turns: a prompt and its turn-complete, so the fold leaves the session idle. */
  const rowsFor = (id: string, n: number): EventRow[] =>
    Array.from({ length: n }, (_, i) => [
      row(id, i * 2 + 1, { type: "user-text", text: `q${i}` }),
      row(id, i * 2 + 2, { type: "turn-complete" }),
    ]).flat();

  it("a reconnect replays only the mounted transcripts and unloads the rest", async () => {
    link.metas = [wireMeta({ id: "a" }), wireMeta({ id: "b" }), wireMeta({ id: "kid", parentId: "a" })];
    for (const id of ["a", "b", "kid"]) link.events.set(id, rowsFor(id, 2));
    sessionStore.attach(link);
    await sessionStore.ready();
    await Promise.all(["a", "b", "kid"].map((id) => sessionStore.ensureLoaded(id, "test")));
    expect(sessionStore.loadedCount()).toBe(3);
    sessionStore.setMounted(["a"]);
    link.calls.length = 0;
    link.reopen();
    await tick();
    await tick();
    const replayed = link.calls.filter((c) => c.method === "session.events").map((c) => (c.params as { sessionId: string }).sessionId).sort();
    // a and its child replay; b is dropped
    expect(replayed).toEqual(["a", "kid"]);
    expect(sessionStore.get("b")?.loaded).toBe(false);
    expect(sessionStore.get("b")?.blocks).toEqual([]);
    expect(sessionStore.get("a")?.loaded).toBe(true);
    expect(sessionStore.loadedCount()).toBe(2);
    // and b loads again when asked, from the start
    await sessionStore.ensureLoaded("b", "test");
    expect(sessionStore.get("b")?.blocks).toHaveLength(2);
    expect(link.calls.filter((c) => c.method === "session.events").at(-1)?.params).toMatchObject({ sessionId: "b", afterSeq: 0 });
  });

  it("a master's threads and their subagents are kept whatever order the list gave them in, by two indexes and one pass over the threads", async () => {
    // The grandchild is listed before its parent, and 2,000 threads no pane shows sit around them.
    link.metas = [
      wireMeta({ id: "grandkid", parentId: "kid" }),
      wireMeta({ id: "m", isMaster: true }),
      wireMeta({ id: "child", masterId: "m" }),
      wireMeta({ id: "kid", parentId: "child" }),
      wireMeta({ id: "other" }),
      ...Array.from({ length: 2_000 }, (_, i) => wireMeta({ id: `idle${i}` })),
    ];
    for (const id of ["child", "kid", "grandkid", "other"]) link.events.set(id, rowsFor(id, 2));
    sessionStore.attach(link);
    await sessionStore.ready();
    await Promise.all(["child", "kid", "grandkid", "other"].map((id) => sessionStore.ensureLoaded(id, "test")));
    // Walks of a map as large as the thread list: the unload pass makes one; the closure made two more.
    let walks = 0;
    const values = Map.prototype.values;
    const spy = vi.spyOn(Map.prototype, "values").mockImplementation(function (this: Map<unknown, unknown>) {
      if (this.size > 2_000) walks++;
      return values.call(this);
    });
    vi.useFakeTimers();
    try {
      sessionStore.setMounted(["m"]);
      await vi.advanceTimersByTimeAsync(3100);
    } finally {
      vi.useRealTimers();
      spy.mockRestore();
    }
    expect(walks).toBe(1);
    for (const id of ["child", "kid", "grandkid"]) expect(sessionStore.get(id)?.loaded).toBe(true);
    expect(sessionStore.get("other")?.loaded).toBe(false);
    // A thread that leaves its master's batch is no longer kept with it.
    link.push({ push: "session", session: wireMeta({ id: "child", masterId: undefined }) });
    await sessionStore.ensureLoaded("other", "test");
    vi.useFakeTimers();
    try {
      sessionStore.setMounted(["m", "other"]);
      sessionStore.setMounted(["m"]);
      await vi.advanceTimersByTimeAsync(3100);
    } finally {
      vi.useRealTimers();
    }
    expect(sessionStore.get("child")?.loaded).toBe(false);
  });

  it("the same panes again leave the unload on its way: one timer, and the pass keeps its time", async () => {
    link.metas = [wireMeta({ id: "a" }), wireMeta({ id: "other" })];
    for (const id of ["a", "other"]) link.events.set(id, rowsFor(id, 2));
    sessionStore.attach(link);
    await sessionStore.ready();
    await Promise.all(["a", "other"].map((id) => sessionStore.ensureLoaded(id, "test")));
    vi.useFakeTimers();
    const timers = vi.spyOn(globalThis, "setTimeout");
    try {
      sessionStore.setMounted(["a"]);
      // A tab change that moves no pane, five times inside the grace period.
      for (let i = 0; i < 5; i++) {
        await vi.advanceTimersByTimeAsync(500);
        sessionStore.setMounted(["a"]);
      }
      expect(timers.mock.calls.filter(([, ms]) => ms === 3000)).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(600);
      // 3.1 s after the pane change, not 3 s after the last of the five.
      expect(sessionStore.get("other")?.loaded).toBe(false);
    } finally {
      timers.mockRestore();
      vi.useRealTimers();
    }
  });

  it("a chat shown apart from every pane (a Work dock) is held as a mounted pane's: kept through the sweep, replayed on a reconnect, let go as one that left", async () => {
    link.metas = [wireMeta({ id: "a" }), wireMeta({ id: "docked" }), wireMeta({ id: "other" })];
    for (const id of ["a", "docked", "other"]) link.events.set(id, rowsFor(id, 2));
    sessionStore.attach(link);
    await sessionStore.ready();
    await Promise.all(["a", "docked", "other"].map((id) => sessionStore.ensureLoaded(id, "test")));
    sessionStore.showApart("docked", true);
    expect([...sessionStore.shownApart()]).toEqual(["docked"]);
    vi.useFakeTimers();
    try {
      // A pane change runs the sweep after its grace period; the docked chat is in no pane.
      sessionStore.setMounted(["a"]);
      await vi.advanceTimersByTimeAsync(3100);
    } finally {
      vi.useRealTimers();
    }
    expect(sessionStore.get("docked")?.loaded).toBe(true);
    expect(sessionStore.get("docked")?.blocks).toHaveLength(2);
    expect(sessionStore.get("other")?.loaded).toBe(false);
    // A reconnect replays its gap with the mounted pane's.
    link.calls.length = 0;
    link.reopen();
    await tick();
    await tick();
    const replayed = link.calls.filter((c) => c.method === "session.events").map((c) => (c.params as { sessionId: string }).sessionId);
    expect(replayed.sort()).toEqual(["a", "docked"]);
    // The dock closed: recently shown, as a pane that left, and no longer apart.
    sessionStore.showApart("docked", false);
    expect(sessionStore.shownApart().size).toBe(0);
    vi.useFakeTimers();
    try {
      await vi.advanceTimersByTimeAsync(3100);
    } finally {
      vi.useRealTimers();
    }
    expect(sessionStore.get("docked")?.loaded).toBe(true);
  });

  it("a dock's draft that became a thread stays loaded after its turn while a pane change sweeps (W-51)", async () => {
    sessionStore.attach(link);
    await sessionStore.ready();
    const draft = newSession("local", "claude", "/repo");
    sessionStore.mutate([draft]);
    sessionStore.showApart(draft.id, true);
    sessionStore.appendOptimisticUser(draft.id, "Draft a reply");
    sessionStore.adopt(meta({ id: draft.id, status: "running" }), { created: true });
    link.push({ push: "event", row: row(draft.id, 1, { type: "user-text", text: "Draft a reply" }) });
    link.push({ push: "event", row: row(draft.id, 2, { type: "turn-complete" }) });
    link.push({ push: "session", session: wireMeta({ id: draft.id, status: "idle" }) });
    expect(sessionStore.get(draft.id)?.busy).toBe(false);
    vi.useFakeTimers();
    try {
      sessionStore.setMounted(["elsewhere"]);
      await vi.advanceTimersByTimeAsync(3100);
    } finally {
      vi.useRealTimers();
    }
    expect(sessionStore.get(draft.id)?.blocks.map((b) => b.text)).toEqual(["Draft a reply"]);
    expect(sessionStore.get(draft.id)?.load.phase).toBe("loaded");
    expect(link.method("session.unsubscribe")).toBe(0);
  });

  it("a busy kept transcript past the budget unloads, and comes back whole when shown", async () => {
    const ids = Array.from({ length: KEEP_RECENT + 2 }, (_, i) => `run${i}`);
    link.metas = ids.map((id) => wireMeta({ id, status: "running" }));
    for (const id of ids) link.events.set(id, [row(id, 1, { type: "user-text", text: `go ${id}` }), row(id, 2, { type: "assistant-text", text: `working on ${id}`, msgId: `${id}-m`, blockIndex: 0, delta: false } as never)]);
    sessionStore.attach(link);
    await sessionStore.ready();
    vi.useFakeTimers();
    try {
      for (const id of ids) {
        sessionStore.setMounted([id]);
        await sessionStore.ensureLoaded(id, "test");
      }
      sessionStore.setMounted([]);
      await vi.advanceTimersByTimeAsync(3100);
    } finally {
      vi.useRealTimers();
    }
    for (const id of ids) expect(sessionStore.get(id)?.busy, id).toBe(true);
    // The latest KEEP_RECENT stay; the rest unload, busy as they are.
    expect(sessionStore.loadedCount()).toBe(KEEP_RECENT);
    const first = ids[0]!;
    expect(sessionStore.get(first)?.loaded).toBe(false);
    // The turn moved on while it was unloaded; shown again, it reads every row once.
    link.events.set(first, [...link.events.get(first)!, row(first, 3, { type: "user-text", text: "and then" })]);
    sessionStore.setMounted([first]);
    await sessionStore.ensureLoaded(first, "test");
    expect(sessionStore.get(first)?.loaded).toBe(true);
    expect(sessionStore.get(first)?.blocks.filter((b) => b.role === "user").map((b) => b.text)).toEqual([`go ${first}`, "and then"]);
  });

  it("the recently shown stay loaded and subscribed after their pane leaves, the latest KEEP_RECENT; a switch back fetches nothing", async () => {
    const ids = Array.from({ length: KEEP_RECENT + 2 }, (_, i) => `r${i}`);
    link.metas = [...ids, "never"].map((id) => wireMeta({ id }));
    for (const id of [...ids, "never"]) link.events.set(id, rowsFor(id, 2));
    sessionStore.attach(link);
    await sessionStore.ready();
    await sessionStore.ensureLoaded("never", "test");
    vi.useFakeTimers();
    try {
      // One pane, switched through every thread in turn.
      for (const id of ids) {
        sessionStore.setMounted([id]);
        await sessionStore.ensureLoaded(id, "test");
      }
      await vi.advanceTimersByTimeAsync(3100);
    } finally {
      vi.useRealTimers();
    }
    const shown = ids.at(-1)!;
    const kept = ids.slice(-1 - KEEP_RECENT, -1);
    const dropped = ids.slice(0, ids.length - 1 - KEEP_RECENT);
    expect(sessionStore.get(shown)?.loaded).toBe(true);
    for (const id of kept) expect(sessionStore.get(id)?.loaded).toBe(true);
    for (const id of [...dropped, "never"]) expect(sessionStore.get(id)?.loaded).toBe(false);
    const unsubscribed = link.calls.filter((c) => c.method === "session.unsubscribe").map((c) => (c.params as { sessionId: string }).sessionId);
    expect(unsubscribed.sort()).toEqual([...dropped, "never"].sort());
    // Back to a kept one: loaded already, no request.
    link.calls.length = 0;
    sessionStore.setMounted([kept[0]]);
    await sessionStore.ensureLoaded(kept[0], "test");
    expect(link.calls.filter((c) => c.method === "session.events")).toEqual([]);
    // A row pushed to a kept thread while it was off screen is already folded.
    link.push({ push: "event", row: row(kept[1], 5, { type: "user-text", text: "while away" }) });
    expect(sessionStore.get(kept[1])?.blocks.at(-1)?.text).toBe("while away");
    // A reconnect replays the kept ones' gaps with the mounted one's.
    link.calls.length = 0;
    link.reopen();
    await tick();
    await tick();
    const replayed = link.calls.filter((c) => c.method === "session.events").map((c) => (c.params as { sessionId: string }).sessionId);
    expect(replayed.sort()).toEqual([shown, ...kept].sort());
  });

  it("the recently shown stay under a budget of folded rows: the oldest departed go first", async () => {
    const big = ["a", "b", "c"];
    link.metas = [...big, "d"].map((id) => wireMeta({ id }));
    for (const id of big) {
      const rows: EventRow[] = [];
      for (let i = 0; i < 9000; i++) rows.push(row(id, i + 1, { type: "user-text", text: `q${i}` }));
      // A settled thread: an open one (its last row a prompt) is busy and never unloads.
      rows.push(row(id, 9001, { type: "turn-complete" }));
      link.events.set(id, rows);
    }
    link.events.set("d", rowsFor("d", 2));
    sessionStore.attach(link);
    await sessionStore.ready();
    for (const id of [...big, "d"]) {
      sessionStore.setMounted([id]);
      await sessionStore.ensureLoaded(id, "test");
      await sessionStore.ensureComplete(id);
    }
    expect(sessionStore.get("a")?.blocks.length).toBeGreaterThanOrEqual(9000);
    expect(sessionStore.get("a")?.busy).toBe(false);
    await new Promise((r) => setTimeout(r, 3100));
    // d shows; c and b (18,000 rows between them) fit the budget, a would pass it.
    expect(RECENT_ROW_BUDGET).toBe(20_000);
    expect(sessionStore.get("d")?.loaded).toBe(true);
    expect(sessionStore.get("c")?.loaded).toBe(true);
    expect(sessionStore.get("b")?.loaded).toBe(true);
    expect(sessionStore.get("a")?.loaded).toBe(false);
  }, 20_000);

  it("a burst of loads reports itself once, naming the callers", async () => {
    link.metas = Array.from({ length: 30 }, (_, i) => wireMeta({ id: `s${i}` }));
    sessionStore.attach(link);
    await sessionStore.ready();
    for (let i = 0; i < 25; i++) await sessionStore.ensureLoaded(`s${i}`, i < 20 ? "pane" : "agents");
    const reports = link.calls.filter((c) => c.method === "stall.report").map((c) => (c.params as { line: string }).line);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatch(/^transcript-burst 21 loads in 10s \(pane=20,agents=1\)/);
    for (let i = 25; i < 30; i++) await sessionStore.ensureLoaded(`s${i}`, "agents");
    expect(link.calls.filter((c) => c.method === "stall.report")).toHaveLength(1);
  });

  it("a head page cut short by bytes is followed by the next slice until the tail: a short page is not the end", async () => {
    link.metas = [wireMeta()];
    link.pageCap = 1500;
    const rows: EventRow[] = [];
    for (let i = 0; i < 9000; i++) rows.push(row("s1", i + 1, { type: "user-text", text: `q${i}` }));
    link.events.set("s1", rows);
    sessionStore.attach(link);
    await sessionStore.ready();
    await sessionStore.ensureComplete("s1");
    const head = link.calls.filter((c) => c.method === "session.events").slice(1).map((c) => c.params as Record<string, unknown>);
    expect(head.map((c) => c.afterSeq)).toEqual([0, 1500, 3000, 4500, 6000, 7500]);
    expect(sessionStore.get("s1")?.blocks).toHaveLength(9000);
  });

  it("a resync replays the rows the host shed: a push that lands first waits, nothing folds past the gap", async () => {
    link.metas = [wireMeta({ id: "s1" })];
    const rows: EventRow[] = [];
    for (let i = 1; i <= 5; i++) rows.push(row("s1", i, { type: "user-text", text: `q${i}` }));
    link.events.set("s1", rows);
    sessionStore.attach(link);
    await sessionStore.ready();
    sessionStore.setMounted(["s1"]);
    await sessionStore.ensureLoaded("s1", "test");
    expect(sessionStore.get("s1")?.blocks.map((b) => b.text)).toEqual(["q1", "q2", "q3", "q4", "q5"]);
    // The host dropped row 6 for this unfocused thread, drained, and asked for a resync; row 7 arrives before the replay runs.
    link.events.set("s1", [...rows, row("s1", 6, { type: "user-text", text: "q6" }), row("s1", 7, { type: "user-text", text: "q7" })]);
    link.push({ push: "resync" });
    link.push({ push: "event", row: row("s1", 7, { type: "user-text", text: "q7" }) });
    expect(sessionStore.get("s1")?.blocks).toHaveLength(5);
    for (let i = 0; i < 6; i++) await tick();
    expect(sessionStore.get("s1")?.blocks.map((b) => b.text)).toEqual(["q1", "q2", "q3", "q4", "q5", "q6", "q7"]);
    const replay = link.calls.filter((c) => c.method === "session.events").at(-1)?.params as { afterSeq?: number };
    expect(replay.afterSeq).toBe(5);
    // A push after the replay folds at once again.
    link.push({ push: "event", row: row("s1", 8, { type: "user-text", text: "q8" }) });
    expect(sessionStore.get("s1")?.blocks.at(-1)?.text).toBe("q8");
  });

  it("a busy transcript outside the kept set is dropped on a resync, not replayed: nothing folds past the shed rows, and the next open is whole", async () => {
    link.metas = [wireMeta({ id: "s1" }), wireMeta({ id: "s2" })];
    const rows: EventRow[] = [];
    for (let i = 1; i <= 5; i++) rows.push(row("s1", i, { type: "user-text", text: `q${i}` }));
    link.events.set("s1", rows);
    link.events.set("s2", rowsFor("s2", 2));
    sessionStore.attach(link);
    await sessionStore.ready();
    sessionStore.setMounted(["s2"]);
    await sessionStore.ensureLoaded("s2", "test");
    await sessionStore.ensureLoaded("s1", "test");
    // s1 is open (its last row a prompt): busy, loaded, and not on screen.
    expect(sessionStore.get("s1")?.busy).toBe(true);
    link.events.set("s1", [...rows, row("s1", 6, { type: "user-text", text: "q6" }), row("s1", 7, { type: "user-text", text: "q7" })]);
    link.push({ push: "resync" });
    link.push({ push: "event", row: row("s1", 7, { type: "user-text", text: "q7" }) });
    for (let i = 0; i < 6; i++) await tick();
    // Its rows were stale from the cut: it holds none, so q7 alone cannot fold past the shed q6.
    expect(sessionStore.get("s1")?.loaded).toBe(false);
    expect(sessionStore.get("s1")?.blocks.map((b) => b.text) ?? []).toEqual([]);
    await sessionStore.ensureLoaded("s1", "test");
    expect(sessionStore.get("s1")?.blocks.map((b) => b.text)).toEqual(["q1", "q2", "q3", "q4", "q5", "q6", "q7"]);
  });

  it("a transcript outside the kept set with a send pending replays its gap on a resync: the unload that keeps its rows never releases past the shed ones", async () => {
    link.metas = [wireMeta({ id: "s1" }), wireMeta({ id: "s2" })];
    const rows: EventRow[] = [];
    for (let i = 1; i <= 5; i++) rows.push(row("s1", i, { type: "user-text", text: `q${i}` }));
    link.events.set("s1", rows);
    link.events.set("s2", rowsFor("s2", 2));
    sessionStore.attach(link);
    await sessionStore.ready();
    sessionStore.setMounted(["s2"]);
    await sessionStore.ensureLoaded("s2", "test");
    await sessionStore.ensureLoaded("s1", "test");
    // s1 is open (its last row a prompt): busy, loaded, and not on screen; a send of his is still on its way.
    expect(sessionStore.get("s1")?.busy).toBe(true);
    sessionStore.appendOptimisticUser("s1", "q6");
    link.events.set("s1", [...rows, row("s1", 6, { type: "user-text", text: "q6" }), row("s1", 7, { type: "user-text", text: "q7" })]);
    link.push({ push: "resync" });
    link.push({ push: "event", row: row("s1", 7, { type: "user-text", text: "q7" }) });
    for (let i = 0; i < 6; i++) await tick();
    // Every row once and in order: the pending send meets its echo, q6.
    expect(sessionStore.get("s1")?.blocks.map((b) => b.text)).toEqual(["q1", "q2", "q3", "q4", "q5", "q6", "q7"]);
    expect(sessionStore.get("s1")?.loaded).toBe(true);
  });

  it("a batch of 1,000 metas builds one snapshot and notifies once per frame", async () => {
    link.metas = [wireMeta({ id: "s1" })];
    sessionStore.attach(link);
    await sessionStore.ready();
    await tick();
    const builds = vi.spyOn(sessionStore as unknown as { buildSnapshot: () => unknown }, "buildSnapshot");
    const listener = vi.fn();
    const off = sessionStore.subscribe(listener);
    link.push({ push: "sessions", sessions: Array.from({ length: 1000 }, (_, i) => wireMeta({ id: `b${i}` })) });
    sessionStore.getSnapshot();
    sessionStore.getSnapshot();
    expect(builds).toHaveBeenCalledTimes(1);
    await tick();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(sessionStore.metas()).toHaveLength(1001);
    off();
    builds.mockRestore();
  });

  it("an unchanged meta pushes no new metas array to the meta listeners and keeps the view", async () => {
    const same = wireMeta({ id: "s1", title: "one" });
    link.metas = [same];
    sessionStore.attach(link);
    await sessionStore.ready();
    await tick();
    const metas = sessionStore.metas();
    const view = sessionStore.get("s1");
    link.push({ push: "session", session: { ...same } });
    await tick();
    expect(sessionStore.metas()).toBe(metas);
    expect(sessionStore.get("s1")).toBe(view);
    link.push({ push: "session", session: { ...same, title: "two" } });
    await tick();
    expect(sessionStore.metas()).not.toBe(metas);
    expect(sessionStore.metas().find((m) => m.id === "s1")?.title).toBe("two");
    expect(metaEqual({ a: [1, { b: null }] }, { a: [1, { b: null }] })).toBe(true);
    expect(metaEqual({ a: [1, { b: null }] }, { a: [1, { b: 0 }] })).toBe(false);
    expect(metaEqual({ a: 1 }, { a: 1, b: undefined })).toBe(true);
  });
});

describe("the load phase", () => {
  afterEach(() => vi.useRealTimers());

  const phase = (id = "s1") => sessionStore.get(id)?.load?.phase;

  it("a first load reads loading, slow once 8 s pass, and loaded on the answer", async () => {
    vi.useFakeTimers();
    link.metas = [wireMeta()];
    link.events.set("s1", [row("s1", 1, { type: "user-text", text: "hi" })]);
    sessionStore.attach(link);
    await sessionStore.ready();
    expect(phase()).toBe("loading");
    let release!: () => void;
    link.holdEvents = new Promise<void>((r) => (release = r));
    const since = Date.now();
    const loaded = sessionStore.ensureLoaded("s1");
    expect(sessionStore.get("s1")?.load).toEqual({ phase: "loading", since, attempt: 0 });
    await vi.advanceTimersByTimeAsync(7_999);
    expect(phase()).toBe("loading");
    await vi.advanceTimersByTimeAsync(1);
    expect(sessionStore.get("s1")?.load).toEqual({ phase: "slow", since, attempt: 0 });
    expect(sessionStore.get("s1")?.blocks).toEqual([]);
    release();
    await loaded;
    expect(phase()).toBe("loaded");
    expect(sessionStore.get("s1")?.loaded).toBe(true);
    expect(sessionStore.get("s1")?.blocks.map((b) => b.text)).toEqual(["hi"]);
    // Nothing flips it back once the answer is in.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(phase()).toBe("loaded");
  });

  it("the host's unknown session refusal reads gone: the meta leaves the lists, the entry stays, nothing retries", async () => {
    vi.useFakeTimers();
    link.metas = [wireMeta({ id: "s1", title: "Left over" })];
    sessionStore.attach(link);
    await sessionStore.ready();
    link.eventErrors = [new Error("unknown session: s1")];
    await sessionStore.ensureLoaded("s1").catch(() => undefined);
    expect(sessionStore.get("s1")?.load?.phase).toBe("gone");
    expect(sessionStore.get("s1")?.title).toBe("Left over");
    expect(sessionStore.metaOf("s1")).toBeNull();
    expect(sessionStore.metas().map((m) => m.id)).not.toContain("s1");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(link.method("session.events")).toBe(1);
    // A meta that comes back (the thread moved home again) fills it.
    link.push({ push: "session", session: wireMeta({ id: "s1", title: "Back" }) });
    expect(sessionStore.metaOf("s1")?.title).toBe("Back");
    expect(sessionStore.get("s1")?.load?.phase).toBe("loading");
  });

  it("a failed first load says why and retries by itself after 1, 2, 4 s, on the same socket", async () => {
    vi.useFakeTimers();
    link.metas = [wireMeta()];
    link.events.set("s1", [row("s1", 1, { type: "user-text", text: "hi" })]);
    sessionStore.attach(link);
    await sessionStore.ready();
    link.eventErrors = [
      new ConnectionLostError("connection closed"),
      new TimeoutError("session.events", 30_000),
      new ConnectionLostError("connection closed"),
    ];
    const first = await sessionStore.ensureLoaded("s1").catch((e: unknown) => e);
    expect((first as Error).message).toBe("connection closed");
    const since = sessionStore.get("s1")!.load!.since;
    expect(sessionStore.get("s1")?.load).toEqual({ phase: "failed", since, attempt: 1, error: "connection closed", retryAt: Date.now() + 1_000 });
    expect(link.method("session.events")).toBe(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(link.method("session.events")).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(link.method("session.events")).toBe(2);
    expect(sessionStore.get("s1")?.load).toMatchObject({ phase: "failed", attempt: 2, error: "timed out", retryAt: Date.now() + 2_000 });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(sessionStore.get("s1")?.load).toMatchObject({ phase: "failed", attempt: 3, retryAt: Date.now() + 4_000 });
    await vi.advanceTimersByTimeAsync(4_000);
    expect(link.method("session.events")).toBe(4);
    expect(sessionStore.get("s1")?.load).toEqual({ phase: "loaded", since, attempt: 0, empty: false });
    expect(sessionStore.get("s1")?.blocks.map((b) => b.text)).toEqual(["hi"]);
    // No reconnect was needed: the list ran once.
    expect(link.method("session.list")).toBe(1);
  });

  it("Retry now tries a failed load at once; a load nobody shows stops retrying", async () => {
    vi.useFakeTimers();
    link.metas = [wireMeta(), wireMeta({ id: "s2" })];
    sessionStore.attach(link);
    await sessionStore.ready();
    link.eventErrors = [new ConnectionLostError("connection closed")];
    await sessionStore.ensureLoaded("s1").catch(() => undefined);
    expect(phase("s1")).toBe("failed");
    sessionStore.retryLoad("s1");
    await vi.advanceTimersByTimeAsync(0);
    expect(phase("s1")).toBe("loaded");
    expect(link.method("session.events")).toBe(2);
    // s2 keeps failing, then leaves the mounted set: after the grace period
    // it reads as not started and no longer retries.
    link.eventErrors = Array.from({ length: 20 }, () => new ConnectionLostError("connection closed"));
    await sessionStore.ensureLoaded("s2").catch(() => undefined);
    sessionStore.setMounted(["s1"]);
    await vi.advanceTimersByTimeAsync(3_000);
    // Its next try finds it outside the mounted set and stops there.
    expect(link.method("session.events")).toBe(3);
    expect(phase("s2")).toBe("loading");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(link.method("session.events")).toBe(3);
  });

  it("a host's own refusal fails without retrying until Retry now", async () => {
    vi.useFakeTimers();
    link.metas = [wireMeta()];
    sessionStore.attach(link);
    await sessionStore.ready();
    link.eventErrors = [new Error("forbidden: read only")];
    await sessionStore.ensureLoaded("s1").catch(() => undefined);
    expect(sessionStore.get("s1")?.load).toMatchObject({ phase: "failed", attempt: 1, error: "forbidden: read only" });
    expect(sessionStore.get("s1")?.load?.retryAt).toBeUndefined();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(link.method("session.events")).toBe(1);
    sessionStore.retryLoad("s1");
    await vi.advanceTimersByTimeAsync(0);
    expect(phase()).toBe("loaded");
  });

  it("a first load that fails after pushes landed starts over from the tail, unsubscribed meanwhile", async () => {
    vi.useFakeTimers();
    link.metas = [wireMeta()];
    link.events.set("s1", [row("s1", 1, { type: "user-text", text: "first" }), row("s1", 2, { type: "user-text", text: "second" })]);
    sessionStore.attach(link);
    await sessionStore.ready();
    let release!: () => void;
    link.holdEvents = new Promise<void>((r) => (release = r));
    link.eventErrors = [new TimeoutError("session.events", 30_000)];
    const failed = sessionStore.ensureLoaded("s1").catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(0);
    // A live row arrives while the first fetch waits, then the fetch times out.
    link.push({ push: "event", row: row("s1", 3, { type: "user-text", text: "live" }) });
    release();
    expect(await failed).toBeInstanceOf(TimeoutError);
    expect(sessionStore.get("s1")?.blocks).toEqual([]);
    expect(link.method("session.unsubscribe")).toBe(1);
    link.holdEvents = null;
    link.events.get("s1")!.push(row("s1", 3, { type: "user-text", text: "live" }));
    await vi.advanceTimersByTimeAsync(1_000);
    const retry = link.calls.filter((c) => c.method === "session.events").at(-1)?.params as { afterSeq?: number; tail?: number };
    expect(retry).toMatchObject({ afterSeq: 0, tail: COLD_OPEN_TAIL_ROWS });
    expect(sessionStore.get("s1")?.blocks.map((b) => b.text)).toEqual(["first", "second", "live"]);
  });

  it("a failed load whose pane closed while it was in flight stops at its next try", async () => {
    vi.useFakeTimers();
    link.metas = [wireMeta()];
    sessionStore.attach(link);
    await sessionStore.ready();
    sessionStore.setMounted(["s1"]);
    let release!: () => void;
    link.holdEvents = new Promise<void>((r) => (release = r));
    link.eventErrors = [new TimeoutError("session.events", 30_000)];
    const failed = sessionStore.ensureLoaded("s1").catch(() => undefined);
    sessionStore.setMounted([]);
    await vi.advanceTimersByTimeAsync(3_000);
    release();
    await failed;
    expect(phase()).toBe("failed");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(link.method("session.events")).toBe(1);
    expect(phase()).toBe("loading");
  });

  it("a draft whose host has not listed reads slow after 8 s", async () => {
    vi.useFakeTimers();
    sessionStore.mutate([{ ...newSession("local", "claude", "/repo"), id: "stub" }]);
    expect(phase("stub")).toBe("loading");
    await vi.advanceTimersByTimeAsync(8_000);
    expect(phase("stub")).toBe("slow");
  });

  it("a draft reads loading until its host has listed, and a new one after that is loaded", async () => {
    const early = { ...newSession("local", "claude", "/repo"), id: "early" };
    sessionStore.mutate([early]);
    expect(phase("early")).toBe("loading");
    sessionStore.attach(link);
    await sessionStore.ready();
    await vi.waitFor(() => expect(phase("early")).toBe("loaded"));
    const late = { ...newSession("local", "claude", "/repo"), id: "late" };
    sessionStore.mutate((prev) => [...prev, late]);
    expect(phase("late")).toBe("loaded");
    // An updater never sets the phase: the store keeps its own.
    sessionStore.mutate((prev) => prev.map((s) => ({ ...s, load: undefined })));
    expect(phase("late")).toBe("loaded");
  });

  it("a layout stub the host claims stays loading until its rows are in, never loaded-empty", async () => {
    link.metas = [wireMeta()];
    link.events.set("s1", [row("s1", 1, { type: "user-text", text: "hi" })]);
    let release!: () => void;
    link.holdEvents = new Promise<void>((r) => (release = r));
    sessionStore.mutate([{ ...newSession("local", "claude", "/repo"), id: "s1" }]);
    expect(phase()).toBe("loading");
    sessionStore.attach(link);
    await vi.waitFor(() => expect(link.method("session.events")).toBe(1));
    expect(sessionStore.isDraft("s1")).toBe(false);
    expect(phase()).toBe("loading");
    expect(sessionStore.get("s1")?.blocks).toEqual([]);
    release();
    await vi.waitFor(() => expect(phase()).toBe("loaded"));
    expect(sessionStore.get("s1")?.blocks.map((b) => b.text)).toEqual(["hi"]);
  });
});

describe("pending approval index", () => {
  it("keeps its snapshot across unrelated folds and changes only approval facts", async () => {
    sessionStore.attach(link);
    await sessionStore.ready();
    sessionStore.mutate([{ ...newSession("local"), id: "approval" }, { ...newSession("local"), id: "stream" }]);
    const changed = vi.fn();
    const off = sessionStore.subscribePendingApprovals(changed);
    const flush = () => sessionStore.mutate((sessions) => [...sessions]);
    const empty = sessionStore.getPendingApprovals();
    link.push({ push: "event", row: row("stream", 1, { type: "assistant-text", text: "a", delta: true }) });
    flush();
    expect(sessionStore.getPendingApprovals()).toBe(empty);
    expect(changed).not.toHaveBeenCalled();
    link.push({ push: "event", row: row("approval", 1, { type: "approval-request", requestId: 7, toolName: "Bash", input: { command: "pwd" } }) });
    flush();
    const pending = sessionStore.getPendingApprovals();
    expect(pending).not.toBe(empty);
    expect(pending.get("approval")).toMatchObject({ sessionId: "approval", requestId: 7, tool: "Bash" });
    expect(Object.keys(pending.get("approval")!).sort()).toEqual(["label", "requestId", "sessionId", "title", "tool"]);
    for (let i = 2; i <= 101; i++) {
      link.push({ push: "event", row: row("stream", i, { type: "assistant-text", text: "a", delta: true }) });
      flush();
      expect(sessionStore.getPendingApprovals()).toBe(pending);
    }
    // Streaming in the approval's own thread leaves its toast facts alone too.
    link.push({ push: "event", row: row("approval", 2, { type: "assistant-text", text: "a", delta: true }) });
    flush();
    expect(sessionStore.getPendingApprovals()).toBe(pending);
    expect(changed).toHaveBeenCalledTimes(1);
    link.push({ push: "event", row: row("approval", 3, { type: "approval-resolved", requestId: 7, allow: true }) });
    flush();
    expect(sessionStore.getPendingApprovals()).not.toBe(pending);
    expect(sessionStore.getPendingApprovals().size).toBe(0);
    expect(changed).toHaveBeenCalledTimes(2);
    off();
  });

  it("falls back to an earlier pending approval, updates titles, and removes closed sessions", () => {
    const session = { ...newSession("local"), id: "s", title: "First", blocks: [
      { id: "a", role: "tool" as const, text: "First", approval: { requestId: 1 } },
      { id: "b", role: "tool" as const, text: "Second", approval: { requestId: 2 } },
    ] };
    sessionStore.mutate([session]);
    expect(sessionStore.getPendingApprovals().get("s")?.requestId).toBe(2);
    const snapshot = sessionStore.getPendingApprovals();
    sessionStore.mutate([{ ...session, title: "Renamed" }]);
    expect(sessionStore.getPendingApprovals()).not.toBe(snapshot);
    expect(sessionStore.getPendingApprovals().get("s")?.title).toBe("Renamed");
    sessionStore.mutate([{ ...session, blocks: [session.blocks[0]] }]);
    expect(sessionStore.getPendingApprovals().get("s")?.requestId).toBe(1);
    sessionStore.mutate([]);
    expect(sessionStore.getPendingApprovals().size).toBe(0);
  });

  it("drops approvals when an idle transcript unloads or the server removes it", async () => {
    link.metas = [wireMeta()];
    link.events.set("s1", [row("s1", 1, { type: "approval-request", requestId: 7, toolName: "Bash", input: {} }), row("s1", 2, { type: "turn-complete" })]);
    sessionStore.attach(link);
    await sessionStore.ready();
    await sessionStore.ensureLoaded("s1");
    sessionStore.mutate([sessionStore.get("s1")!]);
    expect(sessionStore.getPendingApprovals().size).toBe(1);
    sessionStore.setMounted([]);
    await vi.waitFor(() => expect(sessionStore.getPendingApprovals().size).toBe(0), { timeout: 4000 });
    await sessionStore.ensureLoaded("s1");
    expect(sessionStore.getPendingApprovals().size).toBe(1);
    link.push({ push: "session-removed", sessionIds: ["s1"] });
    sessionStore.mutate((sessions) => [...sessions]);
    expect(sessionStore.getPendingApprovals().size).toBe(0);
  });
});
