// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { saveMotionPreference } from "../../lib/motion";
import { saveTabGroupColor } from "../../lib/tabGroups";
import { workspaceIdentity, type WorkspaceKey } from "../identity";
import { tabAppearance } from "../features/layout/appearance";
import { workspaceLayout } from "../features/layout";
import { inWorkspaceOrder, reorderSlots, tabOrder, workspaceOrder, workspaceRows, type Row } from "./rows";
import { tailWidth, visibleRows, WorkspaceRow } from "./WorkspaceRow";

const renders = vi.hoisted(() => vi.fn());
vi.mock("../../components/tip", async importOriginal => ({
  ...await importOriginal<typeof import("../../components/tip")>(),
  Tip: ({ disabled, label, children }: { disabled?: boolean; label: string; children: ReactNode }) => (
    <div data-tip={disabled ? undefined : label}>{renders(label)}{children}</div>
  ),
}));

afterEach(() => {
  cleanup();
  saveMotionPreference("system");
  vi.restoreAllMocks();
  saveTabGroupColor("first", null);
  saveTabGroupColor("job:one", null);
});

const base = { git: false, createdAt: 1, environmentId: "box" };
const first = { ...base, kind: "work", sector: "one", id: "first", name: "First", path: "/first" };
const second = { ...first, sector: "two", id: "second", name: "Second", path: "/second" };
const repo = { ...base, id: "repo", name: "Repo", path: "/repo", linkId: "wl_repo" };
const workspaces = [
  first, second, repo, { ...first, environmentId: "local", id: "twin", path: "/twin" },
  { ...repo, environmentId: "local", id: "other", path: "/other" },
  { ...base, id: "old", path: "/old", name: "Older" },
  { ...base, id: "new", path: "/new", name: "Recent" },
];
const activity = ["first", "second", "other", "old", "new"].map((workspaceId, index) => ({
  row: { workspace: { host: workspaceId === "other" ? "local" : "box", workspaceId } },
  updatedAt: index + 1,
}));
const join = {
  id: "join", madeAt: 1, workHost: "box", workWorkspaceId: first.id, workSector: first.sector,
  workName: first.name, codeHost: "box", codeWorkspaceId: repo.id, codeName: repo.name, codeLinkId: repo.linkId,
};
function rows(online = new Set(["box", "local"])) {
  const identity = workspaceIdentity({
    workspaces, primary: "local", box: "box", ownOrder: [], reachable: online, workOn: online,
    links: [join],
  });
  const items = workspaceRows(identity, new Set(workspaces.map(w => w.path)), online, new Map(), {});
  const order = workspaceOrder([], items, identity, activity);
  return inWorkspaceOrder(order, items, row => row.key);
}

it("orders jobs before lone repos and includes linked repo activity from every copy", () => {
  expect(rows().map(row => row.label)).toEqual(["First", "Second", "Recent", "Older"]);
});

it("puts late jobs ahead of local repos and removes only the repo that joins one", () => {
  const online = new Set(["box", "local"]);
  const local = [
    { ...repo, environmentId: "local", id: "other" },
    { ...repo, environmentId: "local", id: "z", name: "Zeta", linkId: "wl_z", path: "/z" },
    { ...repo, environmentId: "local", id: "a", name: "Alpha", linkId: "wl_a", path: "/a" },
  ];
  let order: readonly WorkspaceKey[] = [];
  function arrive(jobs: typeof first[], linked = false) {
    const workspaces = [...local, ...jobs];
    const identity = workspaceIdentity({
      workspaces, primary: "local", box: "box", ownOrder: [], reachable: online, workOn: online,
      links: linked ? [join] : [],
    });
    const items = workspaceRows(identity, new Set(workspaces.map(w => w.path)), online, new Map(), {});
    order = workspaceOrder(order, items, identity, activity);
    return inWorkspaceOrder(order, items, row => row.key).map(row => row.label);
  }
  expect(arrive([])).toEqual(["Repo", "Alpha", "Zeta"]);
  expect(arrive([first])).toEqual(["First", "Repo", "Alpha", "Zeta"]);
  expect(arrive([first, second])).toEqual(["First", "Second", "Repo", "Alpha", "Zeta"]);
  expect(arrive([first, second], true)).toEqual(["First", "Second", "Alpha", "Zeta"]);
});

