// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { workspaceIdentity } from "../../identity";
import type { WorkspaceLinks } from "../combine";
import { newThreadContext } from "../../../lib/projectHostChoice";
import { everyTypeAt, registerWorkspacePolicy } from "../../../lib/workspacePolicy";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import type { WorkspaceMeta, ProjectMeta } from "../../../lib/tcserver/types";
import { projectPolicy } from "./start";
import { rememberOrigin } from "./draftOrigin";

const repo = { id: "site", environmentId: "local", name: "Site", path: "/site", linkId: "wl_site" };
const job = { id: "lab", environmentId: "box", name: "Lab", path: "/lab", kind: "work", sector: "lab" };
const workspaces = [repo, job, { ...repo, id: "copy", environmentId: "box", path: "/copy" },
  { ...job, id: "team", sector: "team" }, { ...repo, id: "solo", linkId: null }] as WorkspaceMeta[];
const projects = [{ id: "p", workspaceId: "site", environmentId: "local", cwd: "/site/app", linkId: "app" },
  { id: "q", workspaceId: "copy", environmentId: "box", cwd: "/copy/app", linkId: "app" }] as ProjectMeta[];
const context = { projectId: "p", workspaceId: "site", cwd: "/site/app" };
function policy(state = "ready", linked = true) {
  const identity = workspaceIdentity({
    workspaces, primary: "local", box: "box", reachable: new Set(["box"]), workOn: new Set(["box"]), ownOrder: [],
    links: (linked ? ["lab", "team"] : []).map(workWorkspaceId => ({
      workHost: "box", workWorkspaceId, codeHost: "local", codeWorkspaceId: "site", madeAt: 1,
    })) as never,
  });
  const workspaceLinks = { identity, links: [], state: () => state } as WorkspaceLinks;
  return projectPolicy({ identity, workspaceLinks }, "job:team");
}
afterEach(() => vi.restoreAllMocks());

it("picks the home checkout at the repo's root for New thread, from a folder's row too, and sends a project origin for that copy", () => {
  vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ ...workspaceStore.getSnapshot(), workspaces, projects });
  const p = policy();
  const stop = registerWorkspacePolicy(p);
  try {
    const at = newThreadContext(context, projects, { environmentId: "local", projectId: "p" });
    expect(at).toEqual({ projectId: null, workspaceId: "copy", cwd: "/copy" });
    expect(p.origin({ id: "new", ...at }, "box")).toEqual({ host: "box", workspaceId: "team" });
    expect(newThreadContext({ projectId: null, workspaceId: "site", cwd: "/site" }, projects, null))
      .toEqual({ projectId: null, workspaceId: "copy", cwd: "/copy" });
  } finally { stop(); }
  expect(newThreadContext(context, projects, { environmentId: "local", projectId: "p" })).toEqual(context);
});

it("keeps a picker choice across tab changes, never downgrades on unlink or offline", () => {
  rememberOrigin("picked", "job:lab");
  const draft = { id: "picked", workspaceId: "copy" };
  expect(policy().origin(draft, "box")).toEqual({ host: "box", workspaceId: "lab" });
  expect(() => policy("offline").origin(draft, "box")).toThrow(/out of reach/);
  expect(() => policy("ready", false).origin(draft, "box")).toThrow(/no longer belongs/);
  expect(() => policy().origin({ ...draft, workspaceId: "site" }, "local")).toThrow(/out of reach/);
});

it("leaves job-only, Chats and solo drafts unchanged and waits for outstanding links", () => {
  const p = policy();
  expect(p.origin({ id: "work", workspaceId: "lab" }, "box")).toBeUndefined();
  expect(p.origin({ id: "chat" }, "box")).toBeUndefined();
  expect(p.origin({ id: "plain", workspaceId: "solo" }, "local")).toBeUndefined();
  expect(() => policy("loading", false).origin({ id: "cold", workspaceId: "site" }, "local")).toThrow(/loading/);
});

