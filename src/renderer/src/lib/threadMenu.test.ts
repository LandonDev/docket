import { describe, expect, it } from "vitest";
import type { MenuRow } from "../chrome/menuRows";
import { THREAD_MENU_ICONS } from "../surfaces/threads/threadTypes";
import type { ThreadType } from "./tcserver/types";
import { canCompact, cleanUpTitle, continueTargetOf, nameCleanUp, THREAD_MENU_METHODS, threadMenuRows, treeFactsOf, type ThreadMenuFacts } from "./threadMenu";
import { capabilityRefusal, requiredCapability } from "@shared/capabilities";

const facts = (over: Partial<ThreadMenuFacts> = {}): ThreadMenuFacts => ({
  status: "idle",
  threadType: "chat",
  projectId: "p1",
  parentId: null,
  master: false,
  resources: 0,
  removable: 0,
  goal: null,
  moves: [],
  ...over,
});

const ids = (rows: MenuRow[]) => rows.map((r) => (r.kind === "item" || r.kind === "sub" ? r.id : "—"));
const row = (rows: MenuRow[], id: string) => rows.find((r) => (r.kind === "item" || r.kind === "sub") && r.id === id);

describe("threadMenuRows by status", () => {
  it("idle: Compact, no Pause or Stop", () => {
    expect(ids(threadMenuRows(facts()))).toEqual(["rename", "type", "—", "compact", "—", "master", "—", "archive", "delete"]);
  });

  it("working: Pause and Stop, no Compact", () => {
    const got = ids(threadMenuRows(facts({ status: "running" })));
    expect(got).toEqual(expect.arrayContaining(["pause", "stop"]));
    expect(got).not.toContain("compact");
    expect(ids(threadMenuRows(facts({ treeHasLiveWork: true })))).toContain("pause");
  });

  it("paused: Continue and Stop; a running root over a paused tree also continues", () => {
    const paused = threadMenuRows(facts({ status: "paused" }));
    expect(row(paused, "resume")).toMatchObject({ label: "Continue" });
    expect(ids(paused)).toContain("stop");
    const tree = ids(threadMenuRows(facts({ status: "running", treeHasPaused: true })));
    expect(tree).toContain("resume");
    expect(tree).not.toContain("pause");
  });

  it("stopped: Resume, nothing to stop", () => {
    const got = threadMenuRows(facts({ status: "stopped" }));
    expect(row(got, "resume")).toMatchObject({ label: "Resume" });
    expect(ids(got)).not.toContain("stop");
    expect(ids(got)).not.toContain("compact");
  });

  it("waiting: Stop, no Compact", () => {
    const got = ids(threadMenuRows(facts({ status: "waiting" })));
    expect(got).toContain("stop");
    expect(got).not.toContain("compact");
  });

  // Council M F6.1: red means failed or delete (DESIGN.md); a stop loses nothing, so only Delete is red at rest.
  it("watching: Stop background tasks beside Stop, neither red; Delete alone is", () => {
    const got = threadMenuRows(facts({ status: "watching" }));
    expect(row(got, "killBackground")).toMatchObject({ label: "Stop background tasks" });
    expect(row(got, "killBackground")).not.toHaveProperty("danger");
    expect(row(got, "stop")).not.toHaveProperty("danger");
    expect(got.filter((r) => r.kind === "item" && r.danger).map((r) => (r.kind === "item" ? r.id : ""))).toEqual(["delete"]);
    expect(ids(threadMenuRows(facts({ status: "running" })))).not.toContain("killBackground");
  });

  it("queued: Remove from queue in Archive's place, no Compact", () => {
    const got = threadMenuRows(facts({ status: "queued" }));
    expect(row(got, "remove-queue")).toMatchObject({ label: "Remove from queue" });
    expect(ids(got)).not.toContain("archive");
    expect(ids(got)).not.toContain("compact");
  });
});

describe("continueTargetOf", () => {
  it("a stopped child's Continue in a tree its root says is paused is the tree's Resume, through the root (R23-S4)", () => {
    const rows: Record<string, { parentId?: string | null; treeHasPaused?: boolean }> = {
      root: { parentId: null, treeHasPaused: true },
      kid: { parentId: "root", treeHasPaused: false },
    };
    const get = (id: string) => rows[id];
    expect(continueTargetOf("kid", get)).toBe("root");
    rows.root.treeHasPaused = false;
    expect(continueTargetOf("kid", get)).toBe("kid");
    expect(continueTargetOf("root", get)).toBe("root");
  });
});

