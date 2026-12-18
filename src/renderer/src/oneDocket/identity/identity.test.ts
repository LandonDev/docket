import { describe, expect, it } from "vitest";
import type { WorkspaceLink } from "@shared/contract-work-links";
import { tabsFromDump, type Computer } from "../../../../../scripts/one-docket-tabs";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import {
  chatKey, jobHome, moveSavedOrder, moveSavedState, runningByTab, unreadByTab, workspaceIdentity, workspaceKey,
  type Computers, type MemberRef, type WorkspaceIdentity, type WorkspaceKey,
} from "./index";

function ws(environmentId: string, id: string, fields: Partial<WorkspaceMeta> = {}): WorkspaceMeta {
  return { id, environmentId, name: id, path: `/${environmentId}/${id}`, git: true, createdAt: 1, ...fields };
}

const computers: Computers = {
  primary: "local", box: "box", ownOrder: ["second", "first"],
  workOn: new Set(["local", "box", "first", "second", "guest"]),
  reachable: new Set(["local", "box", "first", "second", "guest"]),
  hostIds: new Map([["local", "env_home"]]),
};
const job = (env: string, sector: string | null = "garden"): WorkspaceMeta =>
  ws(env, "job", { kind: "work", sector, name: `Job ${env}` });
const local = ws("local", "one", { name: "Site", linkId: "wl_site", createdAt: 4 });
const far = ws("box", "two", { name: "Site", linkId: "wl_site" });
const solo = ws("box", "three", { name: "Site", sector: "garden" });
const garden = job("box");
const shop = ws("box", "shop", { kind: "work", sector: "shop" });
const site: MemberRef = { host: "env_home", workspaceId: "one" };
const link = (fields: Partial<WorkspaceLink> = {}): WorkspaceLink => ({
  id: "join", madeAt: 1, workHost: "box", workWorkspaceId: "job", workSector: "garden", workName: "Garden",
  codeHost: site.host, codeWorkspaceId: site.workspaceId, codeLinkId: "wl_site", codeName: "Site", ...fields,
});
const shared = link({ id: "join2", workWorkspaceId: "shop", workSector: "shop" });

function identity(workspaces: WorkspaceMeta[], links: WorkspaceLink[] = [], overrides: Partial<Computers> = {}): WorkspaceIdentity {
  return workspaceIdentity({ ...computers, ...overrides, workspaces, links });
}

describe("workspace identity", () => {
  it("keys code by its stamp, jobs by sector and unpaired rows by host and native id", () => {
    expect([workspaceKey(far), workspaceKey(solo), workspaceKey(garden), workspaceKey(job("box", null))])
      .toEqual(["code:wl_site", "code:box:three", "job:garden", "job:box:job"]);
    expect([chatKey("code"), chatKey("work")]).toEqual(["chats", "workChats"]);
    expect(identity([local]).tabs[0].key).toBe("code:wl_site");
  });

  it("keeps single-copy keys stable across windows and never joins on a name, path or code sector", () => {
    const here = { ...solo, environmentId: "local" };
    const remote = { ...solo, environmentId: "env_home" };
    const model = identity([here, solo, garden]);
    expect(model.tabs.map((t) => t.key)).toEqual(["code:env_home:three", "code:box:three", "job:garden"]);
    expect(identity([remote]).tabs[0].key).toBe(model.tabs[0].key);
    expect(model.tabs.map((t) => t.label)).toEqual(["Site", "Site", garden.name]);
    expect(model.groupFor({ host: "box", workspaceId: solo.id })?.copies).toEqual([solo]);
  });

  it("uses the rail's local leader, else the oldest, even with a path shared by another folder", () => {
    const third = ws("second", "extra", { linkId: "wl_site", createdAt: 2 });
    const rows = [{ ...solo, path: far.path }, third, far, local];
    const model = identity(rows);
    const group = model.groupFor(site);
    expect(group).toMatchObject({ leader: local, path: local.path, copies: [local, far, third] });
    expect(model.groupFor({ host: "box", workspaceId: "two" })).toBe(group);
    expect(identity(rows, [], { primary: "other" }).groupFor(site)).toMatchObject({ leader: far, path: far.path });
  });

  it("keeps a newer duplicate on one host separate before and after a peer appears", () => {
    const duplicate = { ...far, id: "dup", createdAt: 6 };
    for (const rows of [[duplicate, far], [duplicate, local, far]]) {
      const model = identity(rows);
      expect(model.tabs.map((t) => t.key)).toEqual(["code:box:dup", "code:wl_site"]);
      expect(model.moves.has("code:box:dup")).toBe(false);
    }
  });

  it("ignores old link stamps on jobs and separates sectorless copies", () => {
    const model = identity([far, { ...garden, linkId: far.linkId }, job("local"), job("first", null), job("second", null)]);
    expect(model.tabs.map((t) => t.key)).toEqual(["code:wl_site", "job:garden", "job:first:job", "job:second:job"]);
    expect(model.groups.get("job:garden")?.copies).toHaveLength(2);
  });
});

