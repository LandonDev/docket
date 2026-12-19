// @vitest-environment jsdom
import type { WorkspaceLink } from "@shared/contract-work-links";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RETURN_KEY, returnOf } from "../../lib/workReturn";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import { forgetReturnWindow, keepReturn } from "../../work/shell/returnRecord";
import { workspaceIdentity, type MemberRef, type WorkspaceIdentity } from "../identity";
import { keepLast, lastPlace, repoOf } from "./lastPlace";

const site: WorkspaceMeta = { id: "one", environmentId: "local", name: "Site", path: "/site", git: true, createdAt: 4, linkId: "wl_site" };
const garden: WorkspaceMeta = { id: "job", environmentId: "box", name: "Garden", path: "/garden", git: false, createdAt: 1, kind: "work", sector: "garden" };
const orchard: WorkspaceMeta = { ...garden, id: "job2", name: "Orchard", path: "/orchard", createdAt: 2, sector: "orchard" };
const member: MemberRef = { host: "env_home", workspaceId: site.id };
const join: WorkspaceLink = {
  id: "join", madeAt: 1, workHost: "box", workWorkspaceId: "job", workSector: "garden", workName: "Garden",
  codeHost: member.host, codeWorkspaceId: member.workspaceId, codeLinkId: "wl_site", codeName: "Site",
};
const all = new Set(["local", "box"]);
const identity = (links: WorkspaceLink[] = [], named = true, repo = site, jobs = [garden]): WorkspaceIdentity => workspaceIdentity({
  primary: "local", box: "box", ownOrder: [], workOn: all, reachable: all,
  hostIds: named ? new Map([["local", "env_home"]]) : undefined, workspaces: [repo, ...jobs], links,
});
const apart = identity();
const linked = identity([join]);
const tab = (model: WorkspaceIdentity, key: string) => model.tabs.find(entry => entry.key === key)!;
const thread = { host: "env_home", sessionId: "left" };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
  forgetReturnWindow();
});

it("finds a repo's place in the job's tab once the repo is linked into the job", () => {
  expect(apart.tabs.map(entry => entry.key)).toEqual(["code:wl_site", "job:garden"]);
  expect(repoOf(tab(apart, "code:wl_site"), "code:wl_site")).toBeUndefined();
  keepLast("code:wl_site", { thread, target: member });
  expect(linked.tabs.map(entry => entry.key)).toEqual(["job:garden"]);
  expect(lastPlace(linked, tab(linked, "job:garden"))).toEqual({ at: 1000, thread, target: member });
});

it("finds it in the repo's own tab again after the unlink, and no longer in the job's", () => {
  const job = tab(linked, "job:garden");
  expect(repoOf(job, "code:wl_site")).toBe("code:wl_site");
  expect(repoOf(job, "job:garden")).toBeUndefined();
  keepLast("job:garden", { of: "code:wl_site", thread, target: member });
  expect(lastPlace(linked, job)?.thread).toEqual(thread);
  expect(lastPlace(apart, tab(apart, "code:wl_site"))?.thread).toEqual(thread);
  expect(lastPlace(apart, tab(apart, "job:garden"))).toBeUndefined();
});

it("takes the newest of the tab's own place and one a link brought in", () => {
  const job = tab(linked, "job:garden");
  keepLast("code:wl_site", { thread, target: member });
  vi.setSystemTime(2000);
  keepLast("job:garden", {});
  expect(lastPlace(linked, job)).toEqual({ at: 2000 });
  vi.setSystemTime(3000);
  keepLast("job:garden", { of: "code:wl_site", tabId: "files" });
  expect(lastPlace(linked, job)).toEqual({ at: 3000, of: "code:wl_site", tabId: "files" });
});

it("keeps a pane in each job a repo is linked into, and gives the repo's own to the first", () => {
  const second = { ...join, id: "join2", madeAt: 2, workWorkspaceId: orchard.id, workSector: "orchard", workName: "Orchard" };
  const both = identity([join, second], true, site, [garden, orchard]);
  expect(both.tabs.map(entry => entry.key)).toEqual(["job:garden", "job:orchard"]);
  keepLast("code:wl_site", { thread, target: member });
  expect(lastPlace(both, tab(both, "job:garden"))?.thread).toEqual(thread);
  expect(lastPlace(both, tab(both, "job:orchard"))).toBeUndefined();

  const other = { ...thread, sessionId: "theirs" };
  vi.setSystemTime(2000);
  keepLast("job:orchard", { of: "code:wl_site", thread: other, target: member });
  expect(lastPlace(both, tab(both, "job:orchard"))?.thread).toEqual(other);
  expect(lastPlace(both, tab(both, "job:garden"))?.thread).toEqual(thread);

  // The repo leaves the second job: its pane there goes to the job that still holds the repo.
  const one = identity([join], true, site, [garden, orchard]);
  expect(lastPlace(one, tab(one, "job:garden"))?.thread).toEqual(other);
  expect(lastPlace(one, tab(one, "job:orchard"))).toBeUndefined();
});

it("follows a key through its move when the computer names itself", () => {
  const solo = { ...site, linkId: null };
  const before = identity([], false, solo);
  const early = before.tabs[0].key;
  expect(early).toBe("code:local:one");
  keepLast(early, { thread });
  const after = identity([], true, solo);
  expect(lastPlace(after, tab(after, "code:env_home:one"))?.thread).toEqual(thread);
  vi.setSystemTime(2000);
  keepLast("code:env_home:one", { thread: { ...thread, sessionId: "newer" } });
  expect(lastPlace(after, tab(after, "code:env_home:one"))?.thread?.sessionId).toBe("newer");
});

it("keeps a place through a reload, hands it to a relaunched window, and reads a broken record as none", () => {
  keepLast("code:wl_site", { thread, target: member });
  forgetReturnWindow();
  expect(lastPlace(apart, tab(apart, "code:wl_site"))?.thread).toEqual(thread);
  forgetReturnWindow(true);
  expect(lastPlace(apart, tab(apart, "code:wl_site"))?.thread).toEqual(thread);

  const record = JSON.parse(localStorage.getItem(RETURN_KEY)!);
  for (const window of Object.values<{ spots: Record<string, unknown> }>(record)) {
    window.spots["code:wl_site"] = { places: { last: { at: "soon", thread } } };
    window.spots["job:garden"] = { places: { last: { at: 5, thread: { host: "", sessionId: 7 }, tabId: 3 } } };
  }
  localStorage.setItem(RETURN_KEY, JSON.stringify(record));
  forgetReturnWindow();
  expect(lastPlace(apart, tab(apart, "code:wl_site"))).toBeUndefined();
  expect(lastPlace(apart, tab(apart, "job:garden"))).toEqual({ at: 5 });
});

it("shares the window's return record with Work's own entry and leaves it whole", () => {
  keepReturn(garden.id, { view: "mail", places: { mail: { message: "m1" } } });
  keepLast("job:garden", {});
  expect(returnOf(garden.id)).toEqual({ view: "mail", places: { mail: { message: "m1" } } });
  expect(Object.keys(JSON.parse(localStorage.getItem(RETURN_KEY)!))).toHaveLength(1);
  expect(lastPlace(apart, tab(apart, "job:garden"))).toEqual({ at: 1000 });
});
