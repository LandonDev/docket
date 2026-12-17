// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { registry } from "../../../lib/connection";
import * as offline from "../../../chrome/hostOffline";
import * as access from "../../../lib/linkMay";
import * as fs from "../../../lib/fs";
import * as seen from "../../../lib/sessionSeen";
import * as read from "../../../lib/markRead";
import * as batch from "../../../lib/threadBatch";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import * as projects from "../../../lib/tcserver/projects";
import { loadTabGroupMascots } from "../../../lib/tabGroups";
import { projectStore } from "../../../stores/project";
import { workspaceIdentity } from "../../identity";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { removeWorkspace, runWorkspaceAction, workspaceMenu } from "./actions";

const base = { git: true, createdAt: 1, environmentId: "box" };
const job = { ...base, kind: "work", name: "Shop", sector: "shop", path: "/shop", id: "j" };
const repo = { ...base, name: "Cart", path: "/cart", id: "c", linkId: "wl_cart" };
const twin = { ...repo, environmentId: "local", path: "/local-cart", id: "c2" };
const links = [{ id: "pair", madeAt: 1, workHost: "box", workWorkspaceId: "j", workSector: "shop", workName: "Shop",
  codeHost: "box", codeWorkspaceId: "c", codeLinkId: repo.linkId, codeName: "Cart" }];
const identity = workspaceIdentity({ workspaces: [job, repo, twin], primary: "local", box: "box",
  workOn: new Set(["box"]), reachable: new Set(["box", "local"]), ownOrder: [], links });
const tab = identity.tabs[0];
const model = { identity, links, retry: vi.fn(), state: () => "ready" as const, remove: vi.fn(), add: vi.fn() };
const rail = { onOpenChats: vi.fn(), onSelectProject: vi.fn(), onRemoveProject: vi.fn() };
const nested = (verb: string) => verb + "/" + tab.code[0].key;
const menu = () => workspaceMenu(tab, model, [], true);
const sub = () => menu().find(row => row.kind === "sub" && row.label === "Cart");

beforeEach(() => {
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [job, repo], projects: [] }]);
  vi.spyOn(registry, "holds").mockReturnValue(true);
  vi.spyOn(access, "linkMay").mockReturnValue(true);
  vi.spyOn(offline, "hostsHeld").mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  workspaceStore.reset();
  localStorage.clear();
});

it("keeps job deletion outside the repo menu and never deletes a linked repo", () => {
  expect(menu()).toContainEqual(expect.objectContaining({ id: "delete", danger: true }));
  const row = sub();
  if (row?.kind !== "sub") throw Error("missing repo");
  expect(row.items).toContainEqual(expect.objectContaining({ id: nested("detach"), label: "Remove from Shop…" }));
  expect(row.items).not.toContainEqual(expect.objectContaining({ id: nested("delete") }));
  const open = vi.fn();
  runWorkspaceAction(nested("delete"), tab, open);
  expect(open).not.toHaveBeenCalled();
});

it("holds unavailable actions without naming a computer and hides host actions on read keys", () => {
  vi.mocked(offline.hostsHeld).mockReturnValue("Studio is asleep");
  expect(menu()).toContainEqual(expect.objectContaining({ id: "read", disabled: true, reason: "This workspace is out of reach." }));
  expect(JSON.stringify(menu())).not.toContain("Studio");
  vi.mocked(offline.hostsHeld).mockReturnValue(null);
  vi.mocked(registry.holds).mockReturnValue(false);
  expect(menu()).toContainEqual(expect.objectContaining({ id: "rename", disabled: true }));
  vi.mocked(registry.holds).mockReturnValue(true);
  vi.mocked(access.linkMay).mockReturnValue(false);
  const readOnly = workspaceMenu(tab, { ...model, state: () => "readonly" }, [], true);
  expect(JSON.stringify(readOnly)).not.toMatch(/Rename|Customize|Remove|Mark all|Pause all|Add code/);
});

it("targets only the actual local folder for Reveal", () => {
  const reveal = vi.spyOn(fs, "revealPath").mockResolvedValue(undefined);
  vi.spyOn(registry, "primaryEnvironmentId", "get").mockReturnValue("local");
  runWorkspaceAction("reveal", tab, vi.fn());
  runWorkspaceAction(nested("reveal"), tab, vi.fn());
  expect(reveal).toHaveBeenCalledExactlyOnceWith(twin.path);
});

