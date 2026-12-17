import { describe, expect, it, vi } from "vitest";
import type { ContextChip } from "@shared/work";
import type { SearchHit } from "@shared/work/search";
import type { WorkspaceMeta } from "../../lib/tcserver/types";

// The opener's own doors are the app's stores and ports: each test hands in its own.
vi.mock("../canvas/held", () => ({ openHeld: vi.fn() }));
vi.mock("../shell/WorkColumn", () => ({ startThreadAbout: vi.fn() }));
vi.mock("../files/openFrom", () => ({ openInFiles: vi.fn() }));
const { canStartAbout, openHit, restoreOnHost, startAbout } = await import("./open");
const { sessionStore } = await import("../../lib/tcserver/store");
type OpenDeps = import("./open").OpenDeps;

/** Return on a hit: the window enters the hit's job when it is elsewhere, the thing opens in place, and the hit's host is told. */

const ws = (id: string, environmentId = "box"): WorkspaceMeta => ({ id, name: id, path: `/w/${id}`, kind: "work", sector: id, environmentId }) as unknown as WorkspaceMeta;
const hit = (over: Partial<SearchHit> = {}): SearchHit => ({ key: "lifeos:mailThreads:m1", kind: "mail", title: "Budget for the LAN", workspaceId: "purdue", open: { to: "view", view: "mail", with: { mail: "m1" } }, ...over });

function rig(selected: string[] = ["purdue"], over: Partial<OpenDeps> = {}) {
  const did: unknown[][] = [];
  /** how many times the opener said "this is his latest choice" (lib/workSwitch.ts `choose`) */
  const chosen = { n: 0 };
  const known = [ws("purdue"), ws("cosmic"), ws("mac-purdue", "mac")];
  const deps: OpenDeps = {
    workspace: (id) => known.find((w) => w.id === id),
    selected: () => selected,
    enter: (w) => void did.push(["enter", w.path]),
    view: (next) => void did.push(["view", next]),
    thread: (sessionId, seq) => void did.push(["thread", sessionId, seq]),
    restore: async (sessionId, hostId) => void did.push(["restore", sessionId, hostId]),
    file: async (w, file) => void did.push(["file", w.id, file]),
    held: (id, hostId) => void did.push(["held", id, hostId]),
    startThread: (chip, w) => void did.push(["startThread", chip.label, w.id]),
    opened: (hostId, h) => void did.push(["opened", hostId, h.key]),
    clear: () => void did.push(["clear"]),
    chose: () => ++chosen.n,
    stillLatest: (mine) => mine === chosen.n,
    ...over,
  };
  return { did, deps, chosen };
}