describe("job home", () => {
  const copies = ["guest", "first", "second", "local", "box"].map((env) => job(env));
  it("prefers the box, then this computer, then an own computer in the saved order", () => {
    expect(jobHome(copies, computers)).toBe(copies[4]);
    expect(jobHome(copies, { ...computers, reachable: new Set(["local", "first"]) })).toBe(copies[3]);
    expect(jobHome(copies, { ...computers, workOn: new Set(["local", "second"]) })).toBe(copies[3]);
    expect(jobHome(copies.slice(0, 3), computers)).toBe(copies[2]);
    expect(jobHome(copies, { ...computers, workOn: new Set(["first", "guest"]) })).toBe(copies[1]);
  });

  it("follows an explicit home before the box and resolves this window's wire id", () => {
    expect(jobHome([...copies, { ...job("first"), home: "env_home" }], computers)).toBe(copies[3]);
    expect(jobHome([{ ...garden, home: "first" }, copies[1], copies[3]], computers)).toBe(copies[1]);
    expect(jobHome([{ ...job("guest"), home: "first" }, garden], computers)).toBe(garden);
  });

  it("keeps the tab without a home when marks conflict or the named job cannot open", () => {
    const stand = { ...job("local"), home: "first" };
    expect(identity([stand, garden]).tabs[0].job?.home).toBeNull();
    expect(jobHome([stand, copies[1], garden], { ...computers, reachable: new Set(["box", "local"]) })).toBeNull();
    expect(jobHome([stand, copies[1], garden], { ...computers, workOn: new Set(["box", "local"]) })).toBeNull();
    expect(jobHome([stand, copies[1], { ...garden, home: "second" }], computers)).toBeNull();
  });

  it("keeps an out-of-reach job and never asks an unknown or borrowed computer", () => {
    const unknown = job("unknown");
    const model = identity([unknown, copies[0]]);
    expect(model.tabs).toMatchObject([{ job: { home: null }, label: unknown.name }]);
    expect(model.tabsFor({ host: "unknown", workspaceId: "job" })).toEqual(model.tabs);
    expect(model.tabsFor({ host: "missing", workspaceId: "job" })).toEqual([]);
    expect(identity(copies, [], { reachable: new Set() }).tabs[0].job?.home).toBeNull();
  });

  it("uses the directory label, then the home copy's name", () => {
    const input = { ...computers, workspaces: copies, links: [] };
    expect(workspaceIdentity({ ...input, sectors: [{ key: "garden", label: "Allotment" }] }).tabs[0].label).toBe("Allotment");
    expect(workspaceIdentity(input).tabs[0].label).toBe(garden.name);
  });
});

