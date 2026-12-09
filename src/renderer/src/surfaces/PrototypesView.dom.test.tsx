// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Look, LookNote, ThreadLooks } from "@shared/looks";

const store: {
  docs: Map<string, ThreadLooks>;
  metas: object[];
  catalog: { workspaces: object[]; projects: object[] };
  may: boolean;
  mayNote: boolean;
  version: number;
  load: ReturnType<typeof vi.fn>;
  build: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
  /** What `session.list` answers, by host and cursor. */
  list: ReturnType<typeof vi.fn>;
} = {
  docs: new Map(),
  metas: [],
  catalog: { workspaces: [], projects: [] },
  may: true,
  mayNote: true,
  version: 0,
  load: vi.fn(async () => []),
  build: vi.fn(async () => ({ threadId: "t", title: "t" })),
  send: vi.fn(async () => {}),
  list: vi.fn(async () => []),
};
vi.mock("../lib/looks", () => ({
  buildLook: (...args: unknown[]) => store.build(...args),
  sendLookNotes: (...args: unknown[]) => store.send(...args),
  loadProjectLooks: (...args: unknown[]) => store.load(...args),
  looksHeld: (environmentId: string, sessionId: string) => store.docs.get(`${environmentId} ${sessionId}`),
  useLooksVersion: () => store.version,
  noteLook: vi.fn(),
  removeLookNote: vi.fn(),
  useLookOpenUrl: () => null,
  useLookImage: (_env: string, path: string | undefined) => (path ? { src: `data:${path}`, state: "ready", fail: () => {} } : { src: null, state: "failed", fail: () => {} }),
}));
vi.mock("../lib/connection", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  registry: {
    onLink: () => () => {},
    linkOf: (environmentId: string) => ({ request: (method: string, params: unknown) => (method === "session.list" ? store.list(environmentId, params) : Promise.resolve(null)) }),
  },
}));
vi.mock("../lib/linkMay", () => ({ useLinkMay: (_env: string, verb: string) => (verb === "looks.note" ? store.mayNote : store.may) }));
vi.mock("../lib/connection/degraded", () => ({ useHostHeld: () => null }));
vi.mock("../lib/tcserver/store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSessionMetas: () => store.metas,
  // Every build a pick names is there to open.
  useSessionChrome: (id: string | null | undefined) => (id ? { id, archived: false } : undefined),
}));
vi.mock("../lib/tcserver/workspaces", async (importOriginal) => ({ ...(await importOriginal<object>()), useWorkspaceCatalog: () => store.catalog }));
const settings = vi.fn();
vi.mock("../lib/monaco/debugTab", () => ({ requestSettings: (...args: unknown[]) => settings(...args) }));
vi.mock("../chrome/DesignSystemDialog", () => ({
  DesignSystemDialog: ({ workspace, onClose }: { workspace: { id: string }; onClose: () => void }) => (
    <div role="dialog" aria-label="Design system" data-workspace={workspace.id}>
      <button type="button" onClick={onClose}>
        Done
      </button>
    </div>
  ),
}));
vi.mock("../chrome/TitleBar", () => ({ OverlayNav: () => null }));
vi.mock("../chrome/WindowControls", () => ({ WindowControls: () => null }));
/** What happened, in order, across the press on a look and the page closing. */
const order: string[] = [];
vi.mock("./threads/prototype/stageRequest", () => ({ requestLookStage: (sessionId: string, lookId: string) => order.push(`stage ${sessionId} ${lookId}`) }));
const failed = vi.fn();
vi.mock("../lib/threadActionToast", () => ({ actionFailed: (...args: unknown[]) => failed(...args) }));

import { dayTime } from "../lib/duration";
import { PrototypesPage, PrototypesView } from "./PrototypesView";
import { placeRows, type PlaceThread } from "./threads/prototype/placeModel";

