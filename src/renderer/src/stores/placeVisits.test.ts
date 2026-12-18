import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newTab, type WorkspaceTab } from "../lib/layout";
import type { WorkspaceCatalog } from "../lib/tcserver/types";
import { workspaceStore } from "../lib/tcserver/workspaces";
import { openWorkView, setWorkOn, workEnterPort, workSwitch, workViewNow } from "../lib/workSwitch";
import { goBack, goForward, placeVisits, placeVisitsStore, restorePlace } from "./placeVisits";
import { initialShellState, shell, shellStore } from "./shell";
import { installPlaceVisits } from "./placeVisits";
import { initialWorkspaceTabsState, workspace, workspaceTabsStore } from "./workspace";

// A change of place runs its writes at once, or holds them as a dissolve does until `land()`.
const held: (() => void)[] = [];
let holding = false;
vi.mock("../lib/placeScheme", () => ({
  schemeAt: () => "light",
  changePlace: (_kind: unknown, run: () => void) => {
    // As the real one: a change still held runs first.
    held.splice(0).forEach((f) => f());
    if (holding) held.push(run);
    else run();
  },
}));
const land = () => held.splice(0).forEach((f) => f());

const tab = (id: string): WorkspaceTab => ({ ...newTab(`s-${id}`), id });
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

let workspaces = [
  { id: "w1", path: "/jobs/one", kind: "work", environmentId: "local" },
  { id: "w2", path: "/jobs/two", kind: "work", environmentId: "local" },
];
const catalog = () => ({ workspaces, projects: [], loaded: true }) as unknown as WorkspaceCatalog;

/** App's activateTab, as far as places go: a thread picked leaves a view and any page. */
function activateTab(id: string): void {
  openWorkView(null);
  shell.closeOverlays();
  workspace.setActiveTabId(id);
}
const restore = (place: Parameters<typeof restorePlace>[0]) => restorePlace(place, activateTab);
const entered: string[] = [];
let teardown: () => void = () => {};

beforeEach(() => {
  workSwitch.reset();
  setWorkOn("local", true);
  shellStore.setState(initialShellState(), true);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab("t1"), tab("t2")], "t1"), true);
  workspaces = workspaces.slice(0, 2);
  vi.spyOn(workspaceStore, "getSnapshot").mockImplementation(catalog);
  entered.length = 0;
  workEnterPort.set((path, after) => {
    entered.push(path);
    after?.();
  });
  holding = false;
  held.length = 0;
  placeVisits.reset();
  teardown = installPlaceVisits();
});

afterEach(() => {
  teardown();
  workEnterPort.set(null);
  vi.restoreAllMocks();
});

const where = () => ({ tab: workspaceTabsStore.getState().activeTabId, view: workViewNow(), page: shellStore.getState().workPlace });

/** Mail on a mail, a thread from it, then Today. */
async function mailThreadToday(): Promise<void> {
  openWorkView({ workspaceId: "w1", view: "mail", mail: "m1" });
  await flush();
  // Mail takes its mail: the same place.
  openWorkView({ workspaceId: "w1", view: "mail" });
  await flush();
  activateTab("t2");
  await flush();
  shell.openWorkPlace("today");
  await flush();
}

describe("Back and Forward to places", () => {
  it("skips an empty job if its computer disappears before the transition commits", async () => {
    holding = true;
    const pending = restore({ kind: "workspace", workspaceId: "w1", environmentId: "local" });
    expect(held).toHaveLength(1);
    const original = workspaces;
    try {
      workspaces = original.map(w => ({ ...w, environmentId: "elsewhere" }));
      land();
      expect(await pending).toBe(false);
      expect(where().tab).toBe("t1");
    } finally {
      workspaces = original;
    }
  });

  it("walks Mail → a thread → Today back twice and forward twice, recording nothing of its own", async () => {
    await mailThreadToday();
    expect(placeVisitsStore.getState().entries).toHaveLength(4);

    goBack(restore);
    await flush();
    expect(where()).toEqual({ tab: "t2", view: null, page: null });
    goBack(restore);
    await flush();
    expect(where().view).toEqual({ workspaceId: "w1", view: "mail", mail: "m1" });
    expect(entered).toEqual(["/jobs/one"]);

    goForward(restore);
    await flush();
    expect(where()).toEqual({ tab: "t2", view: null, page: null });
    goForward(restore);
    await flush();
    expect(where().page).toBe("today");

    const visits = placeVisitsStore.getState();
    expect(visits.entries).toHaveLength(4);
    expect(visits.cursor).toBe(3);
    expect(visits.restoring).toBeNull();
  });

  it("closes a page that is no place before it walks, and Today stays to walk from", async () => {
    await mailThreadToday();
    shell.openSettings();
    await flush();
    goBack(restore);
    expect(shellStore.getState().settingsOpen).toBe(false);
    expect(placeVisitsStore.getState().cursor).toBe(3);
  });

  it("skips and drops the entries of a workspace removed mid-history", async () => {
    openWorkView({ workspaceId: "w2", view: "agenda" });
    await flush();
    activateTab("t2");
    await flush();
    workspaces = workspaces.filter((w) => w.id !== "w2");
    goBack(restore);
    await flush();
    expect(where()).toEqual({ tab: "t1", view: null, page: null });
    placeVisits.prune();
    expect(placeVisitsStore.getState().entries.map((e) => e.kind)).toEqual(["tab", "tab"]);
  });

  it("lets a press made during a restore keep the window, the cursor where it was", async () => {
    await mailThreadToday();
    holding = true;
    goBack(restore);
    // He opens Review while the step is still held.
    shell.openWorkPlace("review");
    await flush();
    expect(placeVisitsStore.getState().restoring).not.toBeNull();
    land();
    await flush();
    expect(where().page).toBe("review");
    const visits = placeVisitsStore.getState();
    expect(visits.restoring).toBeNull();
    expect(visits.entries.at(-1)).toEqual({ kind: "page", page: "review" });
    expect(visits.cursor).toBe(visits.entries.length - 1);
  });

  it("counts a second Back from the step under way", async () => {
    await mailThreadToday();
    holding = true;
    goBack(restore);
    goBack(restore);
    land();
    await flush();
    expect(where().view).toMatchObject({ view: "mail", mail: "m1" });
    expect(placeVisitsStore.getState().cursor).toBe(1);
  });
});

it("keeps the original Forward trail when Retry finishes a refused Back to a Work view", async () => {
  await mailThreadToday();
  expect(await placeVisits.step("back", restore)).toBe(true);
  const before = placeVisitsStore.getState();
  let retry!: () => void;
  workEnterPort.set((_path, after) => { retry = after!; });
  expect(await placeVisits.step("back", restore)).toBe(false);
  expect(placeVisitsStore.getState()).toEqual(before);
  retry();
  await flush();
  expect(placeVisitsStore.getState()).toEqual({ ...before, cursor: before.cursor - 1 });
  expect(await placeVisits.step("forward", restore)).toBe(true);
  expect(where().tab).toBe("t2");
  expect(await placeVisits.step("forward", restore)).toBe(true);
  expect(where().page).toBe("today");
});

it.each(["sector", "computer"])("skips a stale view when a job changes %s", async change => {
  placeVisitsStore.setState({ entries: [
    { kind: "page", page: "today" },
    { kind: "view", view: { view: "tasks", workspaceId: "w1" },
      environmentId: change === "computer" ? "other" : "local", sector: change === "sector" ? "other" : null },
    { kind: "tab", tabId: "t1" },
  ], cursor: 2, restoring: null }, true);
  expect(await placeVisits.step("back", restore)).toBe(true);
  expect(where().page).toBe("today");
});
