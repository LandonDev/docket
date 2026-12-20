import { describe, expect, it } from "vitest";
import type { SessionMeta } from "../../../lib/tcserver/types";
import {
  addMenuItems,
  adoptCandidates,
  archiveCopy,
  batchThreadId,
  boardMenuItems,
  doneRows,
  linkedHosts,
  openableIds,
  pairedProjectIds,
  pausedRows,
  archiveToasts,
  selectionMenuItems,
  selectionPick,
} from "./boardActions";

const meta = (over: Partial<SessionMeta>): SessionMeta =>
  ({ id: "x", environmentId: "local", projectId: "p1", parentId: null, archived: false, status: "idle", createdAt: 1, ...over }) as SessionMeta;
const master = { id: "m", environmentId: "local", projectId: "p1" };

describe("the board's menus", () => {
  it("takes done and paused rows by status", () => {
    const rows = ["idle", "done", "stopped", "error", "paused", "running"].map((status, i) => ({ meta: meta({ id: `c${i}`, status: status as SessionMeta["status"] }) }));
    expect(doneRows(rows).map((r) => r.meta.id)).toEqual(["c0", "c1"]);
    expect(pausedRows(rows).map((r) => r.meta.id)).toEqual(["c4"]);
  });

  it("Archive done counts the host's done: three done, never the paused child or the one idle without a completed turn", () => {
    const rows = [
      { meta: meta({ id: "a", status: "done" }) },
      { meta: meta({ id: "b", status: "idle" }) },
      { meta: meta({ id: "f", environmentId: "box", status: "idle" }) },
      { meta: meta({ id: "p", status: "paused" }) },
      { meta: meta({ id: "n", status: "idle" }) },
    ];
    // The host's list names a far child as <env>:<id>.
    const listed = doneRows(rows, { done: ["a", "b", "box:f"], blocked: { sessionId: "p", why: "paused" } });
    expect(listed.map((r) => r.meta.id)).toEqual(["a", "b", "f"]);
    expect(archiveCopy("done", listed.length).title).toBe("Archive 3 done threads?");
    // An older host sends no list: the old rule less the child its block names.
    expect(doneRows(rows, { blocked: { sessionId: "n", why: "no-turn" } }).map((r) => r.meta.id)).toEqual(["a", "b", "f"]);
  });

  it("disables a switch with nothing to act on", () => {
    const items = boardMenuItems({ pausable: 0, paused: 1, done: 0, all: 3 });
    const by = (id: string) => items.find((i) => i.kind === "item" && i.id === id) as { label: string; disabled?: boolean };
    expect(by("pause")).toMatchObject({ label: "Pause all…", disabled: true });
    expect(by("resume")).toMatchObject({ label: "Resume all", disabled: false });
    expect(by("archive-done")).toMatchObject({ label: "Archive done…", disabled: true });
    expect(by("archive-all")).toMatchObject({ label: "Archive all…", disabled: false });
    expect(addMenuItems(0).map((i) => (i.kind === "item" ? `${i.label}:${!!i.disabled}` : ""))).toEqual(["New batch thread…:false", "Add existing thread…:true"]);
  });

  it("offers When done… after the switches only to a key that may set the batch's rules, as the board shows a step only while it runs or once it failed", () => {
    const counts = { pausable: 1, paused: 1, done: 1, all: 1 };
    const ids = (may?: { rules?: boolean }) => boardMenuItems(counts, may).map((i) => (i.kind === "item" ? i.id : i.kind));
    expect(ids({ rules: true })).toEqual(["pause", "resume", "sep", "archive-done", "archive-all", "sep", "updates", "rules"]);
    expect(boardMenuItems(counts, { rules: true }).find((i) => i.kind === "item" && i.id === "rules")).toMatchObject({ label: "When done…" });
    expect(ids({ rules: false })).toEqual(["pause", "resume", "sep", "archive-done", "archive-all", "sep", "updates"]);
    expect(ids()).toEqual(["pause", "resume", "sep", "archive-done", "archive-all", "sep", "updates"]);
  });

  it("leaves Hide updates out on One Docket's page, whose header holds the work log's one control, and no rule after the archives with nothing under it", () => {
    const counts = { pausable: 1, paused: 1, done: 1, all: 1 };
    const ids = (may: { rules?: boolean }) => boardMenuItems(counts, may, null).map((i) => (i.kind === "item" ? i.id : i.kind));
    expect(ids({ rules: true })).toEqual(["pause", "resume", "sep", "archive-done", "archive-all", "sep", "rules"]);
    expect(ids({ rules: false })).toEqual(["pause", "resume", "sep", "archive-done", "archive-all"]);
  });

  it("draws no + row the key may not use, and names the new one as the thread menu does", () => {
    const ids = (may: { create: boolean; adopt: boolean }) => addMenuItems(2, may).map((i) => (i.kind === "item" ? i.id : ""));
    expect(ids({ create: true, adopt: false })).toEqual(["new"]);
    expect(ids({ create: false, adopt: true })).toEqual(["adopt"]);
    expect(ids({ create: false, adopt: false })).toEqual([]);
  });

  it("writes the archive confirm with the live count and no clean-up clause: a batch archive never deletes anything (I R15-S2)", () => {
    expect(archiveCopy("done", 1)).toMatchObject({ title: "Archive 1 done thread?", confirmLabel: "Archive 1" });
    expect(archiveCopy("all", 7)).not.toHaveProperty("cleanup");
    expect(archiveCopy("all", 2).body).toBe("Running threads stop first; the master stays.");
    expect(archiveCopy("done", 2).body).toBe("The master stays.");
  });

  it("offers the project's unarchived roots in no batch and no master, on the master's host and on the project's paired copies", () => {
    const metas = [
      meta({ id: "a", createdAt: 5 }),
      meta({ id: "b", createdAt: 2 }),
      meta({ id: "m", isMaster: true }),
      meta({ id: "other-master", isMaster: true }),
      meta({ id: "in-batch", masterId: "other-master" }),
      meta({ id: "sub", parentId: "a" }),
      meta({ id: "gone", archived: true }),
      meta({ id: "elsewhere", environmentId: "box", projectId: "p1-box", createdAt: 3 }),
      meta({ id: "p2", projectId: "p2" }),
    ];
    expect(adoptCandidates(metas, master).map((m) => m.id)).toEqual(["b", "a"]);
    expect(adoptCandidates(metas, master, new Set(["p1-box"])).map((m) => m.id)).toEqual(["b", "elsewhere", "a"]);
    expect(adoptCandidates(metas, { ...master, projectId: null })).toEqual([]);
  });

  it("offers a Work master with no project its own job's Work threads with no project, on its host, and nothing else", () => {
    const work = (over: Partial<SessionMeta>) => meta({ projectId: null, workspaceId: "job", scope: "work", ...over });
    const metas = [
      work({ id: "a", createdAt: 5 }),
      work({ id: "b", createdAt: 2 }),
      work({ id: "m", isMaster: true }),
      work({ id: "other-job", workspaceId: "job-2" }),
      work({ id: "home", workspaceId: null }),
      work({ id: "far", environmentId: "box" }),
      work({ id: "in-project", projectId: "p1" }),
      work({ id: "code", scope: "code" }),
      work({ id: "marked", scope: undefined }),
      work({ id: "in-batch", masterId: "other-master" }),
      work({ id: "a-master", isMaster: true }),
      work({ id: "sub", parentId: "a" }),
      work({ id: "gone", archived: true }),
    ];
    const job = { id: "m", environmentId: "local", projectId: null, workspaceId: "job", scope: "work" as const };
    expect(adoptCandidates(metas, job).map((m) => m.id)).toEqual(["b", "a"]);
    // The paired copies are a project's: they add nothing to a job's list.
    expect(adoptCandidates(metas, job, new Set(["p1"])).map((m) => m.id)).toEqual(["b", "a"]);
    // A Work Chats master (no workspace) is offered the Work Chats threads alone.
    expect(adoptCandidates(metas, { ...job, workspaceId: null }).map((m) => m.id)).toEqual(["home"]);
    // A code master with no project is offered nothing, as before.
    expect(adoptCandidates(metas, { ...job, scope: "code" })).toEqual([]);
    expect(adoptCandidates(metas, { ...job, scope: undefined })).toEqual([]);
  });

  it("finds the project's paired copies on the other hosts by repo, else by folder name", () => {
    const workspaces = [
      { id: "w1", environmentId: "local", path: "/Users/me/IdeaProjects/app", githubRepo: "me/app", name: "app" },
      { id: "w2", environmentId: "box", path: "/srv/work/app", githubRepo: "me/app", name: "app" },
      { id: "w3", environmentId: "box", path: "/srv/work/other", githubRepo: null, name: "other" },
    ] as unknown as Parameters<typeof pairedProjectIds>[1];
    const projects = [
      { id: "p1", environmentId: "local", cwd: "/Users/me/IdeaProjects/app" },
      { id: "p1-box", environmentId: "box", cwd: "/srv/work/app/" },
      { id: "p-other", environmentId: "box", cwd: "/srv/work/other" },
    ];
    expect([...pairedProjectIds({ environmentId: "local", cwd: "/Users/me/IdeaProjects/app" }, workspaces, projects)]).toEqual(["p1-box"]);
    expect(pairedProjectIds({ environmentId: "local", cwd: "/elsewhere" }, workspaces, projects).size).toBe(0);
  });
});