describe("treeFactsOf", () => {
  it("an open subagent's menu reads its root's published tree facts, not its own cached copy (R21-S2)", () => {
    const rows: Record<string, { parentId?: string | null; treeHasLiveWork?: boolean; treeHasPaused?: boolean }> = {
      root: { parentId: null, treeHasLiveWork: true, treeHasPaused: false },
      kid: { parentId: "root", treeHasLiveWork: false, treeHasPaused: false },
      grandkid: { parentId: "kid", treeHasLiveWork: false },
    };
    const get = (id: string) => rows[id];
    expect(treeFactsOf("kid", get)).toEqual({ treeHasLiveWork: true, treeHasPaused: false });
    expect(treeFactsOf("grandkid", get)).toEqual({ treeHasLiveWork: true, treeHasPaused: false });
    // A resume in flight shows Pause in the open subagent's menu.
    expect(ids(threadMenuRows(facts({ parentId: "root", ...treeFactsOf("kid", get) })))).toContain("pause");
    // The root let go: the stale true on the child no longer shows Pause.
    rows.root.treeHasLiveWork = false;
    rows.kid.treeHasLiveWork = true;
    expect(treeFactsOf("kid", get).treeHasLiveWork).toBe(false);
    // A root not loaded: the thread's own facts.
    expect(treeFactsOf("lost", (id) => (id === "lost" ? { parentId: "gone", treeHasLiveWork: true } : undefined))).toEqual({ treeHasLiveWork: true, treeHasPaused: undefined });
  });
});

describe("threadMenuRows: Type", () => {
  it("an old orchestration row keeps its own type listed and ticked; no other row lists it", () => {
    const type = row(threadMenuRows(facts({ threadType: "orchestration" })), "type");
    if (type?.kind !== "sub") throw new Error("no Type submenu");
    expect(ids(type.items).at(-1)).toBe("type:orchestration");
    expect(type.items.filter((i) => i.kind === "item" && i.checked).map((i) => i.kind === "item" && i.id)).toEqual(["type:orchestration"]);
  });

  it("lists every startable type with the thread's own checked, disabled with its reason while the thread is live", () => {
    const type = row(threadMenuRows(facts({ threadType: "planning" })), "type");
    if (type?.kind !== "sub") throw new Error("no Type submenu");
    expect(ids(type.items)).toEqual(["type:chat", "type:planning", "type:project-plan", "type:implementation", "type:research", "type:prototype"]);
    expect(type.items.filter((i) => i.kind === "item" && i.checked).map((i) => i.kind === "item" && i.id)).toEqual(["type:planning"]);
    expect(type.disabled).toBe(false);
    expect(type).not.toHaveProperty("reason");
    // Each type's row draws that type's tinted glyph.
    for (const item of type.items) if (item.kind === "item") expect(item.icon, item.id).toBe(THREAD_MENU_ICONS[item.id.slice("type:".length) as ThreadType]);
    for (const status of ["running", "waiting", "watching", "paused"] as const)
      expect(row(threadMenuRows(facts({ status })), "type")).toMatchObject({ disabled: true, reason: "Stop or wait for the turn to end" });
  });

  it("offers the options dialog for a tunable type only", () => {
    expect(row(threadMenuRows(facts({ threadType: "research" })), "tune")).toMatchObject({ label: "Research options…" });
    expect(ids(threadMenuRows(facts()))).not.toContain("tune");
  });
});

describe("threadMenuRows: Goal…", () => {
  it("is checked only while a goal runs, and absent with goal null", () => {
    expect(row(threadMenuRows(facts({ goal: true })), "goal")).toMatchObject({ label: "Goal…", checked: true });
    expect(row(threadMenuRows(facts({ goal: false })), "goal")).toMatchObject({ checked: false });
    expect(ids(threadMenuRows(facts({ goal: null })))).not.toContain("goal");
  });
});