it("stamps the actual first create once and removes the policy for a classic draft", async () => {
  const { ensureCreated } = await import("../../../lib/tcserver/commands");
  const { sessionStore } = await import("../../../lib/tcserver/store");
  const { registry } = await import("../../../lib/connection");
  const { newSession } = await import("../../../lib/session");
  const request = vi.fn(async (_method: string, params: unknown) => params);
  vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ ...workspaceStore.getSnapshot(), workspaces, projects });
  vi.spyOn(registry, "linkOf").mockReturnValue({ environmentId: "box", request } as unknown as ReturnType<typeof registry.linkOf>);
  vi.spyOn(sessionStore, "adopt").mockImplementation(() => {});
  const draft = { ...newSession("box", "claude", "/copy/app"), id: "first", workspaceId: "copy", projectId: "q" };
  const stop = registerWorkspacePolicy(policy());
  try { await ensureCreated(draft); } finally { stop(); }
  await ensureCreated({ ...draft, id: "plain-draft" });
  const calls = request.mock.calls.filter(([method]) => method === "session.create").map(([, params]) => params);
  expect(calls[0]).toMatchObject({ scope: "work", fromJob: { host: "box", workspaceId: "team" }, projectId: "q" });
  expect(calls[1]).not.toHaveProperty("fromJob");
  expect(calls[1]).not.toHaveProperty("scope");
});

it("uses the job theme and header for a repo copy, leaving solo code alone", async () => {
  const { placeKind } = await import("../../../lib/placeScheme");
  const { sessionStore } = await import("../../../lib/tcserver/store");
  const catalog = { workspaces, loaded: true };
  vi.spyOn(sessionStore, "metaOf").mockReturnValue({
    workspaceId: "site", environmentId: "local", linkFrom: { host: "box", workspaceId: "team", by: "thread" },
  } as never);
  const p = policy();
  const stop = registerWorkspacePolicy(p);
  try {
    expect(placeKind("/copy", catalog)).toBe("work");
    rememberOrigin("s", "job:lab");
    expect(p.heading("s")?.id).toBe("team");
    expect(p.job(workspaces[4]!)).toBeUndefined();
    expect(p.needsPress({ linkFrom: { by: "thread", projectSector: "team" } } as never)).toBe(true);
    expect(p.needsPress({ linkFrom: { by: "thread" } } as never)).toBe(false);
    expect(p.needsPress({ linkFrom: { projectPress: true } } as never)).toBe(true);
  } finally { stop(); }
  expect(placeKind("/copy", catalog)).toBe("code");
});

it("lets a plain repo send through a failed link read, and ignores unrelated loading homes", () => {
  const plain = { id: "plain-failed", workspaceId: "solo" };
  expect(policy("failed", false).origin(plain, "local")).toBeUndefined();
  expect(policy("failed", false).origin({ id: "site-alone", workspaceId: "site" }, "local")).toBeUndefined();
  expect(policy("loading", false).origin(plain, "local")).toBeUndefined();
  expect(() => policy("loading", false).origin({ id: "possible", workspaceId: "copy" }, "box")).toThrow(/loading/);
});

