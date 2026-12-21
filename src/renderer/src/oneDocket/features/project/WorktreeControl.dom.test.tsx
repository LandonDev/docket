// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMenus } from "../../../chrome/menuRows";
import { registry } from "../../../lib/connection";
import { draftPlacePort } from "../../../lib/draftPlacePort";
import { notifyGitChanged } from "../../../lib/gitChanged";
import { newSession, type Session } from "../../../lib/session";
import { sessionStore } from "../../../lib/tcserver/store";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import * as projectStore from "../../../stores/project";
import { bindWorktreeSeat } from "./bindWorktreeSeat";
import { WorktreeControl, WorktreeSeat } from "./WorktreeControl";
import * as start from "./start";
import { worktreePicks } from "./worktree";

vi.mock("../../../chrome/ProjectLogoIcon", () => ({ ProjectLogoIcon: () => <svg data-testid="logo" /> }));

const repo = { id: "site", environmentId: "box", name: "Site", path: "/code/site", git: true, createdAt: 1 } as WorkspaceMeta;
const root = { id: "p", environmentId: "box", workspaceId: "site", name: "site", mode: "local", branch: "main", cwd: "/code/site", archived: false, createdAt: 1 } as ProjectMeta;
const made = (id: string, branch: string, name = branch, createdAt = 2): ProjectMeta =>
  ({ id, environmentId: "box", workspaceId: "site", name, mode: "worktree", branch, cwd: `/wt/${id}`, archived: false, createdAt });
const trees = [made("w1", "fix-login", "fix-login", 3), made("w2", "tc/billing", "Billing", 2)];
const list = { locals: ["main", "fix-login", "dev"], remotes: ["origin/main", "origin/late"], current: "main" };

let filed: ReturnType<typeof vi.spyOn<typeof projectStore, "fileWorkDraft">>;
let rows: Session[] = [];
beforeEach(() => {
  resetMenus();
  localStorage.clear();
  worktreePicks.reload();
  rows = [{ ...newSession("box", "claude", "/code/site"), id: "d", projectId: "p", workspaceId: "site" }];
  const snapshot = workspaceStore.getSnapshot();
  vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ ...snapshot, workspaces: [repo], projects: [root, ...trees] });
  vi.spyOn(sessionStore, "get").mockImplementation(id => rows.find(r => r.id === id));
  filed = vi.spyOn(projectStore, "fileWorkDraft").mockImplementation((id, to) => {
    rows = rows.map(r => (r.id === id ? { ...r, ...to } : r));
    return true;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount(over: Partial<Parameters<typeof WorktreeControl>[0]> = {}) {
  const onClose = vi.fn();
  render(
    <WorktreeControl sessionId="d" repo={repo} worktrees={trees} current={undefined} folder={{ branch: "main", settled: true }}
      enabled onClose={onClose} branches={{ list, error: null }} {...over} />,
  );
  return { onClose };
}
const open = async () => {
  fireEvent.click(document.querySelector<HTMLElement>("[data-worktree-control]")!);
  return screen.findByRole("menu", { name: "Where this thread works" });
};
const form = async () => {
  fireEvent.click(within(await open()).getByRole("menuitem", { name: /New worktree…|Change the new worktree…/ }));
  return screen.findByRole("dialog");
};
const type = (dialog: HTMLElement, text: string) => fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: text } });

