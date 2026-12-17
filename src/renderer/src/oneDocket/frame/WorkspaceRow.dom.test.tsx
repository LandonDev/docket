// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { saveTabGroupColor } from "../../lib/tabGroups";
import { workspaceIdentity, type WorkspaceKey } from "../identity";
import { inWorkspaceOrder, workspaceOrder, workspaceRows, type Row } from "./rows";
import { visibleRows, WorkspaceRow } from "./WorkspaceRow";

vi.mock("../../components/tip", async importOriginal => ({
  ...await importOriginal<typeof import("../../components/tip")>(),
  Tip: ({ disabled, label, children }: { disabled?: boolean; label: string; children: ReactNode }) => (
    <div data-tip={disabled ? undefined : label}>{children}</div>
  ),
}));

afterEach(() => {
  cleanup();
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
  const fit = (key: string, width: number) => visibleRows(tabs, key, width, [100, 100, 100, 100], 44);
  expect(fit(tabs[0].key, 340)).toEqual({ visible: tabs.slice(0, 3), extra: tabs[2] });
  expect(fit(tabs[3].key, 340)).toEqual({ visible: tabs.slice(1), extra: tabs[1] });
  expect(fit(tabs[0].key, 312).visible).toEqual(tabs.slice(0, 2));
  tabs[2].count = 15;
  expect(fit(tabs[0].key, 340).extra).toBeUndefined();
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
  render(<header><WorkspaceRow rows={tabs} active="" home chatCount={0} onChats={vi.fn()} onSelect={vi.fn()} empty={null} /></header>);
  const tip = (name: string) => screen.getByRole("button", { name }).parentElement?.dataset.tip;
  expect(tip("First")).toBeUndefined();
  expect(tip("Second")).toBe("Second");
  expect(tip("Recent, org/repo")).toBe("Recent, org/repo");
});