it.each([true, false])("fetches the linked checkout before creating on the home and clears progress (signed in %s)", async signedIn => {
  const { ensureCreated } = await import("../../../lib/tcserver/commands");
  const { sessionStore } = await import("../../../lib/tcserver/store");
  const { registry } = await import("../../../lib/connection");
  const { newSession } = await import("../../../lib/session");
  const { draftProgress } = await import("../../../lib/workspacePolicy");
  const original = { ...repo, githubRepo: "team/site" } as WorkspaceMeta;
  const rows = [original, workspaces[1]!];
  const id = "fetch-" + signedIn;
  const draft = { ...newSession("local", "claude", "/site/app"), id, projectId: "p", workspaceId: "site" };
  const identity = workspaceIdentity({ workspaces: rows, primary: "local", box: "box", reachable: new Set(["box", "local"]),
    workOn: new Set(["box"]), ownOrder: [], links: [{ workHost: "box", workWorkspaceId: "lab",
      codeHost: "local", codeWorkspaceId: "site", madeAt: 1 }] as never });
  const snapshot = workspaceStore.getSnapshot();
  let refreshed = false;
  vi.spyOn(workspaceStore, "getSnapshot").mockImplementation(() => ({
    ...snapshot, workspaces: refreshed ? workspaces : rows, projects: refreshed ? projects : [projects[0]!],
  }));
  vi.spyOn(workspaceStore, "refresh").mockImplementation(async () => { refreshed = true; });
  const request = vi.fn(async (method: string, params: unknown) => {
    if (method !== "project.ensureLinked") return params;
    expect(draftProgress(id)).toBe("Getting the repo…");
    return signedIn ? { project: projects[1] } : { project: null, note: "no GitHub sign-in on this computer" };
  });
  const link = { connected: true, environmentId: "box", request } as never;
  vi.spyOn(registry, "link").mockImplementation(host => host === "box" ? link : undefined);
  vi.spyOn(registry, "linkOf").mockImplementation(host => { expect(host).toBe("box"); return link; });
  vi.spyOn(sessionStore, "adopt").mockImplementation(() => {});
  const stop = registerWorkspacePolicy(projectPolicy({ identity, workspaceLinks: { links: [], state: () => "ready" } as WorkspaceLinks }));
  try {
    if (signedIn) {
      await ensureCreated(draft);
      expect(request).toHaveBeenCalledWith("session.create", expect.objectContaining({
        projectId: "q", workspaceId: "copy", cwd: "/copy/app", scope: "work", fromJob: { host: "box", workspaceId: "lab" },
      }));
    } else {
      await expect(ensureCreated(draft)).rejects.toThrow(/isn’t signed in to GitHub/);
      expect(request.mock.calls.some(([method]) => method === "session.create")).toBe(false);
    }
    expect(request).toHaveBeenCalledWith("project.ensureLinked", expect.objectContaining({
      projectLinkId: "app", workspaceLinkId: "wl_site", workspaceGithubRepo: "team/site", clone: true,
    }));
    expect(draftProgress(id)).toBeUndefined();
  } finally { stop(); }
});

it("says a job's own thread and a Work Chat take every type, and leaves repos, Chats and the classic app their own rule", () => {
  const filed = [...projects, { id: "filed", workspaceId: "lab", environmentId: "box", cwd: "/lab/x" }] as ProjectMeta[];
  vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ ...workspaceStore.getSnapshot(), workspaces, projects: filed });
  const p = policy();
  const lab = { environmentId: "box", workspaceId: "lab" };
  expect(p.everyType!(lab)).toBe(true);
  // filed under one of the job's projects, whose row may carry no workspace of its own
  expect(p.everyType!({ environmentId: "box", projectId: "filed" })).toBe(true);
  // a job no repo is linked to
  expect(policy("ready", false).everyType!(lab)).toBe(true);
  // a repo and its project, a chat outside every workspace, and a workspace no tab holds
  for (const row of [{ environmentId: "local", workspaceId: "site" }, { environmentId: "box", projectId: "q" }, { environmentId: "box" }, { environmentId: "box", workspaceId: null }, { environmentId: "box", workspaceId: "gone" }])
    expect(p.everyType!(row), JSON.stringify(row)).toBe(false);
  // A Work Chat stands outside every workspace and takes every type too; a code chat there has its own list already.
  expect(p.everyType!({ environmentId: "box", scope: "work" })).toBe(true);
  expect(p.everyType!({ environmentId: "box", workspaceId: null, projectId: null, scope: "work" })).toBe(true);
  expect(p.everyType!({ environmentId: "box", scope: "code" })).toBe(false);
  // a stamped Work row whose workspace no tab holds is no Work Chat
  expect(p.everyType!({ environmentId: "box", workspaceId: "gone", scope: "work" })).toBe(false);
  // The classic app registers no policy: a job there keeps Work's two types.
  expect(everyTypeAt(lab)).toBe(false);
  const stop = registerWorkspacePolicy(p);
  try {
    expect(everyTypeAt(lab)).toBe(true);
    expect(everyTypeAt(null)).toBe(false);
  } finally { stop(); }
  expect(everyTypeAt(lab)).toBe(false);
});

// Root projects of the repo: two on this computer, the older one linked to its copy on the box.
const root = (id: string, createdAt: number, at: "site" | "copy" | "solo" = "site", linkId: string | null = null) => ({
  id, workspaceId: at, environmentId: at === "copy" ? "box" : "local", cwd: at === "copy" ? "/copy" : "/site",
  mode: "local", archived: false, linkId, createdAt,
});
const roots = [...projects, root("old", 1, "site", "main"), root("old-box", 2, "copy", "main"), root("new", 3),
  root("lone", 4, "solo"), root("late", 5, "solo")] as ProjectMeta[];
