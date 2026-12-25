// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IDLE_STATUS, registry } from "../../../lib/connection";
import { gitDiffIndex, gitDiffStats, listDir } from "../../../lib/fs";
import { invokeOn } from "../../../lib/native";
import type { WorkspaceMeta } from "../../../lib/tcserver/types";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { workspaceActions } from "../../../stores/workspaceActions";
import type { CodeGroup } from "../../identity";
import { RepoChanges } from "./RepoChanges";
import { RepoPlan } from "./RepoPlan";

vi.mock("../../../lib/fs", async original => ({
  ...await original<typeof import("../../../lib/fs")>(), listDir: vi.fn(), gitDiffIndex: vi.fn(), gitDiffStats: vi.fn(),
}));
vi.mock("../../../lib/native", async original => ({ ...await original<typeof import("../../../lib/native")>(), invokeOn: vi.fn() }));
vi.mock("../../../chrome/rail/ChangesPanel", () => ({ ChangesPanel: ({ cwd }: { cwd: string }) => <p>changes of {cwd}</p> }));

const repo = { label: "Client", copies: [{ environmentId: "box", id: "w", path: "/client" }] } as CodeGroup;
const target = { environmentId: "box", workspaceId: "w", cwd: "/client" };
let git: Set<string>;
beforeEach(() => {
  git = new Set(["/client/app/.git", "/client/site/.git"]);
  vi.spyOn(registry, "holds").mockReturnValue(true);
  vi.spyOn(registry, "statusOf").mockReturnValue({ ...IDLE_STATUS, transport: "open" });
  const workspaces = [{ id: "w", environmentId: "box", name: "Client", path: "/client", git: false, createdAt: 1 }] as WorkspaceMeta[];
  vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ workspaces, projects: [] } as unknown as ReturnType<typeof workspaceStore.getSnapshot>);
  vi.spyOn(workspaceStore, "workspaces", "get").mockReturnValue(workspaces);
  vi.spyOn(workspaceActions, "openFile").mockImplementation(() => {});
  vi.mocked(listDir).mockResolvedValue(["app", "notes", "site"].map(name => ({ name, path: "/client/" + name, isDir: true, ignored: false })));
  vi.mocked(invokeOn).mockImplementation(async (_env, _command, args) => (args as { paths: string[] }).paths.filter(p => git.has(p)).map(path => ({ path })) as never);
  vi.mocked(gitDiffStats).mockImplementation(async (_env, cwd) => ({ files: cwd.endsWith("site") ? 1 : 0, additions: cwd.endsWith("site") ? 4 : 0, deletions: 0 }));
  vi.mocked(gitDiffIndex).mockResolvedValue({ files: [{ path: "/client/site/a.ts", relative: "a.ts", status: "modified", additions: 4, deletions: 0, staged: false, unstaged: true }] } as unknown as Awaited<ReturnType<typeof gitDiffIndex>>);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); });

it("says a folder is no repo, lists the repos in it with what changed, and opens one's changes and back", async () => {
  render(<RepoChanges repo={repo} checkout={target} close={vi.fn()} beside />);
  expect(await screen.findByText("Client is a folder, not a repo.")).toBeTruthy();
  expect(screen.queryByText("notes")).toBeNull();
  expect(await screen.findByText("+4")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Changes in site" }));
  fireEvent.click(await screen.findByLabelText("Open the diff of a.ts"));
  expect(gitDiffIndex).toHaveBeenCalledWith("box", "/client/site");
  expect(workspaceActions.openFile).toHaveBeenCalledWith(expect.objectContaining({ environmentId: "box", path: "/client/site/a.ts", cwd: "/client/site" }), true);
});

it("goes back from a repo to the folder's list", async () => {
  render(<RepoChanges repo={repo} checkout={target} close={vi.fn()} beside />);
  fireEvent.click(await screen.findByRole("button", { name: "Changes in app" }));
  fireEvent.click(await screen.findByRole("button", { name: "Return to Client" }));
  expect(await screen.findByRole("button", { name: "Changes in site" })).toBeTruthy();
});

it("is the repo's own page once the folder was made a repo", async () => {
  git.add("/client/.git");
  render(<RepoChanges repo={repo} checkout={target} close={vi.fn()} beside />);
  expect(await screen.findByText("changes of /client")).toBeTruthy();
});

it("the Plan page says the same with nothing to press", async () => {
  render(<RepoPlan target={target} close={vi.fn()} />);
  expect(await screen.findByText("Client is a folder, not a repo.")).toBeTruthy();
  expect(screen.getByText("site")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});
