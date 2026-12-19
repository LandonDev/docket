import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as confirms from "../../chrome/confirmQueue";
import { registry } from "../connection";
import { newSession } from "../session";
import {
  archive,
  clearGoal,
  context,
  continueAllErrors,
  continueSession,
  FocusSignal,
  pauseAllRunning,
  pauseAllWhereMay,
  sessionBatch,
  runSettingsFor,
  setGoal,
  setThreadRules,
  queueAdd,
  queueList,
  queueRemove,
  queueCompactNext, queueReorder,
  queueSteer,
  queueUpdate,
  readFile,
  reasoningOf,
  remove,
  resumeAllPaused,
  retype,
  afterCreate,
  send,
  SUCCESSOR_MOVED,
  startThread,
  steer,
  taskLog,
  toServerAttachments,
} from "./commands";
import { sessionStore, type Link } from "./store";
import { workspaceStore } from "./workspaces";
import { registerWorkspacePolicy } from "../workspacePolicy";

/** Whether this Mac bridges threads made on the host (lib/macBridge.ts). */
const bridge = vi.hoisted(() => ({ on: false, set: [] as string[], noPeer: false }));
vi.mock("../macBridge", async (original) => ({
  ...(await original<typeof import("../macBridge")>()),
  bridgesNewThreads: async () => bridge.on,
  bridgeNewThread: async (_environmentId: string, sessionId: string) => {
    if (bridge.on) bridge.set.push(sessionId);
  },
  bridgeFor: async () => (bridge.on && !bridge.noPeer ? { macPeer: "mac-1" } : null),
}));
import type { EventRow, ServerPush, SessionMeta } from "./types";

function meta(over: Partial<SessionMeta>): SessionMeta {
  return {
    environmentId: "local",
    id: "x", parentId: null, projectId: null, workspaceId: null, threadType: null, planPath: null,
    provider: "claude", model: "claude-sonnet-5-5", reasoning: "medium", agentType: "implementer",
    title: "t", cwd: "/repo", status: "idle", archived: false, pinned: false, permission: "edits",
    fast: false, ultrafast: false, context1m: false, busySince: null, pausedAt: null, frozenActiveElapsed: null,
    nativeId: null, createdAt: 1, updatedAt: 1, ...over,
  };
}

function wireMeta(over: Partial<SessionMeta> = {}): Omit<SessionMeta, "environmentId"> {
  const { environmentId: _environmentId, ...wire } = meta(over);
  return wire;
}

class FakeLink implements Link {
  environmentId = "local";
  profile: "local" | "remote" = "local";
  connected = true;
  /** How queue.add answers: an older host's bare item, the typed queued answer, or a steer. */
  queueAnswer: "item" | "queued" | "steered" = "item";
  calls: { method: string; params: any }[] = [];
  /** What each create answered, which its later pushes repeat. */
  created = new Map<string, Omit<SessionMeta, "environmentId">>();
  private made(wire: Omit<SessionMeta, "environmentId">): Omit<SessionMeta, "environmentId"> {
    this.created.set(wire.id, wire);
    return wire;
  }
  private pushListeners = new Set<(push: ServerPush) => void>();
  /** Rows the host stored per thread, and the threads this socket follows: a host pushes rows to followers alone. */
  rows = new Map<string, EventRow[]>();
  followed = new Set<string>();
  /** A folded create whose host tells every window of the new thread before it answers (a mail chat's adopt step). */
  pushBeforeReply = false;
  /** A folded `send` the host refuses (createSteps.ts `sendError`): the thread stays, no row stored. */
  sendFails: string | null = null;
  sendFailsStored = false;
  request<T>(method: string, params?: unknown): Promise<T> {
    this.calls.push({ method, params });
    if (method === "session.list") return Promise.resolve([] as T);
    if (method === "session.subscribe") {
      this.followed.add((params as any).sessionId);
      return Promise.resolve(null as T);
    }
    if (method === "session.events") {
      const p = params as any;
      const rows = (this.rows.get(p.sessionId) ?? []).filter((r) => r.seq > p.afterSeq);
      // A remote window's subscription rides its history request.
      if (!p.subscribe) return Promise.resolve(rows as T);
      this.followed.add(p.sessionId);
      return Promise.resolve({ rows, moreBefore: false, moreAfter: false, reset: false, subscribed: true } as T);
    }
    if (method === "session.create" && (params as any).send) {
      // A whole first send (`create.draft`): the host ran the steps, then the message as its own send, then answered.
      const p = params as any;
      if (this.sendFails) {
        // A send that stored his row and an error row before it failed.
        if (this.sendFailsStored) this.rows.set(p.id, [
          { sessionId: p.id, seq: 1, ts: 1, event: { type: "user-text", text: p.send.text } },
          { sessionId: p.id, seq: 2, ts: 2, event: { type: "error", message: "the harness did not start" } },
        ]);
        return Promise.resolve({ ...this.made(wireMeta({ id: p.id, status: "idle" })), sendError: this.sendFails } as T);
      }
      const wire = this.made(wireMeta({ id: p.id, status: "running", fast: !!p.tune?.fast, ultrafast: !!p.tune?.ultrafast }));
      this.rows.set(p.id, [{ sessionId: p.id, seq: 1, ts: 1, event: { type: "user-text", text: p.send.text } }]);
      setTimeout(() => {
        this.stream({ sessionId: p.id, seq: 2, ts: 2, event: { type: "assistant-text", text: "On it.", delta: false } });
        this.push({ push: "session", session: { ...wire, status: "idle" } });
      }, 0);
      return Promise.resolve(wire as T);
    }
    if (method === "session.create" && (params as any).firstMessage) {
      // A folded create: the host stores the message before it answers, then streams the turn to followers.
      const p = params as any;
      const wire = this.made(wireMeta({ id: p.id, status: "running" }));
      this.rows.set(p.id, [{ sessionId: p.id, seq: 1, ts: 1, event: { type: "user-text", text: p.firstMessage } }]);
      if (this.pushBeforeReply) this.push({ push: "session", session: wire });
      setTimeout(() => {
        this.stream({ sessionId: p.id, seq: 2, ts: 2, event: { type: "assistant-text", text: "March rose 4%.", delta: false } });
        this.push({ push: "session", session: { ...wire, status: "idle" } });
      }, 0);
      return Promise.resolve(wire as T);
    }
    if (method === "session.create") {
      const p = params as any;
      // Fields a create leaves out are the host's defaults: here his Codex default.
      return Promise.resolve(this.made(wireMeta({ id: p.id ?? "minted", provider: p.provider ?? "codex", model: p.model ?? "gpt-5.5", reasoning: p.reasoning ?? "medium", context1m: p.context1m ?? false, permission: p.permission ?? "auto", cwd: p.cwd ?? "/repo", status: "running", threadType: p.threadType ?? null, planPath: p.planPath ?? null, agentType: p.agentType ?? "implementer" })) as T);
    }
    if (method === "session.send") {
      const p = params as any;
      // The server echoes the message, works, and settles a tick later.
      setTimeout(() => {
        this.push({ push: "event", row: { sessionId: p.sessionId, seq: 1, ts: 1, event: { type: "user-text", text: p.text } } });
        this.push({ push: "session", session: { ...(this.created.get(p.sessionId) ?? wireMeta({ id: p.sessionId })), status: "running" } });
        this.push({ push: "session", session: { ...(this.created.get(p.sessionId) ?? wireMeta({ id: p.sessionId })), status: "idle" } });
      }, 0);
      return Promise.resolve(null as T);
    }
    if (method === "file.read") return (params as any).path === "/repo/.temp-code/plan.md" ? Promise.resolve("# Plan" as T) : Promise.reject(new Error("outside"));
    if (method === "queue.add") {
      const item = { id: "m1", text: (params as any).text, ts: 1 };
      if (this.queueAnswer === "item") return Promise.resolve(item as T);
      return Promise.resolve((this.queueAnswer === "steered" ? { kind: "steered", id: "m1" } : { kind: "queued", item }) as T);
    }
    if (method === "queue.list") return Promise.resolve([{ id: "q1", text: "one", ts: 1 }, { id: "q2", text: "two", ts: 2 }] as T);
    if (method === "session.batch") {
      const p = params as any;
      return Promise.resolve({ attempted: p.ids, succeeded: p.ids.slice(1), failed: p.ids.slice(0, 1).map((sessionId: string) => ({ sessionId, error: "harness not responding" })) } as T);
    }
    if (method === "session.resumeAllPaused" || method === "session.continueAllErrors") {
      return Promise.resolve({ attempted: ["s1"], succeeded: ["s1"], failed: [] } as T);
    }
    if (method === "attachment.save") return Promise.resolve({ path: "/saved/" + (params as any).name, name: (params as any).name, kind: "image" } as T);
    return Promise.resolve(null as T);
  }
  onPush(l: (push: ServerPush) => void) { this.pushListeners.add(l); return () => this.pushListeners.delete(l); }
  onOpen() { return () => {}; }
  onClose() { return () => {}; }
  push(p: ServerPush) { for (const l of this.pushListeners) l(p); }
  stream(row: EventRow) {
    this.rows.set(row.sessionId, [...(this.rows.get(row.sessionId) ?? []), row]);
    if (this.followed.has(row.sessionId)) this.push({ push: "event", row });
  }
  of(method: string) { return this.calls.filter((c) => c.method === method).map((c) => c.params); }
}