const NOW = new Date(2026, 11, 7, 14, 0).getTime();
const look = (id: string, title: string, over: Partial<Look> = {}): Look => ({ id, round: 1, title, note: `${title} note`, picture: `/att/${id}.png`, thumb: `/att/${id}.thumb.png`, at: NOW - 60_000, ...over });
const note = (id: string, lookId: string, over: Partial<LookNote> = {}): LookNote => ({ id, lookId, text: `${id} text`, at: NOW, ...over });
const thread = (id: string, over: Partial<PlaceThread> = {}): PlaceThread => ({ id, environmentId: "box", title: `Thread ${id}`, threadType: "prototype", projectId: "proj", status: "idle", ...over });

const MENU: ThreadLooks = { sessionId: "menu", looks: [look("a", "Head"), look("b", "Feed")], picks: [{ lookId: "b", threadId: "build-b", at: NOW }] };
const RAIL: ThreadLooks = { sessionId: "rail", looks: [look("c", "Rail", { at: NOW - 120_000 }), look("d", "Rail, tighter", { round: 2, at: NOW - 30_000 })], picks: [] };
const DOCS: Record<string, ThreadLooks> = { menu: MENU, rail: RAIL };
const rows = (threads = [thread("menu", { title: "Menu looks", masterId: "m1" }), thread("rail", { title: "Rail looks" })], docs = DOCS) =>
  placeRows(threads, (t) => docs[t.id], new Set(["proj"]), (id) => (id === "m1" ? "The master" : null));

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const section = (id: string) => within(document.querySelector<HTMLElement>(`[data-prototype="${id}"]`)!);
const listed = () => [...document.querySelectorAll("[data-prototype]")].map((el) => el.getAttribute("data-prototype"));

afterEach(() => {
  cleanup();
  store.docs = new Map();
  store.metas = [];
  store.catalog = { workspaces: [], projects: [] };
  store.may = true;
  store.mayNote = true;
  store.version = 0;
  store.load = vi.fn(async () => []);
  store.build = vi.fn(async () => ({ threadId: "t", title: "t" }));
  store.send = vi.fn(async () => {});
  store.list = vi.fn(async () => []);
  order.length = 0;
  for (const mock of [settings, failed]) mock.mockReset();
});

