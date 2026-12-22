import { describe, expect, it } from "vitest";
import type { MentionHit } from "@shared/work/mentions";
import type { SearchHit } from "@shared/work/search";
import type { ProjectMeta } from "../../lib/tcserver/types";
import type { Row } from "../search/model";
import { besideOf, besideRows, chatRows, COMPUTER_ROW, FROM_COMPUTER, itemRows, targetOf, THIS_CHAT } from "./model";

const file = (title: string, kind = "file"): SearchHit => ({ key: `${kind}:${title}`, kind, title, workspaceId: "w1", open: { to: "file", ref: { at: "file", host: "env_box", path: `/w/${title}` }, name: title } });
const hit = (h: SearchHit): Row => ({ type: "hit", id: `hit:${h.key}`, hit: h, host: "env_box" });
const heading = (kind: string): Row => ({ type: "heading", id: `heading:${kind}`, label: kind });
const mail: SearchHit = { key: "lifeos:mailThreads:m1", kind: "mail", title: "Budget", workspaceId: "w1", open: { to: "view", view: "mail", with: { mail: "m1" } } };
const item = (id: string, label: string): MentionHit => ({ chip: { kind: "item", label, ref: { at: "item", id } }, detail: "Deck" });
const ids = (rows: readonly Row[]): string[] => rows.map((r) => r.id);

describe("Open beside chat's rows", () => {
  it("lists the thread's own items first, under This chat, leaving out the ones its tabs show", () => {
    const rows = itemRows([item("i1", "Run of show"), item("i2", "Budget deck")], new Set(["i2"]), "w1");
    expect(rows).toMatchObject([{ type: "heading", label: THIS_CHAT }, { type: "hit", hit: { title: "Run of show", kind: "item" } }]);
    expect(itemRows([item("i2", "Budget deck")], new Set(["i2"]), "w1")).toEqual([]);
  });

  it("keeps only what a thread's pane opens, a heading only over rows that stay, and ends with the desktop's pick", () => {
    const search: Row[] = [heading("mail"), hit(mail), { type: "all", id: "all:mail", kind: "mail", label: "All mail" }, heading("file"), hit(file("Budget.xlsx")), { type: "all", id: "all:file", kind: "file", label: "All files" }, heading("msform"), hit(file("Signup", "msform"))];
    expect(ids(besideRows(search, { text: "bud", settled: true, items: [] }))).toEqual(["heading:file", "hit:file:Budget.xlsx", "all:file", "heading:msform", "hit:msform:Signup", COMPUTER_ROW]);
  });

  it("drops Search all jobs, shows a thing its items name once, and says nothing was found only of a search that settled", () => {
    const items = itemRows([item("i1", "Budget.xlsx")], new Set(), "w1");
    const search: Row[] = [heading("file"), hit(file("Budget.xlsx")), { type: "widen", id: "widen", label: "Search all jobs" }];
    expect(ids(besideRows(search, { text: "budget", settled: true, items }))).toEqual(["heading:this-chat", "hit:item:i1", COMPUTER_ROW]);
    expect(ids(besideRows([heading("mail"), hit(mail)], { text: "budget", settled: true, items: [] }))).toEqual(["nothing", COMPUTER_ROW]);
    expect(ids(besideRows([], { text: "budget", settled: false, items: [] }))).toEqual([COMPUTER_ROW]);
    expect(besideRows([], { text: "", settled: true, items: [] }).at(-1)).toMatchObject({ label: FROM_COMPUTER });
  });

  it("keeps what could not be searched at the foot, after the desktop's pick", () => {
    const cause: Row = { type: "note", id: "quiet:box", text: "The box is offline.", cause: true };
    expect(ids(besideRows([cause], { text: "", settled: true, items: [] }))).toEqual([COMPUTER_ROW, "quiet:box"]);
  });

  it("opens a file, a form and a LifeOS document by source, an item of the thread by its id, and nothing else", () => {
    expect(targetOf(file("Budget.xlsx"))).toEqual({ ref: { at: "file", host: "env_box", path: "/w/Budget.xlsx" }, name: "Budget.xlsx" });
    expect(targetOf({ ...file("x"), open: { to: "chip", chip: { kind: "doc", label: "Notes", ref: { at: "lifeos", table: "docs", id: "d1" } } } })).toEqual({ ref: { at: "lifeos", table: "docs", id: "d1" }, name: "Notes" });
    expect(targetOf({ ...file("x"), open: { to: "view", view: "docs", with: { doc: { id: "d2" } } } })).toEqual({ ref: { at: "lifeos", table: "docs", id: "d2" }, name: "Untitled" });
    expect(targetOf(itemRows([item("i9", "Deck")], new Set(), "w1")[1]!.type === "hit" ? (itemRows([item("i9", "Deck")], new Set(), "w1")[1] as { hit: SearchHit }).hit : mail)).toEqual({ itemId: "i9" });
    expect(targetOf(mail)).toBeNull();
  });
});

