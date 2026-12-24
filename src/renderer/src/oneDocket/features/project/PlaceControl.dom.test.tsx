// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { workspaceIdentity } from "../../identity";

const lifeos = vi.hoisted(() => ({ answer: undefined as unknown as (params: { workspaceIds: string[] }) => Promise<unknown> }));
const opened = vi.hoisted(() => ({ made: null as null | ((row: object) => void), calls: [] as unknown[] }));
const policy = vi.hoisted(() => ({ now: undefined as unknown }));
vi.mock("../../../work/shell/actions", () => ({
  openLifeosProject: (...args: unknown[]) => (opened.calls.push(args), new Promise((done) => { opened.made = done as never; })),
}));
vi.mock("./start", () => ({ placesPolicy: () => policy.now }));

import { menuChunk } from "../../../surfaces/chunks";
import type { DraftPlace } from "../../../lib/projectDrafts";
import { registry } from "../../../lib/connection";
import { newSession } from "../../../lib/session";
import { sessionStore } from "../../../lib/tcserver/store";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { shownRail } from "../../frame/shownRail";
import { forgetOrigin, pinned } from "./draftOrigin";
import { resetHostProjectsForTest } from "./hostProjects";
import { offeredTabs, PlaceControl } from "./PlaceControl";

const job = (id: string) => ({ id, environmentId: "box", name: id, path: `/jobs/${id}`, kind: "work", sector: id, git: false, createdAt: 1 });
const repo = (id: string) => ({ id, environmentId: "box", name: id, path: `/src/${id}`, git: true, linkId: `wl_${id}`, createdAt: 1 });
const project = (workspaceId: string, id: string, name = id) =>
  ({ id, environmentId: "box", workspaceId, name, cwd: `/src/${workspaceId}`, mode: "local", archived: false, createdAt: 1, linkId: `pl_${id}` });
const workspaces = [job("lab"), job("team"), job("gone"), repo("game"), repo("site"), { ...job("lab"), id: "lab-copy", environmentId: "mac", home: "box" }] as unknown as WorkspaceMeta[];
const projects = [project("game", "u41", "Update 41"), project("game", "mods", "Mods"), project("site", "alpha", "Alpha"),
  ...Array.from({ length: 6 }, (_, i) => project("game", `more${i}`, `Season ${i}`))] as unknown as ProjectMeta[];
const link = (workWorkspaceId: string, id: string) => ({ workHost: "box", workWorkspaceId, codeHost: "box", codeWorkspaceId: id, codeLinkId: `wl_${id}`, madeAt: 1 });
const identity = workspaceIdentity({
  workspaces, primary: "mac", box: "box", ownOrder: ["mac"], workOn: new Set(["box", "mac"]), reachable: new Set(["box", "mac"]),
  sectors: [{ key: "gone", label: "gone", archivedAt: 5 }], links: [link("lab", "game"), link("team", "site")] as never,
});

const filed: DraftPlace[] = [];
function mount(place: Partial<ReturnType<typeof newSession>> = {}) {
  sessionStore.mutate(() => [{ ...newSession("box", "claude", "/jobs/lab"), id: "d1", workspaceId: "lab", projectId: null, ...place }]);
  const onFile = (to: DraftPlace) => {
    filed.push(to);
    sessionStore.mutate(all => all.map(s => ({ ...s, ...to })));
  };
  const onFiling = vi.fn();
  render(<PlaceControl sessionId="d1" enabled onFile={onFile} onFiling={onFiling} onClose={() => {}} />);
  return { onFiling };
}
const trigger = () => screen.getByRole("button", { name: /^Files in/ });
const open = async () => {
  await act(async () => void fireEvent.click(trigger()));
  return screen.findByRole("listbox");
};
const rows = () => screen.getAllByRole("option").map(row => row.textContent);
const press = async (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("option", { name })));