async function standIn(metas: object[]) {
  const { sessionStore } = await import("../../../lib/tcserver/store");
  const { registry } = await import("../../../lib/connection");
  vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ ...workspaceStore.getSnapshot(), workspaces, projects: roots });
  vi.spyOn(sessionStore, "metas").mockReturnValue(metas as never);
  vi.spyOn(sessionStore, "metaOf").mockImplementation(id => metas.find(m => (m as { id: string }).id === id) as never);
  vi.spyOn(registry, "statusOf").mockImplementation(id => ({ transport: id === "box" ? "open" : "closed" }) as never);
}
const place = (p: ReturnType<typeof projectPolicy>, ctx: { projectId: string | null; workspaceId: string | null; cwd: string }) => {
  const stop = registerWorkspacePolicy(p);
  try { return newThreadContext(ctx, roots, null); } finally { stop(); }
};
const unlinked = (standing?: string) => {
  const identity = workspaceIdentity({ workspaces, primary: "local", box: "box", reachable: new Set(["box"]),
    workOn: new Set(["box"]), ownOrder: [], links: [] });
  return projectPolicy({ identity, workspaceLinks: { identity, links: [], state: () => "ready" } as WorkspaceLinks }, undefined, standing);
};

it("files a repo draft with no project in the repo's home project, on the computer a linked project's thread takes", async () => {
  const draft = { projectId: null, workspaceId: "site", cwd: "/site" };
  // Nothing started yet: the oldest root project, whose copy on the box is the one in reach.
  await standIn([]);
  expect(place(unlinked(), draft)).toEqual({ projectId: "old-box", workspaceId: "copy", cwd: "/copy" });
  // His newest own thread names the project; a batch thread's project is passed over.
  await standIn([{ id: "t", environmentId: "local", projectId: "new", createdAt: 5 },
    { id: "b", environmentId: "local", projectId: "old", createdAt: 9, masterId: "m" }]);
  expect(place(unlinked(), draft)).toEqual({ projectId: "new", workspaceId: "site", cwd: "/site" });
  // The thread on screen decides before either, and its own computer's copy is taken.
  await standIn([{ id: "t", environmentId: "local", projectId: "new", createdAt: 5 },
    { id: "here", environmentId: "local", projectId: "old", createdAt: 1, masterId: "m" }]);
  expect(place(unlinked("here"), draft)).toEqual({ projectId: "old", workspaceId: "site", cwd: "/site" });
  // A repo on one computer, and one with no root project at all.
  expect(place(unlinked(), { projectId: null, workspaceId: "solo", cwd: "/site" }))
    .toEqual({ projectId: "lone", workspaceId: "solo", cwd: "/site" });
  const stop = registerWorkspacePolicy(unlinked());
  try { expect(newThreadContext(draft, projects, null)).toEqual(draft); } finally { stop(); }
});

it("files a job's repo draft in the home project on the job's home computer, with the job's mark", async () => {
  await standIn([{ id: "t", environmentId: "local", projectId: "old", createdAt: 5 }]);
  const p = policy();
  const at = place(p, { projectId: null, workspaceId: "site", cwd: "/site" });
  expect(at).toEqual({ projectId: "old-box", workspaceId: "copy", cwd: "/copy" });
  expect(p.origin({ id: "marked", ...at }, "box")).toEqual({ host: "box", workspaceId: "team" });
  // The home project has no copy on the job's home: that computer's own root project, by the same rule.
  await standIn([{ id: "t", environmentId: "local", projectId: "new", createdAt: 5 }]);
  expect(place(p, { projectId: null, workspaceId: "site", cwd: "/site" }))
    .toEqual({ projectId: "old-box", workspaceId: "copy", cwd: "/copy" });
});

it("keeps a repo draft in the root project it is filed in, though another is home", async () => {
  await standIn([{ id: "t", environmentId: "local", projectId: "old", createdAt: 5 }]);
  const draft = { projectId: "new", workspaceId: "site", cwd: "/site" };
  expect(place(unlinked(), draft)).toEqual(draft);
  expect(place(unlinked("t"), draft)).toEqual(draft);
});