describe("tabs and members", () => {
  it("accepts window and wire ids for member lookup and counts the same thread once", () => {
    const model = identity([local, job("local")], [link({ workHost: "local", codeLinkId: null })]);
    const here = { ...site, host: "local" };
    expect(model.groupFor(here)).toBe(model.groupFor(site));
    expect(model.groupFor(here)?.key).toBe("code:wl_site");
    expect(model.groupFor({ host: "local", workspaceId: "job" })?.key).toBe("job:garden");
    expect(model.tabsFor(here)).toEqual(model.tabsFor(site));
    expect(model.tabsFor(here).map((tab) => tab.key)).toEqual(["job:garden"]);
    const items = [here, site].map((workspace) => ({
      unread: true,
      row: { workspace, ref: { host: workspace.host, sessionId: "thread" }, scope: "code" as const, housed: false },
    }));
    expect([...unreadByTab(model, items)]).toEqual([["job:garden", 1]]);
  });

  it("joins all copies once per job in link order and restores the code tab on unlink", () => {
    const rows = [local, far, solo, garden, shop];
    const later = link({ id: "third", madeAt: 2, codeHost: "box", codeWorkspaceId: solo.id, codeLinkId: null });
    const model = identity(rows, [later, link(), shared, link()]);
    expect(model.tabs.map((t) => [t.key, t.code.map((c) => c.key)])).toEqual([
      ["job:garden", ["code:wl_site", "code:box:three"]], ["job:shop", ["code:wl_site"]],
    ]);
    expect(model.tabsFor(site)).toEqual(model.tabs);
    expect(model.tabsFor({ host: "box", workspaceId: far.id })).toEqual(model.tabs);
    expect(model.tabsFor({ host: "box", workspaceId: garden.id })).toEqual([model.tabs[0]]);
    expect(identity(rows).tabs.map((t) => t.key)).toContain("code:wl_site");
  });

  it("matches wire hosts, or uses stamps and sectors when the linked copies are out of reach", () => {
    expect(identity([local, garden], [link({ codeLinkId: null })]).tabs).toHaveLength(1);
    expect(identity([far, job("first")], [link()]).tabs[0].code[0].copies).toEqual([far]);
    expect(identity([far, job("first")], [link()]).tabs.map((t) => t.key)).toEqual(["job:garden"]);
    expect(identity([far, garden], [link({ codeLinkId: null })]).tabs).toHaveLength(2);
    expect(identity([far], [link()]).tabs[0].job).toBeNull();
    expect(identity([garden], [link()]).tabs[0].code).toEqual([]);
  });

  it("falls back to an existing sector tab only for a missing Work workspace", () => {
    const model = identity([garden, shop]);
    const missing = { host: "unknown", workspaceId: "lost" };
    const work = { workspace: missing, scope: "work" as const, housed: false };
    const counts = unreadByTab(model, [
      { unread: true, sector: "garden", row: { ...work, ref: { host: "unknown", sessionId: "work" } } },
      { unread: true, sector: "garden", row: { ...work, scope: "code", ref: { host: "unknown", sessionId: "code" } } },
      { unread: true, sector: "absent", row: { ...work, ref: { host: "unknown", sessionId: "other" } } },
      { unread: true, row: { ...work, ref: { host: "unknown", sessionId: "no-sector" } } },
      { unread: true, sector: "garden", row: { ...work, workspace: null, ref: { host: "unknown", sessionId: "chat" } } },
      { unread: true, sector: "garden", row: {
        ...work, workspace: { host: "box", workspaceId: "shop" }, ref: { host: "box", sessionId: "known" },
      } },
    ]);
    expect(Object.fromEntries(counts)).toEqual({ "job:garden": 1, "job:shop": 1, workChats: 1 });
  });

  it("counts working roots by wire host in the owning job or loose chat home", () => {
    const model = identity([local, far, garden, shop], [link(), shared]);
    const root = { ref: { host: site.host, sessionId: "same" }, workspace: site, scope: "code" as const, housed: false, status: "running" };
    const peer = { ...root, ref: { host: "box", sessionId: "same" }, workspace: { host: "box", workspaceId: far.id } };
    const loose = { ...root, workspace: null, ref: { host: "box", sessionId: "chat" } };
    const counts = runningByTab(model, [
      { row: root }, { row: { ...root, ref: { ...root.ref, host: "local" } } }, { row: peer },
      { row: { ...peer, ref: { host: "box", sessionId: "other" }, linkFrom: { host: "box", workspaceId: shop.id } } },
      { row: loose }, { row: { ...loose, scope: "work", ref: { host: "local", sessionId: "chat" } } },
      { row: { ...loose, projectId: "loading", ref: { host: "box", sessionId: "filed" } } },
      { row: { ...root, housed: true, ref: { host: "box", sessionId: "batch" } } },
      { row: { ...root, parentId: "same", ref: { host: "box", sessionId: "agent" } } },
    ]);
    expect(Object.fromEntries(counts)).toEqual({ "job:garden": 2, "job:shop": 1, chats: 1, workChats: 1 });
  });

  it("counts a master once for its own turn, a nested batch or a live child still loading", () => {
    const model = identity([local]);
    const root = (sessionId: string, status: string) => ({
      workspace: site, scope: "code" as const, housed: false, ref: { host: site.host, sessionId }, status,
    });
    const counts = runningByTab(model, [
      { row: root("own", "running"), children: [{ row: { status: "running" } }] },
      { row: root("nested", "idle"), children: [
        { row: { status: "waiting" } },
        { row: { status: "watching" }, children: [{ row: { status: "starting" } }] },
      ] },
      { row: root("pending", "waiting"), pending: [{ status: "running" }, { status: "starting" }] },
      { row: { ...root("held", "running"), wait: { kind: "slot" } } },
      ...["queued", "waiting", "stopped", "paused", "idle", "watching", "done", "error"].map(status => ({
        row: root(status, status), children: [{ row: { status } }], pending: [{ status }],
      })),
    ]);
    expect([...counts]).toEqual([["code:wl_site", 3]]);
  });

  it("counts a host's unread root only in its owning tab, never its housed batch, children or read rows", () => {
    const model = identity([local, far, garden, shop], [link(), shared]);
    const root = { ref: { host: site.host, sessionId: "same" }, workspace: site, scope: "code" as const, housed: false };
    const peer = { ...root, ref: { host: "box", sessionId: "same" }, workspace: { host: "box", workspaceId: "two" } };
    const work = { ...peer, scope: "work" as const, workspace: { host: "box", workspaceId: "job" } };
    const counts = unreadByTab(model, [
      { row: root, unread: true }, { row: root, unread: true }, { row: { ...peer, linkFrom: { host: "box", workspaceId: shop.id } }, unread: true },
      { row: { ...root, ref: { ...root.ref, sessionId: "batch" }, housed: true }, unread: true },
      { row: { ...root, ref: { ...root.ref, sessionId: "child" }, parentId: "same" }, unread: true },
      { row: { ...root, ref: { ...root.ref, sessionId: "read" } }, unread: false },
      { row: { ...work, ref: { host: "box", sessionId: "master" } }, unread: true },
      { row: { ...work, ref: { host: "box", sessionId: "chat" }, workspace: null }, unread: true },
      { row: { ...root, ref: { host: "local", sessionId: "chat" }, workspace: null }, unread: true },
    ]);
    expect(Object.fromEntries(counts)).toEqual({ "job:garden": 2, "job:shop": 1, chats: 1, workChats: 1 });
  });
});