it("keeps a slot through a new link stamp and a brief absence, then appends within each group", () => {
  const online = new Set(["box", "local"]);
  const identity = workspaceIdentity({
    workspaces, primary: "local", box: "box", ownOrder: [], reachable: online, workOn: online, links: [],
  });
  const items = workspaceRows(identity, new Set(workspaces.map(w => w.path)), online, new Map(), {});
  const initial = workspaceOrder(["job:two", "code:box:repo"], [], identity, activity);
  expect(initial).toEqual(["job:two", "code:wl_repo"]);
  const order = workspaceOrder(initial, items, identity, activity);
  expect(order.slice(0, 3)).toEqual(["job:two", "job:one", "code:wl_repo"]);
  expect(workspaceOrder(order, items, identity, [])).toBe(order);
});

it("keeps one glyph across a home change and prefers an explicit tab look over a legacy one", () => {
  const local = new Set(["local"]);
  expect(rows()[0].glyph).toBe("job:one");
  expect(rows(local)[0].glyph).toBe("job:one");
  saveTabGroupColor("first", 0);
  expect(rows(local)[0].glyph).toBe("first");
  saveTabGroupColor("job:one", 2);
  expect(rows()[0].glyph).toBe("job:one");
});

it("keeps fragments in More until about four letters fit beside the glyph and count", () => {
  const tabs = rows();
  const fit = (key: string, width: number) => visibleRows(tabs, key, width, [120, 120, 120, 120], 44);
  expect(fit(tabs[0].key, 398)).toEqual({ visible: tabs.slice(0, 3), extra: tabs[2] });
  expect(fit(tabs[3].key, 398)).toEqual({ visible: tabs.slice(1), extra: tabs[1] });
  expect(fit(tabs[0].key, 397).visible).toEqual(tabs.slice(0, 2));
  // A fragment needs the room of its numbers too: 20px for two unread digits, 32px more for the mark and one.
  const wide = (width: number) => visibleRows(tabs, tabs[0].key, width, [120, 120, 200, 120], 44).extra;
  expect(wide(398)).toBe(tabs[2]);
  tabs[2].count = 15;
  expect(wide(417)).toBeUndefined();
  expect(wide(418)).toBe(tabs[2]);
  tabs[2].running = 1;
  expect(wide(449)).toBeUndefined();
  expect(wide(450)).toBe(tabs[2]);
});

it("keeps the start of a single-word name at 88px and caps its unread badge", () => {
  const label = "InfrastructureObservabilityWorkspace";
  renderRow([{ ...rows()[0]!, label, count: 1234 }], [], false, 88);
  const button = screen.getByRole("button", { name: label });
  expect(button.querySelector("[data-tab-name] .truncate")?.textContent).toBe(label);
  expect(button.querySelector("[data-middle-cut]")).toBeNull();
  expect(button.querySelector(".one-count")?.textContent).toBe("99+");
});

it("only tips a cut label or a repeated name that needs the repo", () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, 0, this.matches(".one-sample") ? 100 : 600, 32);
  });
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.textContent === "Second" ? 80 : 40;
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(40);
  const tabs: Row[] = rows().slice(0, 3);
  tabs[2].detail = "org/repo";
  renderRow(tabs);
  const tip = (name: string) => screen.getByRole("button", { name }).parentElement?.dataset.tip;
  expect(tip("First")).toBeUndefined();
  expect(tip("Second")).toBe("Second");
  expect(tip("Recent, org/repo")).toBe("Recent, org/repo");
});

function renderRow(tabs: Row[], hidden: WorkspaceKey[] = [], follow = false, width = 600, confirmed = true, writable = true) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, 0, this.matches(".one-sample, .one-sample-more") ? 100 : width, 32);
  });
  const layout = { ...workspaceLayout.getSnapshot(), order: tabs.map(r => r.key), hidden: new Set(hidden), follow, confirmed };
  const online = new Set(["box", "local"]);
  const identity = workspaceIdentity({ workspaces, primary: "local", box: "box", ownOrder: [], reachable: online, workOn: online, links: [] });
  const model = { identity, links: [], state: () => writable ? "ready" as const : "readonly" as const, retry: vi.fn(), add: vi.fn(), remove: vi.fn() };
  const ports = { workspaceOrder: layout.order, navigate: vi.fn(), workspaceLinks: model };
  const onSelect = vi.fn();
  const row = (active = "", covered = false) => (
    <header><WorkspaceRow rows={tabs} layout={layout} ports={ports} active={active} home={!active} covered={covered}
      chatCount={0} onChats={vi.fn()} onSelect={onSelect} empty={null} /></header>
  );
  const view = render(row());
  return { view, onSelect, ports, model, row };
}

