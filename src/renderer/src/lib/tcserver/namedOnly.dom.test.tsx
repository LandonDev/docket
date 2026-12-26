// @vitest-environment jsdom
/**
 * A thread that is here only because something named it: an answer that changes nothing tells nobody, and it is read by
 * its id and in no list until its archive is listed, its host speaks of it or he opens it.
 */
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../highlight", () => ({ highlightCode: () => Promise.resolve(null) }));

import { chipThreadsOf, stripHolds } from "../../chrome/ShellTitleBar";
import { columnHolds } from "../../chrome/WorkspaceSessions";
import { AgentTranscript } from "../../surfaces/AgentTranscript";
import { FakeMetaLink, wireMeta } from "../../test/fakeMetaLink";
import { tempcodeMailKit, useTempcodeMailKit } from "../../work/mail/kit";
import { archivedWatch, useArchivedThreads } from "../../work/shell/WorkColumnRows";
import { applyTouch, useBusyKey, useWritingKey, watchPane } from "../../work/watch/touches";
import { registry } from "../connection";
import { badgePasses, installDockBadge } from "../dockBadge";
import { useMasterIds } from "../masterThread";
import { sessionPrefetch } from "../sessionPrefetch";
import { loadLastSeen, subscribeLastSeen } from "../sessionSeen";
import { buildHeaderModel, headerOrder } from "../threadHeaderModel";
import { useSessionById } from "../threads/agents";
import { groupWorkspaceSessions } from "../workspaceSessions";
import type { Block } from "../session";
import { installReadMarks } from "../../stores/subscriptions";
import { answersFor } from "../threadServers";
import { threadMentionsInRows } from "../threadMentions";
import { installLaunchMirrorWriter } from "./launchMirror";
import { useSessionMetasDerived, useSessionMetasWhere } from "./metaSelect";
import { sessionStore, useSessionMetas } from "./store";
import type { SessionMeta } from "./types";