it("gives a job's own draft and a Work Chat no project", async () => {
  await standIn([{ id: "t", environmentId: "local", projectId: "old", createdAt: 5 }]);
  for (const p of [policy(), policy("ready", false), unlinked("t")]) {
    for (const draft of [{ projectId: null, workspaceId: "lab", cwd: "/lab" }, { projectId: null, workspaceId: null, cwd: "/home/chats" }])
      expect(place(p, draft)).toEqual(draft);
  }
});

it("names no project in a thread's head where he turned one kind of thread off, and tells the head when that changes", async () => {
  const { putOneKind } = await import("./oneKind");
  const { sessionStore } = await import("../../../lib/tcserver/store");
  vi.spyOn(sessionStore, "metaOf").mockReturnValue({ workspaceId: "team", environmentId: "box", projectId: null } as never);
  const p = policy();
  const heard = vi.fn();
  const stop = p.subscribePlace!(heard);
  putOneKind("job:team", false);
  expect(heard).toHaveBeenCalledTimes(1);
  expect(p.projectName!("s")).toBeUndefined();
  putOneKind("job:team", true);
  expect(heard).toHaveBeenCalledTimes(2);
  // On, a thread in no project names none: the head keeps the job.
  expect(p.projectName!("s")).toBeUndefined();
  stop();
});

/** A job kept on the box, or on this computer with no sector, and a repo of it that only `at` has. */
async function apart({ sector = "lab" as string | null, githubRepo = null as string | null, at = "local", states = "ready", copied = false } = {}) {
  const { registry } = await import("../../../lib/connection");
  const { sessionStore } = await import("../../../lib/tcserver/store");
  const code = { ...repo, environmentId: at, githubRepo };
  const kept = { ...job, sector };
  const rows = [code, kept, ...(copied ? [{ ...repo, id: "copy", environmentId: "box", path: "/copy" }] : [])] as WorkspaceMeta[];
  const links = [{ workHost: "box", workWorkspaceId: "lab", codeHost: at, codeWorkspaceId: "site", codeLinkId: githubRepo && !copied ? "wl_site" : null, madeAt: 1 }] as never;
  const filed = [{ id: "root", workspaceId: "site", environmentId: at, cwd: "/site", mode: "local", name: "Site", linkId: "main" }] as ProjectMeta[];
  const identity = workspaceIdentity({ workspaces: rows, primary: "local", box: "box", reachable: new Set(["box", "local"]),
    workOn: new Set(["box"]), ownOrder: [], links });
  vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ ...workspaceStore.getSnapshot(), workspaces: rows, projects: filed });
  vi.spyOn(registry, "environment").mockImplementation(id => ({ id, name: id === "box" ? "Attic" : "Desk" }) as never);
  vi.spyOn(sessionStore, "isProvisional").mockReturnValue(false);
  return projectPolicy({ identity, workspaceLinks: { links, state: () => states } as unknown as WorkspaceLinks });
}
const atSite = async (id: string) => {
  const { newSession } = await import("../../../lib/session");
  return { ...newSession("local", "claude", "/site"), id, projectId: "root", workspaceId: "site" };
};

it("runs a job's repo thread on the computer that has the repo when the job's home has no copy and cannot fetch one", async () => {
  const p = await apart();
  const draft = await atSite("only-here");
  expect(p.seat!(draft)).toEqual({ on: "local" });
  expect(p.runsOn(draft)).toEqual({ environmentId: "local", workspaceId: "site" });
  expect(p.prepare!(draft)).toBeUndefined();
  // Filed under the job, whose home is another computer.
  expect(p.origin(draft, "local")).toEqual({ host: "box", workspaceId: "lab" });
});

it("moves it to the job's home when that can fetch the repo, unless he picked the computer that has it", async () => {
  const p = await apart({ githubRepo: "team/site" });
  const draft = await atSite("fetchable");
  expect(p.seat!(draft)).toEqual({ on: "box" });
  expect(() => p.origin(draft, "local")).toThrow(/out of reach/);
  p.picked!(draft.id, "local");
  expect(p.seat!(draft)).toEqual({ on: "local" });
  expect(p.prepare!(draft)).toBeUndefined();
  expect(p.origin(draft, "local")).toEqual({ host: "box", workspaceId: "lab" });
});