let link: FakeLink;
beforeEach(async () => {
  bridge.on = false;
  bridge.set = [];
  bridge.noPeer = false;
  link = new FakeLink();
  vi.spyOn(registry, "linkOf").mockImplementation((environmentId) => {
    expect(environmentId).toBe("local");
    return link as unknown as ReturnType<typeof registry.linkOf>;
  });
  sessionStore.reset();
  sessionStore.attach(link);
  await sessionStore.ready();
});
afterEach(() => {
  sessionStore.reset();
  vi.restoreAllMocks();
});

describe("send", () => {
  it("creates a draft with its own id, then sends, then waits for idle", async () => {
    // He picked Supervised, the model and the effort on the draft: the create carries his picks.
    const draft = { ...newSession("local", "claude", "/repo", "claude:sonnet-5.5"), runtimeMode: "supervised" as const, accessPicked: true as const, modelPicked: true as const, modelSettings: { effort: "high" } };
    sessionStore.mutate([draft]);
    await send(draft, "hello", [], undefined, undefined);
    expect(link.of("session.create")[0]).toMatchObject({ id: draft.id, provider: "claude", model: "claude-sonnet-5-5", reasoning: "high", cwd: "/repo", permission: "safe", context1m: false });
    expect(link.of("session.send")[0]).toEqual({ sessionId: draft.id, text: "hello" });
    expect(sessionStore.isDraft(draft.id)).toBe(false);
    expect(sessionStore.get(draft.id)!.busy).toBe(false);
    expect(sessionStore.get(draft.id)!.blocks[0]).toMatchObject({ role: "user", text: "hello" });
  });

  it("a draft whose access he never picked asks for none: the host's defaults decide", async () => {
    const draft = { ...newSession("local", "claude", "/repo"), runtimeMode: "supervised" as const };
    sessionStore.mutate([draft]);
    await send(draft, "hello", [], undefined, undefined);
    expect(link.of("session.create")[0]).not.toHaveProperty("permission");
  });

  it("a draft whose model he never picked asks for none, only the window it shows: the host's defaults decide, and its first send switches nothing", async () => {
    // Seeded with the built-in before his Codex default loaded, and his habitual 1M window.
    const draft = { ...newSession("local", "claude", "/repo", "claude:sonnet-5.5"), modelSettings: { effort: "high", context: "1m" } };
    sessionStore.mutate([draft]);
    await send(draft, "hello", [], undefined, undefined);
    const create = link.of("session.create")[0];
    for (const field of ["provider", "model", "reasoning"]) expect(create).not.toHaveProperty(field);
    expect(create.context1m).toBe(true);
    expect(link.of("session.send")[0]).toEqual({ sessionId: draft.id, text: "hello" });
    // The thread is the host's answer: the composer shows what runs.
    expect(sessionStore.get(draft.id)).toMatchObject({ harness: "codex", modelSettings: { effort: "medium", context: "1m" } });
    expect(sessionStore.metaOf(draft.id)).toMatchObject({ provider: "codex", model: "gpt-5.5" });
  });

  it("after the create the host's answer stays through the writes onSubmit makes: no stale copy of the draft comes back", async () => {
    // Built while the window held the built-in: Claude at medium, Auto-accept edits. The host's defaults are Codex, full access.
    const draft = { ...newSession("local", "claude", "/repo", "claude:sonnet-5.5"), runtimeMode: "auto-accept-edits" as const, modelSettings: { effort: "medium" } };
    sessionStore.mutate([draft]);
    // As App.tsx onSubmit: open it, clear its cards and seed its title, send the store's copy, then stop streaming.
    const current = sessionStore.openForSend(draft.id)!;
    sessionStore.mutate((prev) => prev.map((s) => (s.id === draft.id ? { ...s, inboxCard: undefined, noteCard: undefined, title: "hello" } : s)));
    await send(sessionStore.get(draft.id) ?? current, "hello", [], undefined, undefined);
    sessionStore.mutate((prev) => prev.map((s) => (s.id === draft.id ? { ...s, busy: false } : s)));
    // A later push of the same meta changes nothing back.
    link.push({ push: "session", session: { ...link.created.get(draft.id)!, status: "idle" } });
    expect(link.of("session.create")[0]).not.toHaveProperty("permission");
    expect(sessionStore.get(draft.id)).toMatchObject({ harness: "codex", runtimeMode: "full-access", modelSettings: { effort: "medium" } });
    expect(sessionStore.get(draft.id)!.model).toMatch(/gpt-5\.5$/);
  });

  it.each(["local", "remote"] as const)("a draft's first send folded into its create follows the thread on a %s link: his message, the streamed reply and the end all show", async (profile) => {
    link.profile = profile;
    vi.spyOn(registry, "statusOf").mockReturnValue({ transport: "open", lastHello: { features: ["create.steps"] } } as never);
    const draft = newSession("local", "claude", "/repo");
    sessionStore.mutate([draft]);
    // A dock's step as data (work/dock/dockThread.ts): the create carries it with the message.
    afterCreate.set(draft.id, async () => undefined, { fold: () => ({ items: [{ kind: "sheet", source: { at: "file", host: "local", path: "/repo/Budget.xlsx" }, title: "Budget" }] as never }) });
    await send(draft, "What changed in March?", [], undefined, undefined);
    expect(link.of("session.create")[0]).toMatchObject({ firstMessage: "What changed in March?" });
    expect(link.of("session.send")).toHaveLength(0);
    const blocks = sessionStore.get(draft.id)!.blocks;
    expect(blocks.map((b) => [b.role, b.text, !!b.pending])).toEqual([
      ["user", "What changed in March?", false],
      ["assistant", "March rose 4%.", false],
    ]);
    expect(sessionStore.get(draft.id)!.busy).toBe(false);
  });

  it("a folded first send whose thread the host pushed before its reply still follows the thread (J36, the mail dock)", async () => {
    link.pushBeforeReply = true;
    vi.spyOn(registry, "statusOf").mockReturnValue({ transport: "open", lastHello: { features: ["create.steps"] } } as never);
    const draft = newSession("local", "claude", "/repo");
    sessionStore.mutate([draft]);
    afterCreate.set(draft.id, async () => undefined, { fold: () => ({ mailAdopt: { workspaceId: "w1", kind: "thread", mailThreadId: "m1" } }) as never });
    await send(draft, "Draft a reply about the spare cables", [], undefined, undefined);
    expect(link.of("session.create")[0]).toMatchObject({ firstMessage: "Draft a reply about the spare cables" });
    const blocks = sessionStore.get(draft.id)!.blocks;
    expect(blocks.map((b) => [b.role, b.text, !!b.pending])).toEqual([
      ["user", "Draft a reply about the spare cables", false],
      ["assistant", "March rose 4%.", false],
    ]);
  });

  it("a provisional entry is never created: a send into it fails instead of minting a second thread", async () => {
    const shown = sessionStore.provisional("elsewhere", "local");
    await expect(send(shown, "hello", [], undefined, undefined)).rejects.toThrow("still loading");
    expect(link.of("session.create")).toHaveLength(0);
    expect(link.of("session.send")).toHaveLength(0);
  });

  it("sends only what differs from the server meta", async () => {
    link.push({ push: "session", session: wireMeta({ id: "s1", provider: "claude", model: "claude-sonnet-5-5", reasoning: "medium" }) });
    const session = { ...sessionStore.get("s1")!, model: "claude:opus-5", modelSettings: { effort: "max" } };
    sessionStore.mutate([session]);
    await send(session, "again", [], undefined, undefined);
    expect(link.of("session.create")).toHaveLength(0);
    expect(link.of("session.send")[0]).toEqual({ sessionId: "s1", text: "again", model: "claude-opus-5", reasoning: "max" });
  });

  it("a harness switch rides as provider", async () => {
    link.push({ push: "session", session: wireMeta({ id: "s1" }) });
    const session = { ...sessionStore.get("s1")!, harness: "codex" as const, model: "codex:gpt-5.5", modelSettings: {} };
    sessionStore.mutate([session]);
    await send(session, "switch", [], undefined, undefined);
    expect(link.of("session.send")[0]).toMatchObject({ provider: "codex", model: "gpt-5.5" });
  });

  it("a draft outside every workspace says so, even in a workspace's folder; one in a workspace names it", async () => {
    // The catalog knows /repo as a workspace: the draft's folder alone must not file it there.
    vi.spyOn(workspaceStore, "workspaces", "get").mockReturnValue([
      { id: "ws-repo", environmentId: "local", name: "repo", path: "/repo", git: true, githubRepo: null, githubRepoCheckedAt: null, createdAt: 1 },
    ]);
    const loose = newSession("local", "claude", "/repo");
    const inside = newSession("local", "claude", "/repo", undefined, undefined, { workspaceId: "ws-repo" });
    sessionStore.mutate([loose, inside]);
    await send(loose, "outside", [], undefined, undefined);
    await send(inside, "inside", [], undefined, undefined);
    expect(link.of("session.create")[0]).toMatchObject({ id: loose.id, projectId: null, workspaceId: null, cwd: "/repo" });
    expect(link.of("session.create")[1]).toMatchObject({ id: inside.id, workspaceId: "ws-repo" });
  });

  it("~ cwd is left to the server and fast is tuned after create", async () => {
    const draft = { ...newSession("local", "claude", "~"), modelSettings: { fast: "true", context: "1m" }, modelPicked: true as const };
    sessionStore.mutate([draft]);
    await send(draft, "x", [], undefined, undefined);
    expect(link.of("session.create")[0].cwd).toBeUndefined();
    expect(link.of("session.create")[0].context1m).toBe(true);
    expect(link.of("session.tune")[0]).toEqual({ sessionId: draft.id, fast: true });
  });
});

