import { describe, expect, it } from "vitest";
import type { WorkspaceLink } from "@shared/contract-work-links";
import { kindOfKey } from "@shared/workspaceKey";
import { workspaceKeysOf } from "../../../../main/server/workspaceKeys";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import { threadWorkspace, workspaceIdentity, type Computers } from "./index";

// One fleet, read two ways: the window sees every computer's rows, a host sees its own rows and the link rows
// it holds. Away asks the host by the key the window shows, so the two must name each thread's workspace alike.
const HOME = "env_home";
const BOX = "box";
const ws = (environmentId: string, id: string, fields: Partial<WorkspaceMeta> = {}): WorkspaceMeta =>
  ({ id, environmentId, name: id, path: `/${environmentId}/${id}`, git: true, createdAt: 1, ...fields });

const rows: WorkspaceMeta[] = [
  ws("local", "site", { linkId: "wl_site", createdAt: 4 }),
  ws("local", "notes"),
  ws(BOX, "site2", { linkId: "wl_site", createdAt: 2 }),
  ws(BOX, "site3", { linkId: "wl_site", createdAt: 9 }),
  ws(BOX, "tool"),
  ws(BOX, "garden", { kind: "work", sector: "garden" }),
  ws(BOX, "shop", { kind: "work", sector: "shop" }),
  ws(BOX, "plain", { kind: "work" }),
];
const link = (id: string, madeAt: number, job: string, sector: string | null, code: { host: string; id: string; linkId?: string }): WorkspaceLink => ({
  id, madeAt, workHost: BOX, workWorkspaceId: job, workSector: sector, workName: job,
  codeHost: code.host, codeWorkspaceId: code.id, codeLinkId: code.linkId ?? null, codeName: code.id,
});
const links = [
  link("l2", 5, "shop", "shop", { host: HOME, id: "site", linkId: "wl_site" }),
  link("l1", 3, "garden", "garden", { host: HOME, id: "site", linkId: "wl_site" }),
  link("l3", 7, "plain", null, { host: BOX, id: "tool" }),
];

function computers(primary: string): Computers {
  const all = new Set(["local", BOX]);
  return { primary, box: BOX, ownOrder: [], workOn: all, reachable: all, hostIds: new Map([["local", HOME]]) };
}
const windowOf = (order: WorkspaceMeta[], held: WorkspaceLink[] = links) => workspaceIdentity({ ...computers("local"), workspaces: order, links: held });
const hostOf = (host: string, held: WorkspaceLink[] = links) => workspaceKeysOf({
  environmentId: host,
  workspaces: () => rows.filter((w) => (w.environmentId === "local" ? HOME : w.environmentId) === host),
  links: () => held,
  projectWorkspace: () => null,
});

type Thread = { host: string; workspaceId: string | null; scope: "work" | "code"; linkFrom?: { host: string; workspaceId: string }; projectId?: string };
const both = (t: Thread, held: WorkspaceLink[] = links, order = rows) => ({
  window: threadWorkspace(windowOf(order, held), { workspace: t.workspaceId ? { host: t.host, workspaceId: t.workspaceId } : null, scope: t.scope, linkFrom: t.linkFrom, projectId: t.projectId }),
  host: hostOf(t.host, held)({ workspaceId: t.workspaceId, scope: t.scope, linkFrom: t.linkFrom, projectId: null }),
});

describe("a thread's workspace key, on the host and in the window", () => {
  const cases: [string, Thread, string][] = [
    ["a job's Work thread", { host: BOX, workspaceId: "garden", scope: "work" }, "job:garden"],
    ["a job with no sector", { host: BOX, workspaceId: "plain", scope: "work" }, "job:box:plain"],
    ["a thread in a linked repo follows the oldest link's job", { host: HOME, workspaceId: "site", scope: "code" }, "job:garden"],
    ["a thread in a standalone repo", { host: HOME, workspaceId: "notes", scope: "code" }, "code:env_home:notes"],
    ["a Work chat", { host: BOX, workspaceId: null, scope: "work" }, "workChats"],
    ["a chat outside every workspace", { host: HOME, workspaceId: null, scope: "code" }, "chats"],
    ["a child started across a link follows the job it started from", { host: HOME, workspaceId: "site", scope: "code", linkFrom: { host: BOX, workspaceId: "shop" } }, "job:shop"],
    ["a Work thread opened in the linked repo", { host: HOME, workspaceId: "site", scope: "work", linkFrom: { host: BOX, workspaceId: "shop" } }, "job:shop"],
    ["the same repo's copy on a second computer", { host: BOX, workspaceId: "site2", scope: "code" }, "job:garden"],
    ["a second computer's child across the link", { host: BOX, workspaceId: "site2", scope: "code", linkFrom: { host: BOX, workspaceId: "shop" } }, "job:shop"],
    ["a younger copy on one computer stands alone", { host: BOX, workspaceId: "site3", scope: "code" }, "code:box:site3"],
    ["a repo linked to a job with no sector", { host: BOX, workspaceId: "tool", scope: "code" }, "job:box:plain"],
  ];
  it.each(cases)("%s", (_name, thread, key) => {
    expect(both(thread)).toEqual({ window: key, host: key });
    expect(kindOfKey(key)).toBeDefined();
  });

  it("names a shared repo's owner alike whatever order the window met the rows and links in", () => {
    const thread: Thread = { host: HOME, workspaceId: "site", scope: "code" };
    for (const order of [rows, [...rows].reverse()]) {
      for (const held of [links, [...links].reverse()]) expect(both(thread, held, order)).toEqual({ window: "job:garden", host: "job:garden" });
    }
  });

  it("moves with the links: unlinked, the repo is its own on both computers", () => {
    const none = links.filter((l) => l.id === "l3");
    expect(both({ host: HOME, workspaceId: "site", scope: "code" }, none)).toEqual({ window: "code:wl_site", host: "code:wl_site" });
    expect(both({ host: BOX, workspaceId: "site2", scope: "code" }, none)).toEqual({ window: "code:wl_site", host: "code:wl_site" });
    // The job it started from is gone from the links: the stamp alone names nothing.
    expect(both({ host: HOME, workspaceId: "site", scope: "code", linkFrom: { host: BOX, workspaceId: "shop" } }, links.filter((l) => l.id !== "l2")))
      .toEqual({ window: "job:garden", host: "job:garden" });
  });

  it("gives no key to a thread filed nowhere this computer holds", () => {
    expect(both({ host: HOME, workspaceId: "gone", scope: "code" })).toEqual({ window: undefined, host: undefined });
    const host = hostOf(HOME);
    expect(host({ workspaceId: null, projectId: "p1", scope: "code" })).toBeUndefined();
    expect(threadWorkspace(windowOf(rows), { workspace: null, scope: "code", projectId: "p1" })).toBeUndefined();
  });
});