beforeEach(async () => {
  await menuChunk.load();
  filed.length = 0;
  opened.calls = [];
  resetHostProjectsForTest();
  // The home names a LifeOS project of the lab that has no thread, whatever computer the window is on.
  lifeos.answer = async ({ workspaceIds: [workspaceId] }) => ({ jobs: [{ workspaceId, projects: workspaceId === "lab" ? [{ id: "lp_new", name: "Never started", targetDate: null }] : [] }] });
  vi.spyOn(registry, "linkOf").mockReturnValue({ request: (_method: string, params: never) => lifeos.answer(params) } as never);
  vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ ...workspaceStore.getSnapshot(), workspaces, projects, loaded: true });
  policy.now = { identity, tabOf: (id: string) => {
    const s = sessionStore.get(id);
    return s?.workspaceId ? identity.tabsFor({ host: s.environmentId, workspaceId: s.workspaceId })[0] : undefined;
  } };
  shownRail.set(["job:team", "job:lab", "job:gone"].join("\n"));
});
afterEach(() => {
  cleanup();
  forgetOrigin("d1");
  vi.restoreAllMocks();
});

it("lists the job, its projects and its repos with theirs, and files the draft in one no thread lives in", async () => {
  mount();
  expect(trigger().textContent).toBe("lab");
  await open();
  expect(rows()).toEqual(["lab", "Never started", "game", "Mods", ...Array.from({ length: 6 }, (_, i) => `Season ${i}`), "Update 41", "Another job"]);
  await press("Update 41");
  expect(filed).toEqual([{ environmentId: "box", projectId: "u41", workspaceId: "game", cwd: "/src/game" }]);
  expect(pinned("d1")).toBe("job:lab");
  await waitFor(() => expect(trigger().textContent).toBe("gameUpdate 41"));
});

it("filters by what he types, and says whose project a hit is", async () => {
  mount();
  await open();
  await act(async () => void fireEvent.change(screen.getByRole("combobox", { name: "Find a project" }), { target: { value: "upd" } }));
  expect(rows()).toEqual(["Update 41game"]);
  await act(async () => void fireEvent.change(screen.getByRole("combobox"), { target: { value: "nothing" } }));
  expect(screen.getByText("No matches")).toBeTruthy();
});

it("shows the other jobs as the rail does, each once with no stand-in or archived one, then that job's places", async () => {
  mount();
  await open();
  await press("Another job");
  expect(rows()).toEqual(["team", "lab"]);
  await press("team");
  expect(rows()).toEqual(["team", "siteAlpha", "Another job"]);
  expect(filed).toEqual([]);
  await press(/^site/);
  expect(filed).toEqual([{ environmentId: "box", projectId: "alpha", workspaceId: "site", cwd: "/src/site" }]);
  expect(pinned("d1")).toBe("job:team");
});

it("makes a LifeOS project's place first, holding Send until it lands", async () => {
  const { onFiling } = mount();
  await open();
  await press("Never started");
  expect(opened.calls).toEqual([[expect.objectContaining({ id: "lab", environmentId: "box" }), "lp_new", "Never started"]]);
  expect(onFiling).toHaveBeenLastCalledWith(true);
  expect(trigger().textContent).toBe("labNever started");
  expect(filed).toEqual([]);
  await act(async () => opened.made!({ id: "mirror", environmentId: "box", workspaceId: "lab", cwd: "/jobs/lab" }));
  expect(filed).toEqual([{ environmentId: "box", projectId: "mirror", workspaceId: "lab", cwd: "/jobs/lab" }]);
  expect(onFiling).toHaveBeenLastCalledWith(false);
});

it("draws bones for LifeOS's projects while they are on their way", async () => {
  lifeos.answer = () => new Promise(() => {});
  mount();
  const list = await open();
  expect(within(list).queryByText("Never started")).toBeNull();
  expect(list.querySelector("[data-region][aria-busy]")).toBeTruthy();
});

it("says so when LifeOS did not answer, and still lists the rest", async () => {
  lifeos.answer = async () => ({ jobs: [{ workspaceId: "lab", projects: [], down: "unreachable" }] });
  mount();
  await open();
  expect(await screen.findByText("LifeOS didn’t answer")).toBeTruthy();
  expect(rows()).toContain("Update 41");
});

it("opens a chat outside every job on the jobs themselves", async () => {
  mount({ workspaceId: null, cwd: "~" });
  expect(trigger().textContent).toBe("Chats");
  await open();
  expect(rows()).toEqual(["team", "lab"]);
});

it("keeps the draft's own job in the list when he put it away", () => {
  expect(offeredTabs(identity.tabs, ["job:team"], "job:lab").map(tab => tab.label).toSorted()).toEqual(["lab", "team"]);
});
