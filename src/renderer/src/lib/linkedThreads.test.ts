import { describe, expect, it } from "vitest";
import type { SessionMeta } from "./tcserver/types";
import { linkedGroups } from "./linkedThreads";

const meta = (id: string, o: Partial<SessionMeta>): SessionMeta => ({ id, title: id, parentId: null, archived: false, updatedAt: 1, workspaceId: null, ...o }) as SessionMeta;

describe("the threads that came across a link, in a column", () => {
  const metas = [
    meta("marked", { workspaceId: "site", linkFrom: { host: "box", workspaceId: "job", by: "thread" }, updatedAt: 3 }),
    meta("his", { workspaceId: "site", linkFrom: { host: "box", workspaceId: "job", by: "owner" }, updatedAt: 5 }),
    meta("child", { parentId: "marked", linkFrom: { host: "box", workspaceId: "job", by: "thread" } }),
    meta("gone", { archived: true, linkFrom: { host: "box", workspaceId: "job", by: "thread" } }),
    meta("plain", { workspaceId: "site" }),
    meta("back", { scope: "work", workspaceId: "job", linkFrom: { host: "box", workspaceId: "site", by: "thread" }, updatedAt: 2 }),
    meta("back2", { scope: "work", workspaceId: "cosmic", linkFrom: { host: "mac", workspaceId: "site-mac", by: "thread" }, updatedAt: 4 }),
  ];
  const workspaces = [
    { id: "job", name: "Purdue" },
    { id: "cosmic", name: "Cosmic" },
  ];
  const ids = (groups: { label: string; items: SessionMeta[] }[]) => groups.map((g) => [g.label, g.items.map((m) => m.id)]);

  it("a job lists the root code threads it started or he opened from it under Code, newest first", () => {
    expect(ids(linkedGroups(metas, { kind: "job", workspaceIds: ["job"] }, workspaces, (m) => m))).toEqual([["Code", ["his", "marked"]]]);
  });

  it("a code workspace lists the Work threads it started under each job's name, its copies on other hosts as one", () => {
    expect(ids(linkedGroups(metas, { kind: "code", workspaceIds: ["site", "site-mac"] }, workspaces, (m) => m))).toEqual([
      ["Cosmic", ["back2"]],
      ["Purdue", ["back"]],
    ]);
  });

  it("nothing when nothing came across", () => {
    expect(linkedGroups(metas, { kind: "code", workspaceIds: ["other"] }, workspaces, (m) => m)).toEqual([]);
  });
});

describe("the column's items", () => {
  it("lists a link's groups under the job's threads, and under a code workspace's cards and chats", async () => {
    const { sidebarItems } = await import("./sidebarRows");
    const empty = { projects: [], chats: [], archived: [] } as never;
    const linked = [{ key: "linked:code", label: "Code", items: [] }];
    expect(sidebarItems(empty, false, true, "job", linked).map((i) => i.kind)).toEqual(["work-projects", "work-threads", "linked"]);
    expect(sidebarItems(empty, false, false, null, linked).map((i) => i.kind)).toEqual(["linked"]);
    expect(sidebarItems(empty, false, false, null).map((i) => i.kind)).toEqual(["empty"]);
  });
});
