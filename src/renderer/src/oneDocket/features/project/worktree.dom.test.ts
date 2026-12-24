// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registry } from "../../../lib/connection";
import { notSentWords } from "../../../lib/dialogErrorWords";
import { newThreadContext } from "../../../lib/projectHostChoice";
import { projectDrafts } from "../../../lib/projectDrafts";
import { newSession, type Session } from "../../../lib/session";
import { ensureCreated } from "../../../lib/tcserver/commands";
import { sessionStore } from "../../../lib/tcserver/store";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { draftProgress, registerWorkspacePolicy } from "../../../lib/workspacePolicy";
import { workspaceIdentity } from "../../identity";
import type { WorkspaceLinks } from "../combine";
import { projectPolicy } from "./start";
import { autoName, makeWorktree, opens, repoKey, worktreeFailure, worktreePicks, worktreesOf } from "./worktree";

// One repo on two computers (linked), a job on the box that holds it, and a row of a worktree on each copy.
const repo = { id: "site", environmentId: "local", name: "Site", path: "/site", linkId: "wl_site", git: true };
const copy = { ...repo, id: "copy", environmentId: "box", path: "/copy" };
const job = { id: "lab", environmentId: "box", name: "Lab", path: "/lab", kind: "work", sector: "lab" };
const workspaces = [repo, copy, job] as WorkspaceMeta[];
const root = { id: "p", workspaceId: "site", environmentId: "local", cwd: "/site", mode: "local", linkId: "app", branch: "main", createdAt: 1 };
const projects = [
  root,
  { ...root, id: "q", workspaceId: "copy", environmentId: "box", cwd: "/copy" },
  { id: "w1", workspaceId: "site", environmentId: "local", cwd: "/wt/fix", mode: "worktree", branch: "fix", name: "fix", createdAt: 5 },
  { id: "w2", workspaceId: "copy", environmentId: "box", cwd: "/wt/box-fix", mode: "worktree", branch: "box-fix", name: "box-fix", createdAt: 6 },
  { id: "w3", workspaceId: "site", environmentId: "local", cwd: "/wt/old", mode: "worktree", branch: "old", name: "old", archived: true, createdAt: 7 },
] as ProjectMeta[];

function policy(linked: boolean) {
  const identity = workspaceIdentity({
    workspaces, primary: "local", box: "box", reachable: new Set(["box", "local"]), workOn: new Set(["box"]), ownOrder: [],
    links: (linked ? [{ workHost: "box", workWorkspaceId: "lab", codeHost: "local", codeWorkspaceId: "site", madeAt: 1 }] : []) as never,
  });
  return projectPolicy({ identity, workspaceLinks: { identity, state: () => "ready" } as WorkspaceLinks }, linked ? "job:lab" : undefined);
}

type Answer = (method: string, params: Record<string, unknown>) => unknown;
/** A computer's link that takes any create, unless `answer` says otherwise. */
let features = ["create.worktree"];
function linkFor(env: string, answer?: Answer) {
  const request = vi.fn(async (method: string, params: Record<string, unknown>) => {
    const said = answer?.(method, params);
    if (said !== undefined) return said;
    if (method === "project.branches") return { locals: ["main", "fix"], remotes: ["origin/main"], current: "main" };
    return params;
  });
  return { connected: true, environmentId: env, request };
}

let catalog: ProjectMeta[] = projects;
let rows: Session[] = [];
function draftOn(env: "local" | "box", over: Partial<Session> = {}): Session {
  const at = env === "local" ? root : projects[1]!;
  const draft = { ...newSession(env, "claude", at.cwd), id: "draft", projectId: at.id, workspaceId: at.workspaceId, ...over };
  rows = [draft];
  return draft;
}

