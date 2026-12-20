// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, type RenderResult } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The search surface over two hosts: one row per hit kind (thread title,
 * transcript row, file name, file content, note, project), each with the
 * rail's host mark when two hosts are paired and none with one; the file
 * both hosts hold is one row on the newer copy; the footer times each
 * host; arrows and Enter open where the hit lives, ⌘↩ beside.
 */

const h = vi.hoisted(() => {
  const envs = {
    two: [
      { id: "local", name: "This Mac", routes: [], credentialRef: null },
      { id: "env_box", name: "box", routes: [], credentialRef: null },
    ],
    one: [{ id: "local", name: "This Mac", routes: [], credentialRef: null }],
  };
  return {
    envs,
    environments: envs.two as { id: string; name: string }[],
    statuses: new Map([["env_box", { transport: "open", fresh: true }]]),
    invokeOn: vi.fn(),
    work: vi.fn(),
    searchProject: vi.fn(),
    listProjectFiles: vi.fn(),
    recentFiles: [] as string[],
    metaListeners: new Set<() => void>(),
    metas: [
      { id: "s-local", environmentId: "local", parentId: null, archived: false, cwd: "/Users/me/app", provider: "claude", title: "Gateway trace", updatedAt: 5 },
      { id: "s-box", environmentId: "env_box", parentId: null, archived: false, cwd: "/work/app", provider: "codex", title: "Box thread", updatedAt: 6 },
      { id: "s-alpha", environmentId: "local", parentId: null, archived: false, cwd: "/Users/me/alpha", provider: "claude", threadType: "planning", title: "Alpha thread", updatedAt: 7 },
    ],
    workspaces: [
      { id: "w1", environmentId: "local", name: "app", path: "/Users/me/app", git: true, createdAt: 1 },
      { id: "w2", environmentId: "env_box", name: "app", path: "/work/app", git: true, createdAt: 1 },
    ],
  };
});

vi.mock("../lib/connection", () => ({
  registry: { has: () => true, statusOf: (id: string) => h.statuses.get(id), environments: () => h.environments, link: () => ({ connected: true }),
    linkOf: () => ({ request: h.work }), primaryEnvironmentId: "local", primary: () => ({ environmentId: "local" }) },
  useEnvironments: () => h.environments,
  useEnvironmentStatuses: () => h.statuses,
}));
// The store's metas as a live source: a push swaps the list and tells each listener, as the real store does.
vi.mock("../lib/tcserver/store", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (l: () => void) => {
    h.metaListeners.add(l);
    return () => h.metaListeners.delete(l);
  };
  return {
    sessionStore: { metaOf: (id: string) => h.metas.find(m => m.id === id), get: () => undefined, metas: () => h.metas, getSnapshot: () => [], onMetaChange: subscribe },
    useServerSessions: () => [],
    useSessionMetas: () => useSyncExternalStore(subscribe, () => h.metas),
  };
});
vi.mock("../work/shell/lifeosLive", () => ({ useLiveDown: () => ({}), savedOfState: () => null }));
vi.mock("../lib/search/currentCopy", () => ({ currentCopy: (w: unknown) => w }));
vi.mock("../lib/tcserver/workspaces", () => ({ workspaceStore: { getSnapshot: () => ({ workspaces: h.workspaces }) }, useWorkspaces: () => h.workspaces, useWorkspaceIcon: () => undefined }));
// The rail's name for a workspace's folder (workspaceNameAt, proven in workspaces.test.ts): its own name here.
vi.mock("../hooks/useWorkspaceNameAt", () => ({
  useWorkspaceNameAt: () => (path: string) => h.workspaces.find((workspace) => workspace.path === path)?.name ?? null,
}));
vi.mock("../lib/tcserver/projects", () => ({
  hostOfCwd: (cwd: string) => (cwd.startsWith("/work") ? "env_box" : "local"),
  environmentOfCwd: (cwd: string) => (cwd.startsWith("/work") ? "env_box" : "local"),
}));
vi.mock("../lib/connection/status", () => ({ useEnvironments: () => h.environments, useEnvironmentStatus: (id: string) => h.statuses.get(id) ?? {} }));
vi.mock("../lib/native", () => ({ invokeOn: (...args: unknown[]) => h.invokeOn(...args), nativePlatform: () => "darwin" }));
vi.mock("../lib/search", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/search")>()),
  searchProject: (...args: unknown[]) => h.searchProject(...args),
}));
vi.mock("../lib/fs", () => ({ listProjectFiles: (...args: unknown[]) => h.listProjectFiles(...args) }));
vi.mock("../lib/fileIndex", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/fileIndex")>();
  const files = [
    { name: "gateway.ts", path: "/Users/me/app/src/gateway.ts", relative: "src/gateway.ts" },
    { name: "README.md", path: "/Users/me/app/README.md", relative: "README.md" },
  ];
  return { ...real, peekProjectFiles: () => files, loadProjectFiles: () => Promise.resolve(files), recentOpenedFiles: () => h.recentFiles, subscribeProjectFilesDropped: () => () => undefined };
});
vi.mock("../lib/session", () => ({ sessionDisplayTitle: (title: string) => title }));
vi.mock("../lib/projectLogos", () => ({ projectLogoSrc: () => null }));
vi.mock("../chrome/WorkspaceGlyph", () => ({ FolderGlyph: () => <span data-icon="workspace" /> }));
vi.mock("../chrome/TitleBar", () => ({ OverlayNav: () => <span /> }));
vi.mock("../chrome/WindowControls", () => ({ WindowControls: () => <span /> }));
vi.mock("../chrome/FileTypeIcon", () => ({ FileTypeIcon: () => <span data-icon="file" /> }));
vi.mock("../chrome/HarnessIcon", () => ({ HarnessIcon: () => <span data-icon="harness" /> }));

