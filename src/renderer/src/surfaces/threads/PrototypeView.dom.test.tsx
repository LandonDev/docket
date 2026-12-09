// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { DesignSystem } from "@shared/designSystem";
import type { Look, LookNote, ThreadLooks } from "@shared/looks";
import type { Session } from "../../lib/session";

type Catalog = { workspaces: { id: string; designSystem?: DesignSystem | null }[]; projects: { id: string; workspaceId: string }[] };
const store: {
  doc: ThreadLooks | undefined;
  build: ReturnType<typeof vi.fn>;
  note: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
  open: Record<string, string | null>;
  may: boolean;
  mayNote: boolean;
  held: string | null;
  gone: Set<string>;
  /** Builds the window no longer holds (deleted), and builds archived since. */
  buildsGone: Set<string>;
  buildsArchived: Set<string>;
  /** Live addresses whose own endpoint main finds gone now. */
  down: Set<string>;
  /** The addresses Open live asked main about, in order. */
  asked: string[];
  catalog: Catalog;
} = {
  doc: undefined,
  build: vi.fn(),
  note: vi.fn(async () => {}),
  remove: vi.fn(async () => {}),
  send: vi.fn(async () => {}),
  open: {},
  may: true,
  mayNote: true,
  held: null,
  gone: new Set(),
  buildsGone: new Set(),
  buildsArchived: new Set(),
  down: new Set(),
  asked: [],
  catalog: { workspaces: [], projects: [] },
};
vi.mock("../../lib/tcserver/store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSessionChrome: (id: string | null | undefined) => (!id || store.buildsGone.has(id) ? undefined : { id, archived: store.buildsArchived.has(id) }),
}));
vi.mock("../../lib/looks", () => ({
  useLooks: () => store.doc,
  buildLook: (...args: unknown[]) => store.build(...args),
  noteLook: (...args: unknown[]) => store.note(...args),
  removeLookNote: (...args: unknown[]) => store.remove(...args),
  sendLookNotes: (...args: unknown[]) => store.send(...args),
  useLookOpenUrl: (url: string | undefined) => (url ? (store.open[url] ?? null) : null),
  lookReachable: async (url: string) => {
    store.asked.push(url);
    return !store.down.has(url);
  },
  onLoopback: (url: string) => /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url),
  useLookImage: (_env: string, path: string | undefined) => (path && !store.gone.has(path) ? { src: `data:${path}`, state: "ready", fail: () => {} } : { src: null, state: "failed", fail: () => {} }),
}));
const mayAsked = new Set<string>();
vi.mock("../../lib/linkMayCore", () => ({
  useLinkMay: (_env: string, verb: string) => {
    mayAsked.add(verb);
    return verb === "looks.note" ? store.mayNote : store.may;
  },
}));
vi.mock("../../lib/connection/degraded", () => ({ useHostHeld: () => store.held }));
vi.mock("../../lib/tcserver/workspaces", async (importOriginal) => ({ ...(await importOriginal<object>()), useWorkspaceCatalog: () => store.catalog }));
const openPrototypes = vi.fn();
vi.mock("../../stores/shell", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../stores/shell")>();
  return { ...real, shell: { ...real.shell, openPrototypes: (...args: unknown[]) => openPrototypes(...args) } };
});
const lightbox = vi.fn();
vi.mock("../../chrome/lightboxStore", () => ({ openLightbox: (...args: unknown[]) => lightbox(...args) }));
const opened = vi.fn();
vi.mock("../../lib/devPorts", () => ({ openUrl: (url: string) => opened(url) }));
const failed = vi.fn();
vi.mock("../../lib/threadActionToast", () => ({ actionFailed: (...args: unknown[]) => failed(...args) }));
const setChatOpen = vi.fn();
vi.mock("../../lib/chatFold", () => ({ useChatFold: () => [true, setChatOpen, false] }));
vi.mock("./chatSlots", () => ({ heldRowOf: () => null }));
vi.mock("./SplitShell", () => ({
  NARROW_FOLD: 680,
  SplitShell: (p: { board: React.ReactNode; chat: React.ReactNode; hasBoard: boolean; title?: React.ReactNode; detail?: React.ReactNode; actions?: React.ReactNode }) => (
    <div data-has-board={p.hasBoard ? "" : undefined}>
      <header data-view-header>
        <span data-title>{p.title}</span>
        <span data-detail>{p.detail}</span>
        {p.actions}
      </header>
      {p.hasBoard ? <div data-board>{p.board}</div> : null}
      {p.chat}
    </div>
  ),
}));

import { LIVE_LOAD_MS, setLiveHost } from "./prototype/LiveFrame";
import { resetNoteDrafts } from "./prototype/LookNotes";
import { requestLookStage, resetLookStageRequests } from "./prototype/stageRequest";
import { PrototypeView } from "./PrototypeView";

const look = (id: string, title: string, over: Partial<Look> = {}): Look => ({ id, round: 1, title, note: `${title} note`, picture: `/att/${id}.png`, thumb: `/att/${id}.thumb.png`, at: 1, ...over });
const THREE: Look[] = [look("a", "Head", { url: "http://localhost:5199/a" }), look("b", "Feed"), look("c", "Two modes")];
const ROUNDS = [...THREE, look("d", "Head, tighter", { round: 2 })];
const note = (id: string, lookId: string, text: string, over: Partial<LookNote> = {}): LookNote => ({ id, lookId, text, at: 1, ...over });

const session = (over: Partial<Session> = {}): Session => ({ id: "p1", environmentId: "box", title: "Menu looks", cwd: "/repo", threadType: "prototype", status: "idle", blocks: [], ...over }) as unknown as Session;
const onOpenSession = vi.fn();
const element = (s: Session) => <PrototypeView {...({ session: s, renderChat: () => <div data-chat />, onOpenFile: () => {}, onOpenDiff: () => {}, onOpenSession } as unknown as Parameters<typeof PrototypeView>[0])} />;
const view = (s: Session = session()) => {
  const out = render(element(s));
  return { ...out, redraw: () => out.rerender(element(s)) };
};