beforeEach(() => {
  features = ["create.worktree"];
  vi.spyOn(registry, "statusOf").mockImplementation(() => ({ transport: "open", lastHello: { features } }) as never);
  catalog = projects;
  rows = [];
  localStorage.clear();
  worktreePicks.reload();
  projectDrafts.reload();
  const snapshot = workspaceStore.getSnapshot();
  vi.spyOn(workspaceStore, "getSnapshot").mockImplementation(() => ({ ...snapshot, workspaces, projects: catalog }));
  vi.spyOn(workspaceStore, "refresh").mockResolvedValue(undefined);
  vi.spyOn(sessionStore, "mutate").mockImplementation(update => { rows = typeof update === "function" ? update(rows) : update; });
  vi.spyOn(sessionStore, "adopt").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("a draft's pick of a new worktree", () => {
  it("is kept by the draft's id across a reload, and the oldest picks go first", () => {
    worktreePicks.set("a", { branch: " fix/login ", baseRef: "origin/main" }, undefined, 1);
    worktreePicks.reload();
    expect(worktreePicks.get("a")).toEqual({ branch: "fix/login", baseRef: "origin/main" });
    for (let n = 0; n < 40; n++) worktreePicks.set(`d${n}`, { branch: "", baseRef: null }, undefined, 10 + n);
    expect(worktreePicks.get("a")).toBeUndefined();
    expect(worktreePicks.get("d39")).toEqual({ branch: "", baseRef: null });
    worktreePicks.set("d39", null);
    expect(worktreePicks.get("d39")).toBeUndefined();
  });

  it("belongs to the repo it was made in: a draft he moves to another repo starts in that repo's folder", async () => {
    const local = linkFor("local");
    vi.spyOn(registry, "link").mockReturnValue(local as never);
    // Made in the linked repo, read on either copy of it; another repo's draft does not see it.
    worktreePicks.set("draft", { branch: "feature", baseRef: null }, repoKey(repo));
    expect(repoKey(repo)).toBe(repoKey(copy));
    expect(worktreePicks.get("draft", repoKey(copy))).toEqual({ branch: "feature", baseRef: null });
    expect(worktreePicks.get("draft", "local:other")).toBeUndefined();
    // He moved the draft to another repo since: the send makes nothing and drops the pick.
    worktreePicks.set("draft", { branch: "feature", baseRef: null }, "local:other");
    const draft = draftOn("local");
    expect(await makeWorktree(draft, { branch: "feature", baseRef: null })).toBe(draft);
    expect(local.request).not.toHaveBeenCalled();
    expect(worktreePicks.get("draft")).toBeUndefined();
  });

  it("survives place: the draft moves to the job's home copy and its worktree is made there", async () => {
    const box = linkFor("box");
    vi.spyOn(registry, "link").mockImplementation(host => (host === "box" ? box : undefined) as never);
    vi.spyOn(registry, "linkOf").mockReturnValue(box as never);
    const p = policy(true);
    const stop = registerWorkspacePolicy(p);
    try {
      worktreePicks.set("placed", { branch: "feature", baseRef: "origin/main" });
      // The job's pin is kept by the draft's id (start.ts): this draft has an id of its own.
      // `place` files the repo's draft on the job's home computer: the pick names no copy, so it is still his.
      const placed = newThreadContext({ projectId: null, workspaceId: "site", cwd: "/site" }, catalog, null);
      expect(placed).toEqual({ projectId: "q", workspaceId: "copy", cwd: "/copy" });
      expect(worktreePicks.get("placed")).toEqual({ branch: "feature", baseRef: "origin/main" });
      expect(p.runsOn({ id: "placed", environmentId: "local", projectId: "p", workspaceId: "site" })).toEqual({ environmentId: "box", workspaceId: "copy" });

      await ensureCreated(draftOn("box", { cwd: "/copy", id: "placed" }));
      // The thread is the repo's own row's, and the worktree its checkout: no row is made for it.
      expect(box.request).not.toHaveBeenCalledWith("project.create", expect.anything());
      expect(box.request).toHaveBeenCalledWith("session.create", expect.objectContaining({ projectId: "q", workspaceId: "copy", worktree: { name: "feature", branch: "feature", baseRef: "origin/main" } }));
      expect(worktreePicks.get("placed")).toBeUndefined();
      expect(draftProgress("placed")).toBeUndefined();
    } finally { stop(); }
  });

  it("is made on the computer he moved the draft to, and names the worktree from the thread's name when he gave no branch", async () => {
    const local = linkFor("local");
    vi.spyOn(registry, "link").mockImplementation(host => (host === "local" ? local : undefined) as never);
    worktreePicks.set("draft", { branch: "", baseRef: null });
    const next = await makeWorktree(draftOn("local", { draftTitle: "Fix the login flow" }), worktreePicks.get("draft")!);
    expect(next.draftWorktree!.ask).toEqual({ name: "Fix the login flow" });
    expect(local.request).not.toHaveBeenCalled();
    expect(next).toMatchObject({ environmentId: "local", projectId: "p", workspaceId: "site" });
  });

  it("names an unnamed worktree from the words he is sending, and leaves his draft where it is", async () => {
    const local = linkFor("local");
    vi.spyOn(registry, "link").mockReturnValue(local as never);
    const draft = draftOn("local");
    projectDrafts.put("link:app", { id: "draft", environmentId: "local", projectId: "p", workspaceId: "site", cwd: "/site", segments: [{ text: "tidy the sign-in page" }] } as never);
    const next = await makeWorktree(draft, { branch: "", baseRef: null });
    expect(next.draftWorktree!.ask).toEqual({ name: "tidy the sign-in page" });
    expect(projectDrafts.keyOfDraft("draft")).toBe("link:app");
  });

  it("opens the worktree he already has on that branch and makes nothing", async () => {
    const local = linkFor("local");
    vi.spyOn(registry, "link").mockReturnValue(local as never);
    const next = await makeWorktree(draftOn("local"), { branch: "origin/fix", baseRef: null });
    expect(next).toMatchObject({ projectId: "w1", cwd: "/wt/fix" });
    expect(local.request).not.toHaveBeenCalledWith("project.create", expect.anything());
  });

  it("stays in the repo's folder when the folder is on that branch", async () => {
    const local = linkFor("local");
    vi.spyOn(registry, "link").mockReturnValue(local as never);
    worktreePicks.set("draft", { branch: "main", baseRef: null });
    const draft = draftOn("local");
    expect(await makeWorktree(draft, worktreePicks.get("draft")!)).toBe(draft);
    expect(local.request).not.toHaveBeenCalledWith("project.create", expect.anything());
    expect(worktreePicks.get("draft")).toBeUndefined();
  });

  it("is not made for a master: a master stays in the repo's folder", async () => {
    const local = linkFor("local");
    vi.spyOn(registry, "link").mockReturnValue(local as never);
    vi.spyOn(registry, "linkOf").mockReturnValue(local as never);
    const stop = registerWorkspacePolicy(policy(false));
    try {
      worktreePicks.set("draft", { branch: "feature", baseRef: null });
      await ensureCreated(draftOn("local", { draftMaster: true }));
      expect(local.request).not.toHaveBeenCalledWith("project.create", expect.anything());
      expect(local.request).toHaveBeenCalledWith("session.create", expect.objectContaining({ projectId: "p", cwd: "/site" }));
    } finally { stop(); }
  });
});

describe("a worktree that was not made", () => {
  const refused: [string, string, string][] = [
    ["a start that is no ref there", "fatal: invalid reference: origin/gone", "“origin/gone” is not a branch on the box. Pick another start for the worktree."],
    ["a name the host reads as a flag", "'a b' is not a valid branch name", "“a b” is not a name git takes for a branch. Change the worktree's branch."],
    ["a name git refuses", "fatal: 'a b' is not a valid branch name", "“a b” is not a name git takes for a branch. Change the worktree's branch."],
    ["a branch open in a worktree Docket does not know", "fatal: 'a b' is already used by worktree at '/x'", "“a b” is open in another worktree on the box. Pick another branch."],
    ["a folder with no repo", "worktree projects need a git workspace", "This folder is not a git repository, so it has no worktrees."],
  ];
  it.each(refused)("says so in his words and keeps the draft and its pick: %s", async (_case, raw, words) => {
    const box = linkFor("box", method => { if (method === "session.create") throw new Error(`the worktree was not made: ${raw}`); return undefined; });
    vi.spyOn(registry, "link").mockReturnValue(box as never);
    vi.spyOn(registry, "linkOf").mockReturnValue(box as never);
    vi.spyOn(registry, "environment").mockReturnValue({ id: "box", name: "The box" } as never);
    const stop = registerWorkspacePolicy(policy(false));
    try {
      const pick = { branch: "a b", baseRef: "origin/gone" };
      worktreePicks.set("draft", pick);
      const draft = draftOn("box", { cwd: "/copy" });
      await expect(ensureCreated(draft)).rejects.toThrow(new Error(words));
      // A failed send says it after "Not sent: ", as it is.
      expect(notSentWords(new Error(words), "The box")).toBe(`Not sent: ${words}`);
      expect(box.request).not.toHaveBeenCalledWith("project.create", expect.anything());
      expect(rows[0]).toMatchObject({ projectId: "q", cwd: "/copy" });
      expect(worktreePicks.get("draft")).toEqual(pick);
      expect(draftProgress("draft")).toBeUndefined();
    } finally { stop(); }
  });

  it("leaves a create refused for another reason in its own words, the pick kept", async () => {
    const box = linkFor("box", method => { if (method === "session.create") throw new Error("no such model"); return undefined; });
    vi.spyOn(registry, "link").mockReturnValue(box as never);
    vi.spyOn(registry, "linkOf").mockReturnValue(box as never);
    const stop = registerWorkspacePolicy(policy(false));
    try {
      worktreePicks.set("draft", { branch: "feature", baseRef: null });
      await expect(ensureCreated(draftOn("box", { cwd: "/copy" }))).rejects.toThrow(/^no such model$/);
      expect(worktreePicks.get("draft")).toEqual({ branch: "feature", baseRef: null });
    } finally { stop(); }
  });

  it("asks nothing of a host that would drop the pick unread: the send stops and says so", async () => {
    features = [];
    const box = linkFor("box");
    vi.spyOn(registry, "link").mockReturnValue(box as never);
    vi.spyOn(registry, "environment").mockReturnValue({ id: "box", name: "The box" } as never);
    await expect(makeWorktree(draftOn("box"), { branch: "feature", baseRef: null })).rejects.toThrow("The box takes no new worktree yet. Update Docket there.");
    expect(box.request).not.toHaveBeenCalled();
  });

  it("never makes a named branch blind: where the computer cannot say which branch its folder is on, the send stops", async () => {
    const box = linkFor("box", method => { if (method === "project.branches") throw new Error("no answer in 20s"); return undefined; });
    vi.spyOn(registry, "link").mockReturnValue(box as never);
    vi.spyOn(registry, "environment").mockReturnValue({ id: "box", name: "The box" } as never);
    worktreePicks.set("draft", { branch: "main", baseRef: null });
    await expect(makeWorktree(draftOn("box"), worktreePicks.get("draft")!)).rejects.toThrow("The worktree was not made. The box did not answer. Try again.");
    expect(box.request).not.toHaveBeenCalledWith("project.create", expect.anything());
    expect(worktreePicks.get("draft")).toEqual({ branch: "main", baseRef: null });
  });

  it("says a computer out of reach is, and asks it nothing", async () => {
    const box = { ...linkFor("box"), connected: false };
    vi.spyOn(registry, "link").mockReturnValue(box as never);
    vi.spyOn(registry, "environment").mockReturnValue({ id: "box", name: "The box" } as never);
    await expect(makeWorktree(draftOn("box"), { branch: "", baseRef: null })).rejects.toThrow("The worktree was not made. The box is not connected. Try again once it is back.");
    expect(box.request).not.toHaveBeenCalled();
  });

  it("never stops a send it has no control left to change: moved to a folder that is no repo, the pick is dropped", async () => {
    const box = linkFor("box");
    vi.spyOn(registry, "link").mockReturnValue(box as never);
    vi.spyOn(registry, "linkOf").mockReturnValue(box as never);
    const stop = registerWorkspacePolicy(policy(false));
    try {
      // A folder with no repo, a chat outside every workspace, and a job's own folder: each sends, with no worktree.
      const places: Partial<Session>[] = [{ projectId: null, workspaceId: null, cwd: "~" }, { projectId: null, workspaceId: "lab", cwd: "/lab" }];
      for (const place of places) {
        worktreePicks.set("draft", { branch: "feature", baseRef: null }, repoKey(repo));
        const draft = draftOn("box", place);
        expect(await makeWorktree(draft, { branch: "feature", baseRef: null })).toBe(draft);
        expect(worktreePicks.get("draft")).toBeUndefined();
      }
      workspaces[1] = { ...copy, git: false } as WorkspaceMeta;
      worktreePicks.set("draft", { branch: "feature", baseRef: null }, repoKey(repo));
      await ensureCreated(draftOn("box", { cwd: "/copy" }));
      expect(box.request).toHaveBeenCalledWith("session.create", expect.objectContaining({ projectId: "q", cwd: "/copy" }));
      expect(box.request).not.toHaveBeenCalledWith("project.create", expect.anything());
      expect(box.request).not.toHaveBeenCalledWith("project.branches", expect.anything());
    } finally {
      workspaces[1] = copy as WorkspaceMeta;
      stop();
    }
  });

  it("says a repo with no commit has nothing to start from, never an empty name", () => {
    expect(worktreeFailure(new Error("fatal: invalid reference: HEAD"), { branch: "", baseRef: null }, "MacBook"))
      .toBe("This repo has no commit yet, so a worktree has nothing to start from.");
  });

  it("says the same of a named branch in a repo with no commit: the branch he named is not a missing start", () => {
    expect(worktreeFailure(new Error("fatal: invalid reference: HEAD"), { branch: "first", baseRef: null }, "MacBook"))
      .toBe("This repo has no commit yet, so a worktree has nothing to start from.");
    expect(worktreeFailure(new Error("fatal: not a valid object name: 'HEAD'"), { branch: "first", baseRef: null }, "MacBook"))
      .toBe("This repo has no commit yet, so a worktree has nothing to start from.");
  });

  it("names the branch when he gave no start", () => {
    expect(worktreeFailure(new Error("fatal: invalid reference: -x"), { branch: "-x", baseRef: null }, "MacBook"))
      .toBe("“-x” is not a branch on MacBook. Pick another start for the worktree.");
  });
});

describe("what the control reads", () => {
  it("lists a repo copy's own worktree projects, newest first, never an archived one or another computer's", () => {
    expect(worktreesOf(projects, { environmentId: "local", workspaceId: "site" }).map(p => p.id)).toEqual(["w1"]);
    expect(worktreesOf(projects, { environmentId: "box", workspaceId: "copy" }).map(p => p.id)).toEqual(["w2"]);
    const more = [...projects, { ...projects[2]!, id: "w9", branch: "later", createdAt: 50 }];
    expect(worktreesOf(more, { environmentId: "local", workspaceId: "site" }).map(p => p.id)).toEqual(["w9", "w1"]);
  });

  it("reads the place a plain repo's draft runs on as the draft's own copy", () => {
    expect(policy(false).runsOn({ id: "d", environmentId: "local", projectId: "p", workspaceId: "site" })).toEqual({ environmentId: "local", workspaceId: "site" });
    expect(policy(false).runsOn({ id: "d", environmentId: "local", projectId: "w1", workspaceId: null })).toEqual({ environmentId: "local", workspaceId: "site" });
    expect(policy(false).runsOn({ id: "d", environmentId: "local", projectId: null, workspaceId: null })).toBeUndefined();
  });

  it("says what a typed branch opens", () => {
    const list = { locals: ["main", "dev"], remotes: ["origin/main", "origin/remote-only"], current: "main" };
    const trees = worktreesOf(projects, { environmentId: "local", workspaceId: "site" });
    expect(opens("fix", list, trees)).toEqual({ kind: "worktree", project: projects[2] });
    expect(opens("origin/fix", list, trees)).toEqual({ kind: "worktree", project: projects[2] });
    expect(opens("main", list, trees)).toEqual({ kind: "folder" });
    expect(opens("dev", list, trees)).toEqual({ kind: "branch" });
    expect(opens("remote-only", list, trees)).toEqual({ kind: "branch" });
    expect(opens("brand-new", list, trees)).toBeNull();
    // The host adopts a local branch or origin's: another remote's name is a new local branch, and the form says so.
    expect(opens("upstream/topic", { ...list, remotes: [...list.remotes, "upstream/topic"] }, trees)).toBeNull();
    expect(opens("topic", { ...list, remotes: [...list.remotes, "upstream/topic"] }, trees)).toBeNull();
    expect(opens("  ", list, trees)).toBeNull();
    expect(opens("dev", null, trees)).toBeNull();
  });

  it("names an unnamed worktree from the thread's name, else his first words", () => {
    expect(autoName("  Billing  ", "ignored")).toBe("Billing");
    expect(autoName(undefined, "Fix: the login flow, please & tidy up after")).toBe("Fix the login flow please");
    expect(autoName("", "   ")).toBe("thread");
  });
});