import { publishSearchFrame } from "../lib/search/bridge";
import { setWorkOn } from "../lib/workSwitch";
import { SearchView } from "./SearchView";
import { menuChunk } from "./chunks";
import { warmMenus } from "../chrome/menuRows";

const recents = [{ path: "/Users/me/gateway-kit", lastOpened: 1 }] as never;

function answers(): void {
  h.invokeOn.mockImplementation((env: string, method: string) => {
    if (method === "search_sessions") {
      return Promise.resolve({
        hits: env === "env_box" ? [{ sessionId: "s-box", seq: 4, role: "assistant", snippet: "the gateway on the box", ts: 1, rank: -3 }] : [],
        truncated: false,
      });
    }
    if (method === "notes_list") {
      return Promise.resolve(
        env === "env_box" ? [{ id: "n1", slug: "plan", title: "Plan", body: "# Plan\nShip the fold", createdAt: 1, updatedAt: 3 }] : [],
      );
    }
    if (method === "notes_search") {
      return Promise.resolve({
        hits: env === "env_box" ? [{ id: "n1", title: "Gateway notes", snippet: "about the gateway", updatedAt: Date.now() }] : [],
        truncated: false,
      });
    }
    return Promise.reject(new Error(`unexpected ${method}`));
  });
  h.searchProject.mockImplementation((env: string, options: { cwd: string }) =>
    Promise.resolve({
      matches: [
        { path: `${options.cwd}/src/gw.ts`, relative: "src/gw.ts", line: 3, column: 1, preview: "gateway()", mtime: env === "env_box" ? 200 : 100 },
      ],
      truncated: false,
    }),
  );
  h.listProjectFiles.mockResolvedValue([]);
}

const props = () => ({
  onOpenFile: vi.fn(),
  onOpenFileBeside: vi.fn(),
  onOpenSession: vi.fn(),
  onOpenSessionBeside: vi.fn(),
  onOpenProject: vi.fn(),
  onOpenNote: vi.fn(),
  onClose: vi.fn(),
});