it("runs a job with no sector on its home alone, and says so when its repo is elsewhere", async () => {
  const p = await apart({ sector: null });
  const draft = await atSite("home-only");
  p.picked!(draft.id, "local");
  expect(p.seat!(draft)).toEqual({ on: "box", only: "Only Attic runs Lab" });
  expect(() => p.prepare!(draft)).toThrow("Only Attic runs Lab, and this repo isn’t there. Copy it to Attic and add it to Lab with Add repo…, then start the thread again.");
  expect(() => p.origin(draft, "local")).toThrow(/out of reach/);
});

it("names the computer that is away, and what brings the thread back", async () => {
  const p = await apart({ states: "offline" });
  expect(() => p.prepare!({ id: "away", environmentId: "local", projectId: "root", workspaceId: "site" } as never))
    .toThrow("Attic is out of reach. Bring it online, then send again.");
});

it("files a repo of two jobs under the job he opened the draft from, and moves the one unsent draft when he opens it from the other", async () => {
  const { tabOfDraft, pinned, pickHost, pickedHost, onOrigin, openOrigin } = await import("./draftOrigin");
  const heard = vi.fn();
  const stop = onOrigin(heard);
  vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ ...workspaceStore.getSnapshot(), workspaces, projects });
  const p = policy();
  // `policy` stands in the second job's tab.
  p.opened!("shared", { environmentId: "local", workspaceId: "site" });
  expect(pinned("shared")).toBe("job:team");
  expect(heard).toHaveBeenCalled();
  const identity = workspaceIdentity({ workspaces, primary: "local", box: "box", reachable: new Set(["box"]), workOn: new Set(["box"]), ownOrder: [],
    links: ["lab", "team"].map(workWorkspaceId => ({ workHost: "box", workWorkspaceId, codeHost: "local", codeWorkspaceId: "site", madeAt: 1 })) as never });
  const site = { host: "local", workspaceId: "site" };
  expect(tabOfDraft(identity, site, undefined, undefined)?.key).toBe("job:lab");
  expect(tabOfDraft(identity, site, pinned("shared"), undefined)?.key).toBe("job:team");
  // Opened again from the same job, the pick stands; from the other, the draft is that job's and the pick is gone.
  pickHost("shared", "local");
  openOrigin("shared", "job:team");
  expect(pickedHost("shared")).toBe("local");
  openOrigin("shared", "job:lab");
  expect(pinned("shared")).toBe("job:lab");
  expect(pickedHost("shared") ?? null).toBeNull();
  // A plain repo pins nothing.
  p.opened!("solo-draft", { environmentId: "local", workspaceId: "solo" });
  expect(pinned("solo-draft") ?? null).toBeNull();
  stop();
});

it("files a new thread in the repo's own project when the job's home has no copy, so it takes every type", async () => {
  const p = await apart();
  const { registry } = await import("../../../lib/connection");
  const { sessionStore } = await import("../../../lib/tcserver/store");
  vi.spyOn(sessionStore, "metas").mockReturnValue([]);
  vi.spyOn(registry, "statusOf").mockReturnValue({ transport: "open" } as never);
  const { projects: filed } = workspaceStore.getSnapshot();
  const at = { projectId: null, workspaceId: "site", cwd: "/site" };
  expect(p.place(at, filed)).toEqual({ projectId: "root", workspaceId: "site", cwd: "/site" });
  // No project at the repo's root yet: the draft keeps the folder.
  expect(p.place(at, [])).toEqual(at);
});

it("leaves a home that cannot tell its copy is the linked repo, and says what to press on it", async () => {
  const p = await apart({ githubRepo: "team/site", copied: true });
  const draft = await atSite("linked-early");
  expect(p.seat!(draft)).toEqual({ on: "local" });
  expect(() => p.prepare!({ ...draft, environmentId: "box", projectId: null, workspaceId: "copy" }))
    .toThrow("Attic can’t tell that its copy is the repo Lab uses. Pick Desk for this thread, or remove the repo from Lab and add it again.");
});