it("updates just the changed tab, keeps the title and unread count, and stops its spinner under reduced motion", () => {
  const tabs = rows();
  tabs[0] = { ...tabs[0], count: 4, detail: "team/site" };
  const { view, row } = renderRow(tabs);
  const button = screen.getByRole("button", { name: "First, team/site" });
  const name = button.querySelector("[data-tab-name]");
  const space = button.lastElementChild;
  renders.mockClear();
  tabs[0] = { ...tabs[0], running: 3 };
  view.rerender(row());
  expect(renders.mock.calls).toEqual([["First, team/site, 3 working"]]);
  expect(button.parentElement?.dataset.tip).toBe("First, team/site, 3 working");
  expect(button.getAttribute("aria-description")).toBe("3 working");
  expect(button.querySelector("[data-tab-name]")).toBe(name);
  expect(button.querySelector(".one-count")?.textContent).toBe("4");
  expect(button.lastElementChild).toBe(space);
  expect(view.container.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1);
  act(() => saveMotionPreference("reduced"));
  expect(button.querySelector('[data-slot="spinner"]')).toBeNull();
  expect(button.querySelector('[data-slot="working-dot"]')).toBeTruthy();
  tabs[0] = { ...tabs[0], running: 0 };
  view.rerender(row());
  expect(button.lastElementChild).toBe(space);
  expect(button.querySelector("[data-state=working]")).toBeNull();
  expect(button.parentElement?.dataset.tip).toBe("First, team/site");
});

it("keeps keyboard focus on More as the last hidden run starts and stops", () => {
  const tabs = rows();
  const { view, row } = renderRow(tabs, [tabs[3].key]);
  const button = screen.getByRole("button", { name: "More workspaces" });
  button.focus();
  for (const running of [1, 0]) {
    tabs[3] = { ...tabs[3], running };
    view.rerender(row());
    expect(document.activeElement).toBe(button);
    expect(button.querySelectorAll("[data-state=working]")).toHaveLength(running);
  }
});

it.each(["compact", "minimal"])("hides only the idle chevron in the %s fit", fit => {
  const style = document.createElement("style");
  style.textContent = readFileSync(__dirname + "/frame.css", "utf8");
  document.head.appendChild(style);
  try {
    const tabs = rows();
    const { view, row } = renderRow(tabs, [tabs[3].key]);
    const header = view.container.querySelector("header")!;
    header.className = "one-top";
    header.dataset.fit = fit;
    const chevrons = header.querySelectorAll(".one-chev");
    expect(chevrons).toHaveLength(2);
    for (const icon of chevrons) expect(getComputedStyle(icon).visibility).toBe("hidden");
    tabs[3] = { ...tabs[3], running: 1 };
    view.rerender(row());
    const spinner = header.querySelector(".one-more [data-state=working] svg")!;
    expect(getComputedStyle(spinner).visibility).not.toBe("hidden");
  } finally {
    style.remove();
  }
});

it("lines up resting and running names with New… and puts the mark after unread", async () => {
  const tabs = rows();
  tabs[1] = { ...tabs[1], running: 1, count: 7 };
  const { view, row, ports } = renderRow(tabs, [], false, 210);
  Object.assign(ports, { rail: { onOpenProject: vi.fn() } });
  view.rerender(row());
  fireEvent.click(screen.getByRole("button", { name: "More workspaces" }));
  const create = await screen.findByRole("menuitem", { name: "New…" });
  const resting = screen.getByRole("menuitem", { name: "Recent" });
  const working = screen.getByRole("menuitem", { name: /Second/ });
  // jsdom has no layout. Each label follows exactly one 14px glyph, as in New….
  expect(create.children[1].textContent).toBe("New…");
  expect(resting.children[1].textContent).toBe("Recent");
  // A resting row ends at its name: no empty tail holds room.
  expect(resting.children).toHaveLength(2);
  expect(resting.querySelector("[data-state=working]")).toBeNull();
  expect(working.children[1].textContent).toBe("Second");
  // One tail, as on a tab: unread in the foreground tone, then the mark and its muted number.
  const tail = working.children[2].querySelector(".one-tail")!;
  expect([...tail.children].map(child => child.className.split(" ")[0])).toEqual(["one-count", "one-work"]);
  expect(tail.children[0].textContent).toBe("7");
  expect(tail.children[0].className).toContain("text-foreground");
  expect(tail.querySelector(".one-working")!.textContent).toBe("1");
});