describe("threadMenuRows: the master pin", () => {
  it("only on a root thread in a project or of Work, with the other word on a master", () => {
    expect(row(threadMenuRows(facts()), "master")).toMatchObject({ label: "Make master thread" });
    expect(row(threadMenuRows(facts({ master: true })), "master")).toMatchObject({ label: "Remove as master" });
    expect(ids(threadMenuRows(facts({ projectId: null })))).not.toContain("master");
    expect(ids(threadMenuRows(facts({ parentId: "root" })))).not.toContain("master");
    // A Work thread needs no project: a Work chat of a job, or one in Work Chats, is pinned from here.
    expect(row(threadMenuRows(facts({ projectId: null, work: true })), "master")).toMatchObject({ label: "Make master thread" });
    expect(row(threadMenuRows(facts({ projectId: null, work: true, master: true })), "master")).toMatchObject({ label: "Remove as master" });
    expect(ids(threadMenuRows(facts({ projectId: null, work: true, parentId: "root" })))).not.toContain("master");
    // A Work master is a chat or research thread (work-scope.md): no other Work type is offered the pin, with a
    // project or without; one that holds it keeps the way out, and a repo's thread of any type keeps the row.
    for (const projectId of [null, "p1"]) {
      for (const threadType of ["chat", "research"] as const)
        expect(row(threadMenuRows(facts({ work: true, projectId, threadType })), "master"), threadType).toMatchObject({ label: "Make master thread" });
      for (const threadType of ["planning", "project-plan", "implementation", "prototype"] as const) {
        expect(ids(threadMenuRows(facts({ work: true, projectId, threadType }))), threadType).not.toContain("master");
        expect(row(threadMenuRows(facts({ work: true, projectId, threadType, master: true })), "master"), threadType).toMatchObject({ label: "Remove as master" });
      }
    }
    for (const threadType of ["planning", "project-plan", "implementation", "prototype"] as const)
      expect(ids(threadMenuRows(facts({ threadType }))), threadType).toContain("master");
    // A draft the host has never seen cannot be pinned yet: the row says why.
    expect(row(threadMenuRows(facts({ draft: true })), "master")).toMatchObject({
      label: "Make master thread",
      disabled: true,
      reason: "Send a message first",
    });
    expect(row(threadMenuRows(facts()), "master")).not.toHaveProperty("disabled");
  });

  it("ends Rename in an ellipsis only where it opens the dialog", () => {
    expect(row(threadMenuRows(facts()), "rename")).toMatchObject({ label: "Rename" });
    expect(row(threadMenuRows(facts({ renameDialog: true })), "rename")).toMatchObject({ label: "Rename…" });
  });

  it("a master root offers its batch's add rows right after the pin", () => {
    const got = ids(threadMenuRows(facts({ master: true })));
    const at = got.indexOf("master");
    expect(got.slice(at, at + 5)).toEqual(["master", "batch-new", "batch-adopt", "batch-rules", "master-next"]);
    expect(row(threadMenuRows(facts({ master: true })), "master-next")).toMatchObject({ label: "New master from this…" });
    expect(row(threadMenuRows(facts({ master: true })), "batch-rules")).toMatchObject({ label: "Batch rules…" });
    expect(row(threadMenuRows(facts({ master: true })), "batch-new")).toMatchObject({ label: "New batch thread…" });
    expect(row(threadMenuRows(facts({ master: true })), "batch-adopt")).toMatchObject({ label: "Add existing thread…" });
    expect(row(threadMenuRows(facts({ master: true })), "batch-adopt")).not.toHaveProperty("disabled");
  });

  it("no add rows on a plain thread, a subagent or a draft", () => {
    for (const over of [{}, { master: true, parentId: "root" }, { master: true, draft: true }, { master: true, projectId: null }]) {
      const got = ids(threadMenuRows(facts(over)));
      expect(got).not.toContain("batch-new");
      expect(got).not.toContain("batch-adopt");
    }
    for (const over of [{}, { master: true, parentId: "root" }, { master: true, draft: true }]) expect(ids(threadMenuRows(facts(over)))).not.toContain("batch-rules");
    // A master with no project (a Work master in Work Chats) still holds rules for its batch.
    expect(ids(threadMenuRows(facts({ master: true, projectId: null })))).toContain("batch-rules");
  });

  it("a Work master with no project adds an existing thread by hand, and starts none from here", () => {
    const got = ids(threadMenuRows(facts({ master: true, projectId: null, work: true })));
    const at = got.indexOf("master");
    expect(got.slice(at, at + 3)).toEqual(["master", "batch-adopt", "batch-rules"]);
    expect(got).not.toContain("batch-new");
    for (const over of [{ parentId: "root" }, { draft: true }, { master: false }])
      expect(ids(threadMenuRows(facts({ master: true, projectId: null, work: true, ...over })))).not.toContain("batch-adopt");
    // A Work master in a project keeps both rows.
    expect(ids(threadMenuRows(facts({ master: true, work: true })))).toEqual(expect.arrayContaining(["batch-new", "batch-adopt"]));
    // The key's capability gates the row as it does a repo master's.
    expect(ids(threadMenuRows(facts({ master: true, projectId: null, work: true, may: (method) => method !== "batch.adopt" })))).not.toContain("batch-adopt");
  });

  it("New master from this… is a master root's, in a project or in Work Chats, once sent, for a key that may start threads", () => {
    for (const over of [{}, { master: true, parentId: "root" }, { master: true, draft: true }, { master: true, projectId: null }, { master: true, jobStarted: true }, { master: true, may: (method: string) => method !== "session.create" }])
      expect(ids(threadMenuRows(facts(over as never)))).not.toContain("master-next");
    // A Work master in Work Chats has no project, and its successor starts in the same workspace (R1-S9).
    expect(ids(threadMenuRows(facts({ master: true, projectId: null, work: true })))).toContain("master-next");
  });

  it("a key that may not change a thread's rules has no Batch rules row", () => {
    const got = ids(threadMenuRows(facts({ master: true, may: (method) => method !== "session.setThreadRules" })));
    expect(got).toContain("batch-new");
    expect(got).not.toContain("batch-rules");
  });
});

