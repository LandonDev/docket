import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hydrateFromLaunchMirror, installLaunchMirrorWriter, sameSummary, summarize, type WriterCatalogSource, type WriterSessionSource } from "./launchMirror";
import { writeLaunchMirror } from "../native";
import { registry } from "../connection";
import { sessionStore } from "./store";
import { workspaceStore } from "./workspaces";
import { MIRROR_ARCHIVED_KEEP_MS, MIRROR_MAX_SESSIONS, parseMirrorWrite, type MirrorCursor, type MirrorWrite } from "@server/shared/launchMirror";
import type { ProjectMeta, SessionMeta, WorkspaceMeta } from "./types";

function meta(over: Partial<SessionMeta> = {}): SessionMeta {
  return {
    environmentId: "local",
    id: "s1",
    parentId: null,
    projectId: null,
    workspaceId: null,
    threadType: "chat",
    planPath: null,
    provider: "claude",
    model: "claude-sonnet-5-5",
    reasoning: "medium",
    agentType: "implementer",
    title: "thread",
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

class Sessions implements WriterSessionSource {
  rows: SessionMeta[] = [];
  listed: string[] = [];
  cursors = new Map<string, MirrorCursor>();
  private listeners = new Set<() => void>();
  onMetaChange(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  metas(): SessionMeta[] {
    return this.rows;
  }
  cursorOf(id: string): MirrorCursor | null {
    return this.cursors.get(id) ?? null;
  }
  listedEnvironmentIds(): string[] {
    return this.listed;
  }
  change(): void {
    for (const l of this.listeners) l();
  }
}

class Catalog implements WriterCatalogSource {
  workspaces: WorkspaceMeta[] = [];
  projects: ProjectMeta[] = [];
  private listeners = new Set<() => void>();
  subscribe(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  getSnapshot() {
    return { workspaces: this.workspaces, projects: this.projects };
  }
  change(): void {
    for (const l of this.listeners) l();
  }
}

const ws = (id: string, environmentId: string): WorkspaceMeta =>
  ({ id, environmentId, name: id, path: `/${id}`, git: false, createdAt: 1 }) as unknown as WorkspaceMeta;

let sessions: Sessions;
let catalog: Catalog;
let writes: MirrorWrite[];
let off: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  sessions = new Sessions();
  catalog = new Catalog();
  writes = [];
  off = () => {};
});
afterEach(() => {
  off();
  vi.useRealTimers();
});

const install = (delayMs = 100) => {
  off = installLaunchMirrorWriter({ sessions, catalog, write: (w) => writes.push(w), delayMs });
};

describe("summarize", () => {
  it("drops the transient fields and keeps the rest, environment included", () => {
    const s = summarize(
      meta({
        activity: "Editing x.ts",
        activityKind: "edit",
        background: { tasks: [], agents: ["c"], batch: null, watchingSince: 5 },
        tasks: { done: 1, total: 3 },
      }),
    );
    expect(s).not.toHaveProperty("activity");
    expect(s).not.toHaveProperty("activityKind");
    expect(s).not.toHaveProperty("background");
    expect(s.environmentId).toBe("local");
    expect(s.tasks).toEqual({ done: 1, total: 3 });
  });
});

describe("installLaunchMirrorWriter", () => {
  it("writes nothing for a host that has not listed", () => {
    sessions.rows = [meta({ environmentId: "box", id: "a" })];
    install();
    vi.advanceTimersByTime(200);
    expect(writes).toEqual([]);
  });

  it("the first write for a listed host is full, with its cursor and lists; nothing is written again while nothing changes", () => {
    sessions.rows = [meta({ id: "a", activity: "Editing" }), meta({ id: "b" }), meta({ environmentId: "box", id: "c" })];
    sessions.listed = ["local"];
    sessions.cursors.set("local", { seq: 4, generation: "g" });
    catalog.workspaces = [ws("w1", "local"), ws("w2", "box")];
    install();
    vi.advanceTimersByTime(100);
    expect(writes).toHaveLength(1);
    const [w] = writes;
    expect(w.environmentId).toBe("local");
    expect(w.full).toBe(true);
    expect(w.upserts?.map((s) => s.id)).toEqual(["a", "b"]);
    expect(w.upserts?.[0]).not.toHaveProperty("activity");
    expect(w.cursor).toEqual({ seq: 4, generation: "g" });
    expect(w.workspaces).toEqual([catalog.workspaces[0]]);
    expect(w.projects).toEqual([]);
    sessions.change();
    vi.advanceTimersByTime(200);
    expect(writes).toHaveLength(1);
  });

  it("a far computer's first write names its environment, so the next launch paints it; no other write does (C4)", () => {
    const far = { id: "env_mini", name: "Mac mini", routes: [{ url: "wss://box.example/ws", kind: "tunnel" as const }], via: "env_box" };
    sessions.rows = [meta({ environmentId: "env_mini", id: "m" }), meta({ id: "a" })];
    sessions.listed = ["local", "env_mini"];
    off = installLaunchMirrorWriter({ sessions, catalog, write: (w) => writes.push(w), delayMs: 100, environmentOf: (id) => (id === "env_mini" ? far : null) });
    vi.advanceTimersByTime(100);
    expect(writes.map((w) => [w.environmentId, w.environment ?? null])).toEqual([["local", null], ["env_mini", far]]);
    sessions.rows = [meta({ environmentId: "env_mini", id: "m", title: "renamed" }), meta({ id: "a" })];
    sessions.change();
    vi.advanceTimersByTime(100);
    expect(writes.slice(2).map((w) => [w.environmentId, w.environment ?? null])).toEqual([["env_mini", null]]);
  });

  it("later writes carry only the rows whose meta object changed and the ids that left", () => {
    const a = meta({ id: "a" });
    const b = meta({ id: "b" });
    sessions.rows = [a, b];
    sessions.listed = ["local"];
    install();
    vi.advanceTimersByTime(100);
    sessions.rows = [{ ...a, title: "renamed", updatedAt: 9 }];
    sessions.change();
    vi.advanceTimersByTime(100);
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual({ environmentId: "local", upserts: [summarize({ ...a, title: "renamed", updatedAt: 9 })], removed: ["b"] });
  });

  it("coalesces a burst of changes into one write after the quiet period", () => {
    sessions.listed = ["local"];
    sessions.rows = [meta({ id: "a" })];
    install(100);
    for (let i = 0; i < 8; i++) {
      sessions.rows = [meta({ id: "a", updatedAt: i })];
      sessions.change();
      vi.advanceTimersByTime(10);
    }
    expect(writes).toHaveLength(0);
    vi.advanceTimersByTime(100);
    expect(writes).toHaveLength(1);
    expect(writes[0].upserts?.[0].updatedAt).toBe(7);
  });

  it("a cursor move alone is written; a catalog change alone is written; each host separately", () => {
    sessions.listed = ["local", "box"];
    sessions.rows = [meta({ id: "a" }), meta({ environmentId: "box", id: "b" })];
    install();
    vi.advanceTimersByTime(100);
    expect(writes.map((w) => w.environmentId).sort()).toEqual(["box", "local"]);
    sessions.cursors.set("box", { seq: 2, generation: "g" });
    sessions.change();
    vi.advanceTimersByTime(100);
    expect(writes).toHaveLength(3);
    expect(writes[2]).toEqual({ environmentId: "box", cursor: { seq: 2, generation: "g" } });
    catalog.workspaces = [ws("w1", "local")];
    catalog.change();
    vi.advanceTimersByTime(100);
    expect(writes).toHaveLength(4);
    expect(writes[3]).toEqual({ environmentId: "local", workspaces: catalog.workspaces });
  });

  it("flushes a pending write at once when the page hides, and stops after teardown", () => {
    const listeners = new Set<() => void>();
    const doc = {
      visibilityState: "visible" as DocumentVisibilityState,
      addEventListener: (_: string, l: () => void) => listeners.add(l),
      removeEventListener: (_: string, l: () => void) => listeners.delete(l),
    };
    sessions.listed = ["local"];
    sessions.rows = [meta({ id: "a" })];
    off = installLaunchMirrorWriter({ sessions, catalog, write: (w) => writes.push(w), delayMs: 1_000, doc });
    doc.visibilityState = "hidden";
    for (const l of listeners) l();
    expect(writes).toHaveLength(1);
    off();
    sessions.rows = [];
    sessions.change();
    vi.advanceTimersByTime(2_000);
    expect(writes).toHaveLength(1);
  });

  it("a flush that names its ids visits those alone, and a push of transient fields writes nothing", () => {
    const rows = Array.from({ length: 50 }, (_, i) => meta({ id: `t${i}`, status: "running" }));
    sessions.rows = rows;
    sessions.listed = ["local"];
    const named = new Sessions();
    let reads = 0;
    const byId = () => new Map(sessions.rows.map((m) => [m.id, m]));
    const source: WriterSessionSource = {
      onMetaChange: (l) => named.onMetaChange(l as () => void),
      metas: () => (reads++, sessions.rows),
      metaOf: (id) => byId().get(id) ?? null,
      cursorOf: () => null,
      listedEnvironmentIds: () => sessions.listed,
    };
    let say: ((changes?: { ids: ReadonlySet<string> }) => void) | null = null;
    source.onMetaChange = (l) => ((say = l), () => (say = null));
    off = installLaunchMirrorWriter({ sessions: source, catalog, write: (w) => writes.push(w), delayMs: 100 });
    vi.advanceTimersByTime(100);
    expect(writes).toHaveLength(1);
    reads = 0;
    // A running thread's tool call: activity and background move, nothing the mirror keeps.
    sessions.rows = rows.map((m) => (m.id === "t3" ? { ...m, activity: "Reading a.ts", background: { tasks: [], agents: [], batch: null, watchingSince: null } } : m));
    say!({ ids: new Set(["t3"]) });
    vi.advanceTimersByTime(100);
    expect(writes).toHaveLength(1);
    expect(reads).toBe(0);
    // Its title moves: one upsert, and still no pass over every row.
    sessions.rows = sessions.rows.map((m) => (m.id === "t3" ? { ...m, title: "renamed" } : m));
    say!({ ids: new Set(["t3"]) });
    vi.advanceTimersByTime(100);
    expect(writes).toHaveLength(2);
    expect(writes[1].upserts?.map((u) => u.id)).toEqual(["t3"]);
    expect(reads).toBe(0);
    // It leaves: removed by id.
    sessions.rows = sessions.rows.filter((m) => m.id !== "t3");
    say!({ ids: new Set(["t3"]) });
    vi.advanceTimersByTime(100);
    expect(writes[2].removed).toEqual(["t3"]);
    expect(reads).toBe(0);
  });

  it("drops archived threads older than MIRROR_ARCHIVED_KEEP_MS and caps per host at MIRROR_MAX_SESSIONS, keeping live threads first", () => {
    const now = 100 * MIRROR_ARCHIVED_KEEP_MS;
    const live = Array.from({ length: 1_800 }, (_, i) => meta({ id: `live-${i}`, archived: false, updatedAt: i }));
    const oldArchived = Array.from({ length: 50 }, (_, i) =>
      meta({ id: `old-arch-${i}`, archived: true, updatedAt: now - MIRROR_ARCHIVED_KEEP_MS - 1 - i }),
    );
    const recentArchived = Array.from({ length: 400 }, (_, i) =>
      meta({ id: `new-arch-${i}`, archived: true, updatedAt: now - 10_000 + i }),
    );
    sessions.rows = [...live, ...oldArchived, ...recentArchived];
    sessions.listed = ["local"];
    off = installLaunchMirrorWriter({ sessions, catalog, write: (w) => writes.push(w), delayMs: 100, now: () => now });
    vi.advanceTimersByTime(100);
    expect(writes).toHaveLength(1);
    const upserts = writes[0].upserts ?? [];
    expect(upserts).toHaveLength(MIRROR_MAX_SESSIONS);
    // Every live thread stays, even with tiny updatedAt; old archived are dropped; only the 200 newest recent archived fit.
    expect(upserts.filter((u) => !u.archived)).toHaveLength(1_800);
    expect(upserts.some((u) => u.id.startsWith("old-arch-"))).toBe(false);
    const keptArch = upserts.filter((u) => u.archived).map((u) => u.id);
    expect(keptArch).toHaveLength(200);
    expect(keptArch).toContain("new-arch-399");
    expect(keptArch).not.toContain("new-arch-0");
  });

  it("on an incremental ids flush, newly arrived archived rows that lose the cap produce no IPC write", () => {
    const now = 100 * MIRROR_ARCHIVED_KEEP_MS;
    const rows = Array.from({ length: MIRROR_MAX_SESSIONS }, (_, i) =>
      meta({ id: `a-${i}`, archived: true, updatedAt: now - 5_000 + i }),
    );
    const byId = new Map(rows.map((m) => [m.id, m]));
    let say: ((changes?: { ids: ReadonlySet<string> }) => void) | null = null;
    const source: WriterSessionSource = {
      onMetaChange: (l) => ((say = l), () => (say = null)),
      metas: () => [...byId.values()],
      metaOf: (id) => byId.get(id) ?? null,
      cursorOf: () => null,
      listedEnvironmentIds: () => ["local"],
    };
    off = installLaunchMirrorWriter({ sessions: source, catalog, write: (w) => writes.push(w), delayMs: 100, now: () => now });
    vi.advanceTimersByTime(100);
    expect(writes).toHaveLength(1);
    // Flood 500 older recent-archived rows + 500 expired archived rows: none beat the 2,000 already mirrored.
    const added = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const older = meta({ id: `older-${i}`, archived: true, updatedAt: now - 10_000 - i });
      const expired = meta({ id: `expired-${i}`, archived: true, updatedAt: now - MIRROR_ARCHIVED_KEEP_MS - 1 - i });
      byId.set(older.id, older);
      byId.set(expired.id, expired);
      added.add(older.id);
      added.add(expired.id);
    }
    say!({ ids: added });
    vi.advanceTimersByTime(100);
    expect(writes).toHaveLength(1);
    // A newer archived row beats the oldest mirrored one: one upsert, one removal.
    const fresher = meta({ id: "fresher", archived: true, updatedAt: now });
    byId.set(fresher.id, fresher);
    say!({ ids: new Set([fresher.id]) });
    vi.advanceTimersByTime(100);
    expect(writes).toHaveLength(2);
    expect(writes[1].upserts?.map((u) => u.id)).toEqual(["fresher"]);
    expect(writes[1].removed).toEqual(["a-0"]);
  });

  it("promotes a previously excluded live row when a mirrored row leaves or is archived under the cap", () => {
    const now = 100 * MIRROR_ARCHIVED_KEEP_MS;
    const byId = new Map<string, SessionMeta>();
    for (let i = 0; i < MIRROR_MAX_SESSIONS + 2; i++) {
      const m = meta({ id: `live-${i}`, archived: false, updatedAt: i + 1 });
      byId.set(m.id, m);
    }
    let say: ((changes?: { ids: ReadonlySet<string> }) => void) | null = null;
    const source: WriterSessionSource = {
      onMetaChange: (l) => ((say = l), () => (say = null)),
      metas: () => [...byId.values()],
      metaOf: (id) => byId.get(id) ?? null,
      cursorOf: () => null,
      listedEnvironmentIds: () => ["local"],
    };
    off = installLaunchMirrorWriter({ sessions: source, catalog, write: (w) => writes.push(w), delayMs: 100, now: () => now });
    vi.advanceTimersByTime(100);
    expect(writes).toHaveLength(1);
    expect(writes[0].upserts).toHaveLength(MIRROR_MAX_SESSIONS);
    // live-0 and live-1 were excluded (oldest updatedAt). Archive a mirrored live row: live-1 must be promoted.
    const topId = `live-${MIRROR_MAX_SESSIONS + 1}`;
    byId.set(topId, meta({ id: topId, archived: true, updatedAt: now }));
    say!({ ids: new Set([topId]) });
    vi.advanceTimersByTime(100);
    expect(writes).toHaveLength(2);
    expect(writes[1].upserts?.map((u) => u.id)).toEqual(["live-1"]);
    expect(writes[1].removed).toEqual([topId]);
    // Delete a mirrored live row: live-0 must now be promoted.
    const nextTop = `live-${MIRROR_MAX_SESSIONS}`;
    byId.delete(nextTop);
    say!({ ids: new Set([nextTop]) });
    vi.advanceTimersByTime(100);
    expect(writes).toHaveLength(3);
    expect(writes[2].upserts?.map((u) => u.id)).toEqual(["live-0"]);
    expect(writes[2].removed).toEqual([nextTop]);
  });
});

describe("writeLaunchMirror IPC payload threshold", () => {
  it("passes small writes as objects and stringifies writes with >= 32 upserts before crossing contextBridge", () => {
    const sent: unknown[] = [];
    const prevWindow = globalThis.window;
    vi.stubGlobal("window", {
      api: { launchMirror: { write: (payload: unknown) => sent.push(payload) } },
    });
    try {
      const small: MirrorWrite = {
        environmentId: "local",
        upserts: Array.from({ length: 31 }, (_, i) => summarize(meta({ id: `s-${i}` }))),
      };
      const large: MirrorWrite = {
        environmentId: "local",
        upserts: Array.from({ length: 32 }, (_, i) => summarize(meta({ id: `l-${i}` }))),
      };
      const fullSmall: MirrorWrite = {
        environmentId: "local",
        full: true,
        upserts: [summarize(meta({ id: "f-0" }))],
      };
      const manyWorkspaces: MirrorWrite = {
        environmentId: "local",
        workspaces: Array.from({ length: 32 }, (_, i) => ({ id: `w-${i}` })),
      };
      writeLaunchMirror(small);
      writeLaunchMirror(large);
      writeLaunchMirror(fullSmall);
      writeLaunchMirror(manyWorkspaces);
      expect(sent[0]).toBe(small);
      expect(typeof sent[1]).toBe("string");
      expect(parseMirrorWrite(sent[1])).toEqual(large);
      expect(typeof sent[2]).toBe("string");
      expect(parseMirrorWrite(sent[2])).toEqual(fullSmall);
      expect(typeof sent[3]).toBe("string");
      expect(parseMirrorWrite(sent[3])).toEqual(manyWorkspaces);
    } finally {
      if (prevWindow === undefined) vi.unstubAllGlobals();
      else vi.stubGlobal("window", prevWindow);
    }
  });
});

describe("a Work subagent's record in the mirror", () => {
  const working = { things: [{ ref: "r1", kind: "sheet" as const, item: "i1", effect: "write" as const }] };

  it("keeps it: a launch paints the subagent's file before the host lists again", () => {
    expect(summarize(meta({ parentId: "root", working })).working).toEqual(working);
  });

  it("tells a new record, a changed one and a cleared one from what it wrote", () => {
    const old = meta({ parentId: "root" });
    const kept = meta({ parentId: "root", working });
    expect(sameSummary(old, kept)).toBe(false);
    expect(sameSummary(kept, meta({ parentId: "root", working: { things: [{ ...working.things[0], effect: "suggest" }] } }))).toBe(false);
    expect(sameSummary(kept, meta({ parentId: "root", working: null }))).toBe(false);
    expect(sameSummary(kept, meta({ parentId: "root", working: { things: [...working.things] } }))).toBe(true);
  });
});

describe("hydrateFromLaunchMirror", () => {
  it("starts mirrored relayed computers paused while their carrier box is not yet open", () => {
    const addSpy = vi.spyOn(registry, "add").mockImplementation(() => ({}) as never);
    const statusSpy = vi.spyOn(registry, "statusOf").mockImplementation((id) =>
      ({ transport: id === "env_open_box" ? "open" : "connecting" }) as never,
    );
    const sessSpy = vi.spyOn(sessionStore, "hydrate").mockImplementation(() => undefined);
    const wsSpy = vi.spyOn(workspaceStore, "hydrate").mockImplementation(() => undefined);
    try {
      hydrateFromLaunchMirror({
        environments: [
          { id: "env_box", name: "Box", routes: [{ url: "wss://box.example", kind: "tunnel" }] },
          { id: "env_mini", name: "Mini", routes: [{ url: "wss://box.example", kind: "tunnel" }], via: "env_box" },
          { id: "env_pc", name: "PC", routes: [{ url: "wss://open.example", kind: "tunnel" }], via: "env_open_box" },
        ],
        hosts: [],
      });
      expect(addSpy).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: "env_box" }), undefined);
      expect(addSpy).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: "env_mini", via: "env_box" }), { paused: true });
      expect(addSpy).toHaveBeenNthCalledWith(3, expect.objectContaining({ id: "env_pc", via: "env_open_box" }), undefined);
    } finally {
      addSpy.mockRestore();
      statusSpy.mockRestore();
      sessSpy.mockRestore();
      wsSpy.mockRestore();
    }
  });
});