it.each(["pause", "resume", "stop", "archiveDone"])("sends %s through the fleet handler with each repo copy", action => {
  const request = vi.spyOn(batch, "requestThreadBatch").mockResolvedValue(undefined);
  runWorkspaceAction(nested("batch-" + action), tab, vi.fn());
  expect(request).toHaveBeenCalledWith(action, expect.objectContaining({
    kind: "project", paths: expect.arrayContaining(["/cart", "/local-cart"]),
  }), expect.any(Function));
  expect(request.mock.calls[0][1]).not.toMatchObject({ paths: expect.arrayContaining(["/shop"]) });
});

it("marks the job and the repo separately with exactly the IDs and clock the rail uses", () => {
  const select = vi.spyOn(read, "threadsToMarkRead").mockReturnValue({ ids: ["one"], at: 123 });
  const mark = vi.spyOn(seen, "markSessionsSeen").mockImplementation(() => {});
  runWorkspaceAction("read", tab, vi.fn());
  expect(select.mock.calls[0][2]).toEqual(["/shop"]);
  expect(mark).toHaveBeenCalledWith(["one"], 123);
  runWorkspaceAction(nested("read"), tab, vi.fn());
  expect(select.mock.calls[1][2]).toEqual(expect.arrayContaining(["/cart", "/local-cart"]));
});

function dialog(id: string) {
  runWorkspaceAction(id, tab, intent => render(
    <WorkspaceDialog intent={intent} model={model} rail={rail} onAdded={vi.fn()} close={vi.fn()} />,
  ));
}

it("confirms unlink through combine without deleting the repo", async () => {
  dialog(nested("detach"));
  expect(model.remove).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
  await waitFor(() => expect(model.remove).toHaveBeenCalledWith({ job: tab.job, code: tab.code[0] }));
  expect(rail.onRemoveProject).not.toHaveBeenCalled();
});

it("uses the native rename dialog for a job", async () => {
  const rename = vi.spyOn(projects, "renameWorkspace").mockResolvedValue(undefined);
  dialog("rename");
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Store" } });
  fireEvent.click(screen.getByRole("button", { name: "Rename" }));
  await waitFor(() => expect(rename).toHaveBeenCalledWith("j", "Store"));
});

it("saves a job look under its stable workspace key", async () => {
  dialog("customize");
  fireEvent.click(await screen.findByRole("button", { name: "Save" }));
  await waitFor(() => expect(loadTabGroupMascots()[tab.key]).toBeTruthy());
});

const standalone = { ...tab.code[0], leader: repo, copies: [repo] };

it("leaves the active folder before the host can publish its deletion", async () => {
  const state = { ...projectStore.getState(), projectCwd: repo.path };
  vi.spyOn(projectStore, "getState").mockReturnValue(state);
  rail.onOpenChats.mockImplementationOnce(() => { state.projectCwd = "~"; });
  rail.onRemoveProject.mockImplementationOnce(() => { expect(state.projectCwd).toBe("~"); });
  await removeWorkspace(standalone, rail);
  expect(rail.onRemoveProject).toHaveBeenCalledExactlyOnceWith(repo.path, { purgeData: true });
  expect(rail.onSelectProject).not.toHaveBeenCalled();
  await removeWorkspace(standalone, rail);
  expect(rail.onOpenChats).toHaveBeenCalledTimes(1);
});

it.each(["~", "/other"])("restores a refused removal only if still in Chats (%s)", async place => {
  const state = { ...projectStore.getState(), projectCwd: repo.path };
  vi.spyOn(projectStore, "getState").mockReturnValue(state);
  rail.onOpenChats.mockImplementationOnce(() => { state.projectCwd = "~"; });
  rail.onRemoveProject.mockImplementationOnce(async () => { state.projectCwd = place; throw Error("Refused"); });
  await expect(removeWorkspace(standalone, rail)).rejects.toThrow("Refused");
  if (place === "~") expect(rail.onSelectProject).toHaveBeenCalledWith(repo.path);
  else expect(rail.onSelectProject).not.toHaveBeenCalled();
});