describe("a new thread's first send on a host that folds a draft whole (create.draft)", () => {
  const hello = (features: string[]) =>
    vi.spyOn(registry, "statusOf").mockReturnValue({ transport: "open", lastHello: { features } } as never);
  /** The requests the press made before the host had the turn, up to the one carrying his words; the store's own
   *  follow of a made thread (`session.subscribe`, never awaited by the send) is not one of them. */
  let from = 0;
  beforeEach(() => void (from = link.calls.length));
  const beforeTurn = (): string[] => {
    const calls = link.calls.slice(from).filter((c) => c.method !== "session.subscribe");
    const i = calls.findIndex((c) => c.method === "session.send" || (c.method === "session.create" && (c.params.send || c.params.firstMessage)));
    return calls.slice(0, i + 1).map((c) => c.method);
  };

  it("a plain draft is one request: the create carries the message, and the reply follows the thread", async () => {
    hello(["create.steps", "create.draft"]);
    const draft = newSession("local", "claude", "/repo");
    sessionStore.mutate([draft]);
    await send(draft, "hello", [], undefined, undefined);
    expect(beforeTurn()).toEqual(["session.create"]);
    expect(link.of("session.create")[0]).toMatchObject({ id: draft.id, send: { text: "hello" } });
    expect(link.of("session.create")[0]).not.toHaveProperty("firstMessage");
    expect(link.of("session.create")[0]).not.toHaveProperty("bridge");
    expect(link.of("session.send")).toHaveLength(0);
    expect(link.of("session.tune")).toHaveLength(0);
    expect(sessionStore.get(draft.id)!.blocks.map((b) => [b.role, b.text])).toEqual([["user", "hello"], ["assistant", "On it."]]);
  });

  it("this Mac's bridge, a file, his model and Fast all ride the one request", async () => {
    hello(["create.steps", "create.draft"]);
    bridge.on = true;
    const draft = { ...newSession("local", "claude", "/repo", "claude:sonnet-5.5"), modelPicked: true as const, modelSettings: { effort: "high", fast: "true" } };
    sessionStore.mutate([draft]);
    await send(draft, "read this", [{ name: "a.txt", path: "/repo/a.txt", kind: "file" } as never], undefined, undefined);
    expect(beforeTurn()).toEqual(["session.create"]);
    expect(link.of("session.create")[0]).toMatchObject({
      provider: "claude", model: "claude-sonnet-5-5", reasoning: "high",
      bridge: { macPeer: "mac-1" }, tune: { fast: true },
      send: { text: "read this", attachments: [{ path: "/repo/a.txt", name: "a.txt", kind: "file" }] },
    });
    // Nothing of the old path's steps runs here: the host ran them as their own requests.
    expect(bridge.set).toEqual([]);
    expect(link.calls.map((c) => c.method)).not.toContain("session.tune");
  });

  it("Ultrafast rides as ultrafast alone", async () => {
    hello(["create.steps", "create.draft"]);
    const draft = { ...newSession("local", "codex", "/repo", "codex:gpt-5.5"), modelSettings: { ultrafast: "true", fast: "true" } };
    sessionStore.mutate([draft]);
    await send(draft, "go", [], undefined, undefined);
    expect(link.of("session.create")[0].tune).toEqual({ ultrafast: true });
  });

  it("a dock's step rides with the message as before, now beside the send", async () => {
    hello(["create.steps", "create.draft"]);
    const draft = newSession("local", "claude", "/repo");
    sessionStore.mutate([draft]);
    afterCreate.set(draft.id, async () => undefined, { fold: () => ({ items: [{ kind: "sheet", source: { at: "file", host: "local", path: "/repo/B.xlsx" }, title: "B" }] as never }) });
    await send(draft, "What changed?", [], undefined, undefined);
    expect(beforeTurn()).toEqual(["session.create"]);
    expect(link.of("session.create")[0]).toMatchObject({ items: [{ title: "B" }], send: { text: "What changed?" } });
    expect(afterCreate.pending(draft.id)).toBe(false);
  });

  it("a step that runs only here keeps create, the step, then send", async () => {
    hello(["create.steps", "create.draft"]);
    const draft = newSession("local", "claude", "/repo");
    sessionStore.mutate([draft]);
    const ran: string[] = [];
    afterCreate.set(draft.id, async () => void ran.push(draft.id));
    await send(draft, "hi", [], undefined, undefined);
    expect(beforeTurn()).toEqual(["session.create", "session.send"]);
    expect(ran).toEqual([draft.id]);
  });

  it.each([
    ["no create.draft (create.steps alone)", ["create.steps"]],
    ["neither", []],
  ])("a host with %s gets the old calls: create, bridge, tune, send", async (_name, features) => {
    hello(features);
    bridge.on = true;
    const draft = { ...newSession("local", "claude", "/repo"), modelSettings: { fast: "true" } };
    sessionStore.mutate([draft]);
    await send(draft, "hello", [], undefined, undefined);
    // The bridge is its own request on the old path (lib/macBridge.ts bridgeNewThread, mocked here to record it).
    expect(bridge.set).toEqual([draft.id]);
    expect(beforeTurn()).toEqual(["session.create", "session.tune", "session.send"]);
    expect(link.of("session.create")[0]).not.toHaveProperty("send");
    expect(link.of("session.create")[0]).not.toHaveProperty("tune");
  });

  it("a folded send that failed after the host stored his row reads the thread once: his row once, the error row with it", async () => {
    hello(["create.steps", "create.draft"]);
    link.sendFails = "the harness did not start";
    link.sendFailsStored = true;
    const draft = newSession("local", "claude", "/repo");
    sessionStore.mutate([draft]);
    await expect(send(draft, "hello", [], undefined, undefined)).rejects.toThrow("the harness did not start");
    await vi.waitFor(() => expect(link.of("session.events").filter((p) => p.sessionId === draft.id)).toHaveLength(1));
    const blocks = sessionStore.get(draft.id)!.blocks;
    expect(blocks.filter((b) => b.role === "user").map((b) => [b.text, !!b.pending])).toEqual([["hello", false]]);
    expect(JSON.stringify(blocks)).toContain("the harness did not start");
  });

  it("a first send the host refuses leaves what create-then-send left: the thread, his message on screen, the send's error", async () => {
    const run = async (features: string[]) => {
      hello(features);
      const draft = newSession("local", "claude", "/repo");
      sessionStore.mutate([draft]);
      const error = await send(draft, "hello", [], undefined, undefined).then(() => null, (e: Error) => e.message);
      return { error, made: !!sessionStore.metaOf(draft.id), draft: sessionStore.isDraft(draft.id), rows: sessionStore.get(draft.id)!.blocks.map((b) => [b.role, b.text]) };
    };
    link.sendFails = "forbidden: session.send is outside app-managed roots";
    const folded = await run(["create.steps", "create.draft"]);
    // The old path on the same refusal: the create answers, the send is refused.
    sessionStore.reset();
    link = new FakeLink();
    link.request = ((original) => function (this: FakeLink, method: string, params?: unknown) {
      if (method === "session.send") { this.calls.push({ method, params }); return Promise.reject(new Error("forbidden: session.send is outside app-managed roots")); }
      return original.call(this, method, params);
    })(link.request) as FakeLink["request"];
    sessionStore.attach(link);
    await sessionStore.ready();
    const old = await run([]);
    expect(folded).toEqual(old);
    expect(folded).toEqual({ error: "forbidden: session.send is outside app-managed roots", made: true, draft: false, rows: [["user", "hello"]] });
  });
});