describe("threadMenuRows: resources, the bridge and the host moves", () => {
  it("counts resources and asks before archiving them", () => {
    expect(row(threadMenuRows(facts({ resources: 2, removable: 2 })), "resources")).toMatchObject({ hint: "2" });
    expect(row(threadMenuRows(facts({ resources: 2 })), "archive")).toMatchObject({ label: "Archive" });
    expect(row(threadMenuRows(facts()), "archive")).toMatchObject({ label: "Archive" });
  });

  it("draws Resources… only when there is something it could remove, a dev server alone not counted", () => {
    expect(ids(threadMenuRows(facts()))).not.toContain("resources");
    // A thread holding only a dev server: Resources… has nothing to list. Archive leaves the server alone.
    const onlyServer = threadMenuRows(facts({ resources: 1, removable: 0 }));
    expect(ids(onlyServer)).not.toContain("resources");
    expect(row(onlyServer, "archive")).toMatchObject({ label: "Archive" });
    expect(row(threadMenuRows(facts({ resources: 1, removable: 1 })), "resources")).not.toHaveProperty("disabled");
  });

  it("calls the clean-up row Resources… in Classic, and what One Docket names it", () => {
    expect(row(threadMenuRows(facts({ resources: 1, removable: 1 })), "resources")).toMatchObject({ label: "Resources…" });
    const release = nameCleanUp("Clean up");
    expect(row(threadMenuRows(facts({ resources: 1, removable: 1 })), "resources")).toMatchObject({ label: "Clean up…" });
    expect(cleanUpTitle()).toBe("Clean up");
    release();
    expect(cleanUpTitle()).toBe("Resources");
  });

  it("offers Dev server when a host can serve the project, checked while the pane is open", () => {
    expect(row(threadMenuRows(facts({ dev: { open: true } })), "dev")).toMatchObject({ label: "Dev server", checked: true });
    expect(row(threadMenuRows(facts({ dev: { open: false } })), "dev")).toMatchObject({ checked: false });
    expect(row(threadMenuRows(facts({ dev: null })), "dev")).toBeUndefined();
    expect(row(threadMenuRows(facts()), "dev")).toBeUndefined();
  });

  it("shows the Mac bridge on, offline and inherited, a disabled one saying why", () => {
    const bridge = (b: ThreadMenuFacts["bridge"]) => row(threadMenuRows(facts({ bridge: b })), "mac-bridge");
    expect(ids(threadMenuRows(facts()))).not.toContain("mac-bridge");
    expect(bridge({ on: false, online: true, inherited: false, known: true })).toMatchObject({ label: "Mac bridge", checked: false, disabled: false });
    // The state is the row's hint, never brackets in its label (O F6.5).
    expect(bridge({ on: true, online: false, inherited: false, known: true })).toMatchObject({ label: "Mac bridge", hint: "Offline", checked: true });
    expect(bridge({ on: true, online: true, inherited: false, known: true })?.hint).toBeUndefined();
    expect(bridge({ on: true, online: true, inherited: true, known: true })).toMatchObject({ disabled: true, reason: "Set on the parent thread" });
    expect(bridge({ on: false, online: false, inherited: false, known: false })).toMatchObject({ disabled: true, reason: "Loading" });
    expect(bridge({ on: false, online: true, inherited: false, known: true })).not.toHaveProperty("reason");
    expect(ids(threadMenuRows(facts({ bridge: { on: true, online: true, inherited: false, known: true } })))).toContain("mac-bridge-rules");
    expect(ids(threadMenuRows(facts({ bridge: { on: false, online: true, inherited: false, known: true } })))).not.toContain("mac-bridge-rules");
  });

  it("puts the moves in their own group before Archive, a refused one disabled with its reason", () => {
    const moves: MenuRow[] = [{ kind: "item", id: "move:box", label: "Move to box…", disabled: true, reason: "The box is offline" }];
    const rows = threadMenuRows(facts({ moves }));
    const at = rows.findIndex((r) => r.kind === "item" && r.id === "move:box");
    expect(rows[at - 1]?.kind).toBe("sep");
    expect(rows[at + 1]?.kind).toBe("sep");
    expect(rows[at + 2]).toMatchObject({ id: "archive" });
    expect(rows[at]).toMatchObject({ disabled: true, reason: "The box is offline" });
  });
});