const tile = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-look="${id}"]`)!;
const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
/** The look on the stage, alone; null on the grid. */
const onStage = (): string | null => document.querySelector('[data-stage="one"] [data-look]')?.getAttribute("data-look") ?? null;
const putOnStage = (title: string) => fireEvent.click(screen.getByRole("button", { name: `Open ${title}` }));
const step = (key: "ArrowLeft" | "ArrowRight") => fireEvent.keyDown(document.body, { key });
const ids = (selector: string) => [...document.querySelectorAll(selector)].map((el) => el.getAttribute("data-look"));

/** The view's width as SplitShell reads it: under 680 the chat lies over the board. */
let width: MockInstance | null = null;
const wide = (px: number) => {
  width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(px);
};

// ── a stand-in for the live bridge and its guest (the preview's standInLive) ──

type Guest = HTMLElement & { send: ReturnType<typeof vi.fn>; getWebContentsId: () => number };
const guests: { src: string; el: Guest }[] = [];
const okTicket = async (src: string, _scheme?: string, _thread?: string) => ({ ok: true as const, src, partition: "look-live-5199" });
const ticket = vi.fn(okTicket);
const scheme = vi.fn(async () => {});
const bridge = { ticket: (src: string, asked: string, thread: string) => ticket(src, asked, thread), scheme: (id: number, to: string) => scheme(id, to) };
function standInLive(): void {
  setLiveHost({
    bridge: () => bridge as never,
    make: (doc, src) => {
      const el = doc.createElement("div") as unknown as Guest;
      const id = 7 + guests.length;
      el.send = vi.fn();
      el.getWebContentsId = () => id;
      guests.push({ src, el });
      return el;
    },
  });
}
const fire = (el: Element, type: string, over: object = {}) => act(() => void el.dispatchEvent(Object.assign(new Event(type), over)));
const guestOf = (src: string): Guest => guests.find((guest) => guest.src === src)!.el;
const LIVE = "http://localhost:5199/a";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  width?.mockRestore();
  width = null;
  setLiveHost(null);
  resetLookStageRequests();
  resetNoteDrafts();
  guests.length = 0;
  ticket.mockReset();
  ticket.mockImplementation(okTicket);
  scheme.mockClear();
  store.doc = undefined;
  store.build = vi.fn();
  store.note = vi.fn(async () => {});
  store.remove = vi.fn(async () => {});
  store.send = vi.fn(async () => {});
  store.open = {};
  store.may = true;
  store.mayNote = true;
  store.held = null;
  store.gone = new Set();
  store.catalog = { workspaces: [], projects: [] };
  mayAsked.clear();
  for (const mock of [lightbox, opened, failed, onOpenSession, openPrototypes, setChatOpen]) mock.mockReset();
});

describe("PrototypeView", () => {
  it("is the chat alone until a look is pinned", () => {
    view();
    expect(document.querySelector("[data-board]")).toBeNull();
    expect(document.querySelector("[data-chat]")).not.toBeNull();
    cleanup();
    store.doc = { sessionId: "p1", looks: [], picks: [] };
    view();
    expect(document.querySelector("[data-board]")).toBeNull();
  });

  it("shows the looks side by side with their letters, titles and the one line each, under the thread's title and its state", () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    view();
    expect(document.querySelector("[data-title]")!.textContent).toBe("Menu looks");
    expect(document.querySelector("[data-detail]")!.textContent).toBe("Showing you 3 looks");
    expect(ids("[data-look]")).toEqual(["a", "b", "c"]);
    expect(tile("b").textContent).toContain("B");
    expect(tile("b").textContent).toContain("Feed");
    expect(tile("b").textContent).toContain("Feed note");
    expect(within(tile("b")).getByRole("img", { name: "Feed" }).getAttribute("src")).toBe("data:/att/b.png");
    // One round needs no name.
    expect(screen.queryByText("Round 1")).toBeNull();
    expect(screen.queryByRole("button", { name: /Round/ })).toBeNull();
    // Both verbs it acts on are asked of the key.
    expect([...mayAsked].sort()).toEqual(["looks.build", "looks.note"]);
  });

  it("draws the newest round open and the ones before it shut, each under its own line, lettered from A", () => {
    store.doc = { sessionId: "p1", looks: ROUNDS, picks: [{ lookId: "b", threadId: "build-b", at: 2 }] };
    view();
    expect(document.querySelectorAll("h3")).toHaveLength(0);
    const two = screen.getByRole("button", { name: "Round 2" });
    const one = screen.getByRole("button", { name: "Round 1" });
    expect(two.getAttribute("aria-expanded")).toBe("true");
    expect(one.getAttribute("aria-expanded")).toBe("false");
    // Each round's line: its count, and for a round before the newest what he picked from it.
    expect(two.nextElementSibling!.textContent).toBe("1 look");
    expect(one.nextElementSibling!.textContent).toBe("3 looks, picked B");
    // Only the newest round's tiles are drawn; the shut one is its small pictures.
    expect(ids("[data-look]")).toEqual(["d"]);
    expect(tile("d").textContent).toContain("A");
    const roundOne = screen.getByRole("region", { name: "Round 1" });
    expect(roundOne.querySelector("[data-look-strip]")).not.toBeNull();
    expect(roundOne.querySelectorAll("[data-look-strip] img")).toHaveLength(3);
    expect(screen.getByRole("region", { name: "Round 2" }).querySelector("[data-look-strip]")).toBeNull();
    expect(document.querySelector("[data-detail]")!.textContent).toBe("Showing you 1 look");
    fireEvent.click(one);
    expect(one.getAttribute("aria-expanded")).toBe("true");
    expect(ids("[data-look]")).toEqual(["d", "a", "b", "c"]);
    expect(roundOne.querySelector("[data-look-strip]")).toBeNull();
  });

  it("the newest round's line is its count alone, even once he picked from it", () => {
    store.doc = { sessionId: "p1", looks: ROUNDS, picks: [{ lookId: "d", threadId: "build-d", at: 2 }] };
    view();
    expect(screen.getByRole("button", { name: "Round 2" }).nextElementSibling!.textContent).toBe("1 look");
    expect(screen.getByRole("button", { name: "Round 1" }).nextElementSibling!.textContent).toBe("3 looks");
  });

  it("an open fold leaves room round its tiles for a picked look's edge", () => {
    store.doc = { sessionId: "p1", looks: ROUNDS, picks: [] };
    view();
    const panel = tile("d").closest<HTMLElement>('[data-slot="collapsible-content"]')!;
    expect(panel.className.split(/\s+/)).toEqual(expect.arrayContaining(["-mx-1", "-mb-1", "px-1", "pb-1"]));
    expect((panel.firstElementChild as HTMLElement).className).toBe("pt-2");
  });

  it("Build this starts the build for that look, holds the other presses while it starts, and says why when it fails", async () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    let settle!: (value: unknown) => void;
    let refuse!: (err: Error) => void;
    store.build.mockReturnValueOnce(new Promise((resolve, reject) => ((settle = resolve), (refuse = reject))));
    view();
    const press = within(tile("b")).getByRole("button", { name: "Build this" });
    // The press says which look it builds.
    expect(press.getAttribute("aria-describedby")).toBe("look-title-b");
    expect(document.getElementById("look-title-b")!.textContent).toBe("Feed");
    fireEvent.click(press);
    expect(store.build).toHaveBeenCalledWith("box", "p1", expect.objectContaining({ id: "b" }));
    expect(press.getAttribute("aria-busy")).toBe("true");
    expect((within(tile("a")).getByRole("button", { name: "Build this" }) as HTMLButtonElement).disabled).toBe(true);
    // A second press while it starts starts nothing more.
    fireEvent.click(press);
    expect(store.build).toHaveBeenCalledTimes(1);
    await act(async () => void settle({ threadId: "t1", title: "Build Feed" }));
    expect(press.getAttribute("aria-busy")).toBeNull();
    expect(failed).not.toHaveBeenCalled();
    store.build.mockReturnValueOnce(new Promise((_resolve, reject) => (refuse = reject)));
    fireEvent.click(within(tile("c")).getByRole("button", { name: "Build this" }));
    await act(async () => void refuse(new Error("the host is at its cap")));
    await flush();
    expect(failed).toHaveBeenCalledWith("start the build", "Two modes", expect.any(Error));
  });

  it("the picked look is marked, and its press opens the build; the others may still be built", () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [{ lookId: "b", threadId: "build-1", at: 2 }] };
    view();
    expect(document.querySelector("[data-detail]")!.textContent).toBe("Picked B");
    expect(tile("b").getAttribute("data-picked")).toBe("true");
    expect(within(tile("b")).queryByRole("button", { name: "Build this" })).toBeNull();
    const build = within(tile("b")).getByRole("button", { name: "Open build" });
    expect(build.getAttribute("aria-describedby")).toBe("look-title-b");
    fireEvent.click(build);
    expect(onOpenSession).toHaveBeenCalledWith("build-1");
    expect(within(tile("a")).getByRole("button", { name: "Build this" })).toBeTruthy();
    // The picked frame wears the selection's edge, the accent; the others the picture's own.
    const frame = (id: string): string => tile(id).querySelector("[data-look-frame]")!.className;
    expect(frame("b")).toContain("outline-accent");
    expect(frame("a")).not.toContain("outline-accent");
  });

  it("a second look built keeps the first: both wear the edge, and each opens its own build", () => {
    store.doc = {
      sessionId: "p1",
      looks: THREE,
      picks: [
        { lookId: "a", threadId: "build-a", at: 2 },
        { lookId: "c", threadId: "build-c", at: 3 },
      ],
    };
    view();
    expect(document.querySelector("[data-detail]")!.textContent).toBe("Picked A and C");
    expect(tile("a").getAttribute("data-picked")).toBe("true");
    expect(tile("c").getAttribute("data-picked")).toBe("true");
    expect(tile("b").getAttribute("data-picked")).toBeNull();
    fireEvent.click(within(tile("a")).getByRole("button", { name: "Open build" }));
    fireEvent.click(within(tile("c")).getByRole("button", { name: "Open build" }));
    expect(onOpenSession.mock.calls).toEqual([["build-a"], ["build-c"]]);
    expect(within(tile("b")).getByRole("button", { name: "Build this" })).toBeTruthy();
  });

  it("Open build follows the build as it stands: a build archived or deleted leaves Build this, and a look pinned again is not the picked one", () => {
    store.doc = {
      sessionId: "p1",
      looks: [look("a", "Head", { rev: "r2" }), look("b", "Feed"), look("c", "Two modes")],
      picks: [
        { lookId: "a", threadId: "build-a", at: 2, rev: "r1" },
        { lookId: "b", threadId: "build-b", at: 3 },
        { lookId: "c", threadId: "build-c", at: 4 },
      ],
    };
    store.buildsArchived.add("build-b");
    store.buildsGone.add("build-c");
    view();
    // A's pick was of an earlier picture: the one on screen is his to pick.
    expect(tile("a").getAttribute("data-picked")).toBeNull();
    expect(within(tile("a")).getByRole("button", { name: "Build this" })).toBeTruthy();
    // B's build was archived and C's deleted: each offers a fresh build, never a dead link.
    for (const id of ["b", "c"]) {
      expect(within(tile(id)).queryByRole("button", { name: "Open build" })).toBeNull();
      expect(within(tile(id)).getByRole("button", { name: "Build this" })).toBeTruthy();
    }
    // His press names the picture he saw.
    store.build.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.click(within(tile("a")).getByRole("button", { name: "Build this" }));
    expect(store.build).toHaveBeenCalledWith("box", "p1", expect.objectContaining({ id: "a", rev: "r2" }));
    store.buildsArchived.clear();
    store.buildsGone.clear();
  });

  it("a key that may not start a thread sees no Build this; a host out of reach holds it", () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    store.may = false;
    view();
    expect(screen.queryByRole("button", { name: "Build this" })).toBeNull();
    cleanup();
    store.may = true;
    store.held = "The box is offline";
    view();
    expect((within(tile("a")).getByRole("button", { name: "Build this" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("a press on a picture puts that look on the stage; there a press on its picture opens it whole", () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    view();
    fireEvent.click(within(tile("c")).getByRole("button", { name: "Open Two modes" }));
    expect(lightbox).not.toHaveBeenCalled();
    expect(onStage()).toBe("c");
    fireEvent.click(within(tile("c")).getByRole("button", { name: "Open Two modes" }));
    expect(lightbox).toHaveBeenCalledTimes(1);
    const [items, index] = lightbox.mock.calls[0] as [{ path: string; name: string; environmentId: string }[], number];
    expect(items).toEqual([{ environmentId: "box", name: "Two modes", path: "/att/c.png" }]);
    expect(index).toBe(0);
  });

  it("a look that only runs live says so in its frame, which takes the press to the stage; its caption holds the glyph, no worded Open live", () => {
    const live = look("live", "Live only", { picture: undefined, thumb: undefined, url: "http://localhost:5199/l" });
    store.doc = { sessionId: "p1", looks: [THREE[0], live, THREE[2]], picks: [] };
    view();
    expect(within(tile("live")).getByText("Runs live")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open live" })).toBeNull();
    expect((within(tile("live")).getByRole("button", { name: "Open Live only live" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(tile("live")).getByRole("button", { name: "Open Live only" }));
    expect(onStage()).toBe("live");
    // Not running here, and no picture to stand in: the frame says so and takes no press, and the line under it why.
    expect(within(tile("live")).getByText("No picture of this look")).toBeTruthy();
    expect(within(tile("live")).queryByRole("button", { name: "Open Live only" })).toBeNull();
    const off = document.querySelector<HTMLElement>("[data-live-off]")!;
    expect(off.textContent).toBe("Not running live here");
    expect(off.closest("[data-look-place]")).not.toBeNull();
  });

  it("a picture that is gone says so; it takes no press unless the look has an address", () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    store.gone = new Set(["/att/b.png", "/att/a.png"]);
    view();
    expect(tile("b").textContent).toContain("Picture unavailable");
    expect(within(tile("b")).queryByRole("button", { name: "Open Feed" })).toBeNull();
    // Head has an address: its page may still run, so it still goes to the stage.
    expect(tile("a").textContent).toContain("Picture unavailable");
    fireEvent.click(within(tile("a")).getByRole("button", { name: "Open Head" }));
    expect(onStage()).toBe("a");
  });

  it("a look's one line is whole: nothing clamps what he compares looks on", () => {
    const long = "The whole board on one long page with no switch: the feed runs under the board and the rail folds to glyphs past the fold";
    store.doc = { sessionId: "p1", looks: [look("a", "Head", { note: long }), THREE[1]], picks: [] };
    view();
    const line = within(tile("a")).getByText(long);
    expect(line.className).not.toContain("line-clamp");
  });

  it("Open live opens the address where it runs here, and is held while it does not reach this computer", async () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    store.open = { [LIVE]: "http://localhost:5200/a" };
    view();
    fireEvent.click(within(tile("a")).getByRole("button", { name: "Open Head live" }));
    await flush();
    expect(opened).toHaveBeenCalledWith("http://localhost:5200/a");
    // Main is asked about the address this computer opens, not the one pinned on its host.
    expect(store.asked).toEqual(["http://localhost:5200/a"]);
    // Its server stopped before the ledger said so: the press finds its endpoint gone, opens nothing, and holds.
    opened.mockClear();
    store.down.add("http://localhost:5200/a");
    vi.useFakeTimers();
    fireEvent.click(within(tile("a")).getByRole("button", { name: "Open Head live" }));
    await act(async () => void (await Promise.resolve()));
    expect(opened).not.toHaveBeenCalled();
    expect((within(tile("a")).getByRole("button", { name: "Open Head live" }) as HTMLButtonElement).disabled).toBe(true);
    // A moment later it is his to try again: the server came back on the same address.
    store.down.clear();
    await act(async () => void vi.advanceTimersByTime(5_000));
    vi.useRealTimers();
    fireEvent.click(within(tile("a")).getByRole("button", { name: "Open Head live" }));
    await flush();
    expect(opened).toHaveBeenCalledWith("http://localhost:5200/a");
    // A public address opens as written, with nothing asked.
    cleanup();
    store.asked = [];
    opened.mockClear();
    store.doc = { sessionId: "p1", looks: [look("a", "Head", { url: "https://looks.example.com/a" })], picks: [] };
    store.open = { "https://looks.example.com/a": "https://looks.example.com/a" };
    view();
    fireEvent.click(within(tile("a")).getByRole("button", { name: "Open Head live" }));
    await flush();
    expect(opened).toHaveBeenCalledWith("https://looks.example.com/a");
    expect(store.asked).toEqual([]);
    cleanup();
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    view();
    // A look with no live address has no such press.
    expect(within(tile("b")).queryByRole("button", { name: "Open Feed live" })).toBeNull();
    cleanup();
    store.open = {};
    view();
    expect((within(tile("a")).getByRole("button", { name: "Open Head live" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Compare sets the first two looks side by side, the strip adds and takes out looks up to four, and Escape goes back to them all", () => {
    const five = [...THREE, look("d", "Rail only"), look("e", "Feed, wide")];
    store.doc = { sessionId: "p1", looks: five, picks: [] };
    view();
    const toggle = screen.getByRole("button", { name: "Compare" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(toggle);
    const stage = document.querySelector<HTMLElement>('[data-stage="compare"]')!;
    const compared = () => [...stage.querySelectorAll("section[data-look]")].map((el) => el.getAttribute("data-look"));
    expect(compared()).toEqual(["a", "b"]);
    const strip = within(screen.getByRole("group", { name: "Looks to compare" }));
    expect(strip.getByRole("button", { name: "A, Head" }).getAttribute("aria-pressed")).toBe("true");
    // The compared wear the selection's edge, the accent.
    expect(strip.getByRole("button", { name: "A, Head" }).className).toContain("data-pressed:outline-accent");
    // The toggle says what it does in a word, and is its glyph alone in a narrow header, its name kept as its label.
    expect(toggle.textContent).toBe("Compare");
    expect(toggle.querySelector("span")!.className).toBe("@max-[30rem]/header:hidden");
    expect(strip.getByRole("button", { name: "C, Two modes" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(strip.getByRole("button", { name: "C, Two modes" }));
    expect(compared()).toEqual(["a", "b", "c"]);
    fireEvent.click(strip.getByRole("button", { name: "D, Rail only" }));
    expect(compared()).toEqual(["a", "b", "c", "d"]);
    // A fifth takes the place of the one chosen longest ago.
    fireEvent.click(strip.getByRole("button", { name: "E, Feed, wide" }));
    expect(compared()).toEqual(["b", "c", "d", "e"]);
    fireEvent.click(strip.getByRole("button", { name: "B, Feed" }));
    expect(compared()).toEqual(["c", "d", "e"]);
    // Each compared look keeps its Build this.
    expect(within(stage.querySelector<HTMLElement>('section[data-look="c"]')!).getByRole("button", { name: "Build this" })).toBeTruthy();
    // No arrow caps in compare: the arrows are the one look's.
    expect(stage.querySelector("kbd")).toBeNull();
    fireEvent.keyDown(stage, { key: "Escape" });
    expect(document.querySelector("[data-stage]")).toBeNull();
    expect(screen.getByRole("button", { name: "Compare" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("in Compare a caption keeps to its frame's width: a portrait look's Build this sits over its picture, not at its column's end", () => {
    // The frames as drawn: a landscape look fills its 400px column, a portrait one is 150px wide.
    const drawn = new Map<string, number>([["a", 400], ["b", 150], ["c", 260]]);
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const id = this.closest("section[data-look]")?.getAttribute("data-look");
      const w = this.matches("[data-look-place] > :first-child") && id ? (drawn.get(id) ?? 0) : 0;
      return { width: w, height: 0, top: 0, left: 0, right: w, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    const watched: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        // An observer's callback takes its entries (floating-ui's reads the first): none here, never no argument.
        constructor(private readonly tell: (entries: unknown[]) => void) {
          watched.push(() => this.tell([]));
        }
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    );
    store.doc = { sessionId: "p1", looks: [look("a", "Head"), look("b", "Phone feed", { width: 390, height: 844 }), look("c", "Two modes")], picks: [] };
    view();
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Looks to compare" })).getByRole("button", { name: "C, Two modes" }));
    const caption = (id: string) => document.querySelector<HTMLElement>(`section[data-look="${id}"] [data-compare-caption]`)!;
    expect(caption("a").style.maxWidth).toBe("400px");
    // Narrower than a title and its presses need: the caption keeps its floor, and its presses wrap under the title.
    expect(caption("b").style.maxWidth).toBe("192px");
    expect(caption("c").style.maxWidth).toBe("260px");
    // The caption still holds the look's own presses.
    expect(within(caption("b")).getByRole("button", { name: "Build this" })).toBeTruthy();
    // The frame grows when the board does: the caption follows it.
    drawn.set("c", 320);
    act(() => watched.forEach((tell) => tell()));
    expect(caption("c").style.maxWidth).toBe("320px");
    rect.mockRestore();
    vi.unstubAllGlobals();
  });

  it("Compare opened from the grid pairs across rounds and switches off to the grid", () => {
    store.doc = { sessionId: "p1", looks: ROUNDS, picks: [] };
    view();
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(ids('[data-stage="compare"] section[data-look]')).toEqual(["a", "d"]);
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(document.querySelector("[data-stage]")).toBeNull();
  });

  it("Compare opened from a look sets it beside its neighbour, and switched off goes back to that look", () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    view();
    putOnStage("Two modes");
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    // The last look has no next: its neighbour is the one before, shown in the order pinned.
    expect(ids('[data-stage="compare"] section[data-look]')).toEqual(["b", "c"]);
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(onStage()).toBe("c");
  });

  it("a caption names no round, on the stage or side by side: the strip groups by round (R1-O3)", () => {
    store.doc = { sessionId: "p1", looks: ROUNDS, picks: [] };
    view();
    putOnStage("Head, tighter");
    expect(document.querySelector('[data-stage="one"] [data-look="d"]')!.textContent).not.toContain("round");
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    const columns = [...document.querySelectorAll('[data-stage="compare"] section[data-look]')];
    expect(columns).toHaveLength(2);
    for (const column of columns) expect(column.textContent).not.toContain("round");
  });

  it("one look has nothing to compare with", () => {
    store.doc = { sessionId: "p1", looks: THREE.slice(0, 1), picks: [] };
    view();
    expect(screen.queryByRole("button", { name: "Compare" })).toBeNull();
  });
});

describe("the stage, one look", () => {
  it("lays out its caption, its frame, then its notes", () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    view();
    putOnStage("Feed");
    const cell = tile("b");
    const caption = within(cell).getByText("Feed note");
    const frame = cell.querySelector("[data-look-frame]")!;
    const notes = cell.querySelector('[data-look-notes="b"]')!;
    expect(caption.compareDocumentPosition(frame) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(frame.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a page cut to what a picture holds says so under its frame; a page drawn whole says nothing", () => {
    store.doc = { sessionId: "p1", looks: [look("a", "Head"), look("b", "Long page", { page: "/att/b.html", pageHeight: 6212 })], picks: [] };
    view();
    putOnStage("Long page");
    expect(tile("b").querySelector("[data-page-cut]")!.textContent).toBe("Cut at 4,000px of 6,212px");
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    expect(onStage()).toBe("a");
    expect(document.querySelector("[data-page-cut]")).toBeNull();
  });

  it("a cut page that also runs live says how much its picture holds when the page does not load, beside Try again", async () => {
    store.doc = { sessionId: "p1", looks: [look("b", "Long page", { page: "/att/b.html", pageHeight: 6212, url: LIVE })], picks: [] };
    store.open = {};
    view();
    putOnStage("Long page");
    await flush();
    expect(tile("b").querySelector("[data-live-off]")!.textContent).toBe("Not running live here, cut at 4,000px of 6,212px");
  });

  it("← and → step through the looks in the strip's order, newest round first, and stop at the ends", () => {
    store.doc = { sessionId: "p1", looks: ROUNDS, picks: [] };
    view();
    putOnStage("Head, tighter");
    expect(onStage()).toBe("d");
    const group = screen.getByRole("group", { name: "Looks" });
    const strip = within(group);
    expect(strip.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["A, Head, tighter, round 2", "A, Head, round 1", "B, Feed, round 1", "C, Two modes, round 1"]);
    // The arrow caps stand beside the strip's group, not in it.
    expect(group.querySelector("kbd")).toBeNull();
    expect([...group.parentElement!.querySelectorAll("kbd")].map((k) => k.textContent)).toEqual(["←", "→"]);
    step("ArrowLeft");
    expect(onStage()).toBe("d");
    const steps = ["a", "b", "c", "c"].map((want) => {
      step("ArrowRight");
      return onStage() === want;
    });
    expect(steps).toEqual([true, true, true, true]);
    step("ArrowLeft");
    expect(onStage()).toBe("b");
    // A key with a modifier is another command's.
    fireEvent.keyDown(document.body, { key: "ArrowLeft", metaKey: true });
    expect(onStage()).toBe("b");
    // A press in the strip shows that look.
    fireEvent.click(strip.getByRole("button", { name: "A, Head, tighter, round 2" }));
    expect(onStage()).toBe("d");
  });

  it("brings the look on the stage into view in the strip", () => {
    const seen: string[] = [];
    const into = vi.fn(function (this: HTMLElement) {
      seen.push(this.getAttribute("aria-label") ?? "");
    });
    Element.prototype.scrollIntoView = into;
    try {
      store.doc = { sessionId: "p1", looks: THREE, picks: [] };
      view();
      putOnStage("Feed");
      step("ArrowRight");
      expect(seen).toEqual(["B, Feed", "C, Two modes"]);
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it("ignores the keys while focus is in a field", () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    view();
    putOnStage("Feed");
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Note on Feed" }), { key: "ArrowRight" });
    expect(onStage()).toBe("b");
  });

  it("ignores the keys while the stage is not on screen (inert, or hidden from the reader)", () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    view();
    putOnStage("Feed");
    const board = document.querySelector("[data-board]")!;
    board.setAttribute("inert", "");
    step("ArrowRight");
    expect(onStage()).toBe("b");
    board.removeAttribute("inert");
    board.setAttribute("aria-hidden", "true");
    step("ArrowRight");
    expect(onStage()).toBe("b");
    board.removeAttribute("aria-hidden");
    step("ArrowRight");
    expect(onStage()).toBe("c");
  });

  it("back from a look of a folded round, the focus is on that round's line", () => {
    store.doc = { sessionId: "p1", looks: ROUNDS, picks: [] };
    view();
    putOnStage("Head, tighter");
    // The strip leads with the newest round: one step on is a look of the first.
    step("ArrowRight");
    expect(["a", "b", "c"]).toContain(onStage());
    fireEvent.click(screen.getByRole("button", { name: "All looks" }));
    expect(document.querySelector("[data-stage]")).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('section[aria-label="Round 1"] button'));
  });

  it("the back press is named All looks and takes the focus on entry; back on the grid the focus is on the look he was on", () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    view();
    putOnStage("Feed");
    const back = screen.getByRole("button", { name: "All looks" });
    expect(document.activeElement).toBe(back);
    step("ArrowRight");
    fireEvent.click(back);
    expect(document.querySelector("[data-stage]")).toBeNull();
    expect(ids("[data-look]")).toHaveLength(3);
    expect(document.activeElement).toBe(within(tile("c")).getByRole("button", { name: "Open Two modes" }));
    putOnStage("Feed");
    fireEvent.keyDown(document.querySelector('[data-stage="one"]')!, { key: "Escape" });
    expect(document.querySelector("[data-stage]")).toBeNull();
    expect(document.activeElement).toBe(within(tile("b")).getByRole("button", { name: "Open Feed" }));
  });

  it("a look asked for before the view mounts opens on the stage, once", () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    requestLookStage("other", "a");
    requestLookStage("p1", "c");
    view();
    expect(onStage()).toBe("c");
    cleanup();
    view();
    expect(document.querySelector("[data-stage]")).toBeNull();
  });

  it("a look asked for while the view is already mounted opens on the stage at once", () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    view();
    act(() => requestLookStage("p1", "c"));
    expect(onStage()).toBe("c");
    // Taken: a later mount does not open it again.
    cleanup();
    view();
    expect(document.querySelector("[data-stage]")).toBeNull();
  });

  it("a request older than ten seconds is dropped", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    requestLookStage("p1", "c");
    vi.setSystemTime(1_000_000 + 10_001);
    view();
    expect(document.querySelector("[data-stage]")).toBeNull();
  });

  it("a look that leaves the doc takes the view back to the grid", () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    const { redraw } = view();
    putOnStage("Feed");
    expect(onStage()).toBe("b");
    store.doc = { sessionId: "p1", looks: [THREE[0], THREE[2]], picks: [] };
    redraw();
    expect(document.querySelector("[data-stage]")).toBeNull();
    expect(ids("[data-look]")).toEqual(["a", "c"]);
  });
});

describe("a narrow view", () => {
  it("a look he opens folds the chat that would lie over it", () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    wide(600);
    view();
    putOnStage("Feed");
    expect(setChatOpen).toHaveBeenCalledWith(false);
  });

  it("Compare folds it too, and a look asked for from elsewhere", () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    wide(600);
    view();
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(setChatOpen).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    act(() => requestLookStage("p1", "c"));
    expect(setChatOpen).toHaveBeenCalledTimes(2);
    expect(setChatOpen).toHaveBeenLastCalledWith(false);
  });

  it("a view that opens on an asked look folds the chat once it is drawn", () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    wide(600);
    requestLookStage("p1", "b");
    view();
    expect(onStage()).toBe("b");
    expect(setChatOpen).toHaveBeenCalledWith(false);
  });

  it("a wide view leaves the chat as it is", () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    wide(900);
    view();
    putOnStage("Feed");
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(setChatOpen).not.toHaveBeenCalled();
  });
});

describe("a look running live", () => {
  const SYSTEM: DesignSystem = {
    name: "Kobra",
    docs: [],
    sizes: [
      { name: "Wide", width: 1440, height: 900 },
      { name: "Tablet", width: 820, height: 1180 },
    ],
    themes: [
      { name: "Light", scheme: "light" },
      { name: "Dark", scheme: "dark", query: "theme=dark" },
    ],
  };
  const live = (system?: DesignSystem) => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    store.open = { [LIVE]: LIVE };
    if (system) store.catalog = { workspaces: [{ id: "w1", designSystem: system }], projects: [{ id: "proj", workspaceId: "w1" }] };
    standInLive();
    view(session({ projectId: "proj" }));
    putOnStage("Head");
  };
  const choices = (name: string) =>
    within(screen.getByRole("group", { name }))
      .getAllByRole("button")
      .map((b) => b.textContent);
  const loadingMark = () => screen.queryByRole("status", { name: "Loading the page" });

  it("asks a ticket for its address in the theme's scheme and makes the guest from it; the switches stand while it loads", async () => {
    live();
    // On its way: the switches, the spinner where the scale goes, and the picture standing in.
    expect(choices("Size")).toEqual(["Desktop", "Phone"]);
    expect(choices("Theme")).toEqual(["Light", "Dark"]);
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
    expect(loadingMark()).not.toBeNull();
    expect(within(document.querySelector<HTMLElement>("[data-live-loading]")!).getByRole("img", { name: "Head" })).toBeTruthy();
    await flush();
    expect(ticket).toHaveBeenCalledWith(LIVE, "light", "p1");
    expect(guests).toHaveLength(1);
    const guest = guests[0].el;
    expect(guest.getAttribute("src")).toBe(LIVE);
    expect(guest.getAttribute("partition")).toBe("look-live-5199");
    expect(tile("a").contains(guest)).toBe(true);
    // The frame is held to the height its place gives it.
    expect(document.querySelector<HTMLElement>("[data-live-frame]")!.getAttribute("style")).toContain("var(--frame-h, 100cqh)");
    await fire(guest, "did-finish-load");
    expect(loadingMark()).toBeNull();
    expect(document.querySelector("[data-live-loading]")).toBeNull();
    expect(choices("Size")).toEqual(["Desktop", "Phone"]);
    // A look with no address has none.
    step("ArrowRight");
    expect(onStage()).toBe("b");
    expect(screen.queryByRole("group", { name: "Size" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
    expect(ticket).toHaveBeenCalledTimes(1);
  });

  it("a live look with no picture stands in a bone while its page loads", async () => {
    const only = look("live", "Live only", { picture: undefined, thumb: undefined, url: "http://localhost:5199/l" });
    store.doc = { sessionId: "p1", looks: [only, THREE[1]], picks: [] };
    store.open = { "http://localhost:5199/l": "http://localhost:5199/l" };
    standInLive();
    view();
    putOnStage("Live only");
    const standIn = document.querySelector<HTMLElement>("[data-live-loading]")!;
    expect(standIn.querySelector("img")).toBeNull();
    expect(standIn.children).toHaveLength(1);
  });

  it("takes its sizes and themes from the workspace's design system; a theme with a query asks a new ticket for the address with it", async () => {
    live(SYSTEM);
    await flush();
    await fire(guestOf(LIVE), "did-finish-load");
    expect(choices("Size")).toEqual(["Wide", "Tablet"]);
    expect(choices("Theme")).toEqual(["Light", "Dark"]);
    fireEvent.click(within(screen.getByRole("group", { name: "Theme" })).getByRole("button", { name: "Dark" }));
    await flush();
    expect(ticket).toHaveBeenLastCalledWith("http://localhost:5199/a?theme=dark", "dark", "p1");
    expect(guests.map((guest) => guest.src)).toEqual([LIVE, "http://localhost:5199/a?theme=dark"]);
    // The first guest is gone from the frame.
    expect(guests[0].el.isConnected).toBe(false);
  });

  it("a theme without a query switches the page's scheme in place, with no new guest", async () => {
    live();
    await flush();
    const guest = guestOf(LIVE);
    await fire(guest, "dom-ready");
    await fire(guest, "did-finish-load");
    fireEvent.click(within(screen.getByRole("group", { name: "Theme" })).getByRole("button", { name: "Dark" }));
    await flush();
    expect(scheme).toHaveBeenCalledWith(7, "dark");
    expect(ticket).toHaveBeenCalledTimes(1);
    expect(guests).toHaveLength(1);
  });

  it("on dom-ready the guest is told its theme by its own id, the one it asked for too", async () => {
    live();
    await flush();
    const guest = guestOf(LIVE);
    expect(scheme).not.toHaveBeenCalled();
    await fire(guest, "dom-ready");
    expect(scheme).toHaveBeenCalledWith(7, "light");
    // Switched while the page was on its way: dom-ready tells the new one.
    scheme.mockClear();
    cleanup();
    guests.length = 0;
    live();
    await flush();
    fireEvent.click(within(screen.getByRole("group", { name: "Theme" })).getByRole("button", { name: "Dark" }));
    await fire(guestOf(LIVE), "dom-ready");
    expect(scheme).toHaveBeenLastCalledWith(7, "dark");
  });

  it("asks the ticket for the look's own thread, the one its notes are written on", async () => {
    store.doc = { sessionId: "proto-9", looks: THREE, picks: [] };
    store.open = { [LIVE]: LIVE };
    standInLive();
    view(session({ id: "proto-9" }));
    putOnStage("Head");
    await flush();
    expect(ticket).toHaveBeenCalledWith(LIVE, "light", "proto-9");
  });

  it("a refused ticket falls back to the picture with one plain line, the switches gone; Try again asks a new one", async () => {
    ticket.mockResolvedValueOnce({ ok: false, error: "No dev server of a thread is running on that port." } as never);
    live();
    await flush();
    expect(guests).toHaveLength(0);
    const off = document.querySelector<HTMLElement>("[data-live-off]")!;
    // The fence's own words are not his to read.
    expect(off.textContent).toBe("Its page didn't loadTry again");
    expect(off.closest("[data-look-place]")).not.toBeNull();
    expect(within(tile("a")).getByRole("img", { name: "Head" }).getAttribute("src")).toBe("data:/att/a.png");
    expect(screen.queryByRole("group", { name: "Size" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await flush();
    expect(ticket).toHaveBeenCalledTimes(2);
    expect(guests).toHaveLength(1);
    expect(document.querySelector("[data-live-off]")).toBeNull();
  });

  it("a live-only look whose ticket is refused says its server stopped, with Try again", async () => {
    const only = look("live", "Live only", { picture: undefined, thumb: undefined, url: "http://localhost:5199/l" });
    store.doc = { sessionId: "p1", looks: [only, THREE[1]], picks: [] };
    store.open = { "http://localhost:5199/l": "http://localhost:5199/l" };
    ticket.mockResolvedValueOnce({ ok: false, error: "No dev server of a thread is running on that port." } as never);
    standInLive();
    view();
    putOnStage("Live only");
    await flush();
    expect(ticket).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-live-off]")!.textContent).toBe("Its page didn't load" + "Try again");
    expect(within(tile("live")).getByText("No picture of this look")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await flush();
    expect(ticket).toHaveBeenCalledTimes(2);
  });

  it("a page that fails to load falls back to the picture; a load another replaced does not", async () => {
    live();
    await flush();
    const guest = guestOf(LIVE);
    await fire(guest, "did-fail-load", { errorCode: -3, isMainFrame: true });
    expect(document.querySelector("[data-live-off]")).toBeNull();
    await fire(guest, "did-fail-load", { errorCode: -105, isMainFrame: false });
    expect(document.querySelector("[data-live-off]")).toBeNull();
    await fire(guest, "did-fail-load", { errorCode: -105, isMainFrame: true });
    expect(document.querySelector("[data-live-off]")!.textContent).toMatch(/^Its page didn't load(Try again)?$/);
    expect(guest.isConnected).toBe(false);
  });

  it.each(["destroyed", "close", "render-process-gone"])("a guest that is %s falls back like a failed load", async (gone) => {
    live();
    await flush();
    const guest = guestOf(LIVE);
    await fire(guest, "did-finish-load");
    await fire(guest, gone);
    expect(document.querySelector("[data-live-off]")!.textContent).toMatch(/^Its page didn't load(Try again)?$/);
    expect(screen.queryByRole("group", { name: "Size" })).toBeNull();
  });

  it("a page that has not loaded within the wait falls back; one that loaded in time stays", async () => {
    vi.useFakeTimers();
    live();
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(guests).toHaveLength(1);
    await act(async () => void (await vi.advanceTimersByTimeAsync(LIVE_LOAD_MS - 1)));
    expect(document.querySelector("[data-live-off]")).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
    expect(document.querySelector("[data-live-off]")!.textContent).toContain("Its page didn't load");
    expect(LIVE_LOAD_MS).toBe(20_000);
    // Try again; this time the page loads before the wait is up.
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    await fire(guests[1].el, "did-finish-load");
    await act(async () => void (await vi.advanceTimersByTimeAsync(LIVE_LOAD_MS * 2)));
    expect(document.querySelector("[data-live-off]")).toBeNull();
  });

  it("an address off this computer's loopback never asks a ticket", async () => {
    store.doc = { sessionId: "p1", looks: [look("a", "Head", { url: "https://example.com/a" }), THREE[1]], picks: [] };
    store.open = { "https://example.com/a": "https://example.com/a" };
    standInLive();
    view();
    putOnStage("Head");
    await flush();
    expect(ticket).not.toHaveBeenCalled();
    // R1-O9: the reason alone; the frame shows the picture.
    expect(document.querySelector("[data-live-off]")!.textContent).toBe("Not running live here");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Size" })).toBeNull();
  });

  it("in compare, one page's scroll moves the others and never itself", async () => {
    const B = "http://localhost:5199/b";
    store.doc = { sessionId: "p1", looks: [THREE[0], look("b", "Feed", { url: B }), THREE[2]], picks: [] };
    store.open = { [LIVE]: LIVE, [B]: B };
    standInLive();
    view();
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    await flush();
    expect(guests.map((guest) => guest.src).sort()).toEqual([LIVE, B]);
    const at = { path: null, x: 0, y: 0.5 };
    await fire(guestOf(LIVE), "ipc-message", { channel: "look:scroll", args: [at] });
    expect(guestOf(B).send).toHaveBeenCalledWith("look:scroll-to", at);
    expect(guestOf(LIVE).send).not.toHaveBeenCalled();
  });
});

describe("his notes", () => {
  // The looks as the host has them, each with its revision: a point is a pin only on the picture it was placed on.
  const PINNED = THREE.map((each) => ({ ...each, rev: "r1" }));
  const NOTES: LookNote[] = [
    note("n1", "b", "Tighter rows"),
    note("n2", "b", "This gap", { point: { x: 0.5, y: 0.5 }, sentAt: 5, rev: "r1" }),
    note("n3", "b", "The save button", { point: { x: 0.2, y: 0.3, what: 'the button "Save"' }, size: "Phone", theme: "Dark", rev: "r1" }),
    note("n4", "a", "Bigger"),
  ];
  const field = (title: string) => screen.getByRole("textbox", { name: `Note on ${title}` }) as HTMLInputElement;
  const write = (title: string, text: string) => fireEvent.change(field(title), { target: { value: text } });
  const type = (title: string, text: string) => {
    write(title, text);
    fireEvent.keyDown(field(title), { key: "Enter" });
  };
  const box = (el: Element, rect: { left: number; top: number; width: number; height: number }) => {
    (el as HTMLElement).getBoundingClientRect = () => ({ ...rect, x: rect.left, y: rect.top, right: rect.left + rect.width, bottom: rect.top + rect.height, toJSON: () => ({}) });
  };
  /** A press with the pointer (a press by key has no `detail`). */
  const press = (el: Element, x: number, y: number) => fireEvent.click(el, { clientX: x, clientY: y, detail: 1 });
  const pointToggle = () => screen.queryByRole("button", { name: "Note on a point" });

  it("a note written on the stage is kept with the look; the field is read-only while it is kept, keeps its focus and clears", async () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    let settle!: () => void;
    store.note.mockReturnValueOnce(new Promise<void>((resolve) => (settle = resolve)));
    view();
    putOnStage("Feed");
    field("Feed").focus();
    type("Feed", "  Wider column ");
    expect(store.note).toHaveBeenCalledWith("box", "p1", "b", { text: "Wider column" });
    expect(field("Feed").readOnly).toBe(true);
    expect(field("Feed").disabled).toBe(false);
    expect(document.activeElement).toBe(field("Feed"));
    await act(async () => void settle());
    await flush();
    expect(field("Feed").value).toBe("");
    expect(field("Feed").readOnly).toBe(false);
    expect(document.activeElement).toBe(field("Feed"));
    // Nothing to keep: no ask.
    type("Feed", "   ");
    expect(store.note).toHaveBeenCalledTimes(1);
  });

  it("a draft is the look's own: stepping away and back keeps it, and Enter never keeps it on another look", async () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    view();
    putOnStage("Feed");
    write("Feed", "Draft for Feed");
    step("ArrowRight");
    expect(onStage()).toBe("c");
    expect(field("Two modes").value).toBe("");
    fireEvent.keyDown(field("Two modes"), { key: "Enter" });
    expect(store.note).not.toHaveBeenCalled();
    type("Two modes", "On C");
    expect(store.note).toHaveBeenCalledWith("box", "p1", "c", { text: "On C" });
    await flush();
    step("ArrowLeft");
    expect(onStage()).toBe("b");
    expect(field("Feed").value).toBe("Draft for Feed");
    expect(store.note).toHaveBeenCalledTimes(1);
  });

  it("a note on a live look names the size and theme it was made in", async () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    store.open = { [LIVE]: LIVE };
    standInLive();
    view();
    putOnStage("Head");
    await flush();
    await fire(guests[0].el, "did-finish-load");
    type("Head", "Loaded");
    expect(store.note).toHaveBeenLastCalledWith("box", "p1", "a", { text: "Loaded", size: "Desktop", theme: "Light" });
  });

  it("a note on a point: the toggle, a press on the frame, the pending line and pin, then Enter sends the point", async () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    view();
    putOnStage("Feed");
    expect(screen.queryByRole("button", { name: "Place a note on Feed" })).toBeNull();
    fireEvent.click(pointToggle()!);
    const over = screen.getByRole("button", { name: "Place a note on Feed" });
    // Pointing, the picture takes no press of its own.
    expect(screen.queryByRole("button", { name: "Open Feed" })).toBeNull();
    box(over, { left: 100, top: 50, width: 400, height: 200 });
    press(over, 200, 100);
    await flush();
    expect(document.querySelector("[data-note-pending]")!.textContent).toBe("At this point");
    expect(document.querySelectorAll("[data-note-pin]")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Place a note on Feed" })).toBeNull();
    type("Feed", "Too much room");
    expect(store.note).toHaveBeenCalledWith("box", "p1", "b", { text: "Too much room", point: { x: 0.25, y: 0.25 } });
    await flush();
    expect(document.querySelector("[data-note-pending]")).toBeNull();
  });

  it("a point placed, then the look pinned again while he writes: the draft keeps its words and its picture, the pin goes, and its line says it is of the earlier picture (I R5-S4)", async () => {
    store.doc = { sessionId: "p1", looks: PINNED, picks: [] };
    const { redraw } = view();
    putOnStage("Feed");
    fireEvent.click(pointToggle()!);
    const over = screen.getByRole("button", { name: "Place a note on Feed" });
    box(over, { left: 100, top: 50, width: 400, height: 200 });
    press(over, 200, 100);
    await flush();
    write("Feed", "Too much room");
    expect(document.querySelectorAll("[data-note-pin]")).toHaveLength(1);
    // The thread pins Feed again under its title: a new picture, the same look.
    const again = PINNED.map((each) => (each.id === "b" ? { ...each, rev: "r2", picture: "/att/b2.png" } : each));
    store.doc = { sessionId: "p1", looks: again, picks: [] };
    redraw();
    expect(field("Feed").value).toBe("Too much room");
    expect(document.querySelectorAll("[data-note-pin]")).toHaveLength(0);
    expect(document.querySelector("[data-note-pending]")!.textContent).toBe("Earlier picture, at this point");
    fireEvent.keyDown(field("Feed"), { key: "Enter" });
    expect(store.note).toHaveBeenCalledWith("box", "p1", "b", { text: "Too much room", point: { x: 0.25, y: 0.25 }, rev: "r1" });
    // Kept, it is no pin on the new picture either, and its line says why.
    store.doc = { sessionId: "p1", looks: again, picks: [], notes: [note("n1", "b", "Too much room", { point: { x: 0.25, y: 0.25 }, rev: "r1" })] };
    await flush();
    redraw();
    expect(document.querySelectorAll("[data-note-pin]")).toHaveLength(0);
    expect(document.querySelector('[data-note="n1"]')!.textContent).toContain("Earlier picture");
  });

  it("a press by key places the point at the middle of the look", async () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    view();
    putOnStage("Feed");
    fireEvent.click(pointToggle()!);
    const over = screen.getByRole("button", { name: "Place a note on Feed" });
    box(over, { left: 100, top: 50, width: 400, height: 200 });
    fireEvent.click(over, { clientX: 100, clientY: 50, detail: 0 });
    await flush();
    type("Feed", "Middle");
    expect(store.note).toHaveBeenCalledWith("box", "p1", "b", { text: "Middle", point: { x: 0.5, y: 0.5 } });
  });

  it("Note on a point is offered only where the look can take a point", async () => {
    // A picture that is not running: yes.
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    view();
    putOnStage("Feed");
    expect(pointToggle()).not.toBeNull();
    // A picture that could not be read, not running: no.
    store.gone = new Set(["/att/c.png"]);
    step("ArrowRight");
    expect(onStage()).toBe("c");
    expect(pointToggle()).toBeNull();
    cleanup();
    store.gone = new Set();
    // A live page: only once it has loaded.
    store.open = { [LIVE]: LIVE };
    standInLive();
    view();
    putOnStage("Head");
    await flush();
    expect(pointToggle()).toBeNull();
    await fire(guests[0].el, "did-finish-load");
    expect(pointToggle()).not.toBeNull();
  });

  it("a look whose picture is gone and does not run takes no point", () => {
    store.doc = { sessionId: "p1", looks: [look("a", "Head", { url: "https://example.com/a" }), THREE[1]], picks: [] };
    store.gone = new Set(["/att/a.png"]);
    view();
    putOnStage("Head");
    expect(document.querySelector("[data-live-off]")).not.toBeNull();
    expect(pointToggle()).toBeNull();
  });

  it("on a live page the point says what stands there, and keeps the view it was placed in", async () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    store.open = { [LIVE]: LIVE };
    standInLive();
    view();
    putOnStage("Head");
    await flush();
    const guest = guests[0].el;
    await fire(guest, "did-finish-load");
    fireEvent.click(pointToggle()!);
    const over = screen.getByRole("button", { name: "Place a note on Head" });
    box(over, { left: 0, top: 0, width: 400, height: 200 });
    press(over, 100, 150);
    const asked = guest.send.mock.calls.find(([channel]) => channel === "look:what")!;
    expect(asked.slice(2)).toEqual([0.25, 0.75]);
    await fire(guest, "ipc-message", { channel: "look:what", args: [asked[1], 'the button "Save"'] });
    await flush();
    expect(document.querySelector("[data-note-pending]")!.textContent).toBe('At the button "Save"');
    expect(document.querySelectorAll("[data-live-frame] [data-note-pin]")).toHaveLength(1);
    // He switches size before he writes: the note is of the view its point was placed in, the line names that view,
    // and its pin is not drawn over a page laid out anew.
    fireEvent.click(within(screen.getByRole("group", { name: "Size" })).getByRole("button", { name: "Phone" }));
    expect(document.querySelector("[data-note-pending]")!.textContent).toBe('At the button "Save", Desktop, Light');
    expect(document.querySelectorAll("[data-live-frame] [data-note-pin]")).toHaveLength(0);
    type("Head", "Make it primary");
    expect(store.note).toHaveBeenCalledWith("box", "p1", "a", { text: "Make it primary", point: { x: 0.25, y: 0.75, what: 'the button "Save"' }, size: "Desktop", theme: "Light" });
  });

  it("a note kept late lets go of its own point alone: a second point placed on the same look while it saves stays", async () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    let settle!: () => void;
    store.note.mockReturnValueOnce(new Promise<void>((resolve) => (settle = resolve)));
    view();
    putOnStage("Feed");
    fireEvent.click(pointToggle()!);
    let over = screen.getByRole("button", { name: "Place a note on Feed" });
    box(over, { left: 0, top: 0, width: 100, height: 100 });
    press(over, 10, 10);
    await flush();
    type("Feed", "First");
    expect(store.note).toHaveBeenCalledWith("box", "p1", "b", { text: "First", point: { x: 0.1, y: 0.1 } });
    // While it saves he places another point.
    fireEvent.click(pointToggle()!);
    over = screen.getByRole("button", { name: "Place a note on Feed" });
    box(over, { left: 0, top: 0, width: 100, height: 100 });
    press(over, 90, 90);
    await flush();
    await act(async () => void settle());
    await flush();
    expect(document.querySelector("[data-note-pending]")).not.toBeNull();
    const pins = [...document.querySelectorAll<HTMLElement>("[data-note-pin]")];
    expect(pins.map((pin) => pin.style.left)).toEqual(["90%"]);
    type("Feed", "Second");
    expect(store.note).toHaveBeenLastCalledWith("box", "p1", "b", { text: "Second", point: { x: 0.9, y: 0.9 } });
  });

  it("a note on one look kept late does not let go of a point placed since on another look", async () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    let settle!: () => void;
    store.note.mockReturnValueOnce(new Promise<void>((resolve) => (settle = resolve)));
    view();
    putOnStage("Feed");
    fireEvent.click(pointToggle()!);
    let over = screen.getByRole("button", { name: "Place a note on Feed" });
    box(over, { left: 0, top: 0, width: 100, height: 100 });
    press(over, 10, 10);
    await flush();
    type("Feed", "On Feed");
    // He steps to Two modes and places a point there before Feed's note is kept.
    fireEvent.click(within(screen.getByRole("group", { name: "Looks" })).getByRole("button", { name: "C, Two modes" }));
    expect(onStage()).toBe("c");
    fireEvent.click(pointToggle()!);
    over = screen.getByRole("button", { name: "Place a note on Two modes" });
    box(over, { left: 0, top: 0, width: 100, height: 100 });
    press(over, 50, 20);
    await flush();
    expect(document.querySelector("[data-note-pending]")).not.toBeNull();
    await act(async () => void settle());
    await flush();
    expect(document.querySelector("[data-note-pending]")).not.toBeNull();
    type("Two modes", "On C");
    expect(store.note).toHaveBeenLastCalledWith("box", "p1", "c", { text: "On C", point: { x: 0.5, y: 0.2 } });
  });

  it("Escape while pointing or with a point pending lets go of the point and stays, wherever the focus is on the stage", async () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    view();
    putOnStage("Feed");
    const stage = document.querySelector('[data-stage="one"]')!;
    fireEvent.click(pointToggle()!);
    expect(screen.getByRole("button", { name: "Place a note on Feed" })).toBeTruthy();
    // Pointing, with the focus on the back press: Escape lets go of pointing alone.
    fireEvent.keyDown(screen.getByRole("button", { name: "All looks" }), { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Place a note on Feed" })).toBeNull();
    expect(onStage()).toBe("b");
    fireEvent.click(pointToggle()!);
    const over = screen.getByRole("button", { name: "Place a note on Feed" });
    box(over, { left: 0, top: 0, width: 100, height: 100 });
    press(over, 50, 50);
    await flush();
    expect(document.querySelector("[data-note-pending]")).not.toBeNull();
    fireEvent.keyDown(stage, { key: "Escape" });
    expect(document.querySelector("[data-note-pending]")).toBeNull();
    expect(document.querySelectorAll("[data-note-pin]")).toHaveLength(0);
    expect(onStage()).toBe("b");
    // The next Escape is the board's.
    fireEvent.keyDown(field("Feed"), { key: "Escape" });
    expect(document.querySelector("[data-stage]")).toBeNull();
  });

  it("lists each note with its number and facts, pins a pointed one only in its own view, and offers Remove on the unsent", () => {
    store.doc = { sessionId: "p1", looks: PINNED, picks: [], notes: NOTES };
    view();
    putOnStage("Feed");
    const rows = [...document.querySelectorAll<HTMLElement>("[data-note]")];
    expect(rows.map((row) => row.getAttribute("data-note"))).toEqual(["n1", "n2", "n3"]);
    expect(rows[0].textContent).toBe("1Tighter rows");
    expect(rows[1].textContent).toBe("2This gapSent");
    expect(rows[2].textContent).toContain('The button "Save", Phone, Dark');
    // On the picture: the point made on the picture; the one made at the phone size is not this view's.
    const pins = [...document.querySelectorAll("[data-note-pin]")];
    expect(pins.map((pin) => pin.textContent)).toEqual(["2"]);
    expect((pins[0] as HTMLElement).style.left).toBe("50%");
    expect(screen.getByRole("button", { name: "Remove note 1" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove note 2" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove note 3" }));
    expect(store.remove).toHaveBeenCalledWith("box", "p1", "n3");
  });

  it("on a live page a pin stands only at the size and in the theme it was made in", async () => {
    const pointed = [note("p1", "a", "Here", { point: { x: 0.4, y: 0.4 }, size: "Desktop", theme: "Light", rev: "r1" }), note("p2", "a", "On the picture", { point: { x: 0.1, y: 0.1 }, rev: "r1" })];
    store.doc = { sessionId: "p1", looks: PINNED, picks: [], notes: pointed };
    store.open = { [LIVE]: LIVE };
    standInLive();
    view();
    putOnStage("Head");
    await flush();
    await fire(guests[0].el, "did-finish-load");
    const pins = () => [...document.querySelectorAll("[data-note-pin]")].map((pin) => pin.textContent);
    expect(pins()).toEqual(["1"]);
    fireEvent.click(within(screen.getByRole("group", { name: "Theme" })).getByRole("button", { name: "Dark" }));
    expect(pins()).toEqual([]);
    fireEvent.click(within(screen.getByRole("group", { name: "Theme" })).getByRole("button", { name: "Light" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Size" })).getByRole("button", { name: "Phone" }));
    expect(pins()).toEqual([]);
  });

  it("a key that may not note reads the notes, with no field and no Remove", () => {
    store.doc = { sessionId: "p1", looks: PINNED, picks: [], notes: NOTES };
    store.mayNote = false;
    view();
    putOnStage("Feed");
    expect(document.querySelectorAll("[data-note]")).toHaveLength(3);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove note/ })).toBeNull();
    expect(pointToggle()).toBeNull();
    // A look with no notes has no notes press for this key.
    fireEvent.click(screen.getByRole("button", { name: "All looks" }));
    expect(within(tile("c")).queryByRole("button", { name: /Note/ })).toBeNull();
    expect(within(tile("b")).getByRole("button", { name: "3 notes on Feed" })).toBeTruthy();
  });

  it("in the grid, a caption's notes press opens the same list and field", async () => {
    store.doc = { sessionId: "p1", looks: PINNED, picks: [], notes: NOTES };
    view();
    expect(within(tile("c")).getByRole("button", { name: "Note on Two modes" }).textContent).toBe("");
    const notesPress = within(tile("b")).getByRole("button", { name: "3 notes on Feed" });
    expect(notesPress.textContent).toBe("3");
    expect(within(tile("a")).getByRole("button", { name: "1 note on Head" })).toBeTruthy();
    fireEvent.click(notesPress);
    await flush();
    const notes = document.querySelector<HTMLElement>('[data-look-notes="b"]')!;
    expect([...notes.querySelectorAll("[data-note]")].map((row) => row.getAttribute("data-note"))).toEqual(["n1", "n2", "n3"]);
    type("Feed", "From the grid");
    expect(store.note).toHaveBeenCalledWith("box", "p1", "b", { text: "From the grid" });
  });

  it("in compare, each caption has its notes press", async () => {
    store.doc = { sessionId: "p1", looks: PINNED, picks: [], notes: NOTES };
    view();
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    const column = (id: string) => within(document.querySelector<HTMLElement>(`[data-stage="compare"] section[data-look="${id}"]`)!);
    expect(column("a").getByRole("button", { name: "1 note on Head" })).toBeTruthy();
    fireEvent.click(column("b").getByRole("button", { name: "3 notes on Feed" }));
    await flush();
    type("Feed", "From compare");
    expect(store.note).toHaveBeenCalledWith("box", "p1", "b", { text: "From compare" });
  });

  // A note names a size and theme only when its own look runs live (pass 2's bugs, fixed).
  it("in compare, a note on a picture beside a live look names no size or theme", async () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    store.open = { [LIVE]: LIVE };
    standInLive();
    view();
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    await flush();
    await fire(guestOf(LIVE), "did-finish-load");
    fireEvent.click(screen.getByRole("button", { name: "Note on Feed" }));
    await flush();
    type("Feed", "On the picture");
    expect(store.note).toHaveBeenCalledWith("box", "p1", "b", { text: "On the picture" });
  });

  it("a note written while the page is still loading names no size or theme", async () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    store.open = { [LIVE]: LIVE };
    standInLive();
    view();
    putOnStage("Head");
    await flush();
    type("Head", "While loading");
    expect(store.note).toHaveBeenLastCalledWith("box", "p1", "a", { text: "While loading" });
  });

  it("Escape in a notes popover shuts the popover and leaves compare standing", async () => {
    store.doc = { sessionId: "p1", looks: PINNED, picks: [], notes: NOTES };
    view();
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    fireEvent.click(screen.getByRole("button", { name: "3 notes on Feed" }));
    await flush();
    fireEvent.keyDown(field("Feed"), { key: "Escape" });
    await flush();
    expect(screen.queryByRole("textbox", { name: "Note on Feed" })).toBeNull();
    expect(document.querySelector('[data-stage="compare"]')).not.toBeNull();
  });

  it("Send notes stands in the header while notes are unsent, the state line still under the title, sends once, and says why when it fails", async () => {
    store.doc = { sessionId: "p1", looks: PINNED, picks: [], notes: NOTES };
    let settle!: () => void;
    store.send.mockReturnValueOnce(new Promise<void>((resolve) => (settle = resolve)));
    view();
    // The state line keeps its place under the title: the header is the same height with a note waiting as without, so the looks do not move for a note.
    expect(document.querySelector("[data-detail]")!.textContent).toBe("Showing you 3 looks");
    // Compare never leaves the header, with notes waiting or not: he saves notes look by look and compares between.
    // Under 22rem Send notes is the controls' 28px square, its words its name still.
    expect(screen.getByRole("button", { name: "Compare" }).className).not.toContain("hidden");
    expect(screen.getByRole("button", { name: "Send 3 notes" }).className.split(/\s+/)).toEqual(expect.arrayContaining(["@max-[22rem]/header:size-7", "@max-[22rem]/header:px-0"]));
    const send = screen.getByRole("button", { name: "Send 3 notes" });
    fireEvent.click(send);
    expect(store.send).toHaveBeenCalledWith("box", "p1");
    expect(send.getAttribute("aria-busy")).toBe("true");
    // Under 22rem the glyph is all he sees of the button: while the notes go it is the spinner, never the still arrow.
    const glyph = send.querySelector("[data-send-glyph]")!;
    expect(glyph.className.split(/\s+/)).toEqual(expect.arrayContaining(["hidden", "@max-[22rem]/header:inline-flex"]));
    expect(glyph.querySelector('[data-slot="spinner"]')).not.toBeNull();
    fireEvent.click(send);
    expect(store.send).toHaveBeenCalledTimes(1);
    await act(async () => void settle());
    expect(send.getAttribute("aria-busy")).toBeNull();
    expect(send.querySelector("[data-send-glyph] [data-slot=spinner]")).toBeNull();
    expect(send.querySelector("[data-send-glyph] svg")).not.toBeNull();
    store.send.mockRejectedValueOnce(new Error("the box is away"));
    fireEvent.click(send);
    await flush();
    expect(failed).toHaveBeenCalledWith("send your notes to", "Menu looks", expect.any(Error));
  });

  it("Send note names one; no unsent note, or a key that may not note, has none and keeps the state line", () => {
    store.doc = { sessionId: "p1", looks: PINNED, picks: [], notes: [NOTES[0], NOTES[1]] };
    view();
    expect(screen.getByRole("button", { name: "Send note" })).toBeTruthy();
    cleanup();
    store.doc = { sessionId: "p1", looks: PINNED, picks: [], notes: [NOTES[1]] };
    view();
    expect(screen.queryByRole("button", { name: /^Send/ })).toBeNull();
    expect(document.querySelector("[data-detail]")!.textContent).toBe("Showing you 3 looks");
    expect(screen.getByRole("button", { name: "Compare" }).className).not.toContain("hidden");
    cleanup();
    store.doc = { sessionId: "p1", looks: PINNED, picks: [], notes: NOTES };
    store.mayNote = false;
    view();
    expect(screen.queryByRole("button", { name: /^Send/ })).toBeNull();
    expect(document.querySelector("[data-detail]")!.textContent).toBe("Showing you 3 looks");
  });
});

describe("the Prototypes press", () => {
  it("opens the project's Prototypes page on the thread's host", () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    view(session({ projectId: "proj" }));
    fireEvent.click(screen.getByRole("button", { name: "Prototypes" }));
    expect(openPrototypes).toHaveBeenCalledWith({ projectId: "proj", environmentId: "box" });
  });

  it("is absent for a thread with no project", () => {
    store.doc = { sessionId: "p1", looks: THREE, picks: [] };
    view();
    expect(screen.queryByRole("button", { name: "Prototypes" })).toBeNull();
  });
});