describe("opening a hit", () => {
  it("an archived thread whose restore waits on its host never takes the window from a newer choice", async () => {
    let restored = (): void => {};
    const r = rig(["purdue"], { restore: (sessionId) => new Promise<void>((resolve) => { r.did.push(["restore", sessionId]); restored = resolve; }) });
    const archived = hit({ key: "thread:t-old", kind: "thread", open: { to: "thread", sessionId: "t-old", archived: true } });
    const opening = openHit(archived, "box", r.deps);
    // He chooses something else while the host restores.
    r.chosen.n++;
    restored();
    expect(await opening).toBe("kept");
    expect(r.did).toEqual([["restore", "t-old"]]);
  });
  it("an archived thread is put back first, then opens; a live one is never touched", async () => {
    const r = rig(["purdue"]);
    const archived = hit({ key: "thread:t-old", kind: "thread", detail: "Archived", open: { to: "thread", sessionId: "t-old", archived: true } });
    expect(await openHit(archived, "box", r.deps)).toBe("opened");
    // Nothing is cleared at the press: the page over the threads leaves when the thread takes the pane (App's opener).
    expect(r.did.slice(0, 2)).toEqual([["restore", "t-old", "box"], ["thread", "t-old", undefined]]);
    const live = rig(["purdue"]);
    await openHit(hit({ key: "thread:t1", kind: "thread", open: { to: "thread", sessionId: "t1" } }), "box", live.deps);
    expect(live.did.some((d) => d[0] === "restore")).toBe(false);
  });
  it("an archived thread restores on the hit's host when the window has not loaded that host's archived list", async () => {
    // A host whose live list lacks the thread; only an archived list names it.
    const calls: { method: string; params: unknown }[] = [];
    const box = {
      environmentId: "box",
      profile: "remote" as const,
      connected: true,
      request<T>(method: string, params?: unknown): Promise<T> {
        calls.push({ method, params });
        const archived = (params as { archived?: boolean } | undefined)?.archived;
        if (method === "session.list") return Promise.resolve((archived ? [{ id: "t-old", title: "Old", archived: true, status: "idle", createdAt: 1, updatedAt: 1, cwd: "/w" }] : []) as T);
        return Promise.resolve(null as T);
      },
      onPush: () => () => {},
      onOpen: () => () => {},
      onClose: () => () => {},
    };
    sessionStore.reset();
    sessionStore.attach(box as unknown as Parameters<typeof sessionStore.attach>[0]);
    await sessionStore.ready();
    expect(sessionStore.metaOf("t-old")).toBeNull();
    await restoreOnHost("t-old", "box");
    expect(calls.find((c) => c.method === "session.archive")?.params).toEqual({ sessionId: "t-old", archived: false });
    sessionStore.reset();
  });
  it("an archived thread the host will not put back opens nothing", async () => {
    const r = rig(["purdue"], { restore: async () => Promise.reject(new Error("refused")) });
    const archived = hit({ key: "thread:t-old", kind: "thread", open: { to: "thread", sessionId: "t-old", archived: true } });
    expect(await openHit(archived, "box", r.deps)).toBe("failed");
    expect(r.did).toEqual([]);
  });

  it("in the window's own job opens the thing in its view, without moving the window, and tells the host", async () => {
    const r = rig(["purdue"]);
    expect(await openHit(hit(), "box", r.deps)).toBe("opened");
    expect(r.did).toEqual([["clear"], ["view", { workspaceId: "purdue", view: "mail", mail: "m1" }], ["opened", "box", "lifeos:mailThreads:m1"]]);
  });
  it("in another job moves the window there first, then opens the thing", async () => {
    const r = rig(["purdue"]);
    expect(await openHit(hit({ workspaceId: "cosmic" }), "box", r.deps)).toBe("opened");
    expect(r.did).toEqual([["clear"], ["enter", "/w/cosmic"], ["view", { workspaceId: "cosmic", view: "mail", mail: "m1" }], ["opened", "box", "lifeos:mailThreads:m1"]]);
  });
  it("on another host enters that host's workspace of the job, and tells that host", async () => {
    const r = rig(["purdue"]);
    expect(await openHit(hit({ workspaceId: "mac-purdue" }), "mac", r.deps)).toBe("opened");
    expect(r.did).toEqual([["clear"], ["enter", "/w/mac-purdue"], ["view", { workspaceId: "mac-purdue", view: "mail", mail: "m1" }], ["opened", "mac", "lifeos:mailThreads:m1"]]);
    // a linked copy the window is already in needs no move
    const there = rig(["purdue", "mac-purdue"]);
    await openHit(hit({ workspaceId: "mac-purdue" }), "mac", there.deps);
    expect(there.did.map((d) => d[0])).toEqual(["clear", "view", "opened"]);
  });
  it("whose job has gone opens nothing, moves nothing and keeps nothing for Recent", async () => {
    const r = rig();
    expect(await openHit(hit({ workspaceId: "removed" }), "box", r.deps)).toBe("gone");
    expect(r.did).toEqual([]);
  });
  it("a message opens the Messages view of its job on its conversation, at the message", async () => {
    const r = rig(["purdue"]);
    const message = hit({ key: "lifeos:rawMessages:r1", kind: "message", workspaceId: "cosmic", open: { to: "view", view: "messages", with: { chat: "c1", message: "r1" } } });
    expect(await openHit(message, "box", r.deps)).toBe("opened");
    expect(r.did).toEqual([["clear"], ["enter", "/w/cosmic"], ["view", { workspaceId: "cosmic", view: "messages", chat: "c1", message: "r1" }], ["opened", "box", "lifeos:rawMessages:r1"]]);
  });

  it("a thread opens through the app's own door, at the row the words are in: the window follows the thread", async () => {
    const r = rig();
    expect(await openHit(hit({ key: "thread:t1", kind: "thread", workspaceId: null, open: { to: "thread", sessionId: "t1", seq: 14 } }), "box", r.deps)).toBe("opened");
    // a page over the threads (Today, Review, the Inbox) leaves first, or the thread opens under it
    expect(r.did).toEqual([["thread", "t1", 14], ["opened", "box", "thread:t1"]]);
  });
  it("a file opens as a Files tab of its job through Files' own door, then the Files view; a refusal opens nothing", async () => {
    const ref = { at: "file", host: "box", path: "/w/cosmic/Budget.xlsx" };
    const file = hit({ key: "file:k1", kind: "file", workspaceId: "cosmic", open: { to: "file", ref, name: "Budget.xlsx" } });
    const r = rig(["purdue"]);
    expect(await openHit(file, "box", r.deps)).toBe("opened");
    // the window moves at once; the tab is made on the job's host by Files' door, which shows the Files place itself
    // (or not, when he went elsewhere while a slow host made the tab): the opener shows nothing after the wait
    expect(r.did).toEqual([
      ["clear"],
      ["enter", "/w/cosmic"],
      ["file", "cosmic", { ref, name: "Budget.xlsx" }],
      ["opened", "box", "file:k1"],
    ]);
    const refused = rig(["purdue"], { file: async () => Promise.reject(new Error("refused")) });
    expect(await openHit(file, "box", refused.deps)).toBe("failed");
    expect(refused.did).toEqual([["clear"], ["enter", "/w/cosmic"]]);
  });
  it("a LifeOS document opens as a Files tab, whether its hit names its chip or the Docs view a host a release behind still names", async () => {
    const ref = { at: "lifeos", table: "docs", id: "d1" };
    for (const open of [{ to: "chip", chip: { kind: "doc", label: "Plan", ref } }, { to: "view", view: "docs", with: { doc: { id: "d1", title: "Plan" } } }] as SearchHit["open"][]) {
      const r = rig(["purdue"]);
      expect(await openHit(hit({ key: "lifeos:docs:d1", open }), "box", r.deps)).toBe("opened");
      expect(r.did).toEqual([["clear"], ["file", "purdue", { ref, name: "Plan" }], ["opened", "box", "lifeos:docs:d1"]]);
    }
  });
  it("a hit that came through a mention source opens as its chip does: a task in Tasks on that task, a card in Projects, a held act in the Outbox, a routine in Routines", async () => {
    const chip = (kind: ContextChip["kind"], ref: ContextChip["ref"]): SearchHit => hit({ open: { to: "chip", chip: { kind, label: "X", ref } } });
    const views: unknown[] = [];
    for (const h of [
      chip("task", { at: "lifeos", table: "tasks", id: "t1" }),
      chip("card", { at: "lifeos", table: "tasks", id: "t2" }),
      chip("event", { at: "lifeos", table: "events", id: "e1" }),
      chip("person", { at: "lifeos", table: "people", id: "p1" }),
      chip("project", { at: "lifeos", table: "projects", id: "j1" }),
      chip("doc", { at: "lifeos", table: "docs", id: "d1" }),
      chip("routine", { at: "work", pillar: "routines", id: "r1" }),
    ]) {
      const r = rig();
      await openHit(h, "box", r.deps);
      views.push(r.did.find((d) => d[0] === "view")?.[1]);
    }
    expect(views).toEqual([
      { workspaceId: "purdue", view: "tasks", task: "t1" },
      { workspaceId: "purdue", view: "projects", task: "t2" },
      { workspaceId: "purdue", view: "agenda", event: "e1" },
      { workspaceId: "purdue", view: "people", person: "p1" },
      { workspaceId: "purdue", view: "projects", project: "j1" },
      // a document goes through Files' door, which shows the Files place itself (the test above)
      undefined,
      { workspaceId: "purdue", view: "routines" },
    ]);
    const held = rig();
    expect(await openHit(chip("held", { at: "work", pillar: "outbox", id: "h1" }), "mac", held.deps)).toBe("opened");
    expect(held.did).toEqual([["clear"], ["held", "h1", "mac"], ["opened", "mac", "lifeos:mailThreads:m1"]]);
    const item = rig();
    expect(await openHit(chip("item", { at: "item", id: "i1" }), "box", item.deps)).toBe("nothing");
    expect(item.did).toEqual([]);
  });
});