describe("threadMenuRows: what a surface adds", () => {
  it("Open, New pass… and Start now only when asked", () => {
    expect(ids(threadMenuRows(facts({ status: "queued" })))).not.toContain("start-now");
    expect(ids(threadMenuRows(facts()))).not.toContain("open");
    const board = ids(threadMenuRows(facts({ status: "queued" }), { open: true, newPass: true }));
    expect(board.slice(0, 4)).toEqual(["open", "new-pass", "start-now", "—"]);
    expect(ids(threadMenuRows(facts(), { open: true, newPass: true }))).not.toContain("start-now");
  });

  it("Open to the side only while another pane is focused", () => {
    expect(row(threadMenuRows(facts({ side: true })), "side")).toMatchObject({ label: "Open to the side" });
    expect(ids(threadMenuRows(facts()))).not.toContain("side");
  });

  it("Close tab after Open to the side when the thread has a tab, Close pane in a split, ⌘W only on the focused pane", () => {
    expect(ids(threadMenuRows(facts()))).not.toContain("close-tab");
    const lone = threadMenuRows(facts({ side: true, close: { split: false, shortcut: "⌘W" } }));
    expect(ids(lone).indexOf("close-tab")).toBe(ids(lone).indexOf("side") + 1);
    expect(row(lone, "close-tab")).toMatchObject({ label: "Close tab", shortcut: "⌘W" });
    expect(row(threadMenuRows(facts({ close: { split: true } })), "close-tab")).toMatchObject({ label: "Close pane" });
    expect(row(threadMenuRows(facts({ close: { split: true } })), "close-tab")).not.toHaveProperty("shortcut");
  });

  it("every row but the separators carries a glyph, and no row a shortcut but Close tab's ⌘W", () => {
    const rows = threadMenuRows(
      facts({ status: "watching", goal: false, side: true, threadType: "research", close: { split: false, shortcut: "⌘W" } }),
      { open: true, newPass: true },
    );
    for (const r of rows) {
      if (r.kind === "item" || r.kind === "sub") expect(r.icon, r.id).toBeTruthy();
      if (r.kind === "item" && r.id !== "close-tab") expect(r.shortcut, r.id).toBeUndefined();
    }
  });
});

describe("canCompact", () => {
  it("holds only with no turn in flight, for the menu row and the context meter alike", () => {
    expect(canCompact({ status: "idle" })).toBe(true);
    expect(canCompact({ status: "done" })).toBe(true);
    expect(canCompact({ status: "watching" })).toBe(true);
    for (const status of ["running", "starting", "waiting", "paused", "stopped", "queued"] as const)
      expect(canCompact({ status })).toBe(false);
    expect(canCompact({ status: "idle", treeHasLiveWork: true })).toBe(false);
    expect(canCompact({ status: "idle", treeHasPaused: true })).toBe(false);
  });
});

