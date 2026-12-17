// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { registry, IDLE_STATUS } from "../../../lib/connection";
import { gitDiffIndex } from "../../../lib/fs";
import { sessionStore } from "../../../lib/tcserver/store";
import { workspaceActions } from "../../../stores/workspaceActions";
import type { CodeGroup } from "../../identity";
import { RepoChanges, reachable, threadCheckout } from "./RepoChanges";

vi.mock("../../../lib/fs", async importOriginal => ({
  ...await importOriginal<typeof import("../../../lib/fs")>(),
  gitDiffIndex: vi.fn(),
}));
vi.mock("../../../surfaces/FileEditor", () => ({
  FileEditor: ({ path }: { path: string }) => <p>{path}</p>,
}));

const repo = { label: "Site", copies: [{ environmentId: "box", id: "repo", path: "/shared" }] } as CodeGroup;
const thread = { id: "start", environmentId: "box", workspaceId: "repo", cwd: "/private", linkFrom: { by: "thread", projectSector: "job" } };
const file = { path: "/private/story.md", relative: "story.md", status: "modified", additions: 1, deletions: 1, staged: false, unstaged: true };
beforeEach(() => {
  vi.spyOn(sessionStore, "metaOf").mockReturnValue(thread as unknown as ReturnType<typeof sessionStore.metaOf>);
  vi.spyOn(registry, "holds").mockReturnValue(true);
  vi.spyOn(registry, "statusOf").mockReturnValue({ ...IDLE_STATUS, transport: "open" });
  vi.spyOn(workspaceActions, "openFile").mockImplementation(() => {});
  vi.mocked(gitDiffIndex).mockResolvedValue({ files: [file] } as Awaited<ReturnType<typeof gitDiffIndex>>);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("keeps a private checkout on the thread's own repo and checks again on open", async () => {
  const checkout = threadCheckout(repo, thread.id)!;
  expect(checkout.cwd).toBe("/private");
  expect(threadCheckout({ ...repo, copies: [] }, thread.id)).toBeUndefined();
  expect(reachable(repo, { ...checkout, cwd: "/shared" })).toBe(false);
  render(<RepoChanges repo={repo} checkout={checkout} close={vi.fn()} beside returnToThread />);
  const row = await screen.findByLabelText("Open the diff of story.md");
  expect(gitDiffIndex).toHaveBeenCalledWith("box", "/private");
  vi.mocked(registry.holds).mockReturnValue(false);
  fireEvent.click(row);
  expect(workspaceActions.openFile).not.toHaveBeenCalled();
  vi.mocked(registry.holds).mockReturnValue(true);
  fireEvent.click(row);
  expect(workspaceActions.openFile).toHaveBeenCalledWith(expect.objectContaining({
    environmentId: "box", path: file.path, cwd: "/private", review: true,
  }), true);
});

it.each([[390, true], [864, true], [1440, false]] as const)("keeps a return to the thread at %i pixels with beside %s", async (width, beside) => {
  vi.stubGlobal("innerWidth", width);
  const close = vi.fn();
  render(<RepoChanges repo={repo} checkout={threadCheckout(repo, thread.id)} close={close} beside={beside} returnToThread />);
  fireEvent.click(await screen.findByLabelText("Open the diff of story.md"));
  expect(await screen.findByText(file.path)).toBeTruthy();
  expect(workspaceActions.openFile).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Return to thread"));
  expect(close).toHaveBeenCalledOnce();
});

it("retries a failed thread read and shows a clean checkout", async () => {
  vi.mocked(gitDiffIndex).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ files: [] } as unknown as Awaited<ReturnType<typeof gitDiffIndex>>);
  render(<RepoChanges repo={repo} checkout={threadCheckout(repo, thread.id)} close={vi.fn()} beside />);
  fireEvent.click(await screen.findByText("Retry"));
  expect(await screen.findByText("No changes")).toBeTruthy();
});