describe("thread commands", () => {
  it("a chat draft picked as Master in a project is created pinned; any other type, a plain chat or a draft with no project is not", async () => {
    const chat = { ...newSession("local", "claude", "/repo", undefined, undefined, { projectId: "p1" }), draftMaster: true };
    sessionStore.mutate([chat]);
    await send(chat, "run the batch", [], undefined, undefined);
    expect(link.of("session.create")[0]).toMatchObject({ threadType: "chat", master: true });
    const plan = { ...newSession("local", "claude", "/repo", undefined, undefined, { projectId: "p1", threadType: "planning" }), draftMaster: true };
    const plain = newSession("local", "claude", "/repo", undefined, undefined, { projectId: "p1" });
    // A batch runs its steps on a project: a loose draft's pick pins nothing.
    const loose = { ...newSession("local", "claude", "/repo"), draftMaster: true };
    sessionStore.mutate([plan, plain, loose]);
    await send(plan, "plan it", [], undefined, undefined);
    await send(plain, "hello", [], undefined, undefined);
    await send(loose, "hello", [], undefined, undefined);
    for (const n of [1, 2, 3]) expect(link.of("session.create")[n]).not.toHaveProperty("master");
  });

  it("a job's chat draft picked as Master is created pinned with no project, only where a layout says a job takes every type", async () => {
    const draft = () => ({ ...newSession("local", "claude", "/job", undefined, undefined, { workspaceId: "job" }), draftMaster: true });
    // The classic app registers no policy: a job's draft pins nothing.
    const classic = draft();
    sessionStore.mutate([classic]);
    await send(classic, "run the job", [], undefined, undefined);
    expect(link.of("session.create")[0]).not.toHaveProperty("master");
    const everyType = vi.fn((row: { workspaceId?: string | null; scope?: string | null }) => row.workspaceId === "job");
    const stop = registerWorkspacePolicy({ job: () => undefined, heading: () => undefined, needsPress: () => false, place: () => undefined, origin: () => undefined, everyType });
    try {
      const job = draft();
      const elsewhere = { ...newSession("local", "claude", "/other", undefined, undefined, { workspaceId: "other" }), draftMaster: true };
      const plan = { ...draft(), threadType: "planning" as const };
      sessionStore.mutate([job, elsewhere, plan]);
      await send(job, "run the job", [], undefined, undefined);
      // The window names no scope and no fence: the host stamps the job's thread by its workspace.
      expect(link.of("session.create")[1]).toMatchObject({ threadType: "chat", master: true, workspaceId: "job", projectId: null });
      expect(link.of("session.create")[1]).not.toHaveProperty("scope");
      await send(elsewhere, "hello", [], undefined, undefined);
      await send(plan, "plan it", [], undefined, undefined);
      for (const n of [2, 3]) expect(link.of("session.create")[n]).not.toHaveProperty("master");
      // A Work Chat's draft: pinned too, asking for Work as every Work Chat's draft does, in no workspace.
      everyType.mockImplementation((row: { workspaceId?: string | null; scope?: string | null }) => row.workspaceId === "job" || (!row.workspaceId && row.scope === "work"));
      const workChat = { ...newSession("local", "claude", "/work/chats"), scope: "work" as const, draftMaster: true };
      sessionStore.mutate([workChat]);
      await send(workChat, "run it from Work Chats", [], undefined, undefined);
      expect(link.of("session.create")[4]).toMatchObject({ threadType: "chat", master: true, scope: "work", workspaceId: null, projectId: null });
    } finally {
      stop();
    }
  });

  it("a successor draft sends its pick with the pin, and drops it once he switched the draft back to Chat", async () => {
    const pick = { fromId: "m39", folder: "Update 40" };
    const next = { ...newSession("local", "claude", "/repo", undefined, undefined, { projectId: "p1" }), draftMaster: true, draftSuccessor: pick };
    const chat = { ...newSession("local", "claude", "/repo", undefined, undefined, { projectId: "p1" }), draftSuccessor: pick };
    sessionStore.mutate([next, chat]);
    await send(next, "Start Update 40.", [], undefined, undefined);
    await send(chat, "hello", [], undefined, undefined);
    expect(link.of("session.create")[0]).toMatchObject({ master: true, successor: pick });
    expect(link.of("session.create")[1]).not.toHaveProperty("successor");
  });

  it("a successor draft moved off the old master's host does not send", async () => {
    const moved = { ...newSession("local", "claude", "/repo", undefined, undefined, { projectId: "p1" }), draftMaster: true, draftSuccessor: { fromId: "m39" }, draftSuccessorHost: "box" };
    sessionStore.mutate([moved]);
    await expect(send(moved, "Start Update 40.", [], undefined, undefined)).rejects.toThrow(SUCCESSOR_MOVED);
    expect(link.of("session.create")).toHaveLength(0);
  });

  it("startThread passes master through to session.create", async () => {
    await startThread({ environmentId: "local", threadType: "chat", provider: "claude", master: true }, "lead the batch");
    expect(link.of("session.create")[0]).toMatchObject({ threadType: "chat", master: true, firstMessage: "lead the batch" });
  });

  it("startThread on a bridged host that runs a create's steps is one request: the bridge and the brief ride the create (C R4-S3)", async () => {
    vi.spyOn(registry, "statusOf").mockReturnValue({ transport: "open", lastHello: { features: ["create.steps"] } } as never);
    bridge.on = true;
    await startThread({ environmentId: "local", threadType: "implementation", provider: "claude" }, "build it");
    expect(link.of("session.create")).toEqual([expect.objectContaining({ bridge: { macPeer: "mac-1" }, firstMessage: "build it" })]);
    expect(link.of("session.send")).toHaveLength(0);
    expect(bridge.set).toEqual([]);
  });

  it("startThread on a bridged current host whose Mac id is not known yet still sends the brief with the create (C R5-S3)", async () => {
    vi.spyOn(registry, "statusOf").mockReturnValue({ transport: "open", lastHello: { features: ["create.steps"] } } as never);
    bridge.on = true;
    bridge.noPeer = true;
    await startThread({ environmentId: "local", threadType: "implementation", provider: "claude" }, "build it");
    expect(link.of("session.create")).toEqual([expect.objectContaining({ firstMessage: "build it" })]);
    expect(link.of("session.create")[0]).not.toHaveProperty("bridge");
    expect(link.of("session.send")).toHaveLength(0);
  });

  it("startThread on a bridged older host is create, bridge, then send", async () => {
    vi.spyOn(registry, "statusOf").mockReturnValue({ transport: "open", lastHello: { features: [] } } as never);
    bridge.on = true;
    const made = await startThread({ environmentId: "local", threadType: "implementation", provider: "claude" }, "build it");
    expect(link.of("session.create")[0]).not.toHaveProperty("firstMessage");
    expect(bridge.set).toEqual([made.id]);
    expect(link.of("session.send")).toEqual([expect.objectContaining({ sessionId: made.id, text: "build it" })]);
  });

  it("a draft's typed name is the thread's title, one trimmed line of at most 80", async () => {
    const named = { ...newSession("local", "claude", "/repo"), draftTitle: "  Gateway   audit \n" };
    const long = { ...newSession("local", "claude", "/repo"), draftTitle: "x".repeat(100) };
    const blank = { ...newSession("local", "claude", "/repo"), draftTitle: "   " };
    sessionStore.mutate([named, long, blank]);
    await send(named, "look at the forward paths", [], undefined, undefined);
    await send(long, "go", [], undefined, undefined);
    await send(blank, "hello", [], undefined, undefined);
    expect(link.of("session.create")[0]).toMatchObject({ title: "Gateway audit" });
    expect(link.of("session.create")[1]).toMatchObject({ title: "x".repeat(80) });
    expect(link.of("session.create")[2]).not.toHaveProperty("title");
  });

  it("startThread passes the title through to session.create", async () => {
    await startThread({ environmentId: "local", threadType: "chat", provider: "claude", title: "Gateway audit" }, "go");
    expect(link.of("session.create")[0]).toMatchObject({ title: "Gateway audit", firstMessage: "go" });
  });

  it("create carries the thread type and its agent type", async () => {
    const draft = newSession("local", "claude", "/repo", undefined, undefined, { threadType: "orchestration" });
    sessionStore.mutate([draft]);
    await send(draft, "go", [], undefined, undefined);
    expect(link.of("session.create")[0]).toMatchObject({ threadType: "orchestration", agentType: "orchestrator" });
    const chat = newSession("local", "claude", "/repo");
    sessionStore.mutate([chat]);
    await send(chat, "hi", [], undefined, undefined);
    expect(link.of("session.create")[1]).toMatchObject({ threadType: "chat", agentType: "implementer" });
  });

  it("a New plan draft reaches the host only with its first message, rules aboard", async () => {
    const rules = { maxAgents: 2 } as never;
    const draft = newSession("local", "claude", "/repo", undefined, undefined, { threadType: "planning" });
    sessionStore.mutate([draft]);
    await setThreadRules(draft.id, rules);
    expect(link.of("session.create")).toHaveLength(0);
    expect(link.of("session.setThreadRules")).toHaveLength(0);
    await send(sessionStore.get(draft.id)!, "plan the login rewrite", [], undefined, undefined);
    expect(link.of("session.create")).toHaveLength(1);
    expect(link.of("session.create")[0]).toMatchObject({ id: draft.id, threadType: "planning", threadRules: rules });
  });

  it("a new pass rides the send and opens a round", async () => {
    link.push({ push: "session", session: wireMeta({ id: "s1" }) });
    const session = sessionStore.get("s1")!;
    sessionStore.mutate([session]);
    await send(session, "first", [], undefined, undefined);
    await send(sessionStore.get("s1")!, "pass two", [], { newPass: true }, undefined);
    expect(link.of("session.send")[1]).toMatchObject({ text: "pass two", newPass: true });
    expect(sessionStore.get("s1")!.thread?.round).toBe(1);
  });

  it("retype patches a draft locally and asks the server for a created thread", async () => {
    const draft = newSession("local", "claude", "/repo");
    sessionStore.mutate([draft]);
    await retype(draft.id, "planning");
    expect(sessionStore.get(draft.id)!.threadType).toBe("planning");
    expect(link.of("session.retype")).toHaveLength(0);
    link.push({ push: "session", session: wireMeta({ id: "s1", threadType: "chat" }) });
    await retype("s1", "research");
    expect(link.of("session.retype")[0]).toEqual({ sessionId: "s1", threadType: "research" });
  });

  it("a read of the place the host opens first names the first source too, which is what a host from before `first` reads", async () => {
    link.push({ push: "session", session: wireMeta({ id: "s1" }) });
    await taskLog("s1", "t1", undefined, "first");
    await taskLog("s1", "t1", 40, 1);
    expect(link.of("session.taskLog")).toEqual([{ sessionId: "s1", taskId: "t1", first: true, source: 0 }, { sessionId: "s1", taskId: "t1", from: 40, source: 1 }]);
  });

  it("readFile returns null for anything the server refuses", async () => {
    expect(await readFile("local", "/repo/.temp-code/plan.md")).toBe("# Plan");
    expect(await readFile("local", "/etc/passwd")).toBeNull();
  });

  it("startThread creates the thread with its brief in one call, adopts it, and announces the session once", async () => {
    const added: string[] = [];
    sessionStore.onSessionAdded((m) => added.push(m.id));
    const meta = await startThread(
      { environmentId: "local", threadType: "implementation", provider: "claude", model: "claude-sonnet-5-5", planPath: "/repo/.temp-code/plan.md", title: "Build it", projectId: "p1" },
      "Implement the plan.",
    );
    expect(link.of("session.create")[0]).toMatchObject({ threadType: "implementation", agentType: "implementer", planPath: "/repo/.temp-code/plan.md", title: "Build it", firstMessage: "Implement the plan." });
    expect(link.of("session.send")).toEqual([]);
    link.push({ push: "session", session: wireMeta({ ...meta, status: "running" }) });
    expect(added).toEqual([meta.id]);
    expect(sessionStore.isDraft(meta.id)).toBe(false);
  });
});