async function search(view: RenderResult, text: string): Promise<void> {
  const input = view.container.querySelector("input") as HTMLInputElement;
  await act(async () => {
    fireEvent.change(input, { target: { value: text } });
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(260);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
}

/** Opens the field's filter menu and answers its rows by role and name. */
async function openFilters(view: RenderResult): Promise<HTMLElement> {
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Filters" }));
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  return view.baseElement.querySelector('[data-slot="dropdown-menu-content"]') as HTMLElement;
}
const menuLabels = (menu: HTMLElement) =>
  [...menu.querySelectorAll('[data-slot="dropdown-menu-label"]')].map((el) => el.textContent);
const menuItem = (menu: HTMLElement, name: string) =>
  [...menu.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"], [role="menuitemradio"]')].find(
    (el) => el.textContent === name,
  ) as HTMLElement;

const rows = (view: RenderResult) => [...view.container.querySelectorAll('[role="option"]')] as HTMLButtonElement[];
const kinds = (view: RenderResult) => rows(view).map((row) => row.dataset.kind);
/** The row's host glyph: its host's name on hover, and "newer" beside it on a folded file. */
const hostOf = (row: HTMLElement) => {
  const mark = row.querySelector("[data-host-mark]");
  if (!mark) return null;
  const name = mark.querySelector("[data-host-glyph]")?.getAttribute("aria-label") ?? "";
  return mark.textContent ? `${name} · ${mark.textContent}` : name;
};

describe("SearchView across hosts", () => {
  // The filter menu is RowsMenu: its body rides the menu chunk, loaded and
  // published before the fake timers start.
  beforeAll(async () => {
    await menuChunk.load();
    warmMenus();
  });
  beforeEach(() => {
    vi.useFakeTimers();
    Element.prototype.scrollIntoView = () => {};
    h.environments = h.envs.two;
    answers();
  });
  afterEach(() => {
    vi.useRealTimers();
    h.invokeOn.mockReset();
    h.searchProject.mockReset();
    h.listProjectFiles.mockReset();
  });

  it("renders one row per kind with the host glyph, folds the paired file into the newer copy, and times each host", async () => {
    const p = props();
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...p} />);
    await search(view, "gateway");

    expect(kinds(view)).toEqual(["conversation", "message", "file", "content", "note", "project"]);
    const [thread, message, file, content, note, project] = rows(view);
    // One line each: a dense list's 28px row.
    for (const row of rows(view)) expect(row.className).toContain("h-7");
    expect(thread.textContent).toContain("Gateway trace");
    expect(hostOf(thread)).toBe("This Mac");
    expect(message.textContent).toContain("the gateway on the box");
    expect(hostOf(message)).toBe("box");
    expect(file.textContent).toContain("gateway.ts");
    expect(hostOf(file)).toBe("This Mac");
    // Both hosts hold src/gw.ts:3; the box's copy is newer, so one row, on the box.
    expect(content.textContent).toContain("src/gw.ts:3");
    expect(hostOf(content)).toBe("box, also on This Mac · newer");
    expect(content.querySelector("[data-host-glyph]")?.getAttribute("data-host-kind")).toBe("server");
    expect(thread.querySelector("[data-host-glyph]")?.getAttribute("data-host-kind")).toBe("mac");
    expect(note.textContent).toContain("about the gateway");
    expect(hostOf(note)).toBe("box");
    expect(project.textContent).toContain("gateway-kit");
    // A workspace row is its name alone: never its folder's path.
    expect(project.textContent).not.toContain("/");

    // Every host asked: both answered, each its name then its time in muted, no colon.
    const footer = view.getByLabelText("Hosts searched");
    // Each host is its name, then 4px on its muted time: two spans, no colon.
    expect(footer.textContent).not.toContain(":");
    const hosts = [...footer.querySelectorAll<HTMLElement>("[data-host-state]")];
    expect(hosts.map((host) => host.firstElementChild!.textContent).sort()).toEqual(["This Mac", "box"]);
    for (const host of hosts) {
      expect(host.className).toContain("gap-1");
      expect(host.firstElementChild!.className).toContain("text-foreground");
      expect(host.lastElementChild!.textContent).toMatch(/^\d+ ms$/);
    }
    // The hosts are one comma run, never set apart by space alone.
    const run = footer.querySelector<HTMLElement>("[data-slot=facts]")!;
    expect(run.children).toHaveLength(2);
    expect(run.className).toContain("after:content-[',']");
    expect(footer.className).not.toContain("gap-4");
    // The run wraps between hosts, never inside one, so a later host is never cut off the end.
    expect(footer.className.split(" ")).toEqual(expect.arrayContaining(["min-h-7", "py-1"]));
    expect(footer.className).not.toMatch(/whitespace-nowrap|overflow-hidden|(^| )h-7/);
    expect(run.className).toContain("flex-wrap");
    expect(run.className).not.toContain("flex-nowrap");
    for (const host of hosts) expect(host.className).toContain("whitespace-nowrap");
    expect(view.container.querySelector('[data-slot="spinner"]')).toBeNull();
    // No hint line under the field: the filters live in the field's menu.
    expect(view.container.textContent).not.toContain("type:");
    // No entrance animation on any row.
    for (const row of rows(view)) {
      expect(row.className).not.toMatch(/animate|transition-\[/);
      expect(row.className).toContain("transition-none");
    }
    view.unmount();
  });

  it("names a workspace as the rail does, never by its folder, and a folder no workspace is by its own name", async () => {
    const before = h.workspaces;
    h.workspaces = [{ ...before[0], name: "Proof gateway" }, before[1]];
    const workspaceRecents = [{ path: "/Users/me/app", lastOpened: 2 }, { path: "/Users/me/gateway-kit", lastOpened: 1 }] as never;
    const view = render(<SearchView open cwd="/Users/me/app" recents={workspaceRecents} {...props()} />);
    try {
      await search(view, "gateway");
      const thread = rows(view).find((row) => row.dataset.kind === "conversation")!;
      expect(thread.textContent).toContain("Proof gateway");
      expect(thread.textContent).not.toContain("app");
      const projects = rows(view).filter((row) => row.dataset.kind === "project").map((row) => row.textContent);
      // The workspace's own name, its typed word marked; the folder no workspace holds keeps its name.
      expect(projects).toContain("Proof gateway");
      expect(projects).toContain("gateway-kit");
      const named = rows(view).find((row) => row.dataset.kind === "project" && row.textContent === "Proof gateway")!;
      expect(named.querySelector("mark")?.textContent?.toLowerCase()).toBe("gateway");
    } finally {
      view.unmount();
      h.workspaces = before;
    }
  });

  it("opens a hit where it lives on Enter and beside on ⌘↩; arrows move the active row", async () => {
    const p = props();
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...p} />);
    await search(view, "gateway");
    const input = view.container.querySelector("input") as HTMLInputElement;
    expect(rows(view)[0].getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(rows(view)[1].getAttribute("aria-selected")).toBe("true");
    expect(input.getAttribute("aria-activedescendant")).toBe("app-search-hit-1");
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    expect(p.onOpenSessionBeside).toHaveBeenCalledWith("s-box", 4);
    expect(p.onOpenSession).not.toHaveBeenCalled();
    expect(p.onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    // The folded content row opens on the box's copy.
    expect(p.onOpenFile).toHaveBeenCalledWith("/work/app/src/gw.ts", { line: 3, column: 1 });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(p.onOpenNote).toHaveBeenCalledWith("env_box", "n1");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(p.onOpenFile).toHaveBeenCalledWith("/Users/me/app/src/gateway.ts");
    view.unmount();
  });

  it("a thread hit leads with its type's tinted glyph; one with no type draws chat's", async () => {
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(view, "thread type:thread");
    const glyphOf = (title: string) =>
      rows(view)
        .find((row) => row.textContent?.includes(title))
        ?.querySelector("svg[data-type-glyph]");
    expect(glyphOf("Alpha thread")?.getAttribute("class")).toContain("text-type-planning");
    expect(glyphOf("Box thread")?.getAttribute("data-type-glyph")).toBe("chat");
    expect(glyphOf("Box thread")?.getAttribute("class")).toContain("text-type-chat");
    expect(view.container.querySelector('[data-icon="harness"]')).toBeNull();
    view.unmount();
  });

  it("host: narrows to one host, type: to one kind, and a skipped host is said so", async () => {
    h.statuses = new Map();
    const p = props();
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...p} />);
    await search(view, "gateway type:thread");
    expect(kinds(view)).toEqual(["conversation"]);
    const skipped = view.getByLabelText("Hosts searched").querySelector<HTMLElement>('[data-host-state="skipped"]')!;
    expect(skipped.textContent).toBe("boxoffline");
    expect(skipped.lastElementChild!.className).not.toContain("text-destructive");

    h.statuses = new Map([["env_box", { transport: "open", fresh: true }]]);
    await search(view, "gateway host:box");
    expect(kinds(view)).toEqual(["message", "content", "note"]);
    expect(view.getByLabelText("Hosts searched").textContent).not.toContain("This Mac");
    view.unmount();
  });

  it("when no host answers it says so once, naming each host, with Retry, and the foot leaves them out", async () => {
    h.statuses = new Map();
    h.invokeOn.mockImplementation(() => Promise.reject(new Error("EPIPE: broken pipe, write")));
    h.searchProject.mockImplementation(() => Promise.reject(new Error("EPIPE: broken pipe, write")));
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...props()} />);
    // A word nothing on this window matches, so the hosts alone could answer.
    await search(view, "zzqx");
    const empty = view.container.querySelector('[data-slot="empty"]')!;
    expect(empty.textContent).toContain("No host answered");
    expect(empty.textContent).toContain("box is offline and This Mac did not answer");
    expect(empty.textContent).not.toContain("EPIPE");
    // Said in the empty state, so not again in the foot: no host is left to time, and the foot goes.
    expect(view.queryByLabelText("Hosts searched")).toBeNull();
    // Retry asks again.
    h.invokeOn.mockClear();
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Retry" }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(260);
    });
    expect(h.invokeOn).toHaveBeenCalledWith("local", "search_sessions", expect.anything(), expect.anything());
    view.unmount();
    h.statuses = new Map([["env_box", { transport: "open", fresh: true }]]);
  });

  it("a host that answers in part keeps its rows, says so once over them with Retry, and the foot keeps its time", async () => {
    h.invokeOn.mockImplementation((env: string, method: string) => {
      if (env === "env_box" && method === "search_sessions") return Promise.reject(new Error("EPIPE"));
      if (method === "notes_search")
        return Promise.resolve({ hits: env === "env_box" ? [{ id: "n1", title: "Gateway notes", snippet: "about the gateway", updatedAt: Date.now() }] : [], truncated: false });
      return Promise.resolve({ hits: [], truncated: false });
    });
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(view, "gateway");
    expect(kinds(view)).toContain("note");
    const line = view.container.querySelector<HTMLElement>("[data-search-missed]")!;
    expect(line.textContent).toBe("box answered in partRetry");
    expect(line.querySelector('[data-slot="page-error"]')!.className).toContain("text-destructive");
    expect(line.textContent).not.toContain("EPIPE");
    const footer = view.getByLabelText("Hosts searched");
    expect(footer.querySelectorAll("[data-host-state]")).toHaveLength(2);
    expect(footer.querySelector(".text-destructive")).toBeNull();
    view.unmount();
    answers();
  });

  it("a hit of the last words is never offered while the new words wait their turn", async () => {
    const p = props();
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...p} />);
    await search(view, "gateway");
    expect(kinds(view)).toContain("message");
    const input = view.container.querySelector("input") as HTMLInputElement;
    // New words, Return at once, inside the debounce: the box's read for "gateway" must not answer them.
    await act(async () => {
      fireEvent.change(input, { target: { value: "zzqx" } });
    });
    expect(rows(view)).toHaveLength(0);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(p.onOpenSession).not.toHaveBeenCalled();
    expect(p.onOpenFile).not.toHaveBeenCalled();
    expect(p.onOpenNote).not.toHaveBeenCalled();
    expect(p.onClose).not.toHaveBeenCalled();
    // Nor is "No results" said before the new words ran: the field spins.
    expect(view.container.querySelector('[data-slot="empty"]')).toBeNull();
    expect(view.getByLabelText("Searching")).toBeTruthy();
    view.unmount();
  });

  it("no results after a partial failure says which host never searched, not a bare No results", async () => {
    // The box is offline; this Mac searches and finds nothing.
    h.statuses = new Map();
    h.invokeOn.mockImplementation((_env: string, method: string) => Promise.resolve(method === "notes_list" ? [] : { hits: [], truncated: false }));
    h.searchProject.mockImplementation(() => Promise.resolve({ matches: [], truncated: false }));
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...props()} />);
    try {
      await search(view, "zzqx");
      const empty = view.container.querySelector('[data-slot="empty"]')!;
      expect(empty.textContent).toContain("No results");
      expect(empty.textContent).toContain("box is offline");
    } finally {
      view.unmount();
      h.statuses = new Map([["env_box", { transport: "open", fresh: true }]]);
    }
  });

  it("while every host is still out and no hit has landed, the results are the rows' skeleton", async () => {
    h.invokeOn.mockImplementation(() => new Promise(() => {}));
    h.searchProject.mockImplementation(() => new Promise(() => {}));
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(view, "zzqx");
    const wait = view.container.querySelector<HTMLElement>("[data-search-results] [data-region][data-bones]")!;
    expect(wait.getAttribute("aria-busy")).toBe("true");
    // Each bone row a hit's own row from a sample: 28px, the 1px edge and 10px in, on the glyph column.
    const row = wait.querySelector<HTMLElement>("[skullet-loading] [data-search-skeleton] [data-skeleton-row]")!;
    for (const cls of ["h-7", "border", "px-2.5"]) expect(row.className.split(" ")).toContain(cls);
    expect(view.container.querySelector('[data-slot="empty"]')).toBeNull();
    // No hit is offered while it waits: the sample's rows sit in the unseen drawing alone.
    expect(view.queryByRole("option")).toBeNull();
    view.unmount();
    answers();
  });

  it("with one host there is no host mark, no host: hint and no footer", async () => {
    h.environments = h.envs.one;
    h.workspaces = [h.workspaces[0]];
    const p = props();
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...p} />);
    await search(view, "gateway");
    expect(kinds(view)).toEqual(["conversation", "file", "content", "project"]);
    expect(view.container.querySelector("[data-host-mark]")).toBeNull();
    const menu = await openFilters(view);
    expect(menuLabels(menu)).toEqual(["Type", "Project"]);
    expect(view.queryByLabelText("Hosts searched")).toBeNull();
    view.unmount();
  });

  it("the filter menu reads the typed tokens and rewrites them", async () => {
    const p = props();
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...p} />);
    await search(view, "gateway");
    const input = view.container.querySelector("input") as HTMLInputElement;
    let menu = await openFilters(view);
    expect(menuLabels(menu)).toEqual(["Type", "Host", "Project"]);
    expect(menuItem(menu, "Files").getAttribute("aria-checked")).toBe("true");
    expect(menuItem(menu, "Any").getAttribute("aria-checked")).toBe("true");
    expect(menuItem(menu, "app")).toBeTruthy();
    // RowsMenu data: every row names its id and leads with a glyph; groups
    // are parted by a separator, never by margin.
    const items = [...menu.querySelectorAll('[role="menuitemcheckbox"], [role="menuitemradio"]')];
    expect(items.every((el) => el.getAttribute("data-menu-row") && el.querySelector("svg"))).toBe(true);
    // Project is one choice: its rows are radios, the type and host rows checks.
    expect(menuItem(menu, "Any").getAttribute("role")).toBe("menuitemradio");
    expect(menuItem(menu, "app").getAttribute("role")).toBe("menuitemradio");
    expect(menuItem(menu, "Files").getAttribute("role")).toBe("menuitemcheckbox");
    expect(menu.querySelectorAll('[data-slot="dropdown-menu-separator"]')).toHaveLength(2);
    expect(menu.querySelector(".mt-2")).toBeNull();

    await act(async () => {
      fireEvent.click(menuItem(menu, "Files"));
    });
    expect(input.value).toBe("gateway type:thread,note,project ");
    menu = view.baseElement.querySelector('[data-slot="dropdown-menu-content"]') as HTMLElement;
    expect(menuItem(menu, "Files").getAttribute("aria-checked")).toBe("false");

    await act(async () => {
      fireEvent.click(menuItem(menu, "This Mac"));
    });
    expect(input.value).toBe("gateway type:thread,note,project host:box ");
    await act(async () => {
      fireEvent.click(menuItem(menu, "This Mac"));
    });
    expect(input.value).toBe("gateway type:thread,note,project ");
    await act(async () => {
      fireEvent.click(menuItem(menu, "app"));
    });
    expect(input.value).toBe("gateway type:thread,note,project project:app ");
    menu = view.baseElement.querySelector('[data-slot="dropdown-menu-content"]') as HTMLElement;
    expect(menuItem(menu, "app").getAttribute("aria-checked")).toBe("true");
    expect(menuItem(menu, "Any").getAttribute("aria-checked")).toBe("false");
    view.unmount();
  });

  it("the filter menu says a typed project:name that is not this one as its own picked row", async () => {
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(view, "gateway project:foo");
    const input = view.container.querySelector("input") as HTMLInputElement;
    const menu = await openFilters(view);
    expect(menuItem(menu, "foo").getAttribute("aria-checked")).toBe("true");
    expect(menuItem(menu, "Any").getAttribute("aria-checked")).toBe("false");
    expect(menuItem(menu, "app").getAttribute("aria-checked")).toBe("false");
    // Picking Any drops the token; picking the row already picked asks nothing.
    await act(async () => {
      fireEvent.click(menuItem(menu, "foo"));
    });
    expect(input.value).toBe("gateway project:foo");
    await act(async () => {
      fireEvent.click(menuItem(menu, "Any"));
    });
    expect(input.value).toBe("gateway ");
    view.unmount();
  });

  it("sets the results on the field's glyph column: the field's 12px inset, then its 1px edge and 10px to the glyph", async () => {
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(view, "gateway");
    const list = view.container.querySelector("[data-search-results]")!.className;
    expect(list).toMatch(/(^| )px-3( |$)/);
    const field = view.container.querySelector("input[aria-label=Search]")!.closest("[data-slot=input-group]")!;
    // The field: px-3 around a bordered box with px-2.5 inside; a row: the same 1px border and px-2.5.
    expect(field.parentElement!.className).toMatch(/(^| )px-3( |$)/);
    expect(field.className).toMatch(/(^| )px-2\.5( |$)/);
    const row = rows(view)[0];
    expect(row.className).toMatch(/(^| )px-2\.5( |$)/);
    expect(row.className).toMatch(/(^| )border( |$)/);
    expect(row.className).toMatch(/(^| )gap-2( |$)/);
    expect(view.container.innerHTML).not.toMatch(/px-1\.5|py-1\.5|gap-1\.5/);
    view.unmount();
  });

  it("names a file once: its folder beside the name, nothing for a root file", async () => {
    h.environments = h.envs.one;
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(view, "readme type:file");
    const [readme] = rows(view);
    expect(readme.textContent).toBe("README.md");
    await search(view, "gateway.ts type:file");
    expect(rows(view)[0].textContent).toBe("gateway.tssrc");
    view.unmount();
  });

  it("folds a file's matching lines into one row with +N more, and a name row opens at its first line", async () => {
    h.environments = h.envs.one;
    h.searchProject.mockImplementation((_env: string, options: { cwd: string }) =>
      Promise.resolve({
        matches: [
          { path: `${options.cwd}/src/app.ts`, relative: "src/app.ts", line: 7, column: 1, preview: "app.listen()" },
          { path: `${options.cwd}/src/app.ts`, relative: "src/app.ts", line: 3, column: 1, preview: "const app = make()" },
          { path: `${options.cwd}/src/gateway.ts`, relative: "src/gateway.ts", line: 9, column: 4, preview: "app gateway" },
          { path: `${options.cwd}/src/gateway.ts`, relative: "src/gateway.ts", line: 2, column: 2, preview: "app gate" },
        ],
        truncated: false,
      }),
    );
    const p = props();
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...p} />);
    await search(view, "app type:file");
    const content = rows(view).filter((row) => row.dataset.kind === "content");
    expect(content.map((row) => row.textContent)).toEqual([
      "const app = make()src/app.ts:3+1 more",
      "app gatesrc/gateway.ts:2+1 more",
    ]);
    await search(view, "gateway type:file");
    const [name] = rows(view);
    expect(name.dataset.kind).toBe("file");
    expect(name.textContent).toBe("gateway.tssrc:2+1 more");
    fireEvent.keyDown(view.container.querySelector("input") as HTMLInputElement, { key: "Enter" });
    expect(p.onOpenFile).toHaveBeenCalledWith("/Users/me/app/src/gateway.ts", { line: 2, column: 2 });
    view.unmount();
  });

  it("a bare type:note lists the notes, with no host search, spinner or footer", async () => {
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} initialQuery="type:note" {...props()} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(kinds(view)).toEqual(["note"]);
    expect(rows(view)[0].textContent).toContain("Ship the fold");
    expect(rows(view)[0].textContent).toContain("Plan");
    expect(h.invokeOn.mock.calls.some(([, method]) => method === "search_sessions" || method === "notes_search")).toBe(false);
    expect(h.searchProject).not.toHaveBeenCalled();
    expect(view.container.querySelector('[data-slot="spinner"]')).toBeNull();
    expect(view.queryByLabelText("Hosts searched")).toBeNull();
    view.unmount();
  });

  it("a notes browse reads a host's notes once it comes online", async () => {
    h.statuses = new Map();
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} initialQuery="type:note" {...props()} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(rows(view)).toHaveLength(0);
    h.statuses = new Map([["env_box", { transport: "open", fresh: true }]]);
    view.rerender(<SearchView open cwd="/Users/me/app" recents={recents} initialQuery="type:note" {...props()} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(kinds(view)).toEqual(["note"]);
    view.unmount();
  });

  it("a bare type:file lists this project's recent files", async () => {
    h.recentFiles = ["/Users/me/app/README.md", "/Users/me/app/src/gateway.ts"];
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(view, "type:file");
    expect(rows(view).map((row) => row.textContent)).toEqual(["README.md", "gateway.tssrc"]);
    h.recentFiles = [];
    view.unmount();
  });

  it("a bare project: lists that project's threads", async () => {
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(view, "project:alpha");
    expect(kinds(view)).toEqual(["conversation"]);
    expect(rows(view)[0].textContent).toContain("Alpha thread");
    view.unmount();
  });

  it("a browse that finds nothing says so and offers to clear the filters", async () => {
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(view, "type:project host:box");
    expect(rows(view)).toHaveLength(0);
    expect(view.getByText("No results")).toBeTruthy();
    expect(view.getByText("Filters are narrowing this search")).toBeTruthy();
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Clear filters" }));
    });
    expect((view.container.querySelector("input") as HTMLInputElement).value).toBe("");
    expect(view.queryByText("No results")).toBeNull();
    view.unmount();
  });

  it("says no host matched a host: name", async () => {
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(view, "gateway host:zzz");
    expect(rows(view)).toHaveLength(0);
    expect(view.getByText("No host named zzz").closest('[data-slot="empty"]')).not.toBeNull();
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Clear filters" }));
    });
    expect((view.container.querySelector("input") as HTMLInputElement).value).toBe("gateway");
    view.unmount();
  });

  it("no results under a filter offers to clear the filters and keeps the words", async () => {
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(view, "nomatch type:project host:box");
    expect(view.getByText("No results")).toBeTruthy();
    expect(view.getByText("Filters are narrowing this search")).toBeTruthy();
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Clear filters" }));
    });
    expect((view.container.querySelector("input") as HTMLInputElement).value).toBe("nomatch");
    view.unmount();
  });

  it("folds a thread's message hits into one row with +N more, its snippet as prose", async () => {
    h.invokeOn.mockImplementation((env: string, method: string) =>
      Promise.resolve({
        hits:
          method === "search_sessions" && env === "env_box"
            ? [
                { sessionId: "s-box", seq: 2, role: "assistant", snippet: "## What I found **two** gateway faults", ts: 1, rank: -4 },
                { sessionId: "s-box", seq: 5, role: "assistant", snippet: "the gateway again", ts: 1, rank: -3 },
                { sessionId: "s-box", seq: 9, role: "user", snippet: "fix the gateway", ts: 1, rank: -2 },
              ]
            : [],
        truncated: false,
      }),
    );
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(view, "gateway type:thread");
    const messages = rows(view).filter((row) => row.dataset.kind === "message");
    expect(messages).toHaveLength(1);
    expect(messages[0].textContent).toContain("What I found two gateway faults");
    expect(messages[0].textContent).not.toMatch(/##|\*\*/);
    expect(messages[0].querySelector("[data-more]")?.textContent).toBe("+2 more");
    expect(messages[0].textContent?.match(/Box thread/g)).toHaveLength(1);
    view.unmount();
  });

  it("a message hit whose match lies past its opening words starts a few words before it", async () => {
    h.invokeOn.mockImplementation((env: string, method: string) =>
      Promise.resolve({
        hits:
          method === "search_sessions" && env === "env_box"
            ? [{ sessionId: "s-box", seq: 2, role: "assistant", snippet: "Practice pass 1 of 38. Check the gateway logs first", ts: 1, rank: -4 }]
            : [],
        truncated: false,
      }),
    );
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(view, "gateway type:thread");
    const message = rows(view).find((row) => row.dataset.kind === "message")!;
    expect(message.textContent).toContain("…Check the gateway logs first");
    expect(message.textContent).not.toContain("Practice pass");
    expect(message.querySelector("mark")?.textContent).toBe("gateway");
    // The excerpt keeps at least half the row; the thread's title beside it cuts first.
    expect(message.querySelector("mark")!.closest("span.truncate")!.className.split(" ")).toContain("min-w-1/2");
    view.unmount();
  });

  it("a notes hit's meta is the thread's title alone", async () => {
    h.invokeOn.mockImplementation((env: string, method: string) =>
      Promise.resolve({
        hits:
          method === "search_sessions" && env === "env_box"
            ? [{ sessionId: "s-box", seq: 2, role: "notes", snippet: "gateway plan", ts: 1, rank: -2 }]
            : [],
        truncated: false,
      }),
    );
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(view, "gateway type:thread");
    const note = rows(view).find((row) => row.textContent?.includes("gateway plan")) as HTMLElement;
    expect(note.textContent).toContain("Box thread");
    expect(note.textContent).not.toContain("Notes");
    view.unmount();
  });

  it("opens with the command's initial query in the field", async () => {
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} initialQuery="type:note" {...props()} />);
    const field = view.container.querySelector("input") as HTMLInputElement;
    expect(field.value).toBe("type:note ");
    expect(field.closest('[data-slot="input-group"]')).not.toBeNull();
    view.unmount();
  });

  it("keeps the last ticked box of a group, and Escape in the menu leaves search open", async () => {
    const p = props();
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...p} />);
    await search(view, "gateway type:thread");
    const menu = await openFilters(view);
    expect(menuItem(menu, "Threads").getAttribute("aria-disabled")).toBe("true");
    expect(menuItem(menu, "Files").getAttribute("aria-disabled")).not.toBe("true");
    await act(async () => {
      fireEvent.keyDown(menuItem(menu, "Files"), { key: "Escape" });
    });
    expect(p.onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(view.container.querySelector("input") as HTMLInputElement, { key: "Escape" });
    expect(p.onClose).toHaveBeenCalledTimes(1);
    view.unmount();
  });
});