describe("the batch across hosts", () => {
  const statusOf = (open: string[]) => (id: string) => ({ transport: open.includes(id) ? ("open" as const) : ("offline" as const) });
  const envs = [
    { id: "box", name: "The box" },
    { id: "local", name: "This Mac" },
    { id: "web", name: "Browser" },
    { id: "studio", name: "Studio" },
  ];

  it("offers the master's own host and every linked host, the master's first, never the browser slot", () => {
    expect(linkedHosts(envs, statusOf(["box"]), { environmentId: "local" }).map((e) => e.id)).toEqual(["local", "box"]);
    expect(linkedHosts(envs, statusOf(["box", "studio"]), { environmentId: "box" }).map((e) => e.id)).toEqual(["box", "studio"]);
    expect(linkedHosts(envs, statusOf([]), { environmentId: "local" }).map((e) => e.id)).toEqual(["local"]);
  });

  it("names a thread of another host in the cross-host id form, one at home by its id", () => {
    expect(batchThreadId({ id: "t1", environmentId: "local" }, { environmentId: "local" })).toBe("t1");
    expect(batchThreadId({ id: "t2", environmentId: "box" }, { environmentId: "local" })).toBe("box:t2");
  });

  it("says what an archive did not archive: out of the batch (host out of reach), or at work again and still in it (R1-S1)", () => {
    const titleOf = (id: string) => ({ "env_mac:x1": "Far one", b: "Docs" })[id] ?? id;
    expect(archiveToasts({ away: ["env_mac:x1"], left: ["b"] }, titleOf)).toEqual([
      { title: "Out of the batch", description: "Far one: its host is out of reach; Docket tries to archive it there when the host answers, if at rest" },
      { title: "Still in the batch", description: "Docs: it is at work again, so not archived" },
    ]);
    expect(archiveToasts({ away: ["a", "b"] }, (id) => id)[0].description).toBe("a, b: their hosts are out of reach; Docket tries to archive them there when the hosts answer, if at rest");
    expect(archiveToasts({}, titleOf)).toEqual([]);
    // Archive all with an older host's unanswered start: out of the batch, never archived, its outcome there unknown (B R36-S2).
    expect(archiveToasts({ unknown: ["env_mac:x1"] }, titleOf)).toEqual([
      { title: "Out of the batch", description: "Far one: its host runs an older Docket, so whether it started there is unknown" },
    ]);
  });
});