describe("startThread on a host this Mac bridges", () => {
  it("creates, bridges, then sends, so the first turn boots with the Mac tools", async () => {
    bridge.on = true;
    const meta = await startThread({ environmentId: "local", threadType: "chat", provider: "claude", title: "On the box" }, "hello");
    expect(link.of("session.create")[0]).not.toHaveProperty("firstMessage");
    expect(bridge.set).toEqual([meta.id]);
    expect(link.of("session.send")[0]).toMatchObject({ sessionId: meta.id, text: "hello" });
  });

  it("a brief that does not land removes the thread and the error is the caller's", async () => {
    bridge.on = true;
    const request = link.request.bind(link);
    link.request = (<T,>(method: string, params?: unknown) =>
      method === "session.send" ? Promise.reject(new Error("refused: paused")) : request<T>(method, params)) as typeof link.request;
    await expect(startThread({ environmentId: "local", threadType: "chat", provider: "claude", title: "Doomed" }, "hello")).rejects.toThrow("refused: paused");
    expect(link.of("session.delete")).toEqual([{ sessionId: "minted" }]);
  });
});

describe("remove", () => {
  it("a draft leaves locally; a provisional entry is deleted on its host and leaves", async () => {
    const draft = newSession("local", "claude", "/repo");
    sessionStore.mutate([draft]);
    await remove(draft.id);
    expect(link.of("session.delete")).toEqual([]);
    sessionStore.provisional("elsewhere", "local");
    await remove("elsewhere");
    expect(link.of("session.delete")).toEqual([{ sessionId: "elsewhere" }]);
    expect(sessionStore.get("elsewhere")).toBeUndefined();
  });

  it("a listed thread is deleted on its host", async () => {
    link.push({ push: "session", session: wireMeta({ id: "s1" }) });
    await remove("s1");
    expect(link.of("session.delete")).toEqual([{ sessionId: "s1" }]);
  });
});

