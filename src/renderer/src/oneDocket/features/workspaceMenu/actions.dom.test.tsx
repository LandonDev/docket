// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { awayStateFrom } from "@server/shared/away";
import { resetAwayForTest } from "../../../lib/away";
import { showAwayPlaces } from "../../../lib/awayPlace";
import { Moon } from "../../../chrome/icons";
import { registry } from "../../../lib/connection";
import * as offline from "../../../chrome/hostOffline";
import * as scheme from "../../../chrome/schemeRows";
import * as access from "../../../lib/linkMayCore";
import * as fs from "../../../lib/fs";
import * as seen from "../../../lib/sessionSeen";
import { useDormantPick, closeDormantPick } from "../../../lib/archiveDormantThreads";
import * as batch from "../../../lib/threadBatch";
import { sessionStore } from "../../../lib/tcserver/store";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import * as projects from "../../../lib/tcserver/projects";
import { workspaceLayout } from "../layout";
import { projectStore } from "../../../stores/project";
import { workspaceIdentity } from "../../identity";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { customizeIntent, projectMenu, removeWorkspace, runWorkspaceAction, threadRows, workspaceMenu } from "./actions";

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
const folder = { ...repo, linkId: undefined };
const standalone = { ...tab.code[0], key: "code:box:c" as const, leader: folder, copies: [folder] };
const folderTab = { ...tab, key: standalone.key, job: null, code: [standalone] };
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
  sessionStore.reset();
  workspaceStore.reset();
  localStorage.clear();
});

it("never deletes a job home, a stand-in, a linked repo or a nested repo", async () => {
  const other = { ...job, id: "mirror", environmentId: "local", home: "box" };
  const withMirror = { ...tab.job!, copies: [job, other] };
  const code = tab.code[0];
  for (const target of [tab, { ...tab, job: withMirror }, { ...folderTab, code: [code] },
    { ...folderTab, code: [{ ...code, copies: [repo], leader: repo }] }]) {
    expect(workspaceMenu(target, model, [], true)).not.toContainEqual(expect.objectContaining({ id: "delete" }));
    await expect(removeWorkspace(target.job ?? target.code[0], rail)).rejects.toThrow("no longer available");
  }
  expect(rail.onRemoveProject).not.toHaveBeenCalled();
  const row = sub();
  if (row?.kind !== "sub") throw Error("missing repo");
  expect(row.items).toContainEqual(expect.objectContaining({ id: nested("detach"), label: "Remove from Shop…" }));
  expect(row.items).not.toContainEqual(expect.objectContaining({ id: nested("delete") }));
  const open = vi.fn();
  runWorkspaceAction(nested("delete"), tab, identity, open);
  expect(open).not.toHaveBeenCalled();
});

it("holds unavailable actions without naming a computer and hides host actions on read keys", () => {
  vi.mocked(offline.hostsHeld).mockReturnValue("Studio is asleep");
  expect(menu()).toContainEqual(expect.objectContaining({ id: "read", disabled: true, reason: "This workspace is out of reach." }));
  expect(JSON.stringify(menu())).not.toContain("Studio");
  vi.mocked(offline.hostsHeld).mockReturnValue(null);
  vi.mocked(registry.holds).mockReturnValue(false);
  expect(menu()).toContainEqual(expect.objectContaining({ id: "customize", disabled: true }));
  vi.mocked(registry.holds).mockReturnValue(true);
  vi.mocked(access.linkMay).mockReturnValue(false);
  const readOnly = workspaceMenu(tab, { ...model, state: () => "readonly" }, [], true);
  expect(JSON.stringify(readOnly)).not.toMatch(/Rename|Customize|Remove|Mark all|Pause all|Add repo/);
});

it("labels the repo and Add code group only when there are code actions", () => {
  const rows = menu();
  const label = { kind: "label", label: "Projects" };
  const start = rows.findIndex(row => row.kind === "label" && row.label === "Projects");
  expect(start).toBeGreaterThanOrEqual(0);
  expect(rows[start + 1]).toMatchObject({ kind: "sub", label: "Cart" });
  expect(rows[start + 2]).toMatchObject({ id: "add-code" });
  const empty = { ...tab, code: [] };
  expect(workspaceMenu(empty, model, [], true)).toContainEqual(label);
  expect(workspaceMenu(empty, { ...model, state: () => "readonly" }, [], true)).not.toContainEqual(label);
  expect(workspaceMenu(folderTab, model, [], true)).not.toContainEqual(label);
});