describe("PrototypesPage", () => {
  const page = (over: Partial<Parameters<typeof PrototypesPage>[0]> = {}) => {
    const props = { name: "menu", rows: rows(), read: { state: "ready" } as const, onRetry: vi.fn(), onOpen: vi.fn(), system: null, now: NOW, ...over };
    render(<PrototypesPage {...props} />);
    return props;
  };

  it("lists each thread by its title, its facts and its looks, the newest look first", () => {
    const { onOpen } = page();
    expect(listed()).toEqual(["rail", "menu"]);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Prototypesmenu");
    // Grounded: the workspace beside the page's name takes the heading's own size and weight; its ink alone says which is the name.
    const workspace = within(screen.getByRole("heading", { level: 1 })).getByText("menu");
    expect(workspace.className).toContain("text-muted-foreground");
    expect(workspace.className).not.toMatch(/text-xs|text-\[|font-/);
    const facts = (id: string) => document.querySelector(`[data-prototype="${id}"] [data-slot="facts"]`)!.textContent;
    expect(facts("rail")).toBe(`Showing you 1 look2 rounds${dayTime(NOW - 30_000, NOW)}`);
    expect(facts("menu")).toBe(`Picked Bfrom The master${dayTime(NOW - 60_000, NOW)}`);
    fireEvent.click(section("menu").getByRole("button", { name: "Menu looks" }));
    expect(onOpen).toHaveBeenCalledWith("menu");
    // The looks are the thread's own board: rounds newest first, the shut ones as small pictures.
    expect(section("rail").getByRole("button", { name: "Round 2" })).toBeTruthy();
    expect([...document.querySelectorAll('[data-prototype="rail"] [data-look]')].map((el) => el.getAttribute("data-look"))).toEqual(["d"]);
    expect([...document.querySelectorAll('[data-prototype="menu"] [data-look]')].map((el) => el.getAttribute("data-look"))).toEqual(["a", "b"]);
  });

  it("a press on a look's picture opens its thread at that look", () => {
    const { onOpen } = page();
    fireEvent.click(section("menu").getByRole("button", { name: "Open Head" }));
    expect(onOpen).toHaveBeenCalledWith("menu", "a");
  });

  it("Build this starts that look's build; a picked look opens its build", async () => {
    const { onOpen } = page();
    fireEvent.click(within(document.querySelector<HTMLElement>('[data-prototype="menu"] [data-look="a"]')!).getByRole("button", { name: "Build this" }));
    expect(store.build).toHaveBeenCalledWith("box", "menu", expect.objectContaining({ id: "a" }));
    await flush();
    fireEvent.click(section("menu").getByRole("button", { name: "Open build" }));
    expect(onOpen).toHaveBeenCalledWith("build-b");
  });

  it("a thread with unsent notes ends its title line in Send notes, which sends them once", async () => {
    const noted = { ...MENU, notes: [note("n1", "a"), note("n2", "b"), note("n3", "a", { sentAt: NOW })] };
    let settle!: () => void;
    store.send.mockReturnValueOnce(new Promise<void>((resolve) => (settle = resolve)));
    page({ rows: rows(undefined, { ...DOCS, menu: noted }) });
    expect(section("rail").queryByRole("button", { name: /^Send/ })).toBeNull();
    const send = section("menu").getByRole("button", { name: "Send 2 notes" });
    expect(send.closest("section")!.querySelector("[data-slot=facts]")!.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    fireEvent.click(send);
    fireEvent.click(send);
    expect(store.send).toHaveBeenCalledTimes(1);
    expect(store.send).toHaveBeenCalledWith("box", "menu");
    await act(async () => void settle());
    store.send.mockRejectedValueOnce(new Error("away"));
    fireEvent.click(send);
    await flush();
    expect(failed).toHaveBeenCalledWith("send your notes to", "Menu looks", expect.any(Error));
  });

  it("an archived thread's Send notes is held, and says to restore the thread", () => {
    const noted = { ...MENU, notes: [note("n1", "a")] };
    page({ rows: rows([thread("menu", { title: "Menu looks", archived: true })], { menu: noted }) });
    const send = section("menu").getByRole("button", { name: "Send note" });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    expect(send.closest("[data-held]")).not.toBeNull();
    fireEvent.click(send);
    expect(store.send).not.toHaveBeenCalled();
  });

  it("Edit… is held while the workspace's computer is out of reach", () => {
    const onEdit = vi.fn();
    page({ system: { name: "Kobra on Base UI", onEdit, held: "The box is out of reach" } });
    const edit = screen.getByRole("button", { name: "Edit…" });
    expect((edit as HTMLButtonElement).disabled).toBe(true);
    expect(edit.closest("[data-held]")).not.toBeNull();
  });

  it("a key that may not note has no Send notes", () => {
    store.mayNote = false;
    page({ rows: rows(undefined, { ...DOCS, menu: { ...MENU, notes: [note("n1", "a")] } }) });
    expect(screen.queryByRole("button", { name: /^Send/ })).toBeNull();
  });

  it("with no rows says there are none once read, and nothing while reading", () => {
    page({ rows: [] });
    expect(screen.getByText("No prototypes yet")).toBeTruthy();
    expect(screen.getByText("Looks from this project's prototype threads show here")).toBeTruthy();
    cleanup();
    page({ rows: [], read: { state: "loading" } });
    expect(screen.queryByText("No prototypes yet")).toBeNull();
  });

  it("a read that failed says so in red with Retry", () => {
    const { onRetry } = page({ rows: [], read: { state: "failed", why: "the box is away" } });
    expect(screen.getByRole("alert").textContent).toBe("Couldn't load prototypes");
    expect(screen.queryByText("No prototypes yet")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("names the workspace's design system with Edit…, or says none is set with Set up…", () => {
    const onEdit = vi.fn();
    page({ system: { name: "Kobra on Base UI", onEdit } });
    const line = () => document.querySelector("[data-design-system]");
    expect(line()!.textContent).toContain("New looks use Kobra on Base UI");
    fireEvent.click(screen.getByRole("button", { name: "Edit…" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    cleanup();
    page({ system: { name: null, onEdit } });
    expect(line()!.textContent).toContain("No design system is set for this workspace");
    expect(screen.getByRole("button", { name: "Set up…" })).toBeTruthy();
    cleanup();
    page({ system: { name: "Kobra on Base UI" } });
    expect(line()!.textContent).toBe("New looks use Kobra on Base UI");
    expect(screen.queryByRole("button", { name: "Edit…" })).toBeNull();
    cleanup();
    page({ system: null });
    expect(line()).toBeNull();
  });
});

describe("PrototypesView", () => {
  const meta = (id: string, over: object = {}) => ({ id, environmentId: "box", title: `Thread ${id}`, threadType: "prototype", projectId: "proj", status: "idle", ...over });
  const place = (over: Partial<Parameters<typeof PrototypesView>[0]> = {}) => {
    const props = { place: { projectId: "proj", environmentId: "box" }, onClose: vi.fn(() => order.push("close")), onOpenSession: vi.fn((id: string) => order.push(`open ${id}`)), ...over };
    render(<PrototypesView {...props} />);
    return props;
  };
  const WORKSPACE = { id: "w1", kind: "code", environmentId: "box", designSystem: { name: "Kobra", docs: [], sizes: [], themes: [] } };

  it("asks each copy of the project on its own computer, and lists a linked project's copies together", async () => {
    store.catalog = {
      workspaces: [WORKSPACE],
      projects: [
        { id: "proj", name: "menu", workspaceId: "w1", environmentId: "box", linkId: "L" },
        { id: "proj-mac", name: "menu", workspaceId: "w2", environmentId: "mac", linkId: "L" },
        { id: "other", name: "other", workspaceId: "w1", environmentId: "box" },
      ],
    };
    store.metas = [
      meta("menu", { title: "Menu looks" }),
      meta("rail", { environmentId: "mac", projectId: "proj-mac", title: "Rail looks" }),
      meta("elsewhere", { projectId: "other" }),
      meta("chat", { threadType: "chat" }),
      meta("sub", { parentId: "menu" }),
    ];
    store.docs = new Map([
      ["box menu", MENU],
      ["mac rail", RAIL],
      ["box elsewhere", { ...MENU, sessionId: "elsewhere" }],
    ]);
    place();
    await flush();
    expect(store.load.mock.calls.sort()).toEqual([
      ["box", "proj"],
      ["mac", "proj-mac"],
    ]);
    expect(store.list.mock.calls.sort()).toEqual([
      ["box", { archived: true, projectId: "proj" }],
      ["mac", { archived: true, projectId: "proj-mac" }],
    ]);
    expect(listed()).toEqual(["rail", "menu"]);
    expect(document.querySelector("[data-design-system]")!.textContent).toContain("New looks use Kobra");
  });

  it("lists an archived prototype the window does not hold, walking every page of the list, once each", async () => {
    store.metas = [meta("menu", { title: "Menu looks" })];
    const OLD: ThreadLooks = { sessionId: "old", looks: [look("e", "Old head", { at: NOW - 600_000 })], picks: [] };
    const LATER: ThreadLooks = { sessionId: "later", looks: [look("f", "Later", { at: NOW - 900_000 })], picks: [] };
    store.docs = new Map([
      ["box menu", MENU],
      ["box old", OLD],
      ["box later", LATER],
    ]);
    store.list = vi.fn(async (_env: string, params: { cursor?: string }) =>
      params.cursor === "page-2"
        ? { sessions: [meta("later", { archived: true, title: "Later looks" }), meta("old-sub", { archived: true, parentId: "old" })], cursor: null }
        : { sessions: [meta("old", { archived: true, title: "Old looks" }), meta("menu", { archived: true, title: "Menu, stale copy" }), meta("old-chat", { archived: true, threadType: "chat" })], cursor: "page-2" },
    );
    place();
    await flush();
    expect(store.list.mock.calls).toEqual([
      ["box", { archived: true, projectId: "proj" }],
      ["box", { archived: true, projectId: "proj", cursor: "page-2" }],
    ]);
    expect(listed()).toEqual(["menu", "old", "later"]);
    // The window's own copy of a thread wins.
    expect(section("menu").getByRole("button", { name: "Menu looks" })).toBeTruthy();
    expect(document.querySelector('[data-prototype="old"] [data-slot="facts"]')!.textContent).toContain("archived");
  });

  it("Edit… opens the design system's dialog in place; Escape does not close the page while it is open", async () => {
    store.catalog = { workspaces: [WORKSPACE], projects: [{ id: "proj", name: "menu", workspaceId: "w1", environmentId: "box" }] };
    const { onClose } = place();
    await flush();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit…" }));
    expect(screen.getByRole("dialog", { name: "Design system" }).getAttribute("data-workspace")).toBe("w1");
    expect(settings).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("a key that may not set the design system sees its name and no press; a Work workspace has no line", async () => {
    store.may = false;
    store.catalog = { workspaces: [WORKSPACE], projects: [{ id: "proj", name: "menu", workspaceId: "w1", environmentId: "box" }] };
    place();
    await flush();
    expect(document.querySelector("[data-design-system]")!.textContent).toBe("New looks use Kobra");
    expect(screen.queryByRole("button", { name: "Edit…" })).toBeNull();
    cleanup();
    store.may = true;
    store.catalog = { workspaces: [{ ...WORKSPACE, kind: "work" }], projects: [{ id: "proj", name: "menu", workspaceId: "w1", environmentId: "box" }] };
    place();
    await flush();
    expect(document.querySelector("[data-design-system]")).toBeNull();
  });

  it("a press on a look asks its thread's stage for it, closes the page, then opens the thread", async () => {
    store.metas = [meta("menu", { title: "Menu looks" })];
    store.docs = new Map([["box menu", MENU]]);
    place();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Open Feed" }));
    expect(order).toEqual(["stage menu b", "close", "open menu"]);
    order.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "Menu looks" }));
    expect(order).toEqual(["close", "open menu"]);
  });

  it("a read that fails says so, and Retry reads again", async () => {
    store.list = vi.fn(async () => {
      throw new Error("the box is away");
    });
    place();
    await flush();
    expect(screen.getByRole("alert").textContent).toBe("Couldn't load prototypes");
    // His Retry keeps the line he pressed, its Retry spinning and focused, never bones in its place (R3-O1).
    let land!: () => void;
    store.list = vi.fn(() => new Promise<never[]>((done) => (land = () => done([]))));
    const retry = screen.getByRole("button", { name: "Retry" });
    retry.focus();
    fireEvent.click(retry);
    await flush();
    expect(screen.getByRole("alert").textContent).toBe("Couldn't load prototypes");
    expect(document.querySelector("[data-region][data-bones]")).toBeNull();
    expect(retry.querySelector("[data-slot=busy-label][data-busy]")).not.toBeNull();
    expect(document.activeElement).toBe(retry);
    land();
    await flush();
    expect(store.list).toHaveBeenCalledWith("box", { archived: true, projectId: "proj" });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("No prototypes yet")).toBeTruthy();
  });

  it("one copy out of reach fails alone: the other computer's archived prototypes still show, with the fail line", async () => {
    store.catalog = {
      workspaces: [WORKSPACE],
      projects: [
        { id: "proj", name: "menu", workspaceId: "w1", environmentId: "box", linkId: "L" },
        { id: "proj-mac", name: "menu", workspaceId: "w2", environmentId: "mac", linkId: "L" },
      ],
    };
    const OLD: ThreadLooks = { sessionId: "old", looks: [look("e", "Old head")], picks: [] };
    store.docs = new Map([["box old", OLD]]);
    store.list = vi.fn(async (env: string) => {
      if (env === "mac") throw new Error("the Mac is asleep");
      return [meta("old", { archived: true, title: "Old looks" })];
    });
    place();
    await flush();
    expect(store.list).toHaveBeenCalledTimes(2);
    expect(listed()).toEqual(["old"]);
    expect(screen.getByRole("alert").textContent).toBe("Couldn't load prototypes");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });
});