describe("steer", () => {
  it("asks the host to steer; a host that queued instead gets the message sent into the turn", async () => {
    link.push({ push: "session", session: wireMeta({ id: "s1", status: "running" }) });
    const session = sessionStore.get("s1")!;
    sessionStore.mutate([session]);
    await steer(session, "also", [], undefined, undefined);
    expect(link.of("queue.add")[0]).toEqual({ sessionId: "s1", text: "also", steer: true });
    expect(link.of("queue.steer")[0]).toEqual({ sessionId: "s1", messageId: "m1" });
    expect(sessionStore.get("s1")!.blocks.at(-1)).toMatchObject({ role: "user", text: "also", pending: true });
  });

  it("a host that steered the message itself is not asked again", async () => {
    link.queueAnswer = "steered";
    link.push({ push: "session", session: wireMeta({ id: "s1", status: "running" }) });
    const session = sessionStore.get("s1")!;
    sessionStore.mutate([session]);
    await steer(session, "also", [], undefined, undefined);
    expect(link.of("queue.add")).toHaveLength(1);
    expect(link.of("queue.steer")).toEqual([]);
  });

  it("queueAdd reads the typed answer and never throws on a steer", async () => {
    link.push({ push: "session", session: wireMeta({ id: "s1", status: "running" }) });
    link.queueAnswer = "queued";
    expect(await queueAdd("s1", "later", [], {})).toEqual({ kind: "queued", item: { id: "m1", text: "later", ts: 1 } });
    link.queueAnswer = "steered";
    expect(await queueAdd("s1", "now", [], {}, true)).toEqual({ kind: "steered", id: "m1" });
    expect(link.of("queue.add").at(-1)).toEqual({ sessionId: "s1", text: "now", steer: true });
  });
});

describe("queue", () => {
  beforeEach(() => {
    link.push({ push: "session", session: wireMeta({ id: "s1", status: "running" }) });
  });

  it("lists into the store; a draft has nothing to list", async () => {
    expect(await queueList("s1")).toHaveLength(2);
    expect(sessionStore.queueOf("s1").map((m) => m.id)).toEqual(["q1", "q2"]);
    sessionStore.mutate(() => [{ ...newSession("local", "claude", "/repo"), id: "draft" }]);
    expect(await queueList("draft")).toEqual([]);
    expect(link.of("queue.list")).toEqual([{ sessionId: "s1" }]);
  });

  it("add, update, remove and steer are one RPC each", async () => {
    await queueAdd("s1", "later", [{ path: "/a", name: "a", kind: "file" }], {});
    expect(link.of("queue.add")[0]).toEqual({ sessionId: "s1", text: "later", attachments: [{ path: "/a", name: "a", kind: "file" }] });
    await queueUpdate("s1", "q1", "edited");
    expect(link.of("queue.update")[0]).toEqual({ sessionId: "s1", messageId: "q1", text: "edited" });
    await queueRemove("s1", "q1");
    expect(link.of("queue.remove")[0]).toEqual({ sessionId: "s1", messageId: "q1" });
    await queueSteer("s1", "q2");
    expect(link.of("queue.steer")[0]).toEqual({ sessionId: "s1", messageId: "q2" });
  });

  it("Queue compact asks for /compact next by a method of its own, which an older host refuses", async () => {
    await queueCompactNext("s1");
    expect(link.of("queue.compactNext")[0]).toEqual({ sessionId: "s1" });
    expect(link.of("queue.add")).toEqual([]);
  });

  it("reorder is optimistic and the push wins", async () => {
    await queueList("s1");
    const pending = queueReorder("s1", ["q2", "q1"]);
    expect(sessionStore.queueOf("s1").map((m) => m.id)).toEqual(["q2", "q1"]);
    await pending;
    expect(link.of("queue.reorder")[0]).toEqual({ sessionId: "s1", order: ["q2", "q1"] });
    link.push({ push: "queue", sessionId: "s1", items: [{ id: "q1", text: "one", ts: 1 }] });
    expect(sessionStore.queueOf("s1").map((m) => m.id)).toEqual(["q1"]);
  });

  it("batch recovery returns the server tally; continue skips drafts", async () => {
    expect(await resumeAllPaused("local")).toMatchObject({ succeeded: ["s1"] });
    expect(await continueAllErrors("local")).toMatchObject({ succeeded: ["s1"] });
    await continueSession("s1", {});
    await continueSession("s1", { model: "claude-opus-5-5", reasoning: "high" });
    sessionStore.mutate(() => [{ ...newSession("local", "claude", "/repo"), id: "draft" }]);
    await continueSession("draft", {});
    expect(link.of("session.continue")).toEqual([
      { sessionId: "s1" },
      { sessionId: "s1", model: "claude-opus-5-5", reasoning: "high" },
    ]);
  });
});