(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

type Wire = Omit<SessionMeta, "environmentId">;

/** A host that lists no archived thread but by id, by project or whole; `size` answers a page of that many at a time, as a far one does. */
class PagedLink extends FakeMetaLink {
  features = ["list.ids"];
  archived: Wire[] = [];
  asks: string[][] = [];
  constructor(private size = 0) {
    super();
  }
  override request<T>(method: string, params?: { archived?: boolean; ids?: string[]; projectId?: string; cursor?: string }): Promise<T> {
    if (method !== "session.list" || !params?.archived) return super.request(method);
    if (params.ids && !params.cursor) this.asks.push(params.ids);
    const rows = this.archived.filter((m) => (params.ids ? params.ids.includes(m.id) : !params.projectId || m.projectId === params.projectId));
    if (!this.size) return Promise.resolve(rows as T);
    const at = Number(params.cursor ?? 0);
    const next = at + this.size;
    // A page is a frame of its own, so what it tells is heard before the next one lands.
    return new Promise((done) => setTimeout(() => done({ sessions: rows.slice(at, next), cursor: next < rows.length ? String(next) : null } as T), 20));
  }
}

const old = (id: string, over: Partial<SessionMeta> = {}): Wire => wireMeta(id, { archived: true, status: "idle", projectId: "p", ...over });
let link: PagedLink;
const start = async (size = 0): Promise<void> => {
  link = new PagedLink(size);
  link.metas = [wireMeta("live0001", { status: "idle", projectId: "p" })];
  link.archived = [old("named001"), old("named002"), old("master01", { isMaster: true }), old("shelf001"), old("elsewhere", { projectId: "q" })];
  sessionStore.attach(link);
  await sessionStore.ready();
};
beforeEach(() => start());
afterEach(() => {
  cleanup();
  sessionStore.reset();
  vi.restoreAllMocks();
});

// Past the rest a host has between two asks, and the frame its answer is told in.
const settle = async (): Promise<void> => {
  await act(() => new Promise((done) => setTimeout(done, 180)));
};
const name = async (...ids: string[]): Promise<void> => {
  await act(() => sessionStore.namedBy("local", ids));
  await settle();
};
/** How often the store tells, and the archived rows of project `p` each tell shows the rail. */
function listen(): { tells: number; seen: string[][]; off: () => void } {
  const keep = columnHolds("w", [{ id: "p", workspaceId: "w", cwd: "/p" }] as never, [{ id: "w", path: "/w" }] as never);
  const out = { tells: 0, seen: [] as string[][], off: () => {} };
  out.off = sessionStore.onMetaChange(() => {
    out.tells++;
    out.seen.push(sessionStore.metas().filter((m) => m.archived && keep(m)).map((m) => m.id));
  });
  return out;
}

describe.each([["whole", 0], ["a page at a time", 1]])("an answer by id, %s", (_, size) => {
  beforeEach(async () => {
    sessionStore.reset();
    await start(size);
  });

  it("tells nobody when no thread has the id, and the name is settled all the same", async () => {
    const heard = listen();
    let found: SessionMeta | null | undefined;
    await act(async () => void (found = await sessionStore.named("nobody01")));
    await settle();
    expect(found).toBeNull();
    expect(heard.tells).toBe(0);
    expect(sessionStore.everyHostListed("nobody01")).toBe(true);
    await act(async () => void sessionStore.hold(["nobody01"]));
    await settle();
    expect(link.asks).toEqual([["nobody01"]]);
    heard.off();
  });

  it("tells nobody when the row is the one held, and tells of one that is gone", async () => {
    await name("named001");
    const off = sessionStore.hold(["named001", "named002"]);
    await settle();
    // The host lists whole again: what it answered by id is asked for once more.
    const heard = listen();
    link.asks = [];
    await act(() => sessionStore.resync(link));
    const relisted = heard.tells;
    await settle();
    expect(link.asks).toEqual([["named001", "named002"]]);
    expect(heard.tells).toBe(relisted);
    link.archived = link.archived.filter((m) => m.id !== "named002");
    await act(() => sessionStore.resync(link));
    const again = heard.tells;
    await settle();
    expect(sessionStore.metaOf("named002")).toBeNull();
    expect(heard.tells).toBe(again + 1);
    off();
    heard.off();
  });

  it("is never counted as archived, not between two pages either", async () => {
    const heard = listen();
    await name("named001", "named002", "master01");
    expect(sessionStore.metaOf("master01")).not.toBeNull();
    expect(heard.tells).toBeGreaterThan(0);
    expect(heard.seen.flat()).toEqual([]);
    heard.off();
  });
});

it("a computer that joins after the rest answered is asked too", async () => {
  await name("faraway1");
  const far = new PagedLink();
  far.environmentId = "far";
  far.archived = [old("faraway1")];
  const off = sessionStore.hold(["faraway1"]);
  await act(async () => void sessionStore.attach(far));
  await waitFor(() => expect(sessionStore.metaOf("faraway1")?.environmentId).toBe("far"));
  off();
});

describe("the title bar", () => {
  const scope = { project: "p" } as const;
  const strip = () => {
    let draws = 0;
    const keep = stripHolds(scope, "");
    const view = renderHook(() => (draws++, useSessionMetasWhere(keep).map((m) => m.id)));
    return { shown: () => view.result.current, draws: () => draws };
  };

  it("neither draws again nor shows a named archived master, or a named thread of its project, until the archive is listed", async () => {
    const bar = strip();
    const masters = renderHook(() => useMasterIds());
    const before = bar.draws();
    const ids = masters.result.current;
    await name("master01", "named001");
    expect(sessionStore.metaOf("master01")?.isMaster).toBe(true);
    expect(bar.draws()).toBe(before);
    expect(bar.shown()).toEqual(["live0001"]);
    expect(masters.result.current).toBe(ids);
    await act(() => sessionStore.ensureArchived("local", "p"));
    expect(bar.shown()).toEqual(expect.arrayContaining(["live0001", "master01", "named001", "shelf001"]));
    expect(masters.result.current.has("master01")).toBe(true);
  });
});

describe("the lists", () => {
  const listed = (): string[] => sessionStore.metas().filter((m) => m.archived).map((m) => m.id);
  const wire = (id: string): Wire => link.archived.find((m) => m.id === id)!;

  it("are the same array while only named threads land, change or go, and nobody who reads them draws again", async () => {
    link.archived.push(old("helper01", { parentId: "live0001" }), old("batch001", { masterId: "live0001" }));
    let draws = 0;
    renderHook(() => (draws++, useSessionMetas()));
    const all = sessionStore.metas();
    const drawn = draws;
    let kept = 0;
    const where = renderHook(() => useSessionMetasWhere((useState(() => () => (kept++, true)))[0]));
    const rows = where.result.current;
    const other = renderHook(() => useSessionMetasDerived(useState(() => (metas: SessionMeta[]) => (kept++, metas.length))[0], Object.is));
    kept = 0;
    const off = sessionStore.hold(["named001", "named002", "helper01", "batch001"]);
    await settle();
    expect(sessionStore.metaOf("named001")?.title).toBe(wire("named001").title);
    expect(sessionStore.metas()).toBe(all);
    // Not one look at the rows they keep.
    expect(kept).toBe(0);
    expect(other.result.current).toBe(1);
    expect(sessionStore.metasNamed().map((m) => m.id).sort()).toEqual(["batch001", "helper01", "live0001", "named001", "named002"]);
    expect(sessionStore.childrenOf("live0001")).toEqual([]);
    expect(sessionStore.threadsOf("live0001")).toEqual([]);
    // Another title, and one gone: a host that lists whole is asked by name once more.
    link.archived = link.archived.filter((m) => m.id !== "named002").map((m) => (m.id === "named001" ? { ...m, title: "Named anew" } : m));
    await act(() => sessionStore.resync(link));
    await settle();
    expect(sessionStore.metaOf("named001")?.title).toBe("Named anew");
    expect(sessionStore.metaOf("named002")).toBeNull();
    expect(sessionStore.metas()).toBe(all);
    expect(where.result.current).toBe(rows);
    expect(draws).toBe(drawn);
    off();
  });

  it("have their read marks to themselves: a name that lands moves none, and a thread's own counts once it is listed or opened", async () => {
    const read = { updatedAt: 9e12, readAt: 9e12 } as Partial<SessionMeta>;
    link.archived = [old("named001", read), old("named002", read), old("elsewhere", { projectId: "q", ...read })];
    const uninstall = installReadMarks();
    const heard = vi.fn();
    const off = subscribeLastSeen(heard);
    const seen = loadLastSeen();
    await name("named001", "named002", "elsewhere");
    expect(sessionStore.metaOf("named001")?.title).toBe(wire("named001").title);
    expect(heard).not.toHaveBeenCalled();
    expect(loadLastSeen()).toBe(seen);
    // Listed with its project's archive: its mark, and no other's.
    await act(() => sessionStore.ensureArchived("local", "p"));
    expect(loadLastSeen()).toMatchObject({ named001: 9e12, named002: 9e12 });
    expect(loadLastSeen()).not.toHaveProperty("elsewhere");
    // Opened: at once, not when the archive behind it comes.
    void sessionStore.ensureLoaded("elsewhere", "pane").catch(() => undefined);
    expect(loadLastSeen()).toMatchObject({ elsewhere: 9e12 });
    await settle();
    off();
    uninstall();
  });

  it("are not counted for the Dock again when a name lands, and are once its thread is listed", async () => {
    link.archived = [old("named001")];
    // No desktop behind this page takes the number.
    vi.spyOn(console, "error").mockImplementation(() => {});
    const uninstall = installDockBadge(true);
    await settle();
    const counted = badgePasses();
    expect(counted).toBeGreaterThan(0);
    await name("named001");
    expect(sessionStore.metaOf("named001")).not.toBeNull();
    expect(badgePasses()).toBe(counted);
    await act(() => sessionStore.ensureArchived("local"));
    expect(badgePasses()).toBe(counted + 1);
    uninstall();
  });

  it("give a thread its read mark at once when a tab opens on it", async () => {
    link.archived = [old("named001", { updatedAt: 9e12, readAt: 9e12 } as Partial<SessionMeta>)];
    const uninstall = installReadMarks();
    await name("named001");
    expect(loadLastSeen()).not.toHaveProperty("named001");
    act(() => sessionStore.mutate((open) => [...open, sessionStore.get("named001")!]));
    expect(loadLastSeen()).toMatchObject({ named001: 9e12 });
    await settle();
    uninstall();
  });

  it("take a named thread in at once when he opens it, by a tab or a pane, and list its host's archive behind it", async () => {
    await name("master01", "named001");
    expect(listed()).toEqual([]);
    const bar = renderHook(() => useSessionMetasWhere(useState(() => stripHolds({ project: "elsewhere" }, "master01"))[0]).map((m) => m.id));
    const masters = renderHook(() => useMasterIds());
    act(() => sessionStore.mutate((open) => [...open, sessionStore.get("master01")!]));
    expect(listed()).toEqual(["master01"]);
    expect(bar.result.current).toContain("master01");
    expect(masters.result.current.has("master01")).toBe(true);
    void sessionStore.ensureLoaded("named001", "pane").catch(() => undefined);
    expect(listed().sort()).toEqual(["master01", "named001"]);
    await settle();
    expect(listed().sort()).toEqual(["elsewhere", "master01", "named001", "named002", "shelf001"]);
  });

  it("take in one restored from the archive, by a push, a list after a cut and an answer by name, and tell of it as new", async () => {
    const added: string[] = [];
    const off = sessionStore.onSessionAdded((meta) => void added.push(meta.id));
    const held = sessionStore.hold(["named001", "named002", "shelf001"]);
    await settle();
    act(() => link.push({ push: "session", session: { ...wire("named001"), archived: false } } as never));
    expect(sessionStore.metas().map((m) => m.id)).toContain("named001");
    expect(added).toEqual(["named001"]);
    // Restored while the socket was down: the live list has it.
    link.metas = [...link.metas, { ...wire("named001"), archived: false }, { ...wire("named002"), archived: false }];
    link.archived = link.archived.filter((m) => m.id !== "named002").map((m) => (m.id === "shelf001" ? { ...m, archived: false } : m));
    await act(() => sessionStore.resync(link));
    expect(sessionStore.metas().map((m) => m.id)).toEqual(expect.arrayContaining(["named001", "named002"]));
    await settle();
    expect(sessionStore.metas().find((m) => m.id === "shelf001")?.archived).toBe(false);
    held();
    off();
  });

  it("let go of one its computer drops though another names it in the same frame, and so does the next launch", async () => {
    await act(() => sessionStore.ensureArchived("local", "p"));
    const far = new PagedLink();
    far.environmentId = "far";
    far.archived = [{ ...wire("shelf001"), updatedAt: Date.now() }];
    await act(async () => void sessionStore.attach(far));
    await settle();
    const kept = new Set<string>();
    const offMirror = installLaunchMirrorWriter({
      sessions: sessionStore,
      catalog: { subscribe: () => () => {}, getSnapshot: () => ({ workspaces: [], projects: [] }) },
      write: ({ environmentId, upserts = [], removed = [] }) => {
        for (const row of upserts) kept.add(`${environmentId} ${row.id}`);
        for (const id of removed) kept.delete(`${environmentId} ${id}`);
      },
      delayMs: 1,
      doc: null,
    });
    act(() => link.push({ push: "session", session: { ...wire("shelf001"), updatedAt: Date.now() } } as never));
    await settle();
    const rows = renderHook(() => useSessionMetasWhere(useState(() => (meta: SessionMeta) => meta.projectId === "p")[0]).map((m) => m.id));
    expect(rows.result.current).toContain("shelf001");
    expect(kept).toContain("local shelf001");
    let tells = 0;
    const off = sessionStore.onMetaChange(() => void tells++);
    await act(async () => {
      link.push({ push: "session-removed", sessionIds: ["shelf001"] } as never);
      await sessionStore.namedBy("far", ["shelf001"]);
      expect(tells).toBe(0);
    });
    await settle();
    expect(tells).toBe(1);
    expect(sessionStore.metaOf("shelf001")?.environmentId).toBe("far");
    expect(rows.result.current).not.toContain("shelf001");
    expect([...kept].filter((row) => row.endsWith("shelf001"))).toEqual([]);
    off();
    offMirror();
  });

  it("hold a tab restored on its id alone once a name's answer brings it", async () => {
    sessionStore.provisional("named001", "local");
    link.archived = [old("helper01", { parentId: "named001" }), old("named001")];
    // The answer brings the family: the tab's thread is in it.
    vi.spyOn(link, "request").mockImplementationOnce(() => Promise.resolve(link.archived as never));
    await name("helper01");
    expect(sessionStore.metaOf("helper01")).not.toBeNull();
    expect(listed()).toEqual(["named001"]);
  });

  it("take none in for a hover, a tab warmed at boot or a row that quotes it, and do for a pane opened on it", async () => {
    await name("named001", "named002");
    const all = sessionStore.metas();
    const asked = vi.spyOn(link, "request");
    const lists = () => asked.mock.calls.filter(([method]) => method === "session.list");
    await act(async () => sessionPrefetch.request("named001"));
    await act(() => sessionStore.ensureLoaded("named001", "boot"));
    renderHook(() => useSessionById("named002", { drawn: false }));
    await waitFor(() => expect([sessionStore.get("named001")?.loaded, sessionStore.get("named002")?.loaded]).toEqual([true, true]));
    await settle();
    expect(sessionStore.metas()).toBe(all);
    expect(lists()).toEqual([]);
    // Loaded already, by the row that quotes it.
    renderHook(() => useSessionById("named002", { opened: true }));
    expect(listed()).toEqual(["named002"]);
    expect(lists()).toHaveLength(1);
  });

  it("keep a live or listed thread whichever answer comes first, and a named one stays out over a cut", async () => {
    // Listed first, then named with another title.
    await act(() => sessionStore.ensureArchived("local", "p"));
    const before = listed();
    // Its archive is here: one a name brings is in the lists too.
    link.archived.push(old("later001"));
    await name("later001");
    expect(listed()).toContain("later001");
    link.archived = link.archived.map((m) => ({ ...m, title: `${m.title} again` }));
    // The answer by name also says "archived" of a live thread, from before it was restored.
    link.archived.push(old("live0001"));
    vi.spyOn(link, "request").mockImplementationOnce(() => Promise.resolve(link.archived as never));
    await name("elsewhere");
    expect(sessionStore.metas().map((m) => m.id)).toContain("live0001");
    expect(listed()).toEqual(expect.arrayContaining(before));
    expect(listed()).not.toContain("elsewhere");
    await act(() => sessionStore.resync(link));
    await settle();
    expect(sessionStore.metaOf("elsewhere")).not.toBeNull();
    expect(listed()).not.toContain("elsewhere");
    // Named first, then listed.
    await act(() => sessionStore.ensureArchived("local"));
    expect(listed()).toContain("elsewhere");
  });
});

it("a live thread whose archived master is named stays where it was in the left column and the title bar", async () => {
  const projects = [{ id: "p", workspaceId: "w", environmentId: "local", name: "P", cwd: "/p" }] as never[];
  const workspaces = [{ id: "w", environmentId: "local", name: "W", path: "/w" }] as never[];
  link.metas = [wireMeta("live0001", { status: "idle", projectId: "p" }), wireMeta("batch001", { status: "idle", projectId: "p", masterId: "master01" }), wireMeta("chat0001", { status: "idle", projectId: "p" })];
  await act(() => sessionStore.resync(link));
  const column = renderHook(() => useSessionMetasWhere(useState(() => columnHolds("w", projects, workspaces))[0]));
  const bar = renderHook(() => useSessionMetasWhere(useState(() => stripHolds({ project: "p" }, "batch001"))[0]));
  const places = () => {
    const groups = groupWorkspaceSessions(column.result.current, projects, workspaces, "w", {});
    const threads = chipThreadsOf(bar.result.current, []);
    const model = buildHeaderModel({ threads, tabs: [{ id: "tab", sessionIds: ["batch001"] }], scope: { project: "p" }, activeTabId: "tab", lastSeen: {}, planReady: {} });
    return { cards: groups.projects.map((card) => [card.project.id, card.threads.map((row) => row.id)]), chips: headerOrder(model).map((chip) => chip.id) };
  };
  const before = places();
  expect(before.cards).toEqual([["p", expect.arrayContaining(["batch001", "chat0001", "live0001"])]]);
  expect(before.chips).toContain("batch001");
  await name("master01");
  expect(sessionStore.metaOf("master01")?.isMaster).toBe(true);
  expect(places()).toEqual(before);
});

it("a named thread joins the counts when every archive is listed, though its own row says nothing new", async () => {
  const keep = columnHolds("w", [{ id: "p", workspaceId: "w", cwd: "/p" }] as never, [{ id: "w", path: "/w" }] as never);
  link.archived = [old("named001"), old("elsewhere", { projectId: "q" })];
  const rail = renderHook(() => useSessionMetasWhere(keep).filter((m) => m.archived).map((m) => m.id));
  await name("named001");
  expect(rail.result.current).toEqual([]);
  await act(() => sessionStore.ensureArchived("local"));
  expect(rail.result.current).toEqual(["named001"]);
});

it("a thread its host spoke of itself stays counted when its family is named, and one named first counts from that word on", async () => {
  const known = (): string[] => sessionStore.metas().filter((m) => m.archived).map((m) => m.id);
  act(() => link.push({ push: "session", session: old("shelf001") } as never));
  await settle();
  expect(known()).toEqual(["shelf001"]);
  // The answer brings the family: the pushed thread is in it.
  link.archived = [old("named001", { parentId: "shelf001" }), old("shelf001")];
  vi.spyOn(link, "request").mockImplementationOnce(() => Promise.resolve(link.archived as never));
  await name("named001");
  expect(sessionStore.metaOf("named001")).not.toBeNull();
  expect(known()).toEqual(["shelf001"]);
  act(() => link.push({ push: "session", session: old("named001", { title: "Named again" }) } as never));
  await settle();
  expect(known()).toEqual(["shelf001", "named001"]);
});

it("a job's archived list, a master's servers and the next launch leave a named thread out", async () => {
  const now = Date.now();
  link.archived = [old("named001", { scope: "work", workspaceId: "w", projectId: null, updatedAt: now }), old("batch001", { masterId: "live0001", projectId: "q", updatedAt: now })];
  const list = archivedWatch("w");
  const offList = list.subscribe(() => {});
  const written: string[] = [];
  const offMirror = installLaunchMirrorWriter({
    sessions: sessionStore,
    catalog: { subscribe: () => () => {}, getSnapshot: () => ({ workspaces: [], projects: [] }) },
    write: (write) => void written.push(...(write.upserts ?? []).map((row) => row.id)),
    delayMs: 1,
    doc: null,
  });
  await name("named001", "batch001");
  expect(sessionStore.metaOf("batch001")?.masterId).toBe("live0001");
  expect(list.snapshot()).toBe("");
  expect(answersFor("live0001").map((m) => m.id)).toEqual(["live0001"]);
  expect(written).toEqual(["live0001"]);
  await act(() => sessionStore.ensureArchived("local"));
  await settle();
  expect(list.snapshot()).toBe("named001");
  expect(answersFor("live0001").map((m) => m.id)).toEqual(["live0001", "batch001"]);
  expect([...written].sort()).toEqual(["batch001", "live0001", "named001"]);
  offList();
  offMirror();
});

describe("Work's readers draw nothing for a thread that is only named", () => {
  const work = { scope: "work", workspaceId: "w", projectId: null } as Partial<SessionMeta>;
  const wireOf = (id: string): Wire => link.archived.find((m) => m.id === id)!;
  const drawn = <T,>(use: () => T): { count: () => number; now: () => T } => {
    let draws = 0;
    const { result } = renderHook(() => (draws++, use()));
    return { count: () => draws, now: () => result.current };
  };
  beforeEach(() => void (link.archived = [old("named001", work), old("named002", work)]));

  it("a column's archived list", async () => {
    const list = drawn(() => useArchivedThreads({ scope: "w", environmentIds: [] }).ids);
    const before = list.count();
    await name("named001");
    expect(sessionStore.metaOf("named001")).not.toBeNull();
    expect(list.count()).toBe(before);
    await act(() => sessionStore.ensureArchived("local"));
    await settle();
    expect(list.now()).toHaveLength(2);
  });

  it("the mail screens, but for the thread that wrote a draft on them, once", async () => {
    const label = () => tempcodeMailKit.originLabel!({ origin: { app: "tempcode", threadId: "named001" } } as never);
    const mail = drawn(useTempcodeMailKit);
    expect(label()?.name).toBeUndefined();
    const before = mail.count();
    await name("named002");
    expect(sessionStore.metaOf("named002")).not.toBeNull();
    // The writer was asked for with it, and is a name on these screens.
    expect(label()?.name).toBe(sessionStore.metaOf("named001")!.title);
    expect(mail.count()).toBe(before + 1);
    link.archived.push(old("named003", work));
    await name("named003");
    expect(sessionStore.metaOf("named003")).not.toBeNull();
    expect(mail.count()).toBe(before + 1);
  });

  it("the marks of agents at work, though the thread named is the one that left them", async () => {
    vi.spyOn(registry, "linkOf").mockReturnValue({ request: async () => ({ pane: "live0001", names: [] }) } as never);
    let off = (): void => {};
    await act(async () => void (off = watchPane("local", "live0001")));
    const marks = drawn(() => [useBusyKey("local", "live0001"), useWritingKey("local", "live0001")]);
    act(() => applyTouch("local", { push: "work.touch", pane: "live0001", by: "named001", ref: "r1", item: "i1", effect: "write", seq: 1, at: Date.now() } as never));
    await settle();
    const before = marks.count();
    await name("named001", "named002");
    expect(sessionStore.metaOf("named001")).not.toBeNull();
    expect(marks.count()).toBe(before);
    // The same agent at work is news to them.
    act(() => link.push({ push: "session", session: { ...wireOf("named001"), status: "running" } } as never));
    await settle();
    expect(marks.now()).toEqual([expect.stringContaining("named001"), "i1"]);
    act(() => off());
  });
});

describe("a long chat's names", () => {
  const row = (n: number, id: string): Block => ({ id: `b${n}`, role: "user", text: `Turn ${n} is @thread:${id}`, seq: n }) as Block;

  it("are asked for in one go, for the rows that are loaded and no others", async () => {
    const rows = Array.from({ length: 60 }, (_, n) => row(n, `mention${String(n).padStart(2, "0")}`));
    const mentions = (from: number, to: number) => rows.slice(from, to).map((_, n) => `mention${String(from + n).padStart(2, "0")}`);
    const view = render(<AgentTranscript sessionId="live0001" blocks={rows.slice(40)} visible />);
    await settle();
    expect(link.asks).toHaveLength(1);
    expect([...link.asks[0]!].sort()).toEqual(mentions(40, 60));
    // Older rows land: theirs are asked for, and nothing twice.
    view.rerender(<AgentTranscript sessionId="live0001" blocks={rows.slice(20)} visible />);
    await settle();
    expect(link.asks).toHaveLength(2);
    expect([...link.asks[1]!].sort()).toEqual(mentions(20, 40));
  });

  it("stay wanted after ten more pages of rows: a computer that joins late is asked for the first ones too", async () => {
    const rows = Array.from({ length: 110 }, (_, n) => row(n, `mention${String(n).padStart(3, "0")}`));
    const view = render(<AgentTranscript sessionId="live0001" blocks={rows.slice(100)} visible />);
    for (let from = 90; from >= 0; from -= 10) view.rerender(<AgentTranscript sessionId="live0001" blocks={rows.slice(from)} visible />);
    await settle();
    const far = new PagedLink();
    far.environmentId = "far";
    far.archived = [old("mention109"), old("mention000")];
    await act(async () => void sessionStore.attach(far));
    await waitFor(() => expect(sessionStore.metaOf("mention109")?.environmentId).toBe("far"));
    expect(sessionStore.metaOf("mention000")?.environmentId).toBe("far");
  });

  it("are read once a row, and a streamed word costs a look at each row at most", () => {
    const long = Array.from({ length: 5_000 }, (_, n) => row(n, `mention${n % 50}`));
    const seen = new WeakSet<object>();
    const first0 = performance.now();
    expect(threadMentionsInRows(long, seen)).toHaveLength(50);
    const whole = performance.now() - first0;
    const from = performance.now();
    for (let word = 0; word < 100; word++) threadMentionsInRows([...long.slice(0, -1), row(4_999, "mention1")], seen);
    const each = (performance.now() - from) / 100;
    if (process.env.SAY_MS) console.log(`5,000 rows: first ${whole.toFixed(2)} ms, a streamed word ${each.toFixed(3)} ms`);
    expect(each).toBeLessThan(whole + 5);

    const read = new WeakSet<object>();
    const first = row(1, "named001");
    expect(threadMentionsInRows([first, row(2, "named001")], read)).toEqual(["named001"]);
    expect(threadMentionsInRows([row(0, "named002"), first], read)).toEqual(["named002"]);
  });
});
