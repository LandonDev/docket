// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { clearTabGroupSettings, saveTabGroupColor, saveTabGroupMascot, resolveTabGroupColor, TAB_GROUP_COLORS } from "../../../lib/tabGroups";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import type { WorkspaceIcon } from "../../../lib/tcserver/types";
import { workspaceIdentity } from "../../identity";
import { projectAppearance } from "./appearance";
import { choiceColor, colourFamily, lightTile, PROJECT_DEFAULTS } from "./projectColours";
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
const eleven = { key: "job:shop", job: { key: "job:shop", copies: [] },
  code: Array.from({ length: 11 }, (_, at) => ({ key: `code:wl_${at}`, copies: [{ id: `w${at}` }] })) };
const colours = (tab: typeof eleven, layout?: Parameters<typeof projectAppearance>[1]) =>
  tab.code.map(each => projectAppearance(each, layout, tab).glyph.color);

it("gives a project the colour he chose, else its Classic one, else one from its key", () => {
  expect(projectAppearance(repo).glyph.color).toBe(resolveTabGroupColor(repo.key, {}, {}));
  saveTabGroupColor("m", 3);
  saveTabGroupMascot("m", "owl");
  expect(projectAppearance(repo)).toMatchObject({ colorIndex: 3, glyph: { color: TAB_GROUP_COLORS[3], mascotName: "owl" } });
  expect(projectAppearance(repo, looks({ [repo.key]: { color: "#123456", mascot: null } }))).toMatchObject({
    colorIndex: null, customColor: "#123456", glyph: { mascotName: null },
  });
});

it("tells eleven projects of one tab apart with no choice made, the same way each time", () => {
  const first = colours(eleven);
  expect(new Set(first).size).toBe(11);
  expect(new Set(first.map(colourFamily)).size).toBeLessThan(11);
  // Near hues count as one until every family is held.
  expect(new Set(first.slice(0, 6).map(colourFamily)).size).toBe(6);
  // The job keeps the tab's colour, and no repo before the families run out sits beside it.
  const home = projectAppearance(eleven.job, undefined, eleven).glyph.color;
  expect(home).toBe(resolveTabGroupColor(eleven.key, {}, {}));
  expect(first.slice(0, 5).map(colourFamily)).not.toContain(colourFamily(home));
  // A twelfth repo linked later moves no colour already given.
  const more = { ...eleven, code: [...eleven.code, { key: "code:wl_new", copies: [] }] };
  expect(colours(more).slice(0, 11)).toEqual(first);
  // Past the list, the least used colour comes round again.
  const many = { ...eleven, code: Array.from({ length: 14 }, (_, at) => ({ key: `code:wl_${at}`, copies: [] })) };
  const counts = new Map<string, number>();
  for (const color of colours(many)) counts.set(color, (counts.get(color) ?? 0) + 1);
  expect(Math.max(...counts.values())).toBe(2);
});