describe("attachments and reasoning", () => {
  it("paths pass through, pasted bytes are saved first", async () => {
    const files = await toServerAttachments(
      "local",
      [
        { id: "1", name: "a.ts", mimeType: "text/plain", kind: "file", size: 1, path: "/repo/a.ts" },
        { id: "2", name: "shot.png", mimeType: "image/png", kind: "image", size: 1, data: "AAAA" },
      ],
    );
    expect(files).toEqual([
      { path: "/repo/a.ts", name: "a.ts", kind: "file", mime: "text/plain" },
      { path: "/saved/shot.png", name: "shot.png", kind: "image" },
    ]);
    expect(link.of("attachment.save")[0]).toEqual({ name: "shot.png", dataBase64: "AAAA" });
  });

  it("clamps efforts the server does not know", () => {
    expect(reasoningOf({ modelSettings: { effort: "ultrathink" } })).toBe("max");
    expect(reasoningOf({ modelSettings: { effort: "xhigh" } })).toBe("xhigh");
    expect(reasoningOf({ modelSettings: {} })).toBeUndefined();
  });
});

describe("run settings on queued messages", () => {
  beforeEach(() => {
    link.push({ push: "session", session: wireMeta({ id: "s1", status: "running" }) });
  });

  it("carries only what the local session changed", () => {
    const session = sessionStore.get("s1")!;
    expect(runSettingsFor(session)).toEqual({});
    expect(runSettingsFor({ ...session, model: "claude:opus-5", modelSettings: { effort: "high" } })).toEqual({ model: "claude-opus-5", reasoning: "high" });
    expect(runSettingsFor({ ...session, harness: "codex", model: "codex:gpt-6-astra" })).toMatchObject({ provider: "codex", model: "gpt-6-astra" });
  });

  it("a steered message rides with the picker's model", async () => {
    const session = { ...sessionStore.get("s1")!, model: "claude:opus-5" };
    sessionStore.mutate([session]);
    await steer(session, "switch", [], undefined, undefined);
    expect(link.of("queue.add")[0]).toEqual({ sessionId: "s1", text: "switch", model: "claude-opus-5", steer: true });
  });

  it("queueAdd spreads the settings it is given", async () => {
    await queueAdd("s1", "later", [], { provider: "codex", model: "gpt-6-astra", reasoning: "high" });
    expect(link.of("queue.add")[0]).toEqual({ sessionId: "s1", text: "later", provider: "codex", model: "gpt-6-astra", reasoning: "high" });
  });
});

describe("pauseAllWhereMay", () => {
  it("asks only the hosts whose key may pause, never one that can only refuse", async () => {
    const asked: string[] = [];
    const environments = vi.spyOn(registry, "environments").mockReturnValue([{ id: "env_mac" }, { id: "env_box" }] as never);
    const statusOf = vi.spyOn(registry, "statusOf").mockImplementation(((id: string) =>
      id === "env_box"
        ? { transport: "open", lastHello: { environmentId: "env_box", contract: 1, caps: ["read"], key: { id: "reader" } } }
        : { transport: "open", lastHello: null }) as never);
    const linkOf = vi.spyOn(registry, "linkOf").mockImplementation(((id: string) => ({
      request: async (method: string) => {
        asked.push(`${id} ${method}`);
        return { attempted: [], succeeded: [], failed: [] };
      },
    })) as never);
    try {
      await pauseAllWhereMay();
      expect(asked).toEqual(["env_mac session.pauseAllRunning"]);
    } finally {
      environments.mockRestore();
      statusOf.mockRestore();
      linkOf.mockRestore();
    }
  });
});

describe("session wrappers", () => {
  it("map one to one onto the server methods and skip drafts", async () => {
    link.push({ push: "session", session: wireMeta({ id: "s1" }) });
    await pauseAllRunning("local");
    expect(link.of("session.pauseAllRunning")).toEqual([undefined]);
    sessionStore.mutate(() => [{ ...newSession("local", "claude", "/repo"), id: "draft" }]);
    expect(await context("draft")).toBeNull();
    await context("s1");
    expect(link.of("session.context")).toEqual([{ sessionId: "s1" }]);
    await setGoal("s1", "tests pass");
    await clearGoal("s1");
    await setThreadRules("s1", null);
    expect(link.of("session.setGoal")).toEqual([{ sessionId: "s1", condition: "tests pass" }]);
    expect(link.of("session.clearGoal")).toEqual([{ sessionId: "s1" }]);
    expect(link.of("session.setThreadRules")).toEqual([{ sessionId: "s1", threadRules: null }]);
  });

  it("session.batch carries the action and the ids, never a cleanup flag (a batch archive deletes nothing), and answers per id", async () => {
    const result = await sessionBatch("local", "pause", ["s1", "s2"]);
    expect(link.of("session.batch")).toEqual([{ action: "pause", ids: ["s1", "s2"] }]);
    expect(result).toEqual({ attempted: ["s1", "s2"], succeeded: ["s2"], failed: [{ sessionId: "s1", error: "harness not responding" }] });
    await sessionBatch("local", "archive", ["s3"]);
    expect(link.of("session.batch")[1]).toEqual({ action: "archive", ids: ["s3"] });
  });
});