it("gives a tail only the room its numbers take", () => {
  expect(tailWidth(0, 0)).toBe(0);
  // Unread: a 4px step, then 8px a digit, "99+" at most.
  expect([3, 12, 140].map(count => tailWidth(count, 0))).toEqual([12, 20, 28]);
  // Working: an 8px step, the 14px mark, 2px, then the digits.
  expect([1, 12, 140].map(running => tailWidth(0, running))).toEqual([32, 40, 48]);
  expect(tailWidth(3, 1)).toBe(44);
  expect(tailWidth(12, 12)).toBe(60);
});

it("draws no tail on a tab with nothing to count, so every pill ends at its name", () => {
  renderRow(rows(), [], false, 2000);
  expect(screen.getByRole("button", { name: /^First/ }).querySelector(".one-tail")).toBeNull();
  expect(screen.getByRole("button", { name: "Chats" }).querySelector(".one-tail")).toBeNull();
});

it("puts unread before the working mark and its number, each in its own tone", () => {
  const tabs = rows();
  tabs[1] = { ...tabs[1], running: 7, count: 3 };
  tabs[2] = { ...tabs[2], running: 140 };
  renderRow(tabs, [], false, 2000);
  const tail = screen.getByRole("button", { name: /^Second/ }).querySelector(".one-tail")!;
  expect([...tail.children].map(child => child.className.split(" ")[0])).toEqual(["one-count", "one-work"]);
  expect(tail.children[0].textContent).toBe("3");
  // Unread wants him: the foreground tone, medium. The working number is muted, as its mark is.
  expect(tail.children[0].className).toContain("text-foreground");
  expect(tail.children[0].className).toContain("font-medium");
  const work = tail.children[1];
  expect(work.children[0].matches("[data-state=working]") || work.children[0].querySelector("[data-state=working]")).toBeTruthy();
  expect(work.querySelector(".one-working")!.textContent).toBe("7");
  expect(work.querySelector(".one-working")!.className).toContain("text-muted-foreground");
  expect(work.querySelector(".one-working")!.className).toContain("font-normal");
  expect(screen.getByRole("button", { name: new RegExp("^" + tabs[2].label) }).querySelector(".one-working")!.textContent).toBe("99+");
});

it("lets the working number go before unread when room runs out, and the mark last", () => {
  const style = document.createElement("style");
  style.textContent = readFileSync(__dirname + "/frame.css", "utf8");
  document.head.appendChild(style);
  try {
    const tabs = rows();
    tabs[1] = { ...tabs[1], running: 7, count: 3 };
    const { view } = renderRow(tabs, [], false, 2000);
    const header = view.container.querySelector("header")!;
    header.className = "one-top";
    const tab = screen.getByRole("button", { name: /^Second/ });
    const shown = (part: string) => getComputedStyle(tab.querySelector(part)!).display !== "none";
    const at = (fit: string) => {
      header.dataset.fit = fit;
      return [shown(".one-count"), shown(".one-working"), shown(".one-work")];
    };
    expect(at("dense")).toEqual([true, true, true]);
    expect(at("compact")).toEqual([true, false, true]);
    expect(at("minimal")).toEqual([false, false, true]);
  } finally {
    style.remove();
  }
});

