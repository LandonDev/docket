// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { clearTabGroupSettings, saveTabGroupColor, saveTabGroupMascot, TAB_GROUP_COLORS } from "../../../lib/tabGroups";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import type { WorkspaceIcon } from "../../../lib/tcserver/types";
import { workspaceIdentity } from "../../identity";
import { projectAppearance } from "./appearance";
import { projectIcon } from "./projectIcon";
import { workspaceLayout } from "./index";
import { ProjectMark, projectMarkIcon } from "./ProjectMark";
import { CodeSection } from "../combine";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  workspaceStore.reset();
  for (const id of ["c", "m"]) clearTabGroupSettings(id);
  localStorage.clear();
});

const base = { git: true, createdAt: 1, path: "/cart", name: "Cart", linkId: "wl_cart" };
const copies = [{ ...base, environmentId: "box", id: "c" }, { ...base, environmentId: "mac", id: "m" }];
const job = { git: false, createdAt: 1, environmentId: "box", kind: "work", name: "Shop", sector: "shop", path: "/shop", id: "j" };
const identity = workspaceIdentity({ workspaces: [job, ...copies], primary: "mac", box: "box", ownOrder: [],
  workOn: new Set(["box"]), reachable: new Set(["box", "mac"]),
  links: [{ id: "pair", madeAt: 1, workHost: "box", workWorkspaceId: "j", workSector: "shop", workName: "Shop",
    codeHost: "box", codeWorkspaceId: "c", codeLinkId: "wl_cart", codeName: "Cart" }] });
const tab = identity.tabs[0];
const repo = tab.code[0];
const png = "data:image/png;base64,AAAA";

const looks = (rows: Record<string, { color?: number | string | null; mascot?: string | null; classic?: boolean }>) =>
  ({ look: (key: string) => rows[key] });
it("reads a project's logo and mascot from the layout, else from Classic", () => {
  saveTabGroupColor("m", 3);
  saveTabGroupMascot("m", "owl");
  expect(projectAppearance(repo)).toMatchObject({ colorIndex: 3, glyph: { color: TAB_GROUP_COLORS[3], mascotName: "owl" } });
  expect(projectAppearance(repo, looks({ [repo.key]: { color: "#123456", mascot: null } }))).toMatchObject({
    colorIndex: null, customColor: "#123456", glyph: { mascotName: null },
  });
});

it("reads a repo's image from any copy and asks one copy at a time, only in reach", () => {
  const list = [{ id: "c" }, { id: "m" }, { id: "c" }];
  const none: WorkspaceIcon = { dataUrl: null, host: null };
  const hub: WorkspaceIcon = { dataUrl: null, host: "github" };
  const got: WorkspaceIcon = { dataUrl: png, host: "github" };
  const all = () => true;
  expect(projectIcon(list, new Map(), all)).toEqual({ icon: undefined, ask: "c" });
  expect(projectIcon(list, new Map(), id => id === "m")).toEqual({ icon: undefined, ask: "m" });
  expect(projectIcon(list, new Map(), () => false)).toEqual({ icon: undefined });
  // A copy with no checkout answers nothing; the next copy is asked and its image shown.
  expect(projectIcon(list, new Map([["c", hub]]), all)).toEqual({ icon: hub, ask: "m" });
  expect(projectIcon(list, new Map([["c", none], ["m", got]]), all)).toEqual({ icon: got });
  expect(projectIcon(list, new Map([["c", got]]), all)).toEqual({ icon: got });
  // Every copy answered and none has an image: nothing more is asked.
  expect(projectIcon(list, new Map([["c", none], ["m", hub]]), all)).toEqual({ icon: hub });
});