it("targets only the actual local folder for Reveal", () => {
  const reveal = vi.spyOn(fs, "revealPath").mockResolvedValue(undefined);
  vi.spyOn(registry, "primaryEnvironmentId", "get").mockReturnValue("local");
  runWorkspaceAction("reveal", tab, identity, vi.fn());
  runWorkspaceAction(nested("reveal"), tab, identity, vi.fn());
  expect(reveal).toHaveBeenCalledExactlyOnceWith(twin.path);
});

it.each(["pause", "resume", "stop", "archiveDone"])("sends %s through the fleet handler with each repo copy", action => {
  const request = vi.spyOn(batch, "requestThreadBatch").mockResolvedValue(undefined);
  runWorkspaceAction(nested("batch-" + action), tab, identity, vi.fn());
  expect(request).toHaveBeenCalledWith(action, expect.objectContaining({
    kind: "project", paths: expect.arrayContaining(["/cart", "/local-cart"]),
  }), expect.any(Function));
  expect(request.mock.calls[0][1]).not.toMatchObject({ paths: expect.arrayContaining(["/shop"]) });
});

it("marks the job and both copies of its repo, leaving the other project's threads alone", () => {
  const other = { ...job, sector: "sales", id: "j2", path: "/sales" };
  const both = workspaceIdentity({ workspaces: [job, other, repo, twin], primary: "local", box: "box",
    workOn: new Set(["box"]), reachable: new Set(["box", "local"]), ownOrder: [],
    links: [...links, { ...links[0], workWorkspaceId: other.id, workSector: other.sector, id: "second" }] });
  const stamp = Date.now() + 50000;
  const common = { status: "idle", updatedAt: stamp };
  const hosts = [
    { environmentId: "box", sessions: [
      { ...common, id: "work", workspaceId: job.id, scope: "work" },
      { ...common, id: "code", workspaceId: repo.id },
      { ...common, id: "other", workspaceId: repo.id, linkFrom: { host: "box", workspaceId: other.id } },
      { ...common, id: "archived", workspaceId: repo.id, archived: true },
    ], cursor: null, writtenAt: 1 },
    { environmentId: "local", sessions: [{ ...common, id: "twin", workspaceId: twin.id }], cursor: null, writtenAt: 1 },
  ];
  sessionStore.hydrate(hosts);
  const mark = vi.spyOn(seen, "markSessionsSeen").mockImplementation(() => {});
  runWorkspaceAction("read", tab, both, vi.fn());
  expect(mark.mock.calls[0][0]).toEqual(expect.arrayContaining(["work", "code", "twin"]));
  expect(mark.mock.calls[0][0]).toHaveLength(3);
  expect(mark.mock.calls[0][1]).toBe(stamp);
  runWorkspaceAction(nested("read"), tab, both, vi.fn());
  expect(mark.mock.calls[1][0]).toEqual(expect.arrayContaining(["code", "twin"]));
  expect(mark.mock.calls[1][0]).toHaveLength(2);
  vi.spyOn(seen, "seenFloor").mockReturnValue(stamp);
  runWorkspaceAction("dormant", tab, both, vi.fn(), "code");
  expect(useDormantPick.getState().pick?.roots.map(r => r.id).sort()).toEqual(["twin", "work"]);
  closeDormantPick();
  const sales = both.tabs.find(t => t.key === "job:sales")!;
  runWorkspaceAction(nested("read"), sales, both, vi.fn());
  expect(mark.mock.calls[2][0]).toEqual(["other"]);
});

