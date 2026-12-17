// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import type { FileTree } from "../../../chrome/FileTree";
import { IDLE_STATUS, registry } from "../../../lib/connection";
import * as inbox from "../../../hooks/useInboxUnseen";
import * as computers from "../../../lib/computers";
import * as masters from "../../../lib/masters";
import * as hosts from "../../../lib/hostState";
import { setOutboxWaiting, setOutboxFailed, setWorkOn, workSwitch } from "../../../lib/workSwitch";
import { shell } from "../../../stores/shell";
import { IS_MAC } from "../../../lib/platform";
import { sessionStore } from "../../../lib/tcserver/store";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { project } from "../../../stores/project";
import { workspaceIdentity } from "../../identity";
import type { FramePorts, RailActions } from "../../ports";
import { checkoutFor } from "../pages/RepoChanges";
import { Pages } from "../pages/Pages";

const tree = vi.hoisted(() => vi.fn((_props: ComponentProps<typeof FileTree>) => <div data-slot="section-top"><button>Collapse all</button></div>));
vi.mock("../../../chrome/FileTree", () => ({ FileTree: tree }));
vi.mock("../../../hooks/useGitFileStatuses", () => ({ useGitFileStatuses: () => undefined }));
vi.mock("../../../lib/native", async original => ({
  ...await original<typeof import("../../../lib/native")>(), isWebMode: () => false,
}));
const rail = {
  onOpenWhatsNew: vi.fn(), onGoToFile: vi.fn(), onOpenTerminal: vi.fn(), onOpenFile: vi.fn(),
  onFileMoved: vi.fn(), onFileDeleted: vi.fn(), onOpenFilesSearch: vi.fn(),
};
const repo = { id: "a", name: "Site", path: "/site", git: true, createdAt: 1 };
function mount(env = "box", plan = false) {
  workspaceStore.hydrate([{ environmentId: env, workspaces: [repo], projects: plan ? [
    { id: "p", name: "Website", cwd: repo.path, workspaceId: repo.id } as never,
  ] : [] }]);
  project.setProjectCwd(repo.path);
  const identity = workspaceIdentity({
    workspaces: workspaceStore.getSnapshot().workspaces, links: [], primary: "local", box: "box",
    workOn: new Set(), reachable: new Set([env]), ownOrder: [],
  });
  const ports = {
    navigate: vi.fn(), rail: rail as unknown as RailActions, identity, member: { host: env, workspaceId: repo.id },
    getRoute: () => ({ version: 2, kind: "workspace", workspaceKey: identity.tabs[0]!.key }),
  } as FramePorts;
  render(<Pages ports={ports} />);
}
async function pick(label: string) {
  fireEvent.click(screen.getByLabelText("Pages"));
  fireEvent.click(await screen.findByLabelText("Open " + label));
}
beforeEach(() => {
  const status = { ...IDLE_STATUS, transport: "open" as const, fresh: true };
  vi.spyOn(registry, "holds").mockReturnValue(true);
  vi.spyOn(registry, "statuses").mockReturnValue(new Map([["box", status], ["local", status]]));
  vi.spyOn(registry, "statusOf").mockReturnValue(status);
});
afterEach(() => {
  cleanup();
  workspaceStore.reset();
  workSwitch.reset();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("opens Pages with Shift and sends the installed release to the rail", async () => {
  mount();
  const press = (shiftKey: boolean) => fireEvent.keyDown(window, { key: "p", shiftKey, metaKey: IS_MAC, ctrlKey: !IS_MAC });
  press(false);
  expect(screen.queryByLabelText("Find a page")).toBeNull();
  press(true);
  fireEvent.click(await screen.findByLabelText("Open What's New"));
  await waitFor(() => expect(rail.onOpenWhatsNew).toHaveBeenCalledWith(expect.any(String), expect.any(String)));
});

it("binds the original tree to the chosen copy and opens its file in that environment", async () => {
  mount();
  await pick("Files");
  await waitFor(() => expect(tree).toHaveBeenCalled());
  const props = tree.mock.calls[0]![0];
  expect(props).toMatchObject({ cwd: "/site", onFileMoved: rail.onFileMoved, onFileDeleted: rail.onFileDeleted });
  props.onOpenFile("/site/a");
  expect(rail.onOpenFile).toHaveBeenCalledWith("/site/a", undefined, { environmentId: "box" });
  vi.mocked(registry.holds).mockReturnValue(false);
  props.onOpenFile("/site/b");
  expect(rail.onOpenFile).toHaveBeenCalledOnce();
});

it("calls Find in Files through the rail", async () => {
  mount();
  await pick("Files");
  fireEvent.click(await screen.findByText("Find in Files"));
  expect(rail.onOpenFilesSearch).toHaveBeenCalledOnce();
});

it("uses the focused pane's Go to file", async () => {
  mount();
  await pick("Files");
  const button = await screen.findByRole("button", { name: "Go to file" });
  expect(button.closest("[data-slot=section-top]")?.textContent).toBe("Go to fileFind in FilesCollapse all");
  fireEvent.click(button);
  expect(rail.onGoToFile).toHaveBeenCalledOnce();
});

it("opens the project's plan thread", async () => {
  const request = vi.fn().mockResolvedValue({ sessionId: "plan" });
  vi.spyOn(registry, "link").mockReturnValue({ connected: true, request } as never);
  const open = vi.spyOn(sessionStore, "requestOpen").mockImplementation(() => {});
  mount("box", true);
  await pick("Plan");
  fireEvent.click(await screen.findByRole("button", { name: "Open the plan" }));
  expect(request).toHaveBeenCalledWith("projectPlan.get", { projectId: "p" });
  expect(open).toHaveBeenCalledWith("plan");
});

it("never tries to open a local terminal with a remote path", async () => {
  mount();
  await pick("Terminal");
  const terminal = screen.getByLabelText("Open Terminal");
  expect(terminal.getAttribute("aria-disabled")).toBe("true");
  expect(terminal.getAttribute("aria-description")).toBe("Terminal needs a local copy of this repo.");
  const input = screen.getByLabelText("Find a page");
  fireEvent.change(input, { target: { value: "Terminal" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(screen.getByLabelText("Find a page")).toBe(input);
  expect(rail.onOpenTerminal).not.toHaveBeenCalled();
});

it("passes the local checkout to Terminal", async () => {
  mount("local");
  await pick("Terminal");
  expect(rail.onOpenTerminal).toHaveBeenCalledWith("/site");
});

it("holds the tree when the link vanishes", async () => {
  mount();
  vi.mocked(registry.holds).mockReturnValue(false);
  await pick("Files");
  expect(await screen.findByText("This repo is out of reach.")).toBeTruthy();
  expect(tree).not.toHaveBeenCalled();
});

it("marks unseen Inbox items, waiting masters and screens without naming a computer", async () => {
  vi.spyOn(inbox, "useInboxUnseen").mockReturnValue(true);
  vi.spyOn(masters, "useMastersMark").mockReturnValue("waiting");
  vi.spyOn(computers, "useComputersMark").mockReturnValue("waiting");
  const view = vi.spyOn(shell, "showComputersView").mockImplementation(() => {});
  mount();
  const trigger = screen.getByLabelText("Pages");
  expect(trigger.querySelector('[data-state="waiting"]')).toBeTruthy();
  fireEvent.click(trigger);
  expect((await screen.findByLabelText("Open Inbox")).querySelector(".font-semibold")).toBeTruthy();
  expect(screen.getByLabelText("Open Masters").querySelector('[data-state="waiting"]')).toBeTruthy();
  const row = screen.getByLabelText("Open Computers");
  expect(row.getAttribute("aria-description")).toBe("Needs you");
  fireEvent.click(row);
  expect(view).toHaveBeenCalledWith("screens");
});

it("sends a connection warning to Overview without printing a host name", async () => {
  vi.spyOn(hosts, "useDownBox").mockReturnValue({ name: "Not a label" } as never);
  const view = vi.spyOn(shell, "showComputersView").mockImplementation(() => {});
  mount();
  await pick("Computers");
  expect(view).toHaveBeenCalledWith("overview");
});

it("keeps a held count quiet and marks a failed send once", async () => {
  setWorkOn("box", true);
  setOutboxWaiting(3);
  mount();
  const trigger = screen.getByLabelText("Pages");
  expect(trigger.querySelector("[data-state=waiting]")).toBeNull();
  fireEvent.click(trigger);
  const row = await screen.findByLabelText("Open Outbox");
  expect(row.textContent).toContain("3");
  act(() => setOutboxFailed(1));
  expect(row.textContent).not.toContain("3");
  expect(row.querySelectorAll("[data-state=failed]")).toHaveLength(1);
  expect(trigger.querySelector("[data-state=failed]")).toBeTruthy();
});

it("uses his computer order for copies, except for the current reachable checkout", () => {
  const first = { ...repo, linkId: "wl_site" };
  const second = { ...first, id: "b", path: "/other" };
  workspaceStore.hydrate([
    { environmentId: "box", workspaces: [first], projects: [] },
    { environmentId: "other", workspaces: [second], projects: [] },
  ]);
  const identity = workspaceIdentity({
    workspaces: workspaceStore.getSnapshot().workspaces, links: [], primary: "local", box: "box",
    workOn: new Set(), reachable: new Set(["box", "other"]), ownOrder: ["other", "box"],
  });
  const code = identity.tabs[0]!.code[0]!;
  const order = [{ id: "other" }, { id: "box" }];
  const active = { environmentId: "box", cwd: first.path, workspaceId: first.id };
  expect(checkoutFor(code, undefined, order)?.cwd).toBe(second.path);
  expect(checkoutFor(code, active, order)).toEqual(active);
  vi.mocked(registry.holds).mockImplementation(id => id === "other");
  expect(checkoutFor(code, active, order)?.cwd).toBe(second.path);
});
