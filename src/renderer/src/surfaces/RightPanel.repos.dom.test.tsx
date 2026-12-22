// @vitest-environment jsdom
/** The right panel, the undo strip's repo and file ownership on a thread that opened repos with `repo_open` (rows 42, 52). */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionRepo } from "@shared/events";
import type { SessionMeta } from "../lib/tcserver/types";

const h = vi.hoisted(() => ({
  gitDiffIndex: vi.fn(),
  gitCompare: vi.fn(),
  gitPrStatus: vi.fn(() => Promise.resolve(null)),
  listPath: vi.fn(() => Promise.resolve([])),
  gitFileDiff: vi.fn(() => Promise.resolve({ original: "one\ntwo\n", current: "one\nthree\n", binary: false, tooLarge: false })),
}));
const away = vi.hoisted(() => ({ words: null as string | null }));
vi.mock("../lib/connection/degraded", async (original) => ({ ...(await original<typeof import("../lib/connection/degraded")>()), useHostHeld: () => away.words }));
vi.mock("../lib/fs", async (original) => ({ ...(await original<typeof import("../lib/fs")>()), ...h }));
vi.mock("./editorGit", async (original) => ({ ...(await original<typeof import("./editorGit")>()), hunksOf: () => [{ from: 2, to: 2, additions: 1, deletions: 1, pos: 4 }] }));
vi.mock("../lib/editorConfig", () => ({ useEditorConfig: () => null }));
vi.mock("../work/outbox/results", () => ({ useResults: () => null, resultsListed: () => 0 }));
vi.mock("../chrome/FileTree", () => ({
  FileTree: (p: { cwd: string; place?: React.ReactNode; readOnly?: boolean }) => (
    <div data-testid="files" data-cwd={p.cwd} data-read-only={p.readOnly || undefined}>
      {p.place}
    </div>
  ),
}));
vi.mock("../chrome/railVirtualRows", () => ({ VirtualRows: (p: { count: number; render: (i: number) => React.ReactNode }) => <>{Array.from({ length: p.count }, (_, i) => <div key={i}>{p.render(i)}</div>)}</> }));
if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];

import { checkoutNames, drawOpenedRepos, inOpenedRepo, openedCheckoutAt, showRepoHolding, terminalCwdOf, threadRepos, workRepoOf } from "../lib/openedRepos";
import { IDLE_STATUS, registry } from "../lib/connection";
import { rightPanel } from "../lib/rightPanel";
import { takeReviewRequest } from "../lib/reviewRequest";
import type { Session } from "../lib/session";
import { environmentOfCwd } from "../lib/tcserver/projects";
import { sessionStore } from "../lib/tcserver/store";
import { workspaceStore } from "../lib/tcserver/workspaces";
import { RightPanel } from "./RightPanel";

const repo = (id: string, over: Partial<SessionRepo> = {}): SessionRepo => ({
  linkId: `l-${id}`, workspaceId: `w-${id}`, projectId: null, sector: "job", base: `/repos/${id}`, target: "main", cwd: `/private/link-${id}`, mode: "write", branch: `tc/link-${id}`, ...over,
});
const row = (over: Partial<SessionMeta>): SessionMeta =>
  ({ id: "t", title: "T", status: "idle", environmentId: "box", projectId: null, workspaceId: "w-job", parentId: null, cwd: "/jobs/job", updatedAt: 1, ...over }) as unknown as SessionMeta;
const file = (cwd: string, relative: string) => ({ path: `${cwd}/${relative}`, relative, status: "modified", additions: 3, deletions: 1, staged: false, unstaged: true });
const index = (files: object[] = []) => ({ branch: "tc/link-site", files, additions: 0, deletions: 0, remote: "origin", upstream: null, defaultBranch: "main", ahead: 0, behind: 0, aheadOfDefault: 2 });

const onOpenDiff = vi.fn();
function open(over: Partial<SessionMeta>, section?: "changes" | "files") {
  const meta = row(over);
  act(() => sessionStore.adopt(meta));
  act(() => rightPanel.open("t", section));
  const session = { ...meta, blocks: [] } as unknown as Session;
  return render(<RightPanel session={session} onOpenFile={() => {}} onOpenDiff={onOpenDiff} />);
}
const tabs = () => screen.getAllByRole("tab").map((t) => t.getAttribute("aria-label"));