describe("saved state", () => {
  const { moves } = identity([local, far, solo]);
  it("moves even at cold launch, preserves unrelated keys and is idempotent", () => {
    const saved = new Map<WorkspaceKey, number>([["code:env_home:one", 2], ["chats", 3], ["code:box:three", 4]]);
    const next = moveSavedState(saved, moves);
    expect(Object.fromEntries(next)).toEqual({ "code:wl_site": 2, chats: 3, "code:box:three": 4 });
    expect(saved.has("code:env_home:one")).toBe(true);
    expect(moveSavedState(next, moves)).toBe(next);
  });
  it("moves unlinked code and sectorless jobs when hello identifies the computer", () => {
    const rows = [{ ...local, linkId: null }, job("local", null)];
    const before = identity(rows, [], { hostIds: undefined });
    const after = identity(rows);
    const order = before.tabs.map((t) => t.key);
    expect(order).toEqual(["code:local:one", "job:local:job"]);
    expect(moveSavedOrder(order, after.moves)).toEqual(["code:env_home:one", "job:env_home:job"]);
    const saved = new Map(order.map((key, index) => [key, index]));
    expect([...moveSavedState(saved, after.moves)]).toEqual([["code:env_home:one", 0], ["job:env_home:job", 1]]);
  });
  it("moves a place saved before hello supplied the local computer's host id", () => {
    const before = identity([{ ...local, linkId: null }], [], { hostIds: undefined });
    const saved = new Map<WorkspaceKey, string>([[before.tabs[0].key, "last place"]]);
    expect([...moveSavedState(saved, moves)]).toEqual([["code:wl_site", "last place"]]);
  });
  it("keeps the linked value unless the caller merges, and the first position in a list", () => {
    const saved = new Map<WorkspaceKey, number>([["code:box:two", 5], ["code:wl_site", 1], ["code:env_home:one", 3]]);
    expect([...moveSavedState(saved, moves)]).toEqual([["code:wl_site", 1]]);
    expect([...moveSavedState(saved, moves, Math.max)]).toEqual([["code:wl_site", 5]]);
    expect(moveSavedOrder(["code:env_home:one", "chats", "code:box:two", "code:wl_site", "workChats"], moves))
      .toEqual(["code:wl_site", "chats", "workChats"]);
  });
});