describe("a thread on another host, as the host names it", () => {
  // This window calls its own machine "local"; the box, where the master runs, knows that machine by its own id.
  const hostIdOf = (slot: string) => (slot === "local" ? "env_mac" : slot);

  it("an order names a far thread by its host's own id, never by this window's slot for it", () => {
    const boxMaster = { environmentId: "box" };
    expect(batchThreadId({ id: "c1", environmentId: "local" }, boxMaster, hostIdOf)).toBe("env_mac:c1");
    expect(batchThreadId({ id: "c2", environmentId: "box" }, boxMaster, hostIdOf)).toBe("c2");
    // A row the batch's list placed on the master's own machine by that machine's id is at home: a bare id.
    expect(batchThreadId({ id: "c3", environmentId: "env_mac" }, { environmentId: "local" }, hostIdOf)).toBe("c3");
    expect(batchThreadId({ id: "c3", environmentId: "local" }, { environmentId: "env_mac" }, hostIdOf)).toBe("c3");
    // Without the reading, the slot stands (the adopt sheet's form).
    expect(batchThreadId({ id: "c1", environmentId: "local" }, boxMaster)).toBe("local:c1");
  });

  it("the host's done list finds a far row by the host's id for its machine", () => {
    const rows = [{ meta: meta({ id: "mac-done", environmentId: "local", status: "idle" }) }, { meta: meta({ id: "box-done", environmentId: "box", status: "idle" }) }, { meta: meta({ id: "mac-idle", environmentId: "local", status: "idle" }) }];
    const batch = { done: ["env_mac:mac-done", "box-done"], blocked: null };
    expect(doneRows(rows, batch, hostIdOf).map((r) => r.meta.id)).toEqual(["mac-done", "box-done"]);
    // Read by the slot alone, the Mac's row was missed.
    expect(doneRows(rows, batch).map((r) => r.meta.id)).toEqual(["box-done"]);
  });
});