it("keeps overflow and hidden work visible on More and on the matching picker rows", async () => {
  const tabs = rows();
  tabs[1].running = 2;
  tabs[3].running = 1;
  const { view, row, onSelect } = renderRow(tabs, [tabs[3].key], false, 210);
  const more = screen.getByLabelText("More workspaces");
  expect(more.getAttribute("aria-description")).toBe("3 working");
  expect(more.querySelectorAll("[data-state=working]")).toHaveLength(1);
  fireEvent.click(more);
  const second = await screen.findByRole("menuitem", { name: /Second/ });
  const hidden = screen.getByRole("menuitem", { name: /Show Older/ });
  expect(second.querySelector("[data-state=working]")).toBeTruthy();
  expect(hidden.querySelector("[data-state=working]")).toBeTruthy();
  // A picker row ends in the same pair as a tab: the mark, then the number of threads at work.
  expect(second.querySelector(".one-work .one-working")!.textContent).toBe("2");
  expect(hidden.querySelector(".one-work .one-working")!.textContent).toBe("1");
  expect(screen.getByRole("menuitem", { name: "Recent" }).querySelector(".one-work")).toBeNull();
  expect(screen.getByRole("menuitem", { name: "Recent" }).querySelector("[data-state=working]")).toBeNull();
  tabs[1] = { ...tabs[1], running: 0 };
  view.rerender(row());
  expect(second.querySelector("[data-state=working]")).toBeNull();
  expect(view.container.querySelector(".one-more")?.getAttribute("aria-description")).toBe("1 working");
  fireEvent.click(second);
  expect(onSelect).toHaveBeenCalledWith(tabs[1]);
});

it.each([["", "Chats"], ["job:two", "Second"]])("keeps the tab stop for %s under Overview without selection", (active, label) => {
  const { view, row } = renderRow(rows());
  view.rerender(row(active, true));
  expect(view.container.querySelector("[aria-current]")).toBeNull();
  expect(screen.getByRole("button", { name: label }).tabIndex).toBe(0);
  view.rerender(row(active));
  expect(screen.getByRole("button", { name: label }).getAttribute("aria-current")).toBe("true");
});

it("inserts new jobs before the repos when the saved list has no jobs", () => {
  expect(tabOrder(["code:wl_site"], ["job:new", "job:other", "code:wl_site", "code:wl_next"]))
    .toEqual(["job:new", "job:other", "code:wl_site", "code:wl_next"]);
});

it("respects a saved mixed order and keeps missing, hidden and overflow slots on drag", () => {
  const saved = ["code:wl_site", "job:missing", "job:ops", "code:wl_other"] as const;
  const order = tabOrder(saved, ["job:ops", "job:new", "code:wl_site", "code:wl_new"]);
  expect(order).toEqual(["code:wl_site", "job:missing", "job:ops", "job:new", "code:wl_other", "code:wl_new"]);
  const visible = ["code:wl_site", "job:new"];
  expect(reorderSlots(order, visible, [...visible].reverse()))
    .toEqual(["job:new", "job:missing", "job:ops", "code:wl_site", "code:wl_other", "code:wl_new"]);
  expect(reorderSlots(order, visible, ["job:new", "job:new"])).toBe(order);
  expect(reorderSlots(order, [...visible].reverse(), visible)).toBe(order);
});

it("keeps Show available under Hidden even after hiding every tab", async () => {
  const show = vi.spyOn(workspaceLayout, "show").mockImplementation(() => {});
  const tabs = rows().slice(0, 2);
  renderRow(tabs, tabs.map(r => r.key));
  expect(screen.queryByRole("button", { name: "First" })).toBeNull();
  fireEvent.click(screen.getByLabelText("More workspaces"));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Show First" }));
  expect(show).toHaveBeenCalledWith(tabs[0].key);
});

it("lets a follower visit a hidden workspace without editing the layout", async () => {
  const tabs = rows().slice(0, 2);
  const { onSelect } = renderRow(tabs, [tabs[0].key], true);
  fireEvent.click(screen.getByLabelText("More workspaces"));
  const item = await screen.findByRole("menuitem", { name: "First" });
  expect(screen.getByText("Hidden")).toBeTruthy();
  expect(screen.queryByText(/Show |Move |Hide tab|Reorder/)).toBeNull();
  fireEvent.click(item);
  expect(onSelect).toHaveBeenCalledWith(tabs[0]);
});