describe("Open beside a chat…'s list", () => {
  const meta = (id: string, over: Partial<{ title: string; updatedAt: number; parentId: string | null; archived: boolean; scope: string; projectId: string | null; workspaceId: string | null }> = {}) => ({ id, environmentId: "env_box", title: id, updatedAt: 1, parentId: null, archived: false, cwd: "/w", scope: "work", workspaceId: "w1", ...over });
  const project = (id: string, workspaceId: string): ProjectMeta => ({ environmentId: "env_box", id, workspaceId, name: id, mode: "local", branch: null, cwd: "/w", archived: false, createdAt: 1 });
  const catalog = { projects: [project("survey", "w1"), project("theirs", "w2")], workspaces: [] };
  const metas = [meta("old", { updatedAt: 1 }), meta("new", { updatedAt: 9 }), meta("held", { updatedAt: 2 }), meta("sub", { parentId: "new", updatedAt: 99 }), meta("gone", { archived: true, updatedAt: 99 }), meta("code", { scope: "code", workspaceId: "code1", updatedAt: 99 }), meta("other", { workspaceId: "w2", updatedAt: 99 }), meta("mac", { workspaceId: "w1-mac", updatedAt: 5 })];

  it("lists the job's live root Work threads on every host, the one holding the thing first, then the newest", () => {
    expect(chatRows(metas, { jobIds: ["w1", "w1-mac"], ...catalog, holder: "held", text: "" }).map((c) => [c.sessionId, c.holds])).toEqual([["held", true], ["new", false], ["mac", false], ["old", false]]);
  });

  it("lists the job's thread in a repo under the job its mark names, and never under another", () => {
    const repo = { ...meta("repo", { workspaceId: "code1" }), scope: "code", linkFrom: { host: "h", workspaceId: "w1", by: "thread" as const, projectSector: "purdue" } };
    const list = (jobIds: string[]) => chatRows([repo], { jobIds, ...catalog, holder: null, text: "" }).map((c) => c.sessionId);
    expect(list(["w1"])).toEqual(["repo"]);
    expect(list(["w2", "code1"])).toEqual([]);
  });

  it("lists a thread filed under one of the job's projects, newest first, and none of another job's project", () => {
    const filed = [meta("loose", { updatedAt: 3 }), meta("survey", { workspaceId: null, projectId: "survey", updatedAt: 9 }), meta("theirs", { workspaceId: null, projectId: "theirs", updatedAt: 99 })];
    expect(chatRows(filed, { jobIds: ["w1"], ...catalog, holder: null, text: "" }).map((c) => c.sessionId)).toEqual(["survey", "loose"]);
  });

  it("narrows by his words in the title", () => {
    expect(chatRows([meta("a", { title: "Budget review" }), meta("b", { title: "Signup form" })], { jobIds: ["w1"], ...catalog, holder: null, text: "bud rev" }).map((c) => c.sessionId)).toEqual(["a"]);
  });
});

describe("Open beside a chat… from Work search", () => {
  it("sends a file, a form or a LifeOS document of a job by its source, and nothing of no job or no source", () => {
    expect(besideOf(file("Budget.xlsx"))).toEqual({ workspaceId: "w1", ref: { at: "file", host: "env_box", path: "/w/Budget.xlsx" }, name: "Budget.xlsx" });
    expect(besideOf({ ...file("Budget.xlsx"), workspaceId: null })).toBeNull();
    expect(besideOf(mail)).toBeNull();
    expect(besideOf({ ...file("x"), open: { to: "chip", chip: { kind: "item", label: "Deck", ref: { at: "item", id: "i1" } } } })).toBeNull();
  });
});
