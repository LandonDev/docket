// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { validGraph, type CatalogOperation, type WorkspaceCatalog } from "@shared/contract-oneDocket";
import { edit } from "../../../../../main/server/oneDocket/catalog/change";
import type { WorkspaceLink } from "@shared/contract-work-links";
import { projectCatalog } from "../catalog/catalog";
import { syncClient } from "../catalogSync/client";
import { Manager } from "./SettingsSlot";
import { createWorkWorkspace, linkSector } from "../../../work/shell/actions";
import { setWorkspaceLink } from "../../../work/links/useLinks";
import { reorder } from "./model";

vi.mock("../../../work/links/useLinks", async (original) => ({
  ...(await original<typeof import("../../../work/links/useLinks")>()),
  setWorkspaceLink: vi.fn(),
}));
vi.mock("../../../work/shell/actions", async (original) => ({
  ...(await original<typeof import("../../../work/shell/actions")>()),
  createWorkWorkspace: vi.fn(),
  linkSector: vi.fn(),
}));
vi.mock("../../../work/shell/lifeos", () => ({
  useLifeosSession: () => ({}),
  useLifeosQuery: () => ({ status: "ready", value: [{ key: "purdue", label: "Campus" }] }),
}));
const box = "env_" + "b".repeat(22);
const mac = "env_" + "m".repeat(22);
const make = (id: string, name: string, kind: "work" | "code" = "code", sector: string | null = null) => ({
  id,
  name,
  kind,
  sector,
  git: kind === "code",
  environmentId: box,
  path: "/" + id,
  createdAt: kind === "code" ? 3 : id === "unify" ? 1 : 2,
});
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
const field = (name: string) => fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: name } });
async function pick(label: string, name: string) {
  fireEvent.click(await screen.findByRole("combobox", { name: label }));
  const option = await screen.findByRole("option", { name });
  fireEvent.pointerDown(option, { pointerType: "mouse", button: 0 });
  fireEvent.pointerUp(option, { pointerType: "mouse", button: 0 });
  fireEvent.mouseUp(option, { button: 0 });
  fireEvent.click(option);
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}
async function saved() {
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull());
}
const grant = (job: string): WorkspaceLink => ({
  id: job,
  workHost: box,
  workWorkspaceId: job,
  workName: job,
  workSector: job,
  codeHost: box,
  codeWorkspaceId: "api",
  codeName: "API",
  codeLinkId: null,
  madeAt: 10,
});