describe("FocusSignal", () => {
  class FocusLink {
    connected = true;
    sent: (string | null)[] = [];
    /** Each send as "focus|shown". */
    pairs: string[] = [];
    request<T>(method: string, params?: unknown): Promise<T> {
      expect(method).toBe("session.focus");
      const { sessionId, shown } = params as { sessionId: string | null; shown: string | null };
      this.sent.push(sessionId);
      this.pairs.push(`${sessionId}|${shown}`);
      return Promise.resolve(null as T);
    }
  }
  const setup = () => {
    const links: Record<string, FocusLink> = { mac: new FocusLink(), box: new FocusLink() };
    const queue: (() => void)[] = [];
    const signal = new FocusSignal((env) => links[env], (fn) => queue.push(fn));
    const settle = () => {
      while (queue.length) queue.shift()!();
    };
    return { links, signal, settle };
  };

  it("sends one focus per change, folding a pane's cleanup and the next pane's effect into one", () => {
    const { links, signal, settle } = setup();
    signal.pane("mac", "a");
    settle();
    signal.left("a");
    signal.pane("mac", "b");
    settle();
    signal.pane("mac", "b");
    settle();
    expect(links.mac.sent).toEqual(["a", "b"]);
    expect(links.box.sent).toEqual([]);
  });

  it("moving to a thread on another host clears the first host's focus", () => {
    const { links, signal, settle } = setup();
    signal.pane("mac", "a");
    settle();
    signal.left("a");
    signal.pane("box", "x");
    settle();
    expect(links.mac.sent).toEqual(["a", null]);
    expect(links.box.sent).toEqual(["x"]);
  });

  it("a blurred window clears every host; focus back restores the pane's thread", () => {
    const { links, signal, settle } = setup();
    signal.pane("box", "x");
    settle();
    signal.window(false);
    settle();
    signal.window(true);
    settle();
    expect(links.box.sent).toEqual(["x", null, "x"]);
    // A stale cleanup for a thread no longer shown changes nothing.
    signal.left("gone");
    settle();
    expect(links.box.sent).toEqual(["x", null, "x"]);
  });

  it("an absent person clears the focus on every host; their return restores it", () => {
    const { links, signal, settle } = setup();
    signal.pane("mac", "a");
    settle();
    signal.attention(false);
    settle();
    // Moving panes while away tells no host of a thread in focus; the
    // window still shows it.
    signal.left("a");
    signal.pane("box", "x");
    settle();
    expect(links.mac.pairs).toEqual(["a|a", "null|a", "null|null"]);
    expect(links.box.pairs).toEqual(["null|x"]);
    signal.attention(true);
    settle();
    expect(links.box.sent).toEqual([null, "x"]);
    expect(links.mac.sent).toEqual(["a", null, null]);
  });

  it("a blurred window or an absent person sends no focus but keeps the thread shown", () => {
    const { links, signal, settle } = setup();
    signal.pane("box", "x");
    settle();
    signal.window(false);
    settle();
    signal.window(true);
    signal.attention(false);
    settle();
    expect(links.box.pairs).toEqual(["x|x", "null|x"]);
  });

  it("a hidden document clears the thread shown; shown again restores it", () => {
    const { links, signal, settle } = setup();
    signal.pane("mac", "a");
    settle();
    signal.window(false);
    signal.visible(false);
    settle();
    signal.visible(true);
    settle();
    expect(links.mac.pairs).toEqual(["a|a", "null|null", "null|a"]);
  });

  it("waiting on the first word of attention, a launch whose person is away tells each host once", () => {
    const { links, signal, settle } = setup();
    signal.awaitAttention();
    signal.pane("mac", "a");
    settle();
    expect(links.mac.pairs).toEqual([]);
    signal.attention(false);
    settle();
    expect(links.mac.pairs).toEqual(["null|a"]);
  });

  it("waiting on the first word of attention, a present person's focus goes once it comes", () => {
    const { links, signal, settle } = setup();
    signal.awaitAttention();
    signal.pane("mac", "a");
    settle();
    signal.attention(true);
    settle();
    expect(links.mac.pairs).toEqual(["a|a"]);
  });

  it("sends the same pair once", () => {
    const { links, signal, settle } = setup();
    signal.pane("mac", "a");
    settle();
    signal.visible(true);
    signal.window(true);
    signal.attention(true);
    signal.pane("mac", "a");
    settle();
    expect(links.mac.pairs).toEqual(["a|a"]);
  });

  it("a send that failed leaves the host unknown, so the next change still reaches it", async () => {
    const { links, signal, settle } = setup();
    let fail = true;
    const request = links.mac.request.bind(links.mac);
    links.mac.request = <T,>(method: string, params?: unknown): Promise<T> => {
      const sent = request<T>(method, params);
      return fail ? sent.then(() => Promise.reject(new Error("timed out"))) : sent;
    };
    signal.pane("mac", "a");
    settle();
    await Promise.resolve();
    await Promise.resolve();
    fail = false;
    signal.left("a");
    signal.pane("box", "x");
    settle();
    expect(links.mac.sent).toEqual(["a", null]);
    expect(links.box.sent).toEqual(["x"]);
  });

  it("a reconnect sends the focus again; a closed link is told once it opens", () => {
    const { links, signal, settle } = setup();
    links.mac.connected = false;
    signal.pane("mac", "a");
    settle();
    expect(links.mac.sent).toEqual([]);
    links.mac.connected = true;
    signal.reopened("mac");
    settle();
    signal.reopened("mac");
    settle();
    expect(links.mac.sent).toEqual(["a", "a"]);
  });
});

it("only a confirmed master archive retries and never asks to remove resources", async () => {
  link.push({ push: "session", session: wireMeta({ id: "master", isMaster: true }) });
  const token = "0123456789abcdef01234567";
  const check = { kind: "archive-check", message: "1 working, 2 waiting.", stamp: token };
  const request = vi.spyOn(link, "request").mockResolvedValueOnce(check).mockResolvedValueOnce(check).mockResolvedValueOnce(null);
  const ask = vi.spyOn(confirms, "confirmAction").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect(await archive("master", true)).toBe(false);
  expect(request).toHaveBeenCalledTimes(1);
  expect(ask).toHaveBeenCalledWith({ title: "Stop and archive this batch?", body: "1 working, 2 waiting.", action: "Archive" });
  expect(await archive("master", true)).toBe(true);
  expect(request.mock.calls.map(c => c[1])).toEqual([
    { sessionId: "master", archived: true, report: true }, { sessionId: "master", archived: true, report: true },
    { sessionId: "master", archived: true, report: true, confirmBatch: token },
  ]);
});

it("omits Stop for a held branch alone and reports a dormant skip without asking", async () => {
  link.push({ push: "session", session: wireMeta({ id: "master", isMaster: true }) });
  const ask = vi.spyOn(confirms, "confirmAction").mockResolvedValueOnce(false);
  vi.spyOn(link, "request")
    .mockResolvedValueOnce({ kind: "archive-check", stamp: "abc", message: "1 unlanded branch.", stops: false })
    .mockResolvedValueOnce({ kind: "archive-skipped", message: "This thread stayed in the workspace." });
  expect(await archive("master", true)).toBe(false);
  expect(ask).toHaveBeenCalledWith({ title: "Archive this batch?", body: "1 unlanded branch.", action: "Archive" });
  expect(await archive("master", true, [])).toBe(false);
  expect(ask).toHaveBeenCalledTimes(1);
});

it("reports a deferred remote restore once as a successful local restore", async () => {
  link.push({ push: "session", session: wireMeta({ id: "master", isMaster: true, archived: true }) });
  const message = "One thread will return when its computer reconnects.";
  const toast = vi.fn();
  vi.doMock("../../components/ui/toaster", () => ({ loadToast: async () => toast }));
  try {
    vi.spyOn(link, "request").mockResolvedValueOnce({ kind: "restore-pending", message });
    expect(await archive("master", false)).toBe(true);
    expect(toast).toHaveBeenCalledWith(message);
  } finally {
    vi.doUnmock("../../components/ui/toaster");
  }
});