it("reads list replies under each answering computer, without attaching computer names to labels", () => {
  const computer = (environmentId: string, workspaces: WorkspaceMeta[]): Computer => ({
    "hosts.facts": { hosts: [{ environmentId, own: true }], order: [] },
    "workspace.list": workspaces,
    "work.links.list": { links: [link({ codeLinkId: null })] },
  });
  const tabs = tabsFromDump({ computers: { box: computer("box", [garden]), desktop: computer("env_home", [local]) } });
  expect(tabs.map((t) => t.label)).toEqual([garden.name]);
  expect(tabs[0].code[0].label).toBe("Site");
});

it("folds a database copy into the wire workspace by stamp and keeps both native ids", () => {
  const tabs = tabsFromDump({ computers: {
    box: { "workspace.list": [far], "hosts.facts": { hosts: [{ environmentId: "env_box", own: true }], order: [] } },
    laptop: { environmentId: "env_home", "workspace.list": [
      { id: local.id, name: local.name, path: local.path, linkId: local.linkId, kind: "code", sector: null },
    ] },
  } });
  expect(tabs).toHaveLength(1);
  expect(tabs[0].code[0].copies.map((w) => [w.environmentId, w.id])).toEqual([["env_box", "two"], ["env_home", "one"]]);
});

it("limits job fallback to giver and own computers in the order from the box", () => {
  const box: Computer = {
    "workspace.list": [],
    "hosts.facts": {
      hosts: [
        { environmentId: "box", own: true },
        { environmentId: "a", kind: "giver" },
        { environmentId: "b", kind: "own" },
        { environmentId: "c", kind: "given" },
        { environmentId: "d", kind: "managed" },
        { environmentId: "e" },
      ],
      order: ["c", "d", "e", "b", "a"],
    },
  };
  const copy: Computer = { "workspace.list": [garden] };
  const borrowed = { box, c: copy, d: copy, e: copy };
  expect(tabsFromDump({ computers: borrowed })[0].job?.home).toBeNull();
  expect(tabsFromDump({ computers: { ...borrowed, a: copy } })[0].job?.home?.environmentId).toBe("a");
  expect(tabsFromDump({ computers: { ...borrowed, a: copy, b: copy } })[0].job?.home?.environmentId).toBe("b");
});