it("runs the tab's own switches over the tab's threads by membership, a master's batch with them, and names the tab", () => {
  const other = { ...job, sector: "sales", id: "j2", path: "/sales" };
  const both = workspaceIdentity({ workspaces: [job, other, repo, twin], primary: "local", box: "box",
    workOn: new Set(["box"]), reachable: new Set(["box", "local"]), ownOrder: [],
    links: [...links, { ...links[0], workWorkspaceId: other.id, workSector: other.sector, id: "second" }] });
  const common = { status: "running", updatedAt: 1, cwd: "/elsewhere" };
  sessionStore.hydrate([
    { environmentId: "box", sessions: [
      { ...common, id: "work", workspaceId: job.id, scope: "work" },
      { ...common, id: "code", workspaceId: repo.id, isMaster: true },
      { ...common, id: "built", workspaceId: repo.id, masterId: "code" },
      { ...common, id: "child", workspaceId: repo.id, parentId: "code" },
      { ...common, id: "other", workspaceId: repo.id, linkFrom: { host: "box", workspaceId: other.id } },
      { ...common, id: "archived", workspaceId: repo.id, archived: true },
    ], cursor: null, writtenAt: 1 },
    { environmentId: "local", sessions: [{ ...common, id: "twin", workspaceId: twin.id }], cursor: null, writtenAt: 1 },
  ]);
  const request = vi.spyOn(batch, "requestThreadBatch").mockResolvedValue(undefined);
  runWorkspaceAction("batch-stop", tab, both, vi.fn());
  const scope = request.mock.calls[0][1] as { kind: string; ids: string[]; name: string };
  expect(request.mock.calls[0][0]).toBe("stop");
  expect(scope).toMatchObject({ kind: "threads", name: "Shop" });
  expect([...scope.ids].sort()).toEqual(["built", "code", "twin", "work"]);
  // The rows count the same threads, and the tab's menu and the side column's head give the same rows.
  const rows = threadRows(tab, { ...model, identity: both });
  expect(rows.map(row => row.kind === "item" && row.id)).toEqual(
    ["read", "batch-pause", "batch-resume", "batch-stop", "batch-archiveDone", "dormant"]);
  expect(rows.find(row => row.kind === "item" && row.id === "batch-stop")).toMatchObject({ disabled: false });
  expect(rows.find(row => row.kind === "item" && row.id === "batch-resume")).toMatchObject({ disabled: true });
  expect(workspaceMenu(tab, { ...model, identity: both }, [], true)).toEqual(expect.arrayContaining(rows));
});

it("gives no thread controls where this window may operate none of the tab's computers, and holds them out of reach", () => {
  vi.spyOn(access, "linkMay").mockImplementation((_host, method) => method !== "session.batch");
  expect(threadRows(tab, model)).toEqual([]);
  const request = vi.spyOn(batch, "requestThreadBatch").mockResolvedValue(undefined);
  runWorkspaceAction("batch-stop", tab, identity, vi.fn());
  expect(request).not.toHaveBeenCalled();
  vi.spyOn(access, "linkMay").mockReturnValue(true);
  vi.spyOn(offline, "hostsHeld").mockReturnValue("offline");
  expect(threadRows(tab, model).every(row => row.kind === "item" && row.disabled && row.reason === "This workspace is out of reach.")).toBe(true);
  runWorkspaceAction("batch-stop", tab, identity, vi.fn());
  runWorkspaceAction("read", tab, identity, vi.fn());
  expect(request).not.toHaveBeenCalled();
});