describe("the draft's place control", () => {
  it("names the repo folder's branch and nothing else by default, and waits as bones while git answers", () => {
    mount();
    const trigger = screen.getByRole("button", { name: "Branch main" });
    expect(trigger.getAttribute("data-worktree-control")).toBe("folder");
    expect(trigger.textContent).toBe("main");
  });

  it("never waits for git: its menu and form open while the folder's branch is still being read, or could not be", async () => {
    mount({ folder: { branch: null, settled: false } });
    const trigger = screen.getByRole("button", { name: "Loading branch" });
    expect(trigger.hasAttribute("disabled")).toBe(false);
    const menu = await open();
    expect(within(menu).getAllByRole("menuitemradio")[0]!.textContent).toBe("site");
    expect(within(menu).getByRole("menuitem", { name: "New worktree…" })).toBeTruthy();
    cleanup();
    resetMenus();
    // Git could not say: the control names the folder, as its menu does, and claims no branch.
    mount({ folder: { branch: null, settled: true } });
    expect(screen.getByRole("button", { name: "Folder site" }).textContent).toBe("site");
  });

  it("lists the repo's folder with its branch, then each worktree by its branch, the place it is in ticked", async () => {
    mount();
    const menu = await open();
    const radios = within(menu).getAllByRole("menuitemradio");
    expect(radios.map(r => r.textContent)).toEqual(["sitemain", "fix-login", "tc/billingBilling"]);
    expect(radios.map(r => r.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
    expect(within(menu).getByRole("menuitem", { name: "New worktree…" })).toBeTruthy();
  });

  it("files the draft in a worktree he picks, and back in the folder", async () => {
    const { onClose } = mount();
    fireEvent.click(within(await open()).getByRole("menuitemradio", { name: /fix-login/ }));
    expect(filed).toHaveBeenCalledWith("d", { environmentId: "box", projectId: "w1", workspaceId: "site", cwd: "/wt/w1" });
    expect(onClose).toHaveBeenCalled();
    cleanup();
    resetMenus();
    mount({ current: trees[0] });
    expect(screen.getByRole("button", { name: "Worktree fix-login" }).textContent).toBe("fix-login");
    const menu = await open();
    expect(within(menu).getByRole("menuitemradio", { name: /fix-login/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: /site/ }));
    expect(filed).toHaveBeenLastCalledWith("d", { environmentId: "box", projectId: null, workspaceId: "site", cwd: "/code/site" });
  });

  it("gives each place a mark of its own, and names a worktree with no branch by its project", async () => {
    const glyph = () => document.querySelector("[data-worktree-control] svg")!.outerHTML;
    mount();
    const folder = glyph();
    cleanup();
    mount({ current: trees[0] });
    const worktree = glyph();
    cleanup();
    worktreePicks.set("d", { branch: "late", baseRef: null });
    mount();
    expect(new Set([folder, worktree, glyph()]).size).toBe(3);
    cleanup();
    worktreePicks.set("d", null);
    const bare = { ...made("w9", "x", "Detached work"), branch: null } as ProjectMeta;
    mount({ current: bare, worktrees: [...trees, bare] });
    expect(screen.getByRole("button", { name: "Worktree Detached work" }).textContent).toBe("Detached work");
  });

  it("keeps the worktree he is in in the menu itself when the list runs under More worktrees", async () => {
    const many = Array.from({ length: 9 }, (_, i) => made(`m${i}`, `b${i}`, `b${i}`, 20 - i));
    mount({ worktrees: many, current: many[8] });
    const menu = await open();
    const radios = within(menu).getAllByRole("menuitemradio");
    expect(radios.map(r => r.textContent)).toEqual(["sitemain", "b8", "b0", "b1", "b2", "b3", "b4"]);
    expect(radios[1]!.getAttribute("aria-checked")).toBe("true");
    expect(within(menu).getByRole("menuitem", { name: "More worktrees" })).toBeTruthy();
  });

  it("takes a new branch and its start in the form, makes nothing, and shows the pick on the control", async () => {
    mount();
    const dialog = await form();
    expect(within(dialog).getByText("New worktree")).toBeTruthy();
    expect(within(dialog).getByRole("textbox").getAttribute("placeholder")).toBe("Branch (automatic)");
    expect(within(dialog).getByText("Start from")).toBeTruthy();
    type(dialog, "late-fix");
    fireEvent.click(within(dialog).getByRole("button", { name: "Use" }));
    await waitFor(() => expect(worktreePicks.get("d")).toEqual({ branch: "late-fix", baseRef: null }));
    expect(filed).not.toHaveBeenCalled();
    const trigger = await screen.findByRole("button", { name: "New worktree late-fix" });
    expect(trigger.getAttribute("data-worktree-control")).toBe("new");
    const menu = await open();
    expect(within(menu).getByRole("menuitemradio", { name: /late-fix/ }).getAttribute("aria-checked")).toBe("true");
    expect(within(menu).getByRole("menuitemradio", { name: /late-fix/ }).textContent).toBe("late-fixOn send");
    // The folder again: the pick is dropped.
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: /site/ }));
    expect(worktreePicks.get("d")).toBeUndefined();
  });

  it("names an unnamed new worktree in words, and reopens the form on what he picked", async () => {
    worktreePicks.set("d", { branch: "", baseRef: "origin/late" });
    mount();
    expect(screen.getByRole("button", { name: "New worktree New branch" })).toBeTruthy();
    const dialog = await form();
    expect((within(dialog).getByRole("textbox") as HTMLInputElement).value).toBe("");
    expect(within(dialog).getByRole("combobox").textContent).toContain("origin/late");
  });

  it("gives the start a field that filters once the repo holds more branches than a list can be scanned for", async () => {
    const locals = Array.from({ length: 30 }, (_, i) => `topic-${i}`);
    mount({ branches: { list: { locals, remotes: ["origin/main"], current: "topic-0" }, error: null } });
    const dialog = await form();
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Start from" }));
    const search = await screen.findByRole("combobox", { name: "Search Start from" });
    fireEvent.change(search, { target: { value: "topic-27" } });
    await waitFor(() => expect(screen.getAllByRole("option").map(o => o.textContent)).toEqual(["topic-27"]));
    fireEvent.click(screen.getByRole("option", { name: "topic-27" }));
    type(dialog, "from-27");
    fireEvent.click(within(dialog).getByRole("button", { name: "Use" }));
    await waitFor(() => expect(worktreePicks.get("d")).toEqual({ branch: "from-27", baseRef: "topic-27" }));
  });

  it("never shows a start the repo no longer has as picked", async () => {
    worktreePicks.set("d", { branch: "late-fix", baseRef: "origin/gone" });
    mount();
    const dialog = await form();
    expect(within(dialog).getByRole("combobox").textContent).toContain("Current HEAD (main)");
    fireEvent.click(within(dialog).getByRole("button", { name: "Use" }));
    await waitFor(() => expect(worktreePicks.get("d")).toEqual({ branch: "late-fix", baseRef: null }));
  });

  it("says what a typed name opens, hides the start for a branch that exists, and picks the place that holds it", async () => {
    mount();
    let dialog = await form();
    type(dialog, "dev");
    expect(within(dialog).getByText("Opens the existing branch.")).toBeTruthy();
    expect(within(dialog).queryByText("Start from")).toBeNull();
    type(dialog, "fix-login");
    expect(within(dialog).getByText("Opens its worktree.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Use" }));
    await waitFor(() => expect(filed).toHaveBeenCalledWith("d", expect.objectContaining({ projectId: "w1" })));
    expect(worktreePicks.get("d")).toBeUndefined();
    cleanup();
    resetMenus();
    mount();
    dialog = await form();
    type(dialog, "main");
    expect(within(dialog).getByText("site is on this branch.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Use" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(worktreePicks.get("d")).toBeUndefined();
  });

  it("keeps the start he picked when the branches could not be read", async () => {
    worktreePicks.set("d", { branch: "late-fix", baseRef: "origin/late" });
    mount({ branches: { list: { locals: [], remotes: [], current: null }, error: "The box did not answer. Try again." } });
    const dialog = await form();
    expect(within(dialog).getByRole("combobox").textContent).toContain("origin/late");
    fireEvent.click(within(dialog).getByRole("button", { name: "Use" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(worktreePicks.get("d")).toEqual({ branch: "late-fix", baseRef: "origin/late" });
  });

  it("hands the focus back once: not as the menu gives way to the form, only when the form is done", async () => {
    const { onClose } = mount();
    const dialog = await form();
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("shows a pick only in the repo it was made in", () => {
    worktreePicks.set("d", { branch: "late-fix", baseRef: null }, "box:another-repo");
    mount();
    expect(screen.getByRole("button", { name: "Branch main" })).toBeTruthy();
  });

  it("says when the branches could not be read, and still takes a name", async () => {
    mount({ branches: { list: { locals: [], remotes: [], current: null }, error: "The box is not connected. Try again once it is back." } });
    const dialog = await form();
    expect(within(dialog).getByText("The box is not connected. Try again once it is back.")).toBeTruthy();
    type(dialog, "anything");
    fireEvent.click(within(dialog).getByRole("button", { name: "Use" }));
    await waitFor(() => expect(worktreePicks.get("d")).toEqual({ branch: "anything", baseRef: null }));
  });
});

describe("the seat in the draft row", () => {
  const picker = <span data-classic-picker />;
  const seat = (over: Partial<Parameters<typeof WorktreeSeat>[0]> = {}) =>
    render(<WorktreeSeat sessionId="d" enabled master={false} onClose={() => {}} {...over}>{picker}</WorktreeSeat>);
  let asked: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.spyOn(sessionStore, "getSnapshot").mockImplementation(() => rows);
    vi.spyOn(start, "runsOn").mockReturnValue({ environmentId: "box", workspaceId: "site" });
    asked = vi.fn(() => new Promise(() => {}));
    vi.spyOn(registry, "linkOf").mockImplementation(env => ({ environmentId: env, request: (method: string, params: unknown) => asked(env, method, params) }) as never);
  });

  it("keeps the classic picker until the bound seat loads and clears the port on release", async () => {
    expect(draftPlacePort.Seat).toBeNull();
    const off = bindWorktreeSeat();
    try {
      const Seat = draftPlacePort.Seat!;
      render(<Seat sessionId="d" enabled master={false} onClose={() => {}}>{picker}</Seat>);
      expect(document.querySelector("[data-classic-picker]")).toBeTruthy();
      await screen.findByRole("button", { name: "Branch main" });
      expect(document.querySelector("[data-classic-picker]")).toBeNull();
    } finally { off(); }
    expect(draftPlacePort.Seat).toBeNull();
    expect(draftPlacePort.folderOf).toBeNull();
  });

  it("draws the control for a repo draft", () => {
    seat();
    expect(document.querySelector("[data-worktree-control]")).toBeTruthy();
    expect(document.querySelector("[data-classic-picker]")).toBeNull();
  });

  it("names the folder's branch from the repo's own project row before git answers", () => {
    seat();
    expect(screen.getByRole("button", { name: "Branch main" }).textContent).toBe("main");
  });

  it("asks the repo copy's own computer for the folder's branch, by the call the relay carries, never by path", async () => {
    asked.mockResolvedValue({ locals: ["main", "dev"], remotes: [], current: "dev" });
    seat();
    await screen.findByRole("button", { name: "Branch dev" });
    expect(asked).toHaveBeenCalledWith("box", "project.branches", { workspaceId: "site" });
    expect(asked.mock.calls.every(([env]) => env === "box")).toBe(true);
  });

  it("names a detached folder as detached, and falls back to the project row when the computer cannot say", async () => {
    asked.mockResolvedValue({ locals: ["main"], remotes: [], current: "HEAD" });
    seat();
    await screen.findByRole("button", { name: "Branch detached" });
    cleanup();
    asked.mockRejectedValue(new Error("no answer in 20s"));
    seat();
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: "Branch main" })).toBeTruthy();
  });

  it("asks for the folder's branch once when the draft shows and again when he opens the menu, never in between", async () => {
    asked.mockResolvedValue({ locals: ["main"], remotes: [], current: "main" });
    seat();
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(1));
    notifyGitChanged();
    notifyGitChanged("/code/site");
    expect(asked).toHaveBeenCalledTimes(1);
    fireEvent.click(document.querySelector<HTMLElement>("[data-worktree-control]")!);
    await screen.findByRole("menu", { name: "Where this thread works" });
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("lets only the newest ask answer: an older reply that lands late changes nothing", async () => {
    const replies: ((list: unknown) => void)[] = [];
    asked.mockImplementation(() => new Promise(resolve => replies.push(resolve)));
    seat();
    await waitFor(() => expect(replies).toHaveLength(1));
    fireEvent.click(document.querySelector<HTMLElement>("[data-worktree-control]")!);
    await waitFor(() => expect(replies).toHaveLength(2));
    replies[1]!({ locals: [], remotes: [], current: "newer" });
    await screen.findByRole("button", { name: "Branch newer" });
    replies[0]!({ locals: [], remotes: [], current: "older" });
    await new Promise(r => setTimeout(r, 20));
    expect(screen.getByRole("button", { name: "Branch newer" })).toBeTruthy();
  });

  it("leaves New master from this… where the old master lives, a worktree included", () => {
    rows = rows.map(r => ({ ...r, projectId: "w1", cwd: "/wt/w1", draftMaster: true, draftSuccessor: { fromId: "old" } as never }));
    seat({ master: true });
    expect(filed).not.toHaveBeenCalled();
    expect(document.querySelector("[data-classic-picker]")).toBeTruthy();
    const off = bindWorktreeSeat();
    try { expect(draftPlacePort.folderOf!("d")).toBeUndefined(); } finally { off(); }
  });

  it("takes a draft that stood in a worktree back to the folder when he makes it a master", () => {
    rows = rows.map(r => ({ ...r, projectId: "w1", cwd: "/wt/w1" }));
    const view = seat();
    expect(screen.getByRole("button", { name: "Worktree fix-login" })).toBeTruthy();
    expect(filed).not.toHaveBeenCalled();
    view.rerender(<WorktreeSeat sessionId="d" enabled master onClose={() => {}}>{picker}</WorktreeSeat>);
    expect(filed).toHaveBeenCalledWith("d", { environmentId: "box", projectId: null, workspaceId: "site", cwd: "/code/site" });
    expect(document.querySelector("[data-classic-picker]")).toBeTruthy();
  });

  it("leaves a master, and a folder that is no repo, the classic branch picker", () => {
    seat({ master: true });
    expect(document.querySelector("[data-classic-picker]")).toBeTruthy();
    expect(document.querySelector("[data-worktree-control]")).toBeNull();
    cleanup();
    vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ ...workspaceStore.getSnapshot(), workspaces: [{ ...repo, git: false }], projects: [root] });
    seat();
    expect(document.querySelector("[data-classic-picker]")).toBeTruthy();
  });

  it("names the repo, not the worktree's folder, where the draft row names the folder", () => {
    const off = bindWorktreeSeat();
    try {
      expect(draftPlacePort.folderOf!("d")).toBeUndefined();
      rows = rows.map(r => ({ ...r, projectId: "w1", cwd: "/wt/w1" }));
      expect(draftPlacePort.folderOf!("d")).toBe("/code/site");
    } finally { off(); }
  });
});