let off: () => void;
beforeEach(() => {
  rightPanel.reset();
  sessionStore.reset();
  workspaceStore.reset();
  workspaceStore.hydrate([
    {
      environmentId: "box",
      workspaces: [
        { id: "w-job", name: "Job", path: "/jobs/job", kind: "work" },
        { id: "w-code", name: "Code", path: "/repos/code", git: true },
        { id: "w-site", name: "Site", path: "/repos/site", git: true },
        { id: "w-api", name: "Api", path: "/repos/api", git: true },
      ],
      projects: [],
    },
  ]);
  h.gitDiffIndex.mockImplementation((_env: string, cwd: string) => Promise.resolve(index(cwd === "/private/link-site" ? [file(cwd, "a.ts")] : [])));
  h.gitCompare.mockResolvedValue({ target: "main", mergeBase: "base1", ahead: 1, behind: 0, ours: [], theirs: [], files: [{ path: "landed.ts", adds: 4, dels: 0, status: "added" }] });
  off = drawOpenedRepos();
});
afterEach(() => {
  off();
  cleanup();
  away.words = null;
  vi.clearAllMocks();
});

describe("a thread that opened a repo", () => {
  it("shows the repo's changes, edits and commits alike, read on the thread's own computer", async () => {
    open({ scope: "work", openedRepos: [repo("site")] });
    expect(tabs()).toEqual(expect.arrayContaining(["Changes", "Files"]));
    expect(tabs()).not.toEqual(expect.arrayContaining(["Build"]));
    // It opens on them: they are what he came to see.
    expect(await screen.findByText("a.ts")).toBeTruthy();
    expect(h.gitDiffIndex).toHaveBeenCalledWith("box", "/private/link-site");
    expect(h.gitCompare).toHaveBeenCalledWith("box", "/private/link-site", "main");
    expect(await screen.findByText("Against main")).toBeTruthy();
    // One repo is its name alone; its private branch is not named, switched, pushed or made a pull request.
    expect(screen.getByText("Site").closest("button")).toBeNull();
    for (const name of ["Publish", "Create PR", "Commit options"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.queryByText(/tc\/link/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /landed\.ts against main/ }));
    expect(onOpenDiff).toHaveBeenCalledWith("/private/link-site/landed.ts");
    expect(takeReviewRequest("/private/link-site/landed.ts")).toBe("base1");
  });

  it("offers a picker for two, remembered per thread, that Files follows", async () => {
    const view = open({ scope: "work", openedRepos: [repo("site"), repo("api")] });
    fireEvent.click(await screen.findByRole("button", { name: "Repo Site" }));
    const menu = await screen.findByRole("menu", { name: "Repos" });
    expect(within(menu).getAllByRole("menuitemcheckbox").map((r) => r.textContent)).toEqual(["Site", "Api"]);
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "Api" }));
    expect(await screen.findByRole("button", { name: "Repo Api" })).toBeTruthy();
    // Nothing to commit, but one commit to land: the list says that, not "No changes".
    expect(await screen.findByText("landed.ts")).toBeTruthy();
    expect(screen.queryByText("No changes")).toBeNull();
    expect(workRepoOf("t")?.name).toBe("Api");
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect((await screen.findByTestId("files")).dataset.cwd).toBe("/private/link-api");
    view.unmount();
    expect(rightPanel.get("t").repo).toBe("l-api");
  });

  it("keeps a code thread's own checkout first, and gives its helper the same repos", async () => {
    open({ scope: undefined, workspaceId: "w-code", cwd: "/repos/code", openedRepos: [repo("site")] }, "files");
    const files = await screen.findByTestId("files");
    expect(files.dataset.cwd).toBe("/repos/code");
    expect(within(files).getByRole("button", { name: "Repo Code" })).toBeTruthy();
    act(() => sessionStore.adopt(row({ id: "helper", parentId: "t", cwd: "/repos/code" })));
    expect(threadRepos("helper").map((r) => r.name)).toEqual(["Site"]);
    // A code thread's terminal and dev server stay on its own checkout.
    expect(workRepoOf("t")).toBeNull();
  });

  it("draws a copy opened to read with nothing that writes", async () => {
    open({ scope: "work", openedRepos: [repo("site", { mode: "read", branch: null })] });
    expect(await screen.findByText("a.ts")).toBeTruthy();
    expect(h.gitCompare).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Commit" })).toBeNull();
    // A file still folds open into its hunks, with nothing on them to press.
    fireEvent.click(screen.getByRole("button", { name: "Show hunks of a.ts" }));
    expect(await screen.findByText("L2")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /stage/i })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect((await screen.findByTestId("files")).dataset.readOnly).toBe("true");
  });

  it("reads the checkout again as the thread works, lands and settles, though no project watches it", async () => {
    open({ scope: "work", openedRepos: [repo("site")] });
    expect(await screen.findByText("a.ts")).toBeTruthy();
    const [reads, compares] = [h.gitDiffIndex.mock.calls.length, h.gitCompare.mock.calls.length];
    // A landing: the index is what it was, and only the comparison moves.
    h.gitCompare.mockResolvedValue({ target: "main", mergeBase: "b2", ahead: 0, behind: 0, ours: [], theirs: [], files: [] });
    act(() => (sessionStore as unknown as { eventListeners: Set<(id: string, row: object) => void> }).eventListeners.forEach((l) => l("t", { event: { type: "tool-result", callId: "c" } })));
    await waitFor(() => expect(h.gitDiffIndex.mock.calls.length).toBeGreaterThan(reads), { timeout: 3_000 });
    await waitFor(() => expect(h.gitCompare.mock.calls.length).toBeGreaterThan(compares), { timeout: 3_000 });
    await waitFor(() => expect(screen.queryByText("landed.ts")).toBeNull());
  });

  it("says a comparison that failed, with Retry, and never No changes in its place", async () => {
    h.gitDiffIndex.mockResolvedValue(index());
    h.gitCompare.mockRejectedValueOnce(new Error("gone"));
    open({ scope: "work", openedRepos: [repo("site")] });
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't compare the branches");
    expect(screen.queryByText("No changes")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("landed.ts")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("holds the comparison while the computer is away, and asks again when it returns", async () => {
    h.gitDiffIndex.mockResolvedValue(index());
    away.words = "Reconnecting";
    // A checkout no other test read: the index store keeps what it read last.
    const view = open({ scope: "work", openedRepos: [repo("later", { workspaceId: "w-site" })] });
    await waitFor(() => expect(h.gitDiffIndex).toHaveBeenCalledWith("box", "/private/link-later"));
    expect(h.gitCompare).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    away.words = null;
    view.rerender(<RightPanel session={{ ...row({ scope: "work" }), blocks: [] } as unknown as Session} onOpenFile={() => {}} onOpenDiff={onOpenDiff} />);
    expect(await screen.findByText("landed.ts")).toBeTruthy();
  });

  it("asks a comparison again once a short drop is over", async () => {
    const up = { ...IDLE_STATUS, transport: "open" as const };
    const statuses = vi.spyOn(registry, "statusOf").mockReturnValue(up);
    h.gitCompare.mockRejectedValueOnce(new Error("the link dropped"));
    const view = open({ scope: "work", openedRepos: [repo("drop", { workspaceId: "w-site" })] });
    expect(await screen.findByRole("alert")).toBeTruthy();
    const again = () => view.rerender(<RightPanel session={{ ...row({ scope: "work" }), blocks: [] } as unknown as Session} onOpenFile={() => {}} onOpenDiff={onOpenDiff} />);
    statuses.mockReturnValue({ ...IDLE_STATUS, transport: "reconnecting" });
    again();
    statuses.mockReturnValue(up);
    again();
    expect(await screen.findByText("landed.ts")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    statuses.mockRestore();
  });

  it("keeps the picker over a repo that cannot be read, and the keyboard on it after a pick", async () => {
    h.gitDiffIndex.mockImplementation((_env: string, cwd: string) => (cwd === "/private/link-gone" ? Promise.reject(new Error("no such folder")) : Promise.resolve(index())));
    open({ scope: "work", openedRepos: [repo("gone", { workspaceId: "w-site" }), repo("api")] });
    // Named before any read, and still there once the read fails.
    expect(screen.getByRole("button", { name: "Repo Site" })).toBeTruthy();
    expect(await screen.findByText("Couldn't read the changes")).toBeTruthy();
    expect(screen.queryByText("Against main")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Repo Site" }));
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Api" }));
    const next = await screen.findByRole("button", { name: "Repo Api" });
    await waitFor(() => expect(document.activeElement).toBe(next));
    // The read lands: the same control, still holding the keyboard.
    await screen.findByText("Against main");
    expect(document.activeElement).toBe(next);
    expect(next.isConnected).toBe(true);
  });

  it("opens the panel on the repo that holds the changed files, and names the repos an Undo reaches", () => {
    act(() => sessionStore.adopt(row({ scope: "work", openedRepos: [repo("site"), repo("api")] })));
    const [site, api] = ["/private/link-site/a.ts", "/private/link-api/b.ts"];
    showRepoHolding("t", [api]);
    expect(workRepoOf("t")?.name).toBe("Api");
    // The one on screen holds some: it stays.
    showRepoHolding("t", [site, api]);
    expect(workRepoOf("t")?.name).toBe("Api");
    expect(checkoutNames("t", [site, api])).toEqual(["Site", "Api"]);
    act(() => sessionStore.adopt(row({ id: "code", scope: undefined, workspaceId: "w-code", cwd: "/repos/code", openedRepos: [repo("site")] })));
    showRepoHolding("code", [site]);
    expect(rightPanel.get("code").repo).toBe("l-site");
    showRepoHolding("code", ["/repos/code/c.ts"]);
    expect(rightPanel.get("code").repo ?? "").toBe("");
    expect(checkoutNames("code", ["/repos/code/c.ts", site])).toEqual(["Code", "Site"]);
  });

  it("opens a terminal in the repo on this computer, in the thread's own folder otherwise", () => {
    act(() => sessionStore.adopt(row({ scope: "work", openedRepos: [repo("site")] })));
    const here = vi.spyOn(registry, "primaryEnvironmentId", "get");
    here.mockReturnValue("box");
    expect(terminalCwdOf({ id: "t", cwd: "/jobs/job" })).toBe("/private/link-site");
    here.mockReturnValue("mac");
    expect(terminalCwdOf({ id: "t", cwd: "/jobs/job" })).toBe("/jobs/job");
    expect(terminalCwdOf(undefined)).toBeUndefined();
    here.mockRestore();
  });

  it("knows whose a file is: the checkout's root and computer for a repo file, the job's otherwise", () => {
    act(() => sessionStore.adopt(row({ scope: "work", openedRepos: [repo("site")] })));
    expect(openedCheckoutAt("/private/link-site/src/a.ts")).toEqual({ cwd: "/private/link-site", environmentId: "box", readOnly: false });
    expect(environmentOfCwd("/private/link-site")).toBe("box");
    expect(inOpenedRepo("t", "/private/link-site/src/a.ts")?.cwd).toBe("/private/link-site");
    expect(inOpenedRepo("t", "/private/link-site-2/a.ts")).toBeUndefined();
    expect(inOpenedRepo("t", "/jobs/job/plan.docx")).toBeUndefined();
    act(() => sessionStore.adopt(row({ scope: "work", updatedAt: 2, openedRepos: [repo("site", { mode: "read", branch: null })] })));
    expect(openedCheckoutAt("/private/link-site/src/a.ts")?.readOnly).toBe(true);
  });

  it("leaves the old app as it was: with nothing bound, a job's thread lists no code section", async () => {
    off();
    open({ scope: "work", openedRepos: [repo("site")] });
    await waitFor(() => expect(tabs()).toContain("Notes"));
    expect(tabs()).not.toEqual(expect.arrayContaining(["Changes"]));
    expect(environmentOfCwd("/private/link-site")).toBeUndefined();
    expect(threadRepos("t")).toEqual([]);
  });
});
