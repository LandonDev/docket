// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Look, ThreadLooks } from "@shared/looks";
import type { Session } from "../../lib/session";

const store: { doc: ThreadLooks | undefined; build: ReturnType<typeof vi.fn>; open: Record<string, string | null>; may: boolean; held: string | null } = {
  doc: undefined,
  build: vi.fn(),
  open: {},
  may: true,
  held: null,
};
vi.mock("../../lib/looks", () => ({
  useLooks: () => store.doc,
  buildLook: (...args: unknown[]) => store.build(...args),
  useLookOpenUrl: (url: string | undefined) => (url ? (store.open[url] ?? null) : null),
  useLookImage: (_env: string, path: string | undefined) => (path ? { src: `data:${path}`, state: "ready" } : { src: null, state: "failed" }),
}));
vi.mock("../../lib/linkMayCore", () => ({ useLinkMay: () => store.may }));
vi.mock("../../lib/connection/degraded", () => ({ useHostHeld: () => store.held }));
const lightbox = vi.fn();
vi.mock("../../chrome/lightboxStore", () => ({ openLightbox: (...args: unknown[]) => lightbox(...args) }));
const opened = vi.fn();
vi.mock("../../lib/devPorts", () => ({ openUrl: (url: string) => opened(url) }));
const failed = vi.fn();
vi.mock("../../lib/threadActionToast", () => ({ actionFailed: (...args: unknown[]) => failed(...args) }));
vi.mock("../../lib/chatFold", () => ({ useChatFold: () => [true, () => {}, false] }));
vi.mock("./chatSlots", () => ({ heldRowOf: () => null }));
vi.mock("./SplitShell", () => ({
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

import { PrototypeView } from "./PrototypeView";

const look = (id: string, title: string, over: Partial<Look> = {}): Look => ({ id, round: 1, title, note: `${title} note`, picture: `/att/${id}.png`, thumb: `/att/${id}.thumb.png`, at: 1, ...over });
const THREE: Look[] = [look("a", "Head", { url: "http://localhost:5199/a" }), look("b", "Feed"), look("c", "Two modes")];

const session = (over: Partial<Session> = {}): Session => ({ id: "p1", environmentId: "box", title: "Menu looks", cwd: "/repo", threadType: "prototype", status: "idle", blocks: [], ...over }) as unknown as Session;
const onOpenSession = vi.fn();
const view = (s: Session = session()) =>
  render(<PrototypeView {...({ session: s, renderChat: () => <div data-chat />, onOpenFile: () => {}, onOpenDiff: () => {}, onOpenSession } as unknown as Parameters<typeof PrototypeView>[0])} />);

const tile = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-look="${id}"]`)!;
const flush = () => act(async () => void (await Promise.resolve()));

afterEach(() => {
  cleanup();
  store.doc = undefined;
  store.build = vi.fn();
  store.open = {};
  store.may = true;
  store.held = null;
  for (const mock of [lightbox, opened, failed, onOpenSession]) mock.mockReset();
});

describe("PrototypeView", () => {
  it("is the chat alone until a look is pinned", () => {
    view();
    expect(document.querySelector("[data-board]")).toBeNull();
    expect(document.querySelector("[data-chat]")).not.toBeNull();
    cleanup();
    store.doc = { sessionId: "p1", looks: [], pick: null };
    view();
    expect(document.querySelector("[data-board]")).toBeNull();
  });

  it("shows the looks side by side with their letters, titles and the one line each, under the thread's title and its state", () => {
    store.doc = { sessionId: "p1", looks: THREE, pick: null };
    view();
    expect(document.querySelector("[data-title]")!.textContent).toBe("Menu looks");
    expect(document.querySelector("[data-detail]")!.textContent).toBe("Showing you 3 looks");
    expect([...document.querySelectorAll("[data-look]")].map((el) => el.getAttribute("data-look"))).toEqual(["a", "b", "c"]);
    expect(tile("b").textContent).toContain("B");
    expect(tile("b").textContent).toContain("Feed");
    expect(tile("b").textContent).toContain("Feed note");
    expect(within(tile("b")).getByRole("img", { name: "Feed" }).getAttribute("src")).toBe("data:/att/b.png");
    // One round needs no heading.
    expect(screen.queryByText("Round 1")).toBeNull();
  });

  it("lists rounds newest first, each under its name, and letters each round from A", () => {
    store.doc = { sessionId: "p1", looks: [...THREE, look("d", "Head, tighter", { round: 2 })], pick: null };
    view();
    expect([...document.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["Round 2", "Round 1"]);
    expect([...document.querySelectorAll("[data-look]")].map((el) => el.getAttribute("data-look"))).toEqual(["d", "a", "b", "c"]);
    expect(tile("d").textContent).toContain("A");
    expect(document.querySelector("[data-detail]")!.textContent).toBe("Showing you 1 look");
  });

  it("Build this starts the build for that look, holds the other presses while it starts, and says why when it fails", async () => {
    store.doc = { sessionId: "p1", looks: THREE, pick: null };
    let settle!: (value: unknown) => void;
    let refuse!: (err: Error) => void;
    store.build.mockReturnValueOnce(new Promise((resolve, reject) => ((settle = resolve), (refuse = reject))));
    view();
    const press = within(tile("b")).getByRole("button", { name: "Build this" });
    fireEvent.click(press);
    expect(store.build).toHaveBeenCalledWith("box", "p1", "b");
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
    store.doc = { sessionId: "p1", looks: THREE, pick: { lookId: "b", threadId: "build-1", at: 2 } };
    view();
    expect(document.querySelector("[data-detail]")!.textContent).toBe("Feed picked");
    expect(tile("b").getAttribute("data-picked")).toBe("true");
    expect(within(tile("b")).queryByRole("button", { name: "Build this" })).toBeNull();
    fireEvent.click(within(tile("b")).getByRole("button", { name: "Open build" }));
    expect(onOpenSession).toHaveBeenCalledWith("build-1");
    expect(within(tile("a")).getByRole("button", { name: "Build this" })).toBeTruthy();
  });

  it("a key that may not start a thread sees no Build this; a host out of reach holds it", () => {
    store.doc = { sessionId: "p1", looks: THREE, pick: null };
    store.may = false;
    view();
    expect(screen.queryByRole("button", { name: "Build this" })).toBeNull();
    cleanup();
    store.may = true;
    store.held = "The box is offline";
    view();
    expect((within(tile("a")).getByRole("button", { name: "Build this" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("a press on a picture opens it whole among its round's pictures", () => {
    store.doc = { sessionId: "p1", looks: [THREE[0], look("live", "Live only", { picture: undefined, thumb: undefined, url: "http://localhost:5199/l" }), THREE[2]], pick: null };
    view();
    fireEvent.click(within(tile("c")).getByRole("button", { name: "Open Two modes" }));
    expect(lightbox).toHaveBeenCalledTimes(1);
    const [items, index] = lightbox.mock.calls[0] as [{ path: string; name: string; environmentId: string }[], number];
    expect(items).toEqual([
      { environmentId: "box", name: "Head", path: "/att/a.png" },
      { environmentId: "box", name: "Two modes", path: "/att/c.png" },
    ]);
    expect(index).toBe(1);
    // A look with no picture says so and has no press to open one.
    expect(tile("live").textContent).toContain("Runs live");
    expect(within(tile("live")).queryByRole("button", { name: "Open Live only" })).toBeNull();
  });

  it("Open live opens the address where it runs here, and is held while its server is not up", () => {
    store.doc = { sessionId: "p1", looks: THREE, pick: null };
    store.open = { "http://localhost:5199/a": "http://localhost:5200/a" };
    view();
    fireEvent.click(within(tile("a")).getByRole("button", { name: "Open Head live" }));
    expect(opened).toHaveBeenCalledWith("http://localhost:5200/a");
    // A look with no live address has no such press.
    expect(within(tile("b")).queryByRole("button", { name: "Open Feed live" })).toBeNull();
    cleanup();
    store.open = {};
    view();
    expect((within(tile("a")).getByRole("button", { name: "Open Head live" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Compare sets the first two looks side by side, the strip adds and removes looks, and Escape goes back to them all", () => {
    store.doc = { sessionId: "p1", looks: THREE, pick: null };
    view();
    const toggle = screen.getByRole("button", { name: "Compare" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(toggle);
    const stage = document.querySelector<HTMLElement>("[data-compare]")!;
    const compared = () => [...stage.querySelectorAll("section[data-look]")].map((el) => el.getAttribute("data-look"));
    expect(compared()).toEqual(["a", "b"]);
    const strip = within(screen.getByRole("group", { name: "Looks to compare" }));
    expect(strip.getByRole("button", { name: "A, Head" }).getAttribute("aria-pressed")).toBe("true");
    expect(strip.getByRole("button", { name: "C, Two modes" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(strip.getByRole("button", { name: "C, Two modes" }));
    expect(compared()).toEqual(["a", "b", "c"]);
    fireEvent.click(strip.getByRole("button", { name: "A, Head" }));
    expect(compared()).toEqual(["b", "c"]);
    // Each compared look keeps its Build this.
    expect(within(stage.querySelector<HTMLElement>('section[data-look="c"]')!).getByRole("button", { name: "Build this" })).toBeTruthy();
    fireEvent.keyDown(stage, { key: "Escape" });
    expect(document.querySelector("[data-compare]")).toBeNull();
    expect(screen.getByRole("button", { name: "Compare" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("one look has nothing to compare with", () => {
    store.doc = { sessionId: "p1", looks: THREE.slice(0, 1), pick: null };
    view();
    expect(screen.queryByRole("button", { name: "Compare" })).toBeNull();
  });
});