it("lets his own choice repeat a colour, and keeps a Classic colour only while no earlier project holds its like", () => {
  const second = TAB_GROUP_COLORS[2];
  // He chose the first repo's colour for the third: it takes it, the first takes
  // the colour the third had, and no other project's colour moves.
  const plain = colours(eleven);
  const first = plain[0];
  const chosen = colours(eleven, looks({ "code:wl_2": { color: TAB_GROUP_COLORS.indexOf(first) } }));
  expect(chosen[2]).toBe(first);
  expect(chosen[0]).toBe(plain[2]);
  expect(new Set(chosen).size).toBe(11);
  expect(chosen.filter((color, at) => color !== plain[at]).length).toBe(2);
  // Two he chose alike stay alike.
  const alike = colours(eleven, looks({ "code:wl_2": { color: 2 }, "code:wl_5": { color: 2 } }));
  expect([alike[2], alike[5]]).toEqual([second, second]);
  // Four repos all red in Classic: the first keeps it, the rest take free colours.
  for (const at of [0, 1, 2, 3]) saveTabGroupColor(`w${at}`, 2);
  const classic = colours(eleven);
  for (const at of [0, 1, 2, 3]) clearTabGroupSettings(`w${at}`);
  expect(classic[0]).toBe(second);
  expect(new Set(classic).size).toBe(11);
  // A Classic colour the layout imported counts the same as one read here.
  const imported = Object.fromEntries([0, 1, 2, 3].map(at => [`code:wl_${at}`, { color: 2, classic: true }]));
  expect(colours(eleven, looks(imported))).toEqual(classic);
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

it("fills a tile with the project's colour, the repo's image or the job's glyph inside, with no ask for a job", () => {
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [job, copies[0]], projects: [] }]);
  vi.spyOn(workspaceStore, "linkOfWorkspace").mockReturnValue({} as never);
  const cache = new Map<string, WorkspaceIcon>();
  const ask = vi.spyOn(workspaceStore, "icon").mockImplementation(id => cache.get(id));
  const view = render(<><ProjectMark group={repo} /><ProjectMark group={tab.job!} size="sm" /></>);
  const [code, home] = [...view.container.querySelectorAll<HTMLElement>("[data-project-mark]")];
  expect(code.dataset.projectMark).toBe(repo.key);
  expect(code.style.backgroundColor).not.toBe("");
  expect(code.querySelector("img")).toBeNull();
  expect(ask.mock.calls.map(([id]) => id)).toEqual([repo.leader.id]);
  expect(home.querySelector("svg")).not.toBeNull();
  // His choice of a glyph for the repo replaces its image, and asks for none.
  saveTabGroupMascot(repo.leader.id, "owl");
  ask.mockClear();
  act(() => view.rerender(<ProjectMark group={repo} />));
  expect(ask).not.toHaveBeenCalled();
  // One component per project, so a menu that draws again keeps its glyph mounted.
  expect(projectMarkIcon(repo)).toBe(projectMarkIcon(repo));
  expect(projectMarkIcon(repo)).not.toBe(projectMarkIcon(tab.job!));
  // And one per tab it is drawn in, since its colour is that tab's to give.
  expect(projectMarkIcon(repo, tab)).toBe(projectMarkIcon(repo, tab));
  expect(projectMarkIcon(repo, tab)).not.toBe(projectMarkIcon(repo, { ...tab }));
});

it("works a shared repo's colour out in the tab shown, never beside that tab's own colour", () => {
  const shared = { key: "code:wl_shared", copies: [] };
  const repos = (name: string, count: number) => Array.from({ length: count }, (_, at) => ({ key: `code:wl_${name}${at}`, copies: [] }));
  const jobs = ["job:one", "job:two", "job:three"].map((key, at) =>
    ({ key, job: { key, copies: [] }, code: [...repos(key, at), shared, ...repos(`${key}b`, 2)] }));
  for (const each of jobs) {
    const own = projectAppearance(each.job, undefined, each).glyph.color;
    const families = each.code.map(code => colourFamily(projectAppearance(code, undefined, each).glyph.color));
    expect(families).not.toContain(colourFamily(own));
    expect(new Set(families).size).toBe(families.length);
  }
  // The tab's colour is held first even when he gave it to the job after the repos took theirs.
  const [one] = jobs;
  const first = projectAppearance(one.code[0], undefined, one).glyph.color;
  const taken = looks({ [one.key]: { color: TAB_GROUP_COLORS.indexOf(first) } });
  expect(projectAppearance(one.job, taken, one).glyph.color).toBe(first);
  expect(one.code.map(code => colourFamily(projectAppearance(code, taken, one).glyph.color))).not.toContain(colourFamily(first));
  // His own choice for the shared repo is one value in every tab.
  const chosen = looks({ [shared.key]: { color: "#123456" } });
  expect(new Set(jobs.map(each => projectAppearance(shared, chosen, each).glyph.color)).size).toBe(1);
});

it("counts only the synced layout once it is confirmed, so every computer gives the same colours", () => {
  const plain = colours(eleven);
  saveTabGroupColor("w0", TAB_GROUP_COLORS.indexOf(plain[5]));
  expect(colours(eleven)).not.toEqual(plain);
  expect(colours(eleven, { confirmed: false, look: () => undefined })).not.toEqual(plain);
  expect(colours(eleven, { confirmed: true, look: () => undefined })).toEqual(plain);
  clearTabGroupSettings("w0");
});