describe("the orders in the + menu and the selection's menu", () => {
  const ids = (rows: ReturnType<typeof addMenuItems>) => rows.map((r) => (r.kind === "item" ? r.id : r.kind));

  it("Plan each… and Build each… follow the two adds, only for a key that may send the master a message", () => {
    expect(ids(addMenuItems(2, { create: true, adopt: true, order: true }))).toEqual(["new", "adopt", "sep", "plan-each", "build-each"]);
    expect(ids(addMenuItems(2, { create: true, adopt: true }))).toEqual(["new", "adopt"]);
    // With no add of its own the menu is the two orders, with no separator leading it.
    expect(ids(addMenuItems(0, { create: false, adopt: false, order: true }))).toEqual(["plan-each", "build-each"]);
    const labels = addMenuItems(0, { create: false, adopt: false, order: true }).map((r) => (r.kind === "item" ? r.label : ""));
    expect(labels).toEqual(["Plan each…", "Build each…"]);
  });

  it("a right-click on a selection lists the three switches, one with nothing to act on disabled, all held while its hosts are away; Archive done is not one (I R14-S1)", () => {
    const rows = selectionMenuItems({ pause: 1, resume: 0, stop: 2, archiveDone: 0 });
    expect(rows.map((r) => (r.kind === "item" ? [r.id, r.label, !!r.disabled] : null))).toEqual([
      ["selection:pause", "Pause…", false],
      ["selection:resume", "Resume", true],
      ["selection:stop", "Stop…", false],
    ]);
    const held = selectionMenuItems({ pause: 1, resume: 1, stop: 1, archiveDone: 1 }, "The box is offline");
    expect(held.every((r) => r.kind === "item" && r.disabled && r.reason === "The box is offline")).toBe(true);
    expect(selectionPick("selection:stop")).toBe("stop");
    // The batch's whole-list act lives in Batch actions alone: no pick in the selection's menu names it.
    expect(selectionPick("selection:archiveDone")).toBeNull();
    expect(selectionPick("stop")).toBeNull();
  });
});

describe("openableIds: a far thread's line finds its row (R1-S7)", () => {
  it("a Mac child of a box master, in this window's local slot, is found by the Mac's own id the box names it by", () => {
    const ids = openableIds([{ id: "proof", environmentId: "local" }, { id: "b1", environmentId: "box" }], (slot) => (slot === "local" ? "env_mac" : slot));
    expect(ids.get("env_mac:proof")).toBe("proof");
    expect(ids.get("local:proof")).toBe("proof");
    expect(ids.get("b1")).toBe("b1");
  });
});

describe("Archive done and the adopt sheet name a Mac-local child of a box master as the box does (R1-S6)", () => {
  it("doneRows reads the host's env_mac:<id> as this window's local row", () => {
    const rows = [{ meta: meta({ id: "proof", environmentId: "local", status: "done" }) }];
    const hostIdOf = (slot: string) => (slot === "local" ? "env_mac" : slot);
    expect(doneRows(rows, { done: ["env_mac:proof"], blocked: null }, hostIdOf).map((r) => r.meta.id)).toEqual(["proof"]);
    expect(doneRows(rows, { done: ["env_mac:proof"], blocked: null }).map((r) => r.meta.id)).toEqual([]);
  });
});