describe("a new thread about a hit", () => {
  const chip: ContextChip = { kind: "mail", label: "Budget for the LAN", ref: { at: "lifeos", table: "mailThreads", id: "m1" } };
  it("starts in the hit's job with the thing as its chip", () => {
    const r = rig();
    expect(startAbout(hit({ chip, workspaceId: "cosmic" }), r.deps)).toBe(true);
    expect(r.did).toEqual([["clear"], ["startThread", "Budget for the LAN", "cosmic"]]);
    // the draft is his latest choice: a file still on its way from a slow host does not come up over it
    expect(r.chosen.n).toBe(1);
  });
  it("every hit opened is his latest choice, and one that opens nothing is none", async () => {
    const r = rig();
    await openHit(hit(), "box", r.deps);
    await openHit(hit({ key: "thread:t1", kind: "thread", workspaceId: null, open: { to: "thread", sessionId: "t1" } }), "box", r.deps);
    expect(r.chosen.n).toBe(2);
    await openHit(hit({ workspaceId: "removed" }), "box", r.deps);
    expect(startAbout(hit(), r.deps)).toBe(false);
    expect(r.chosen.n).toBe(2);
  });
  it("is not offered for a kind that is no chip, a hit in no job, or a job that has gone", () => {
    const r = rig();
    expect(canStartAbout(hit())).toBe(false);
    expect(canStartAbout(hit({ chip, workspaceId: null }))).toBe(false);
    expect(canStartAbout(hit({ chip }))).toBe(true);
    expect(startAbout(hit(), r.deps)).toBe(false);
    expect(startAbout(hit({ chip, workspaceId: "removed" }), r.deps)).toBe(false);
    expect(r.did).toEqual([]);
  });
});