// CIEDE2000 between two sRGB colours, given as the palette's hsl() or a hex.
function distance(one: string, other: string) {
  const lab = (color: string) => {
    const hsl = /(\d+) (\d+)% (\d+)%/.exec(color);
    let rgb: number[];
    if (hsl) {
      const [h, s, l] = [+hsl[1], +hsl[2] / 100, +hsl[3] / 100], a = s * Math.min(l, 1 - l);
      rgb = [0, 8, 4].map((n) => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); });
    } else rgb = [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16) / 255);
    const [r, g, b] = rgb.map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const f = (t: number) => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
    const [x, y, z] = [(0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, 0.2126 * r + 0.7152 * g + 0.0722 * b, (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883].map(f);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  };
  const [L1, a1, b1] = lab(one), [L2, a2, b2] = lab(other), rad = Math.PI / 180;
  const C = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2, G = 0.5 * (1 - Math.sqrt(C ** 7 / (C ** 7 + 25 ** 7)));
  const A1 = a1 * (1 + G), A2 = a2 * (1 + G), c1 = Math.hypot(A1, b1), c2 = Math.hypot(A2, b2);
  const angle = (b: number, a: number) => (Math.atan2(b, a) / rad + 360) % 360, h1 = angle(b1, A1), h2 = angle(b2, A2);
  let dh = h2 - h1;
  if (dh > 180) dh -= 360; else if (dh < -180) dh += 360;
  const dH = 2 * Math.sqrt(c1 * c2) * Math.sin(dh / 2 * rad), Lm = (L1 + L2) / 2, Cm = (c1 + c2) / 2;
  let hm = h1 + h2;
  if (Math.abs(h1 - h2) > 180) hm += hm < 360 ? 360 : -360;
  hm /= 2;
  const T = 1 - 0.17 * Math.cos((hm - 30) * rad) + 0.24 * Math.cos(2 * hm * rad) + 0.32 * Math.cos((3 * hm + 6) * rad) - 0.2 * Math.cos((4 * hm - 63) * rad);
  const Sl = 1 + 0.015 * (Lm - 50) ** 2 / Math.sqrt(20 + (Lm - 50) ** 2), Sc = 1 + 0.045 * Cm, Sh = 1 + 0.015 * Cm * T;
  const Rt = -2 * Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)) * Math.sin(60 * Math.exp(-(((hm - 275) / 25) ** 2)) * rad);
  return Math.sqrt(((L2 - L1) / Sl) ** 2 + ((c2 - c1) / Sc) ** 2 + (dH / Sh) ** 2 + Rt * ((c2 - c1) / Sc) * (dH / Sh));
}

it("keeps the twelve defaults apart: a family's second colour differs in lightness too", () => {
  const colors = PROJECT_DEFAULTS.map(choiceColor);
  expect(new Set(colors).size).toBe(12);
  // Two reds read as one at CIEDE2000 2.3; the old near pairs sat at 12 to 13.
  expect(distance("#ff0000", "#ff0000")).toBe(0);
  expect(distance("hsl(280 55% 62%)", "#8379ec")).toBeCloseTo(12.1, 0);
  colors.forEach((color, at) => colors.slice(at + 1).forEach((other, next) => {
    // Classic's palette stays as it is (the first six and grey, 16 at the nearest); the rest keep 18 from every other.
    const added = (index: number) => index >= 6 && index < 11;
    const floor = added(at) || added(at + 1 + next) ? 18 : 16;
    expect(distance(color, other), `${color} and ${other}`).toBeGreaterThanOrEqual(floor);
  }));
  // Each family's pair is one light tile and one deeper or paler: the glyph tone follows.
  expect(["#f8ad81", "#c5f04c", "#4a40cc", "#966840"].map(lightTile)).toEqual([true, true, false, false]);
});

it("draws the glyph dark on a light tile and light on a dark one, whatever form the colour takes", () => {
  for (const color of TAB_GROUP_COLORS) expect(lightTile(color)).toBe(true);
  expect(lightTile("#f5d90a")).toBe(true);
  expect(lightTile("#123456")).toBe(false);
  expect(lightTile("220 60% 12%")).toBe(false);
  const dark = looks({ [tab.job!.key]: { color: "#123456" } });
  vi.spyOn(workspaceLayout, "getSnapshot").mockReturnValue({ ...workspaceLayout.getSnapshot(), ...dark });
  const view = render(<><ProjectMark group={tab.job!} tab={tab} /><ProjectMark group={repo} tab={tab} /></>);
  const tiles = [...view.container.querySelectorAll<HTMLElement>("[data-project-mark]")];
  expect(tiles.map(tile => tile.dataset.tile)).toEqual(["dark", "light"]);
});

it("makes the mark in a job's Code list the way to its colour, only where the window may change it", () => {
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