describe("SearchView under a busy host", () => {
  beforeAll(async () => {
    await menuChunk.load();
    warmMenus();
  });
  beforeEach(() => {
    vi.useFakeTimers();
    Element.prototype.scrollIntoView = () => {};
    h.environments = h.envs.two;
    answers();
  });
  afterEach(() => {
    vi.useRealTimers();
    h.invokeOn.mockReset();
    h.searchProject.mockReset();
    h.listProjectFiles.mockReset();
  });

  it("starts no host search for a meta push during a typed query", async () => {
    const view = render(<SearchView open cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(view, "gateway");
    const asked = () => h.invokeOn.mock.calls.filter(([, method]) => method === "search_sessions").length;
    expect(asked()).toBe(2);
    const before = h.metas;
    const contents = h.searchProject.mock.calls.length;
    try {
      // A busy master's meta moves, twice: nothing new is asked of any host.
      for (const title of ["Gateway trace, running", "Gateway trace, still running"]) {
        await act(async () => {
          h.metas = h.metas.map((m) => (m.id === "s-local" ? { ...m, title, updatedAt: m.updatedAt + 1 } : m));
          for (const l of h.metaListeners) l();
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(400);
        });
      }
      expect(asked()).toBe(2);
      expect(h.searchProject).toHaveBeenCalledTimes(contents);
      // The next key reads the threads as they are now.
      await search(view, "gateway t");
      expect(asked()).toBe(4);
      expect(rows(view)[0].textContent).toContain("Gateway trace, still running");
    } finally {
      h.metas = before;
      view.unmount();
    }
  });
});

describe("One Docket search", () => {
  const location = { environmentId: "local", workspaceId: "w1" };
  let invalidateLink: () => void;
  const navigate = vi.fn();
  const openThread = vi.fn();
  const job = { id: "job", environmentId: "env_box", kind: "work", name: "Office", sector: "office", path: "/jobs/office", git: false, createdAt: 3 };
  const box = { transport: "open", fresh: true, lastHello: { environmentId: "env_box", key: { id: "ok" }, caps: ["approve"] } };
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    Element.prototype.scrollIntoView = () => {};
    h.environments = h.envs.two;
    h.statuses.set("env_box", box);
    h.statuses.set("local", { ...box, lastHello: { ...box.lastHello, environmentId: "mac" } } as typeof box);
    h.workspaces = [h.workspaces[0], { id: "w2", environmentId: "env_box", name: "app", path: "/work/app", git: true, createdAt: 1 }, job];
    setWorkOn("env_box", true);
    answers();
    const catalog = {
      repos: [{ key: ["repo", "wl_app"], label: "app", copies: h.workspaces.slice(0, 2).map(w => ({
        ...w, workspaceId: w.id, host: w.environmentId === "local" ? "mac" : w.environmentId, state: "online",
      })) }], projects: [],
    };
    let current = catalog;
    const listeners = new Set<() => void>();
    invalidateLink = () => {
      current = { ...catalog, repos: catalog.repos.map(repo => ({
        ...repo, copies: repo.copies.map(copy => ({ ...copy, reason: "Invalid project link." })),
      })) };
      listeners.forEach(notify => notify());
    };
    publishSearchFrame({ navigate, openThread, catalog: {
      getSnapshot: () => current,
      subscribe: (notify: () => void) => { listeners.add(notify); return () => listeners.delete(notify); },
    } } as never);
    h.work.mockImplementation(async (method, params) => {
      if (method !== "work.search.query") return {};
      const kind = params.kind ?? "mail";
      const hit = { key: "lifeos:" + kind, kind, title: "Gateway receipt", detail: "April", workspaceId: "job",
        open: { to: "view", view: kind === "task" ? "tasks" : "mail", with: { [kind]: "record" } } };
      return { groups: [{ source: "lifeos", kind, hits: [hit] }], pending: [], quiet: [] };
    });
  });
  afterEach(() => {
    cleanup();
    publishSearchFrame(null);
    setWorkOn("env_box", false);
    h.workspaces.pop();
    h.statuses.delete("local");
    h.statuses.set("env_box", { transport: "open", fresh: true });
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it("shows a resource found by a word inside it by those words", async () => {
    h.work.mockImplementation(async (method) => {
      if (method !== "work.search.query") return {};
      const hit = { key: "made:r1", kind: "made", title: "Budget", snippet: "the kumquat harvest plan", workspaceId: "job", open: { to: "file", path: "/jobs/office/Budget.md" } };
      return { groups: [{ source: "resources", kind: "made", hits: [hit] }], pending: [], quiet: [] };
    });
    const v = render(<SearchView open location={location} cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(v, "host:box type:file kumquat");
    const row = rows(v).find(r => r.dataset.kind === "work")!;
    expect(row.textContent).toContain("the kumquat harvest plan");
    expect(row.textContent).toContain("Budget");
  });

  it.each(["task", "mail"])("previews %s as text and opens only the selected job and item", async kind => {
    const p = props();
    const v = render(<SearchView open location={location} cwd="/Users/me/app" recents={recents} {...p} />);
    await search(v, "host:box type:" + kind + " gateway");
    expect(kinds(v)).toEqual(["work"]);
    expect(v.getByLabelText("Preview").textContent).toContain("April");
    expect(h.invokeOn).not.toHaveBeenCalled();
    expect(h.searchProject).not.toHaveBeenCalled();
    expect(h.work).toHaveBeenCalledTimes(1);
    expect(openThread).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.keyDown(v.container.querySelector("input")!, { key: "Enter" });
    expect(navigate).toHaveBeenCalledWith({ version: 1, kind: "page", target: { host: "env_box", workspaceId: "job" },
      page: { view: kind === "task" ? "tasks" : "mail", [kind]: "record" } });
    expect(h.work).toHaveBeenLastCalledWith("work.search.opened", expect.anything());
  });

  it("opens the message anchor, newer file and exact project without uncovering a hidden thread", async () => {
    const p = props();
    const v = render(<SearchView open location={location} cwd="/Users/me/app" recents={recents} {...p} />);
    await search(v, "gateway");
    expect(kinds(v)).toContain("work");
    const press = (kind: string) => fireEvent.click(rows(v).find(r => r.dataset.kind === kind)!);
    press("message");
    expect(openThread).toHaveBeenCalledWith({ host: "env_box", sessionId: "s-box" }, 4);
    press("content");
    expect(p.onOpenFile).toHaveBeenCalledWith("/work/app/src/gw.ts", { line: 3, column: 1 }, { searchHost: "env_box" });
    await search(v, "host:box type:project app");
    press("project");
    expect(navigate).toHaveBeenCalledWith({ version: 1, kind: "workspace", target: { host: "env_box", workspaceId: "w2" } });
    expect(p.onClose).not.toHaveBeenCalled();
  });

  it("browses only the named checkout and reuses its list until access changes", async () => {
    const p = props();
    h.listProjectFiles.mockResolvedValue([{ path: "/work/app/a.ts", relative: "a.ts", name: "a.ts" }]);
    const draw = () => <SearchView open location={location} cwd="/Users/me/app" recents={recents} {...p} />;
    const v = render(draw());
    await search(v, "host:box type:file");
    expect(kinds(v)).toEqual(["file"]);
    expect(h.listProjectFiles).toHaveBeenCalledExactlyOnceWith("env_box", "/work/app");
    await search(v, "host:box type:file a");
    expect(h.listProjectFiles).toHaveBeenCalledTimes(1);
    h.statuses.set("env_box", { ...box, transport: "unauthorized" });
    v.rerender(draw());
    expect(rows(v)).toHaveLength(0);
    expect(v.queryByLabelText("Preview")).toBeNull();
    fireEvent.keyDown(v.container.querySelector("input")!, { key: "Enter" });
    expect(p.onOpenFile).not.toHaveBeenCalled();
  });

  it("keeps the current checkout when the catalog rejects a link while browsing", async () => {
    h.listProjectFiles.mockResolvedValue([]);
    const v = render(<SearchView open location={location} cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(v, "type:file");
    expect(h.listProjectFiles).toHaveBeenCalledTimes(2);
    h.listProjectFiles.mockClear();
    await act(async () => invalidateLink());
    expect(h.listProjectFiles).toHaveBeenCalledExactlyOnceWith("local", "/Users/me/app");
    await search(v, "type:file gateway");
    expect(h.searchProject.mock.calls.map(([host]) => host)).toEqual(["local"]);
  });

  it("explains blocked Work queries without asking a host", async () => {
    const v = render(<SearchView open location={location} cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(v, "project:app type:mail gateway");
    expect(v.getByText(/Remove the project filter/)).toBeTruthy();
    await search(v, "type:mail " + "a".repeat(5000));
    expect(v.getByText(/characters to search Work/)).toBeTruthy();
    await search(v, "host:local type:mail gateway");
    expect(v.getByText(/unavailable on the selected computers/)).toBeTruthy();
    expect(h.work).not.toHaveBeenCalled();
  });

  it("shows the highlighted thread's type and computer without opening it", async () => {
    const v = render(<SearchView open location={location} cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(v, "type:thread alpha");
    expect(v.getByLabelText("Preview").textContent).toContain("Plan on This Mac");
    expect(v.getByLabelText("Preview").textContent).not.toContain("Alpha thread");
    expect(openThread).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("drops old replies on a scope change and never queries Work for a Code project", async () => {
    let reply!: (answer: unknown) => void;
    h.work.mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }));
    const v = render(<SearchView open location={location} cwd="/Users/me/app" recents={recents} {...props()} />);
    await search(v, "type:mail gateway");
    await search(v, "project:app host:local gateway");
    await act(async () => reply({ groups: [{ kind: "mail", source: "mail", hits: [{ title: "Stale mail" }] }], pending: [], quiet: [] }));
    expect(h.work).toHaveBeenCalledTimes(1);
    expect(kinds(v)).not.toContain("work");
    expect(h.searchProject.mock.calls.every(([id]) => id === "local")).toBe(true);
  });
});