it("moves a tab without opening it or changing a hidden slot", async () => {
  const tabs = rows();
  const set = vi.spyOn(workspaceLayout, "setOrder").mockImplementation(() => {});
  const { onSelect } = renderRow(tabs, [tabs[1].key]);
  fireEvent.contextMenu(screen.getByRole("button", { name: "First" }));
  const move = await screen.findByRole("menuitem", { name: "Move" });
  expect(screen.queryByText("Move right")).toBeNull();
  fireEvent.click(move);
  expect((await screen.findByRole("menuitem", { name: "Move left" })).getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(await screen.findByRole("menuitem", { name: "Move right" }));
  expect(set).toHaveBeenCalledExactlyOnceWith([tabs[2].key, tabs[1].key, tabs[0].key, tabs[3].key]);
  expect(onSelect).not.toHaveBeenCalled();
});

it("offers Hide from the keyboard", async () => {
  const tabs = rows();
  const hide = vi.spyOn(workspaceLayout, "hide").mockImplementation(() => {});
  renderRow(tabs);
  fireEvent.keyDown(screen.getByRole("button", { name: "First" }), { key: "F10", shiftKey: true });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Hide tab" }));
  expect(hide).toHaveBeenCalledExactlyOnceWith(tabs[0].key);
});

it("omits More when every tab fits and omits the heading on a visible tab", async () => {
  renderRow(rows());
  expect(screen.queryByLabelText("More workspaces")).toBeNull();
  fireEvent.contextMenu(screen.getByRole("button", { name: "First" }));
  const menu = await screen.findByRole("menu");
  expect(menu.textContent).not.toContain("First");
  for (const item of menu.querySelectorAll("[data-menu-row]")) expect(item.querySelector("svg")).toBeTruthy();
});

it("omits Add on an owner’s repo when no job is writable", async () => {
  renderRow(rows(), [], false, 600, true, false);
  fireEvent.contextMenu(screen.getByRole("button", { name: "Recent" }));
  expect(await screen.findByRole("menuitem", { name: "Hide tab" })).toBeTruthy();
  expect(screen.queryByText("Add to a project…")).toBeNull();
});

it("opens a workspace with a plain click on its only overflow row", async () => {
  const tabs = rows();
  const { onSelect } = renderRow(tabs, [], false, 210);
  fireEvent.click(screen.getByLabelText("More workspaces"));
  const item = await screen.findByRole("menuitem", { name: "Second" });
  expect(screen.getAllByRole("menuitem")).toHaveLength(3);
  expect(screen.queryByText("Tab options")).toBeNull();
  fireEvent.click(item);
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(tabs[1]);
});

it.each(["keyboard", "pointer"])("moves an overflow tab by %s without opening it", async input => {
  const tabs = rows();
  const set = vi.spyOn(workspaceLayout, "setOrder").mockImplementation(() => {});
  const { onSelect } = renderRow(tabs, [], false, 210);
  fireEvent.click(screen.getByLabelText("More workspaces"));
  const item = await screen.findByRole("menuitem", { name: "Second" });
  if (input === "keyboard") fireEvent.keyDown(item, { key: "F10", shiftKey: true });
  else fireEvent.contextMenu(item);
  const move = await screen.findByRole("menuitem", { name: "Move" });
  expect(move.closest('[role="menu"]')?.textContent).toContain("Second");
  if (input === "keyboard") fireEvent.keyDown(move, { key: "ArrowRight" });
  else fireEvent.click(move);
  fireEvent.click(await screen.findByRole("menuitem", { name: "Move to start" }));
  expect(set).toHaveBeenCalledExactlyOnceWith([tabs[1].key, tabs[0].key, tabs[2].key, tabs[3].key]);
  expect(onSelect).not.toHaveBeenCalled();
});

it("drags in the row and swallows the pointer click at release", () => {
  const tabs = rows();
  const set = vi.spyOn(workspaceLayout, "setOrder").mockImplementation(() => {});
  const { onSelect } = renderRow(tabs);
  const first = screen.getByRole("button", { name: "First" });
  const second = screen.getByRole("button", { name: "Second" });
  first.focus();
  first.setPointerCapture = () => {};
  first.releasePointerCapture = () => {};
  vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 32));
  vi.spyOn(second, "getBoundingClientRect").mockReturnValue(new DOMRect(104, 0, 100, 32));
  fireEvent.pointerDown(first, { button: 0, pointerId: 1, clientX: 25, clientY: 10 });
  fireEvent.pointerMove(window, { pointerId: 1, clientX: 120, clientY: 10 });
  fireEvent.pointerUp(window, { pointerId: 1, clientX: 120, clientY: 10 });
  expect(document.activeElement).not.toBe(first);
  fireEvent.click(first, { detail: 1 });
  expect(set).toHaveBeenCalledExactlyOnceWith([tabs[1].key, tabs[0].key, tabs[2].key, tabs[3].key]);
  expect(onSelect).not.toHaveBeenCalled();
});