it("draws the repo's image alone, else its host's mark, else a folder, and never a colour", () => {
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [job, copies[0]], projects: [] }]);
  vi.spyOn(workspaceStore, "linkOfWorkspace").mockReturnValue({ connected: true } as never);
  const cache = new Map<string, WorkspaceIcon>();
  const ask = vi.spyOn(workspaceStore, "icon").mockImplementation(id => cache.get(id));
  // A colour an older release stored for the repo and one he chose for the tab: neither reaches a mark.
  const stored = looks({ [repo.key]: { color: "#123456" }, [tab.job!.key]: { color: 3 } });
  vi.spyOn(workspaceLayout, "getSnapshot").mockReturnValue({ ...workspaceLayout.getSnapshot(), ...stored });
  const view = render(<><ProjectMark group={repo} /><ProjectMark group={tab.job!} size="sm" /></>);
  const marks = () => [...view.container.querySelectorAll<HTMLElement>("[data-project-mark]")];
  const plain = () => {
    for (const mark of marks()) for (const node of [mark, ...mark.querySelectorAll<HTMLElement>("*")]) {
      expect(node.getAttribute("style"), node.outerHTML).toBeNull();
      expect(node.getAttribute("class") ?? "").not.toMatch(/\b(bg|ring|border|shadow)-/);
    }
  };
  const [code, home] = marks();
  expect(code.dataset.projectMark).toBe(repo.key);
  expect([code.className, home.className].map(name => /size-5|size-\[18px\]/.exec(name)?.[0])).toEqual(["size-5", "size-[18px]"]);
  // No image and no host known: the folder the Pages row drew before colours.
  expect(code.querySelector("img, [data-workspace-host-mark]")).toBeNull();
  expect(code.querySelector("svg")?.getAttribute("class")).toContain("text-muted-foreground");
  expect(ask.mock.calls.map(([id]) => id)).toEqual([repo.leader.id]);
  expect(home.querySelector("svg")).not.toBeNull();
  plain();
  // The host is known and there is no image: its mark.
  const draw = (icon: WorkspaceIcon) => act(() => { cache.set(repo.leader.id, icon); view.rerender(<ProjectMark group={repo} />); });
  const real = workspaceStore.getSnapshot();
  vi.spyOn(workspaceStore, "getSnapshot").mockImplementation(() => ({ ...real, icons: cache }));
  draw({ dataUrl: null, host: "github" });
  expect(marks()[0].querySelector("[data-workspace-host-mark]")).not.toBeNull();
  plain();
  // The repo's image, alone.
  draw({ dataUrl: png, host: "github" });
  expect(marks()[0].querySelector("img")?.getAttribute("src")).toBe(png);
  expect(marks()[0].children).toHaveLength(1);
  plain();
  // An image that fails to load, its host unknown: the folder, never a mascot he did not pick.
  draw({ dataUrl: "data:image/png;base64,broken", host: null });
  fireEvent.error(marks()[0].querySelector("img")!);
  expect(marks()[0].querySelector("img")).toBeNull();
  expect(marks()[0].children).toHaveLength(1);
  expect(marks()[0].querySelector("svg")?.getAttribute("class")).toContain("text-muted-foreground");
  expect(marks()[0].querySelector("svg")?.getAttribute("shape-rendering")).toBeNull();
  draw({ dataUrl: png, host: "github" });
  // His choice of a glyph for the repo replaces its image, and asks for none.
  saveTabGroupMascot(repo.leader.id, "owl");
  vi.mocked(workspaceLayout.getSnapshot).mockRestore();
  ask.mockClear();
  act(() => view.rerender(<ProjectMark group={repo} />));
  expect(ask).not.toHaveBeenCalled();
  expect(marks()[0].querySelector("img")).toBeNull();
  expect(marks()[0].querySelector("svg")?.getAttribute("shape-rendering")).toBe("crispEdges");
  plain();
  // Customize's way back draws the repo's own image whatever he picked.
  act(() => view.rerender(<ProjectMark group={repo} repoImage />));
  expect(marks()[0].querySelector("img")?.getAttribute("src")).toBe(png);
  // One component per project, so a menu that draws again keeps its glyph mounted.
  expect(projectMarkIcon(repo)).toBe(projectMarkIcon(repo));
  expect(projectMarkIcon(repo)).not.toBe(projectMarkIcon(tab.job!));
});

it("makes the mark in a job's Code list the way to its logo and mascot, only where the window may change it", () => {
  const model = { identity, links: [], retry: vi.fn(), state: () => "ready" as const, remove: vi.fn(), add: vi.fn() };
  const open = vi.fn();
  const { rerender } = render(<CodeSection model={model} jobKey={tab.job!.key} onAdded={vi.fn()} customize={() => open} />);
  const button = screen.getByRole("button", { name: "Customize Cart" });
  expect(button.querySelector("[data-project-mark]")).toBeTruthy();
  fireEvent.click(button);
  expect(open).toHaveBeenCalledTimes(1);
  rerender(<CodeSection model={model} jobKey={tab.job!.key} onAdded={vi.fn()} customize={() => null} />);
  expect(screen.queryByRole("button", { name: "Customize Cart" })).toBeNull();
  expect(document.querySelector("[data-project-mark]")).toBeTruthy();
});