async function setup({
  links = [],
  unknown = false,
  importNow = true,
}: { links?: WorkspaceLink[]; unknown?: boolean; importNow?: boolean } = {}) {
  const workspaces = [
    make("unify", "Unify", "work", "unify"),
    make("other", "Other", "work"),
    make("api", "API"),
    make("web", "Web", "code", unknown ? "custom" : "life"),
  ];
  const projects: import("../../../lib/tcserver/types").ProjectMeta[] = [];
  const hosts = [box, mac].map((host) => ({
    host,
    environmentId: host,
    name: host === box ? "Box" : "Mac",
    state: "online" as const,
    linksState: "online" as const,
    workEnabled: true,
    asOf: 1,
  }));
  const client = syncClient();
  const requests: CatalogOperation[] = [];
  const control = { lose: false, conflict: false };
  let layout: WorkspaceCatalog = { version: 1, revision: 0, workspaces: [], projects: [], aliases: [] };
  const refresh = () => projectCatalog({ workspaces, projects, hosts, links, lifeosProjects: [], shared: client.getSnapshot() });
  let snapshot = refresh();
  const listeners = new Set<() => void>();
  const update = () => {
    snapshot = refresh();
    listeners.forEach((l) => l());
  };
  client.subscribe(update);
  const link = {
    connected: true,
    onPush: () => () => {},
    async request<T>(method: string, params?: unknown): Promise<T> {
      if (method === "workspaceCatalog.get") return layout as T;
      const op = params as CatalogOperation;
      const prior = requests.find((r) => r.operationId === op.operationId);
      requests.push(op);
      if (prior) {
        expect(op).toEqual(prior);
        return { ok: true, revision: op.baseRevision + 1 } as T;
      }
      if (control.conflict) {
        layout = {
          ...layout,
          revision: layout.revision + 1,
          workspaces: layout.workspaces.map((w, i) => (i ? w : { ...w, label: "Changed elsewhere" })),
        };
        return { ok: false, reason: "conflict" } as T;
      }
      if (op.baseRevision !== layout.revision) throw Error("Wrong revision");
      const next = structuredClone(layout);
      const key = edit(next, op.change, { here: box, hosts: new Set([mac]), workspaces, projects });
      next.revision++;
      if (!key || !validGraph(next)) return { ok: false, reason: "invalid" } as T;
      layout = next;
      if (control.lose) throw Error("Lost reply");
      return { ok: true, revision: next.revision, ...(key === true ? {} : { key }) } as T;
    },
  };
  client.select({ identity: box, session: {}, link });
  await client.refresh();
  const catalog = {
    getSnapshot: () => snapshot,
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    dispose: () => {},
    resolveTarget: () => null,
  };
  render(<Manager sync={client} catalog={catalog} />);
  expect(requests).toHaveLength(0);
  if (importNow) {
    click("Set up");
    await screen.findByRole("button", { name: "Open Unify" });
    expect(requests[0].change.type).toBe("import");
  }
  return { requests, layout: () => layout, client, control, workspaces, projects, hosts, update, links };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("sets up only on request and adds Purdue without Git, then retries only the catalog step", async () => {
  const t = await setup();
  vi.mocked(createWorkWorkspace).mockImplementationOnce(async (env, opts) => {
    const native = make("job", opts.name, "work", opts.sector);
    t.workspaces.push(native);
    t.update();
    return native;
  });
  click("New workspace…");
  field("Purdue");
  await pick("Workspace type", "Work on Box");
  await pick("LifeOS sector", "Campus");
  t.control.conflict = true;
  click("Create");
  await screen.findByText("Add to list");
  expect(createWorkWorkspace).toHaveBeenCalledWith(box, { name: "Purdue", sector: "purdue" });
  expect(t.requests).toHaveLength(2);
  await screen.findByText(/Someone changed/);
  t.control.conflict = false;
  click("Add to list");
  await saved();
  expect(createWorkWorkspace).toHaveBeenCalledTimes(1);
  expect(t.layout().workspaces.at(-1)).toMatchObject({ label: "Purdue", repoKeys: [] });
  expect(t.layout().aliases.at(-1)?.source).toEqual(["job", box, "job"]);
  expect(setWorkspaceLink).not.toHaveBeenCalled();
});

it("assigns two repos to Unify and shares one without granting access, then edits a project and blocks removal", async () => {
  const t = await setup();
  click("Open Unify");
  click("Edit workspace…");
  fireEvent.click(screen.getByRole("checkbox", { name: "API on Box" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Web on Box" }));
  await pick("Default computer", "Mac");
  click("Save");
  await saved();
  expect(t.layout().workspaces[0]).toMatchObject({
    defaultHost: mac,
    repoKeys: [
      ["repoLocal", box, "api"],
      ["repoLocal", box, "web"],
    ],
  });
  click("New project…");
  field("Release");
  click("Create");
  await saved();
  click("Edit Release");
  field("Launch");
  fireEvent.click(screen.getByRole("checkbox", { name: "API on Box" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Archive in One Docket" }));
  click("Save");
  await saved();
  expect(t.layout().projects[0]).toMatchObject({ label: "Launch", archived: true, repoKeys: [["repoLocal", box, "api"]] });
  click("Edit workspace…");
  expect(screen.getByRole("checkbox", { name: /Remove from Launch first/ }).getAttribute("aria-disabled")).toBe("true");
  click("Cancel");
  await saved();
  click("All workspaces");
  click("Open Other");
  click("Edit workspace…");
  fireEvent.click(screen.getByRole("checkbox", { name: "API on Box" }));
  click("Save");
  await saved();
  expect(t.layout().workspaces[1].repoKeys).toEqual([["repoLocal", box, "api"]]);
  expect(setWorkspaceLink).not.toHaveBeenCalled();
  expect(linkSector).not.toHaveBeenCalled();
  expect(createWorkWorkspace).not.toHaveBeenCalled();
});

it("shows the exact unlink impact, follows owner pushes and only writes grants on confirmation", async () => {
  const t = await setup({ links: [grant("unify"), grant("other")] });
  click("Open Unify");
  click("Unlink API on Box");
  expect(screen.getByText(/Other links stay in place, including other/)).toBeTruthy();
  expect(setWorkspaceLink).not.toHaveBeenCalled();
  click("Unlink");
  await waitFor(() =>
    expect(setWorkspaceLink).toHaveBeenCalledWith(
      { id: "unify", environmentId: box },
      expect.objectContaining({ host: box, workspaceId: "api" }),
      false,
    ),
  );
  act(() => {
    t.links.shift();
    t.update();
  });
  fireEvent.click(await screen.findByRole("button", { name: "Link API on Box" }));
  expect(setWorkspaceLink).toHaveBeenCalledTimes(1);
  click("Link");
  await waitFor(() =>
    expect(setWorkspaceLink).toHaveBeenLastCalledWith(
      { id: "unify", environmentId: box },
      expect.objectContaining({ host: box, workspaceId: "api" }),
      true,
    ),
  );
  expect(t.requests).toHaveLength(1);
});

it("keeps unsupported sectors intact and requires a separate action to change a repo sector", async () => {
  const t = await setup({ unknown: true });
  click("Open Web");
  expect(button("Change sector…").hasAttribute("disabled")).toBe(true);
  act(() => {
    t.workspaces[3].sector = "life";
    t.update();
  });
  click("Change sector…");
  await pick("LifeOS sector", "None");
  expect(screen.getByText(/removes the repo’s own access to Life/)).toBeTruthy();
  expect(linkSector).not.toHaveBeenCalled();
  click("Unlink sector");
  await waitFor(() => expect(linkSector).toHaveBeenCalledWith({ id: "web", environmentId: box }, null));
  expect(t.requests).toHaveLength(1);
});

it("creates and renames a shared group, archives it, reorders and checks the same receipt after a lost answer", async () => {
  const t = await setup();
  click("New workspace…");
  field("Notes");
  click("Create");
  await saved();
  click("Edit workspace…");
  field("Studio");
  fireEvent.click(screen.getByRole("checkbox", { name: "Archive in One Docket" }));
  click("Save");
  await saved();
  click("All workspaces");
  expect(t.layout().workspaces.at(-1)).toMatchObject({ label: "Studio", archived: true });
  t.control.lose = true;
  click("Move Studio up");
  await screen.findByText(/didn’t confirm/);
  click("Retry");
  await waitFor(() => expect(t.requests).toHaveLength(5));
  expect(t.requests[3]).toEqual(t.requests[4]);
  expect(t.layout().workspaces.at(-2)?.label).toBe("Studio");
});

it("keeps a proposed edit visible on conflict and never lets it overwrite the new row", async () => {
  const t = await setup();
  click("Open Unify");
  click("Edit workspace…");
  field("Mine");
  t.control.conflict = true;
  click("Save");
  await screen.findByText(/saved version changed to Changed elsewhere/);
  expect(screen.getByDisplayValue("Mine")).toBeTruthy();
  expect(button("Save").hasAttribute("disabled")).toBe(true);
});
it("stays read only on unsupported hosts and offline, even with cached links", async () => {
  const t = await setup({ links: [grant("unify")] });
  act(() => t.client.select({ identity: box, state: "offline" }));
  expect(button("New workspace…").hasAttribute("disabled")).toBe(true);
  click("Open Unify");
  expect(button("Unlink API on Box").hasAttribute("disabled")).toBe(false);
  click("Unlink API on Box");
  click("Unlink");
  await waitFor(() => expect(setWorkspaceLink).toHaveBeenCalledTimes(1));
  act(() => {
    Object.assign(t.hosts[0], { linksState: "offline" });
    t.update();
  });
  expect((await screen.findByRole("button", { name: "Unlink API on Box" })).hasAttribute("disabled")).toBe(true);
  expect(screen.getByText(/Last updated/)).toBeTruthy();
  act(() => t.client.select({ state: "unsupported" }));
  expect(screen.queryByText("Edit workspace…")).toBeNull();
  expect(t.requests).toHaveLength(1);
});

it("preserves the global project permutation across interleaved parents", () => {
  const projects: WorkspaceCatalog["projects"] = ["a", "b", "c"].map((name, i) => ({
    label: name,
    key: ["catalogProject", name],
    workspaceKey: ["workspace", i === 1 ? "y" : "x"],
    archived: i === 1,
  }));
  expect(reorder({ version: 1, revision: 2, projects, workspaces: [], aliases: [] }, projects[0], projects[2])).toEqual({
    type: "project.order",
    keys: [projects[2].key, projects[1].key, projects[0].key],
  });
});

it("adds a native repo and its project after setup without creating a duplicate checkout", async () => {
  const t = await setup();
  act(() => {
    t.workspaces.push(make("new", "New repo"));
    t.projects.push({
      id: "p",
      workspaceId: "new",
      environmentId: box,
      mode: "local",
      cwd: "/new",
      name: "Existing",
      createdAt: 4,
      archived: false,
      branch: null,
    });
    t.update();
  });
  click("Add");
  fireEvent.click(await screen.findByRole("button", { name: "Open New repo" }));
  click("Add");
  await screen.findByRole("button", { name: "Edit Existing" });
  expect(t.layout().aliases.at(-1)?.source).toEqual(["projectLocal", box, "p"]);
  expect(t.layout().projects.at(-1)?.repoKeys).toEqual([["repoLocal", box, "new"]]);
  expect(createWorkWorkspace).not.toHaveBeenCalled();
});

it("withdraws the pending confirmation if the owner revokes the grant first", async () => {
  const t = await setup({ links: [grant("unify")] });
  click("Open Unify");
  click("Unlink API on Box");
  act(() => {
    t.links.splice(0);
    t.update();
  });
  expect(button("Unlink").hasAttribute("disabled")).toBe(true);
  click("Unlink");
  expect(setWorkspaceLink).not.toHaveBeenCalled();
});

it("refuses setup when the host identity is provisional and preserves the native rows", async () => {
  const t = await setup({ importNow: false });
  act(() => {
    Object.assign(t.hosts[0], { provisional: true });
    t.update();
  });
  click("Set up");
  await screen.findByText(/Reconnect to the workspace owner/);
  expect(t.requests).toHaveLength(0);
});

it("preserves the settings slot’s original route and releases the General action on unmount", async () => {
  const { default: entry } = await import("./entry");
  const { useWorkspaceManager } = await import("./launcher");
  const { renderHook } = await import("@testing-library/react");
  const { result } = renderHook(useWorkspaceManager);
  const navigate = vi.fn();
  const Slot = entry.slots.settings;
  const view = render(<Slot ports={{ navigate, catalog: null, catalogSync: null } as unknown as import("../../ports").FramePorts} />);
  click("Settings");
  expect(navigate).toHaveBeenCalledWith({ version: 1, kind: "utility", utility: "settings" });
  render(result.current!);
  expect(screen.getByText("Shared list is read only")).toBeTruthy();
  view.unmount();
  expect(result.current).toBeNull();
});

it("keeps a native job name in the grant preview after a shared rename and clears the default", async () => {
  const t = await setup();
  click("Open Unify");
  click("Edit workspace…");
  field("Campus club");
  await pick("Default computer", "Mac");
  click("Save");
  await saved();
  click("Edit workspace…");
  await pick("Default computer", "No preference");
  click("Save");
  await saved();
  expect(t.layout().workspaces[0].defaultHost).toBeNull();
  click("Link API on Box");
  expect(screen.getByText(/Campus club \(Unify\) on Box/)).toBeTruthy();
  expect(setWorkspaceLink).not.toHaveBeenCalled();
});

it("stops a pending sector change after the owner changes the source sector", async () => {
  const t = await setup();
  click("Open Web");
  click("Change sector…");
  await pick("LifeOS sector", "None");
  act(() => {
    t.workspaces[3].sector = "ref";
    t.update();
  });
  expect(button("Unlink sector").hasAttribute("disabled")).toBe(true);
  expect(linkSector).not.toHaveBeenCalled();
});

it("opens the panel when a search result leads to General, then resets on rollback", async () => {
  const { workspaceResult, registerManager, useManagerExpanded } = await import("./launcher");
  const { searchSettings } = await import("../../../lib/settings/search");
  const { openResult } = await import("../../../surfaces/settings/SearchResults");
  const { renderHook } = await import("@testing-library/react");
  const release = registerManager(<div />);
  const [result] = searchSettings("manage workspaces", [], {}, [workspaceResult]);
  expect(result).toMatchObject({ page: "general", act: "manage-workspaces" });
  act(() => openResult(result));
  const expanded = renderHook(useManagerExpanded);
  expect(expanded.result.current).toBe(true);
  act(release);
  expect(expanded.result.current).toBe(false);
});

it("keeps keyboard focus on a usable arrow when reordering to an edge", async () => {
  const t = await setup();
  const move = button("Move Other up");
  move.focus();
  fireEvent.click(move);
  await waitFor(() => expect(t.layout().workspaces[0].label).toBe("Other"));
  await waitFor(() => expect(document.activeElement).toBe(button("Move Other down")));
});

it("adds a Work job in one action and never reports a conflict for a successful save", async () => {
  const t = await setup();
  vi.mocked(createWorkWorkspace).mockImplementationOnce(async (_, opts) => {
    const native = make("job", opts.name, "work", opts.sector);
    t.workspaces.push(native);
    t.update();
    return native;
  });
  click("New workspace…");
  field("Campus");
  await pick("Workspace type", "Work on Box");
  click("Create");
  await saved();
  expect(t.layout().workspaces.at(-1)?.label).toBe("Campus");
  const alerts: string[] = [];
  const observer = new MutationObserver((records) => {
    for (const record of records)
      for (const node of Array.from(record.addedNodes)) {
        if (node instanceof HTMLElement && node.matches("[role=alert]")) alerts.push(node.textContent || "");
      }
  });
  observer.observe(document.body, { subtree: true, childList: true });
  click("Edit workspace…");
  field("School");
  click("Save");
  await saved();
  observer.disconnect();
  expect(alerts).toEqual([]);
  expect(t.layout().workspaces.at(-1)?.label).toBe("School");
});