it.each([{ follow: true, confirmed: true }, { follow: false, confirmed: false }])(
  "offers no moves or visibility edits with follow=$follow and confirmed=$confirmed", ({ follow, confirmed }) => {
    const set = vi.spyOn(workspaceLayout, "setOrder");
    renderRow(rows().slice(0, 2), [], follow, 600, confirmed);
    const first = screen.getByRole("button", { name: "First" });
    fireEvent.contextMenu(first);
    fireEvent.keyDown(first, { key: "F10", shiftKey: true });
    fireEvent.pointerDown(first, { button: 0, pointerId: 4, clientX: 10 });
    fireEvent.pointerMove(window, { pointerId: 4, clientX: 500 });
    fireEvent.pointerUp(window, { pointerId: 4, clientX: 500 });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(set).not.toHaveBeenCalled();
  },
);

it("adds a lone repo to a project and opens the repo there after confirmation", async () => {
  const { model, ports } = renderRow(rows());
  fireEvent.contextMenu(screen.getByRole("button", { name: "Recent" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Add to a project…" }));
  fireEvent.click(await screen.findByRole("radio", { name: "First" }));
  expect(ports.navigate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  await waitFor(() => expect(ports.navigate).toHaveBeenCalledExactlyOnceWith({
    version: 2, kind: "workspace", workspaceKey: "job:one", repoKey: "code:box:new",
  }));
  expect(model.add).toHaveBeenCalledOnce();
});

it("shows the synced name of linked code over an old native label", () => {
  const identity = workspaceIdentity({
    workspaces: [repo], links: [], primary: "local", box: "box", ownOrder: [], reachable: new Set(["box"]), workOn: new Set(),
  });
  const [row] = workspaceRows(identity, new Set([repo.path]), new Set(["box"]), new Map(), { repo: "Old" });
  expect(row.label).toBe(repo.name);
});

it("renders a peer's custom colour and mascot over a local look, including a later reset", () => {
  saveTabGroupColor("first", 3);
  const look = { color: "#fabcde", mascot: "cat" };
  expect(tabAppearance("job:one", "first", look).glyph).toMatchObject({ color: look.color, mascotName: "cat" });
  expect(tabAppearance("job:one", "first", { color: null }).glyph.color)
    .toBe(tabAppearance("job:one", "job:one").glyph.color);
});

it("reuses cached step geometry on tab switches without forcing layout reads, and measures deeper steps on narrow overflow", () => {
  const tabs = rows();
  // First mount fits all 4 tabs at "full" (width 600 vs 100px per sample); switching active tab uses cached geometry with zero getBoundingClientRect calls.
  const first = renderRow(tabs, [], false, 600);
  let rectCalls = 0;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    rectCalls++;
    return new DOMRect(0, 0, this.matches(".one-sample, .one-sample-more") ? 100 : 600, 32);
  });
  first.view.rerender(first.row(tabs[1]!.key));
  expect(rectCalls).toBe(0);
  first.view.unmount();

  // Narrow viewport where tab 0+1 fit at "pages" (stopping early before compact/minimal), then selecting wide tab 3 triggers !settled fallback.
  const widths = [80, 80, 80, 260];
  let calls = 0;
  const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    calls++;
    if (this.matches(".one-sample-more")) return new DOMRect(0, 0, 72, 32);
    if (this.matches(".one-sample")) {
      const idx = this.parentElement ? Array.from(this.parentElement.children).indexOf(this) : 0;
      const fit = this.closest("header")?.dataset.fit;
      return new DOMRect(0, 0, fit === "compact" || fit === "minimal" ? 60 : (widths[idx] ?? 80), 32);
    }
    return new DOMRect(0, 0, 260, 32);
  });
  const view = render(first.row(tabs[0]!.key));
  expect(calls).toBeGreaterThan(0);
  calls = 0;
  view.rerender(first.row(tabs[3]!.key));
  expect(calls).toBeGreaterThan(0);
  expect(screen.getAllByRole("button", { name: tabs[3]!.label }).length).toBeGreaterThan(0);
  spy.mockRestore();
});