describe("Save as a play…", () => {
  it("is offered on a Work thread of a workspace with Work on, before Resources, and never on a draft", () => {
    expect(ids(threadMenuRows(facts({ play: true })))).toEqual(["rename", "type", "—", "compact", "—", "save-play", "master", "—", "archive", "delete"]);
    expect(row(threadMenuRows(facts({ play: true })), "save-play")).toMatchObject({ label: "Save as a play…" });
    expect(ids(threadMenuRows(facts({ play: true, draft: true })))).not.toContain("save-play");
    expect(ids(threadMenuRows(facts()))).not.toContain("save-play");
  });
});

describe("threadMenuRows for a Work thread", () => {
  const typesOf = (rows: MenuRow[]) => {
    const sub = row(rows, "type");
    return sub && sub.kind === "sub" ? sub.items.map((item) => (item.kind === "item" ? item.id : "—")) : [];
  };

  it("offers Chat and Research alone, no Dev server, and no Resources… with nothing to remove", () => {
    const work = threadMenuRows(facts({ work: true, dev: { open: false } }));
    expect(typesOf(work)).toEqual(["type:chat", "type:research"]);
    // A job's own thread where it takes every type: the list a repo's thread has.
    expect(typesOf(threadMenuRows(facts({ work: true, everyType: true })))).toEqual(["type:chat", "type:planning", "type:project-plan", "type:implementation", "type:research", "type:prototype"]);
    expect(ids(work)).not.toContain("dev");
    expect(ids(work)).not.toContain("resources");
    expect(row(threadMenuRows(facts({ work: true, resources: 1, removable: 1 })), "resources")).toMatchObject({ hint: "1" });
  });

  it("a code thread keeps every type, its Dev server and its Resources… row", () => {
    const code = threadMenuRows(facts({ dev: { open: false }, resources: 1, removable: 1 }));
    expect(typesOf(code)).toEqual(["type:chat", "type:planning", "type:project-plan", "type:implementation", "type:research", "type:prototype"]);
    expect(ids(code)).toEqual(expect.arrayContaining(["dev", "resources"]));
  });
});

// boards-03 (D5): a key that may only read is offered no verb its host would refuse.
describe("threadMenuRows for a key", () => {
  it("draws only this window's own rows for a read key", () => {
    const readOnly = (method: string) => capabilityRefusal(["read"], { method: method as never }) === null;
    const all = threadMenuRows(facts({ status: "running", removable: 2, resources: 2 }), { open: true, newPass: true });
    const shown = threadMenuRows(facts({ status: "running", removable: 2, resources: 2, may: readOnly }), { open: true, newPass: true });
    expect(ids(all)).toEqual(expect.arrayContaining(["rename", "pause", "stop", "archive", "delete", "resources", "new-pass"]));
    expect(ids(shown).filter((id) => id !== "—")).toEqual(["open"]);
  });

  it("names a host method for every verb it gates, each one the host's table knows", () => {
    for (const [id, method] of Object.entries(THREAD_MENU_METHODS)) expect(requiredCapability({ method }), id).not.toBeUndefined();
  });
});

describe("Prototypes", () => {
  it("is a root prototype thread's in a project, after Dev server", () => {
    const rows = threadMenuRows(facts({ threadType: "prototype", dev: { open: false } }));
    expect(row(rows, "prototypes")).toMatchObject({ label: "Prototypes" });
    const got = ids(rows);
    expect(got.indexOf("prototypes")).toBe(got.indexOf("dev") + 1);
  });

  it("is no chat's, no subagent's, no thread's outside a project and no Work thread's", () => {
    expect(ids(threadMenuRows(facts()))).not.toContain("prototypes");
    expect(ids(threadMenuRows(facts({ threadType: "prototype", parentId: "root" })))).not.toContain("prototypes");
    expect(ids(threadMenuRows(facts({ threadType: "prototype", projectId: null })))).not.toContain("prototypes");
    expect(ids(threadMenuRows(facts({ threadType: "prototype", work: true })))).not.toContain("prototypes");
  });
});