function dialog(id: string) {
  runWorkspaceAction(id, tab, identity, intent => render(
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

it("keeps the sector name in Rename and Customize", async () => {
  expect(menu()).not.toContainEqual(expect.objectContaining({ id: "rename" }));
  const open = vi.fn();
  runWorkspaceAction("rename", tab, identity, open);
  expect(open).not.toHaveBeenCalled();
  dialog("customize");
  await screen.findByRole("button", { name: "Save" });
  expect(screen.queryByLabelText("Name")).toBeNull();
});

it("uses the home-aware rename path for linked code", async () => {
  const rename = vi.spyOn(projects, "renameWorkspace").mockResolvedValue(undefined);
  dialog(nested("rename"));
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Store" } });
  fireEvent.click(screen.getByRole("button", { name: "Rename" }));
  await waitFor(() => expect(rename).toHaveBeenCalledWith(tab.code[0].leader.id, "Store"));
});

it("saves a job look under its stable workspace key", async () => {
  const view = { ...workspaceLayout.getSnapshot(), follow: false, confirmed: true, look: () => ({ color: 1, mascot: "ghost" }) };
  vi.spyOn(workspaceLayout, "getSnapshot").mockReturnValue(view);
  const save = vi.spyOn(workspaceLayout, "setLook").mockImplementation(() => {});
  dialog("customize");
  fireEvent.click(await screen.findByLabelText("Colour 3"));
  fireEvent.click(screen.getByLabelText("Mascot cat"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(save).toHaveBeenCalledWith(tab.key, { color: 2, mascot: "cat" }));
});

it("offers a project no colour and saves none, whatever an older release stored", async () => {
  const view = { ...workspaceLayout.getSnapshot(), follow: false, confirmed: true, look: () => ({ color: 1, mascot: "ghost" }) };
  vi.spyOn(workspaceLayout, "getSnapshot").mockReturnValue(view);
  const save = vi.spyOn(workspaceLayout, "setLook").mockImplementation(() => {});
  dialog(nested("customize"));
  fireEvent.click(await screen.findByLabelText("Mascot cat"));
  expect(screen.queryByLabelText("Colour 3")).toBeNull();
  expect(screen.queryByText("Colour")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(save).toHaveBeenCalledWith(tab.code[0].key, { color: undefined, mascot: "cat" }));
});

it("offers a repo its own image beside the mascots, so a picked mascot has a way back", async () => {
  const look = vi.fn(() => ({ mascot: "ghost" as string | undefined }));
  vi.spyOn(workspaceLayout, "getSnapshot").mockReturnValue({ ...workspaceLayout.getSnapshot(), follow: false, confirmed: true, look });
  const save = vi.spyOn(workspaceLayout, "setLook").mockImplementation(() => {});
  dialog(nested("customize"));
  const own = await screen.findByRole("button", { name: "Use the repo’s image" });
  expect(own.getAttribute("aria-pressed")).toBe("false");
  expect(screen.getByLabelText("Mascot ghost").getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(own);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(save).toHaveBeenCalledWith(tab.code[0].key, { color: undefined, mascot: "" }));
  // No mascot picked: the repo's image is the choice, and Save writes nothing. A job is offered mascots alone.
  cleanup();
  save.mockClear();
  look.mockReturnValue({ mascot: undefined });
  dialog(nested("customize"));
  expect((await screen.findByRole("button", { name: "Use the repo’s image" })).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(save).toHaveBeenCalledWith(tab.code[0].key, { color: undefined, mascot: undefined }));
  cleanup();
  dialog("customize");
  await screen.findByRole("button", { name: "Save" });
  expect(screen.queryByRole("button", { name: "Use the repo’s image" })).toBeNull();
});

it("leaves Customize out when this window follows or is waiting for confirmation", () => {
  expect(JSON.stringify(workspaceMenu(tab, model, [], true, false))).not.toContain("Customize");
});

it("opens Customize for a project only where this window may change its look", () => {
  const snapshot = workspaceLayout.getSnapshot();
  vi.spyOn(workspaceLayout, "getSnapshot").mockReturnValue({ ...snapshot, follow: false, confirmed: true });
  expect(customizeIntent(tab, tab.code[0])).toEqual({ action: "customize", group: tab.code[0], tab });
  vi.spyOn(workspaceLayout, "getSnapshot").mockReturnValue({ ...snapshot, follow: true, confirmed: true });
  expect(customizeIntent(tab, tab.code[0])).toBeNull();
  vi.spyOn(workspaceLayout, "getSnapshot").mockReturnValue({ ...snapshot, follow: false, confirmed: false });
  expect(customizeIntent(tab, tab.code[0])).toBeNull();
  vi.restoreAllMocks();
});

function hydrateFolder() {
  const project = { id: "p", workspaceId: folder.id, name: "Branch", cwd: "/branch", mode: "worktree", branch: null, createdAt: 1, archived: false };
  const hosts = [{ environmentId: "box", workspaces: [folder], projects: [project], sessions: [
    { id: "a", workspaceId: folder.id, status: "idle", updatedAt: 10 },
    { id: "b", workspaceId: null, projectId: "p", status: "idle", updatedAt: 11 },
    { id: "c", workspaceId: null, status: "idle", updatedAt: 12 },
  ], cursor: null, writtenAt: 1 }];
  workspaceStore.hydrate(hosts);
  sessionStore.hydrate(hosts);
}

function openRemoval(request: ReturnType<typeof vi.fn>) {
  hydrateFolder();
  vi.spyOn(registry, "link").mockImplementation(env => env === folder.environmentId ? { connected: true, request } as never : undefined);
  expect(workspaceMenu(folderTab, model, [], true).at(-1)).toMatchObject({ id: "delete", danger: true });
  runWorkspaceAction("delete", folderTab, identity, intent => render(
    <WorkspaceDialog intent={intent} model={model} rail={rail} onAdded={vi.fn()} close={vi.fn()} />,
  ));
}

it("waits for the host, counts active and archived roots over every page, and refuses a newly linked folder", async () => {
  const request = vi.fn(async (method, params) => {
    if (method === "project.list") return [{ id: "host-only", workspaceId: folder.id }];
    if (params.archived) return { sessions: [{ id: "old", projectId: "host-only" }], cursor: null };
    if (params.cursor === "more") return { sessions: [{ id: "next", workspaceId: folder.id }], cursor: null };
    return { sessions: [
      { id: "first", workspaceId: folder.id }, { id: "child", parentId: "first", workspaceId: folder.id },
      { id: "other", projectId: "p" },
    ], cursor: "more" };
  });
  openRemoval(request);
  expect(document.querySelector<HTMLButtonElement>("[data-slot=alert-dialog-action]")?.disabled).toBe(true);
  expect(await screen.findByText(/workspace and 3 threads/)).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(4);
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [repo], projects: [] }]);
  await expect(removeWorkspace(standalone, rail)).rejects.toThrow("no longer available");
  expect(rail.onRemoveProject).not.toHaveBeenCalled();
});

it.each([0, 1])("uses the host’s unpaged count of %i instead of the two cached threads", async n => {
  openRemoval(vi.fn(async (method, params) =>
    method === "session.list" && !params.archived && n ? [{ id: "a", workspaceId: folder.id }] : []));
  const body = await screen.findByText(/keeps the files on disk/);
  expect(body.textContent).not.toContain("its projects");
  if (n) expect(body.textContent).toContain("1 thread but");
  else expect(body.textContent).not.toContain("thread");
});

it("offers a retry instead of a deletion when the host count fails", async () => {
  const request = vi.fn().mockRejectedValueOnce(Error("offline")).mockResolvedValue([]);
  openRemoval(request);
  const retry = await screen.findByRole("button", { name: "Retry" });
  expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
  fireEvent.click(retry);
  expect(await screen.findByText(/keeps the files on disk/)).toBeTruthy();
  expect(rail.onRemoveProject).not.toHaveBeenCalled();
});

it("leaves the active folder before the host can publish its deletion", async () => {
  hydrateFolder();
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
  hydrateFolder();
  const state = { ...projectStore.getState(), projectCwd: repo.path };
  vi.spyOn(projectStore, "getState").mockReturnValue(state);
  rail.onOpenChats.mockImplementationOnce(() => { state.projectCwd = "~"; });
  rail.onRemoveProject.mockImplementationOnce(async () => { state.projectCwd = place; throw Error("Refused"); });
  await expect(removeWorkspace(standalone, rail)).rejects.toThrow("Refused");
  if (place === "~") expect(rail.onSelectProject).toHaveBeenCalledWith(repo.path);
  else expect(rail.onSelectProject).not.toHaveBeenCalled();
});

it("ticks the workspace's own Away, flips it by the tab's key alone, and nests none under a repo", async () => {
  showAwayPlaces({ front: null, spaces: [{ key: "job:shop", label: "Shop" }, { key: "code:box:c", label: "Cart" }] });
  const request = vi.fn(async (_method: string, params: { space: { key: string; on: boolean } }) => ({
    state: awayStateFrom({ all: { code: { on: false, at: 0, by: "" }, work: { on: false, at: 0, by: "" } },
      spaces: { [params.space.key]: { on: params.space.on, at: Date.now() + 5, by: "box" } } }),
  }));
  vi.spyOn(registry, "linkOf").mockReturnValue({ request } as never);
  const away = () => menu().find(row => row.kind === "item" && row.id === "away");
  expect(tab.key).toBe("job:shop");
  expect(away()).toMatchObject({ kind: "item", id: "away", label: "Away", checked: false });
  // It carries the moon, as its neighbours carry their glyphs.
  expect((away() as { icon?: unknown }).icon).toBe(Moon);
  // The repo inside the job has no switch of its own: its threads are the job's.
  expect((sub() as { items: { id?: string }[] }).items.some(row => row.id?.startsWith("away"))).toBe(false);
  runWorkspaceAction("away", tab, identity, vi.fn());
  expect(request).toHaveBeenCalledWith("away.set", { space: { key: "job:shop", on: true } });
  await waitFor(() => expect(away()).toMatchObject({ checked: true }));
  // Another workspace's menu reads its own record.
  expect(workspaceMenu(folderTab, model, [], true).find(row => row.kind === "item" && row.id === "away")).toMatchObject({ checked: false });
  runWorkspaceAction("away", tab, identity, vi.fn());
  expect(request).toHaveBeenLastCalledWith("away.set", { space: { key: "job:shop", on: false } });
  // A key that is only this window's name for the computer is never sent.
  const windowTab = { ...folderTab, key: "code:local:c" as const };
  expect(workspaceMenu(windowTab, model, [], true).some(row => row.kind === "item" && row.id === "away")).toBe(false);
  request.mockClear();
  runWorkspaceAction("away", windowTab, identity, vi.fn());
  expect(request).not.toHaveBeenCalled();
  resetAwayForTest();
});

it("keeps the workspace's own settings together: Customize, Appearance, then Away", () => {
  vi.spyOn(scheme, "schemeRows").mockReturnValue([{ kind: "sub", id: "scheme", label: "Appearance", items: [] }]);
  const ids = menu().map(row => ("id" in row ? row.id : row.kind));
  const at = ids.indexOf("customize");
  expect(ids.slice(at, at + 3)).toEqual(["customize", "scheme", "away"]);
  // Without an Appearance row (a computer that may not change it), Away follows Customize.
  vi.mocked(scheme.schemeRows).mockReturnValue([]);
  const bare = menu().map(row => ("id" in row ? row.id : row.kind));
  expect(bare.slice(bare.indexOf("customize"), bare.indexOf("customize") + 2)).toEqual(["customize", "away"]);
});

it("gives a project heading its own rows and opens Customize for that project", () => {
  const ids = (group: typeof tab.job | (typeof tab.code)[number]) =>
    projectMenu(tab, group!, model, true).flatMap(row => row.kind === "item" ? [row.id] : []);
  // The job's heading keeps to its own name, look and folder; the tab's menu holds the rest.
  expect(ids(tab.job)).toEqual(["customize"]);
  expect(ids(tab.code[0])).toEqual(expect.arrayContaining([nested("customize"), nested("read"), nested("detach")]));
  expect(projectMenu(tab, tab.code[0], model, false)).not.toContainEqual(expect.objectContaining({ id: nested("customize") }));
  // A repo that is not the tab's own group is always named in the id, with or without a job.
  const second = { ...standalone, key: "code:box:other" as const };
  const pair = { ...folderTab, code: [standalone, second] };
  expect(projectMenu(pair, standalone, model, true)).toContainEqual(expect.objectContaining({ id: "customize" }));
  expect(projectMenu(pair, second, model, true)).toContainEqual(expect.objectContaining({ id: "customize/" + second.key }));
  const open = vi.fn();
  runWorkspaceAction(nested("customize"), tab, identity, open);
  runWorkspaceAction("customize/" + second.key, pair, identity, open);
  expect(open.mock.calls.map(([intent]) => [intent.action, intent.group.key])).toEqual([
    ["customize", tab.code[0].key], ["customize", second.key]]);
});

it("opens Review projects only for a job he applied a list for, where its home answers it, and from no repo's", async () => {
  expect(menu()).not.toContainEqual(expect.objectContaining({ id: "projects" }));
  const store = await import("../projects/store");
  vi.spyOn(store, "listed").mockReturnValue({ list: { projects: [{ id: "p", state: "active" }] }, state: "ready" } as never);
  expect(menu()).toContainEqual(expect.objectContaining({ id: "projects", label: "Review projects…" }));
  const open = vi.fn();
  runWorkspaceAction("projects", tab, identity, open);
  expect(open).toHaveBeenCalledExactlyOnceWith({ action: "projects", group: tab.job, tab });
  // A repo that is its own tab has no projects to review.
  expect(workspaceMenu(folderTab, model, [], true)).not.toContainEqual(expect.objectContaining({ id: "projects" }));
  // A home out of reach holds the row with its reason.
  vi.mocked(offline.hostsHeld).mockReturnValue("Studio is asleep");
  expect(menu()).toContainEqual(expect.objectContaining({ id: "projects", disabled: true, reason: "This workspace is out of reach." }));
  vi.mocked(offline.hostsHeld).mockReturnValue(null);
  // A window that may not read the list is offered nothing, and a stale press opens nothing.
  vi.mocked(access.linkMay).mockImplementation((_env, method) => method !== "work.projects.propose");
  expect(menu()).not.toContainEqual(expect.objectContaining({ id: "projects" }));
  runWorkspaceAction("projects", tab, identity, open);
  expect(open).toHaveBeenCalledTimes(1);
});