it("routes a Work search to the answering host and refuses another job with the same ID", async () => {
  const { publishSearchFrame } = await import("../../oneDocket/features/search/bridge");
  const { setWorkOn } = await import("../../lib/workSwitch");
  const { registry } = await import("../../lib/connection");
  const { workspaceStore } = await import("../../lib/tcserver/workspaces");
  const navigate = vi.fn();
  const openThread = vi.fn();
  const r = rig();
  const job = r.deps.workspace("purdue")!;
  const status = vi.spyOn(registry, "statusOf").mockReturnValue({ transport: "open", lastHello: { caps: ["approve"] } } as never);
  const catalog = vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ loaded: true, projects: [], workspaces: [job] } as never);
  setWorkOn("box", true);
  setWorkOn("mac", true);
  publishSearchFrame({ navigate, openThread } as never);
  try {
    expect(await openHit(hit(), "mac", r.deps)).toBe("gone");
    expect(navigate).not.toHaveBeenCalled();
    expect(await openHit(hit(), "box", r.deps)).toBe("opened");
    expect(navigate).toHaveBeenCalledWith({ version: 1, kind: "page", target: { host: "box", workspaceId: "purdue" }, page: { view: "mail", mail: "m1" } });
    expect(await openHit(hit({ open: { to: "thread", sessionId: "target", seq: 32 } }), "box", r.deps)).toBe("opened");
    expect(openThread).toHaveBeenCalledWith({ host: "box", sessionId: "target" }, 32);
  } finally {
    publishSearchFrame(null);
    status.mockRestore();
    catalog.mockRestore();
    setWorkOn("mac", false);
    setWorkOn("box", false);
  }
});
