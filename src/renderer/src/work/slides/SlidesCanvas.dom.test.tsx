// @vitest-environment jsdom
/**
 * The slides kind in the real canvas pane, with a host that keeps one deck's
 * view and pages of words in place of pdf.js: a 12-slide deck in the strip,
 * an agent's revision stepped from the bar slide by slide, a move shown
 * where it lands and where it leaves, the notes, a shape asked about, the
 * PowerPoint switch, and a deck with no picture.
 *
 * The `registry` here is a fake whose `linkOf` answers any name, so a wrong host name passes in this file:
 * powerpoint.dom.test.tsx holds the names against the real registry.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeckShape, DeckView } from "@shared/contract-work-slides";
import type { CanvasItem } from "@shared/work";
import { KEYNOTE_EXPORT } from "@shared/work/slideFormats";
import { openMenus } from "../../chrome/menuRows";
import { defineChunk } from "../../lib/lazyChunk";
import { CANVAS } from "../canvas/registry";
import { canvasItem, fakeHost } from "../canvas/testkit";
import type { CanvasBodyProps, CanvasKindDef } from "../canvas/kind";
import { fakeDoc, fakeEngine } from "../pdf/testkit";
import type { PdfDoc } from "../pdf/engine";
import { changeIndex, freePage, renderDetail, slideOfChange, stageWidth } from "./SlidesCanvas";
import { RENDER_CHANGED } from "./deck";
import { forgetPowerPoint } from "./powerpoint";
import { change, deckView, fakeDeckHost, slide } from "./testkit";

const host = vi.hoisted(() => ({
  current: null as ReturnType<typeof import("../canvas/testkit").fakeHost> | null,
  pushes: new Set<(push: never) => void>(),
  opens: new Set<() => void>(),
  /** The office pillar's answers: PowerPoint on the deck's computer, the switch, "In PowerPoint". */
  office: { powerpoint: true, present: false, calls: [] as Array<{ method: string; params?: Record<string, unknown> }>, fail: null as string | null, hold: null as Promise<void> | null },
}));
// The host's LifeOS is connected here: what the Google dialogs say while it is not is google/accountReach.dom.test.tsx's.
vi.mock("../google/accountReach", () => ({ useAccountReach: () => ({ checking: false, held: false, line: null }) }));
vi.mock("../../lib/connection", async (original) => {
  const link = {
    environmentId: "local",
    connected: true,
    request: async (method: string, params?: Record<string, unknown>) => {
      if (!method.startsWith("work.office.")) return host.current!.link.request(method, params);
      host.office.calls.push({ method, params });
      if (method === "work.office.status") return { carrier: "mac", apps: [{ app: "powerpoint", installed: host.office.powerpoint, running: false, allowed: "unknown" }], route: { accounts: [], beatAt: null, error: null } };
      if (method === "work.office.present") return params?.check ? { can: host.office.present } : { presented: true };
      if (host.office.hold) await host.office.hold;
      if (host.office.fail) throw new Error(host.office.fail);
      return { opened: true };
    },
    onPush: (listener: (push: never) => void) => (host.pushes.add(listener), () => host.pushes.delete(listener)),
    onOpen: (listener: () => void) => (host.opens.add(listener), () => host.opens.delete(listener)),
    onClose: () => () => undefined,
  };
  return { ...(await original<typeof import("../../lib/connection")>()), registry: { linkOf: () => link, onLink: (listener: (l: typeof link, event: string) => void) => (listener(link, "added"), () => undefined) } };
});

/** The show itself is its own chunk (show/Show.dom.test.tsx): here, what Present asks it for. */
const shows = vi.hoisted(() => ({ asks: [] as Array<Record<string, unknown>> }));
vi.mock("./show/Show", () => ({
  startShow: async (ask: Record<string, unknown>) => {
    shows.asks.push(ask);
    return { end: () => undefined, done: Promise.resolve() };
  },
}));

/** Files, as a deck that moved away shows its folder there. */
const files = vi.hoisted(() => ({ opened: [] as unknown[][] }));
vi.mock("../files/openFrom", () => ({ openInFiles: async (...args: unknown[]) => void files.opened.push(args) }));

import { CanvasSeat } from "../canvas/CanvasSeat";
import { resetCanvasStore } from "../canvas/store";
import { noteSlidesOpenedByHand } from "./openShow";
import { noticeOf } from "./slideFileActions";
import { workCommands } from "../../lib/appCommands";

const WIDE = { width: 640 * 0.75, height: 360 * 0.75 };
const DECK = fakeDoc(Array.from({ length: 12 }, (_, i) => ({ size: WIDE, runs: [{ str: `Slide ${i + 1}`, box: [0.1, 0.1, 0.6, 0.2] as [number, number, number, number] }] })));
const PROPOSED = fakeDoc(Array.from({ length: 13 }, (_, i) => ({ size: WIDE, runs: [{ str: `Proposed ${i + 1}`, box: [0.1, 0.1, 0.6, 0.2] as [number, number, number, number] }] })));

let deckHost: ReturnType<typeof fakeDeckHost>;
let item: CanvasItem;
/** How many of the next picture reads this window refuses, as a socket that closed mid-read would. */
let refuseReads = 0;
let reads = 0;
/** The open (counted from 1) this window refuses, as a socket that closed mid-read of that one render would. */
let refuseAt: number | null = null;
/** While set, every picture open waits on it: a render still being read. */
let gate: Promise<void> | null = null;
/** While set, the next open fails as bytes from another revision would. */
let moved = false;

function kinds(width = 800): Record<string, CanvasKindDef> {
  // Each render a doc of its own: the file's 12 slides, the proposed deck's 13.
  let opened = 0;
  const pictures = fakeEngine(() => (opened++ === 0 ? DECK : PROPOSED));
  const engine: typeof pictures = {
    ...pictures,
    open: async (file) => {
      reads++;
      const at = reads;
      if (gate) await gate;
      if (moved) {
        moved = false;
        throw new Error(RENDER_CHANGED);
      }
      if (refuseAt === at) throw new Error("The socket closed");
      if (refuseReads > 0) {
        refuseReads--;
        throw new Error("The socket closed");
      }
      return pictures.open(file);
    },
  };
  const module = import("./SlidesCanvas").then((m) => ({
    Body: (props: CanvasBodyProps) => <m.Body {...(props as CanvasBodyProps<undefined>)} host={deckHost} engine={engine} width={width} height={700} />,
    Bar: (props: CanvasBodyProps) => <m.Bar {...(props as CanvasBodyProps<undefined>)} host={deckHost} engine={engine} />,
    TabEnd: m.TabEnd as never,
  }));
  return { ...CANVAS, slides: { ...CANVAS.slides, chunk: defineChunk(`test-slides-${Math.random()}`, () => module) } };
}

let n = 0;
function open(view: DeckView, opened?: () => Promise<DeckView>, width?: number, source?: CanvasItem["source"]) {
  // Each test its own item, so the deck's per-item store starts fresh.
  item = canvasItem(`deck${++n}`, { kind: "slides", title: "Sponsor deck.pptx", source: source ?? { at: "file", host: "local", path: "/work/deck.pptx" } });
  deckHost = fakeDeckHost({ ...view, itemId: item.id });
  if (opened) deckHost.open = opened;
  host.current = fakeHost([item], host as never);
  return render(
    <CanvasSeat session={{ id: "t1", environmentId: "local" }} kinds={kinds(width) as never}>
      <div />
    </CanvasSeat>,
  );
}

// A lazy chunk's first import is cold in vitest: 3 to 5 s alone on the box, past waitFor's 1 s.
const COLD_CHUNK = { timeout: 15_000 };
const found = (selector: string): Promise<HTMLElement> =>
  waitFor(() => {
    const el = document.querySelector<HTMLElement>(selector);
    expect(el).not.toBeNull();
    return el!;
  }, COLD_CHUNK);
const thumbs = () => [...document.querySelectorAll<HTMLElement>("[data-slide]")];

beforeEach(async () => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
  Element.prototype.scrollIntoView ??= () => undefined;
  localStorage.clear();
  resetCanvasStore();
  refuseAt = null;
  gate = null;
  moved = false;
  forgetPowerPoint();
  host.office = { powerpoint: true, present: false, calls: [], fail: null, hold: null };
  await new Promise<void>((done) => openMenus(done));
});
afterEach(cleanup);

/** Five changes, as the prototype: three reworded, one moved, one added. */
function revised(): DeckView {
  const order = [1, 2, 6, 3, 4, 5, 13, 7, 8, 9, 10, 11, 12];
  const slides = order.map((id, i) => {
    if (id === 2 || id === 3 || id === 4) return slide(id, { number: i + 1, from: "proposed", page: i + 1, change: `c${id}`, tint: "add", changed: [[0.1, 0.4, 0.8, 0.6]] });
    if (id === 6) return slide(6, { number: i + 1, from: "proposed", page: i + 1, change: "c6", tint: "add" });
    if (id === 13) return slide(13, { number: i + 1, title: "Commit by Dec 15", from: "proposed", page: i + 1, change: "c13", tint: "add" });
    return slide(id, { number: i + 1, from: "proposed", page: i + 1 });
  });
  // The place slide 6 left, after slide 5.
  slides.splice(6, 0, slide(6, { key: "ghost:6", number: null, from: "file", page: 6, change: "c6", tint: "del" }));
  return deckView({
    slides,
    changes: [
      change("c2", 2, { edits: [{ where: "Title", before: "Why sponsor us", after: "Why sponsor Spring LAN" }] }),
      change("c6", 6, { kind: "moved", label: "Last year" }),
      change("c3", 3),
      change("c4", 4),
      change("c13", 13, { kind: "added", label: "Commit by Dec 15" }),
    ],
    renders: { file: { rev: "f1", size: 1000, pages: 12 }, proposed: { rev: "p1", size: 1100, pages: 13 } },
  });
}

describe("the slides kind", () => {
  it("draws a 12-slide deck in the strip and the first slide on the stage, with its notes", async () => {
    open(deckView({ slides: Array.from({ length: 12 }, (_, i) => slide(i + 1, { notes: i === 0 ? "Open with the turnout." : "" })) }));
    await found("[data-slides-stage]");
    expect(thumbs()).toHaveLength(12);
    expect(thumbs()[0].getAttribute("aria-current")).toBe("true");
    // The current slide's frame wears the 2px accent ring and its number is semibold foreground; another keeps only
    // the quiet hover fill and a muted number.
    const frame = (i: number) => thumbs()[i]!.querySelector(".p-\\[3px\\]")!.className.split(" ");
    expect(frame(0)).toEqual(expect.arrayContaining(["outline-2", "outline-offset-0", "outline-accent"]));
    expect(frame(0)).not.toContain("group-hover/th:bg-foreground/5");
    expect(frame(1)).not.toContain("outline-accent");
    expect(frame(1)).toContain("group-hover/th:bg-foreground/5");
    expect(thumbs()[0]!.querySelector(".tabular-nums")!.className.split(" ")).toEqual(expect.arrayContaining(["font-semibold", "text-foreground"]));
    expect(thumbs()[1]!.querySelector(".tabular-nums")!.className.split(" ")).toContain("text-muted-foreground");
    await waitFor(() => expect(document.querySelector("[data-slides-stage]")?.textContent).toContain("Slide 1"));
    expect(screen.getByText("Open with the turnout.")).toBeTruthy();
    fireEvent.click(thumbs()[1]);
    // A slide with no notes draws no Notes block.
    await waitFor(() => expect(screen.queryByText("Open with the turnout.")).toBeNull());
    expect(document.querySelector("[data-slide-notes]")).toBeNull();
    expect(screen.queryByRole("toolbar", { name: "Review changes" })).toBeNull();
  });

  it("seats the slide on the theme's slide ground, with the notes under it on the canvas's own", async () => {
    open(deckView({ slides: [slide(1, { notes: "Open with the turnout." })] }));
    const ground = (await found("[data-slides-stage]")).parentElement!;
    // Light makes these `stage` and 16px, as a PDF's page and an image have; dark keeps the bare canvas it had.
    expect(ground.className).toContain("bg-(--slide-stage)");
    expect(ground.className).toContain("pb-(--slide-stage-inset)");
    expect(screen.getByText("Open with the turnout.").closest('[class*="--slide-stage"]')).toBeNull();
  });

  it("is one Tab stop, the slide on the stage, and the arrows down the strip, Home and End move the focus and the stage", async () => {
    open(deckView({ slides: Array.from({ length: 5 }, (_, i) => slide(i + 1)) }));
    await found("[data-slides-stage]");
    const strip = screen.getByRole("listbox", { name: "Slides" });
    expect(strip.getAttribute("aria-orientation")).toBe("vertical");
    expect(thumbs().map((t) => t.tabIndex)).toEqual([0, -1, -1, -1, -1]);
    thumbs()[0].focus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    await waitFor(() => expect(thumbs()[1].getAttribute("aria-selected")).toBe("true"));
    expect(document.activeElement).toBe(thumbs()[1]);
    expect(thumbs().map((t) => t.tabIndex)).toEqual([-1, 0, -1, -1, -1]);
    await waitFor(() => expect(document.querySelector("[data-slides-stage]")?.textContent).toContain("Slide 2"));
    // Across the strip does nothing in the vertical form.
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(thumbs()[1].getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    await waitFor(() => expect(thumbs()[4].getAttribute("aria-selected")).toBe("true"));
    expect(document.activeElement).toBe(thumbs()[4]);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(thumbs()[4].getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    await waitFor(() => expect(thumbs()[0].getAttribute("aria-selected")).toBe("true"));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(thumbs()[0].getAttribute("aria-selected")).toBe("true");
  });

  it("in a narrow canvas the strip runs across, so Left and Right move along it", async () => {
    open(deckView({ slides: Array.from({ length: 3 }, (_, i) => slide(i + 1)) }), undefined, 360);
    await found("[data-slides-stage]");
    expect(screen.getByRole("listbox", { name: "Slides" }).getAttribute("aria-orientation")).toBe("horizontal");
    thumbs()[0].focus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(thumbs()[0].getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    await waitFor(() => expect(thumbs()[1].getAttribute("aria-selected")).toBe("true"));
    expect(document.activeElement).toBe(thumbs()[1]);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    await waitFor(() => expect(thumbs()[0].getAttribute("aria-selected")).toBe("true"));
  });

  it("shows an agent's revision as changed slides, a move where it lands and where it leaves, stepped from the bar", async () => {
    open(revised());
    const bar = await screen.findByRole("toolbar", { name: "Review changes" });
    // The stage starts on slide 1, which no change touches.
    // No change in hand: the count alone (the frame's stepper, round 5).
    expect(within(bar).getByText("5")).toBeTruthy();
    expect(thumbs().filter((t) => t.dataset.tint === "add")).toHaveLength(5);
    const ghost = thumbs().find((t) => t.dataset.slide === "ghost:6")!;
    expect(ghost.dataset.tint).toBe("del");
    // The review is held until the proposed render is on screen.
    await waitFor(() => expect(within(bar).getByRole("button", { name: "Next change" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(within(bar).getByRole("button", { name: "Next change" }));
    await waitFor(() => expect(within(bar).getByText("1/5")).toBeTruthy());
    expect(thumbs().find((t) => t.dataset.slide === "2")!.getAttribute("aria-current")).toBe("true");
    // The words before and after, under the stage, and the changed shape tinted on it.
    const edits = await found("[data-slide-edits]");
    expect(edits.textContent).toContain("Why sponsor us");
    expect(edits.textContent).toContain("Why sponsor Spring LAN");
    expect(document.querySelectorAll("[data-slide-changed]")).toHaveLength(1);
    // The review opens once the stage has painted this change's slide (the frame holds its steps until then too).
    await waitFor(() => expect(within(bar).getByRole("button", { name: "Next change" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(within(bar).getByRole("button", { name: "Next change" }));
    await waitFor(() => expect(thumbs().find((t) => t.dataset.slide === "6")!.getAttribute("aria-current")).toBe("true"));
    // Each change is decided once the stage has painted its slide.
    await waitFor(() => expect(within(bar).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(within(bar).getByRole("button", { name: "Accept" }));
    // The press carries the revision of the proposed render on screen.
    await waitFor(() => expect(deckHost.calls).toContainEqual(["review", { changes: ["c6"], verdict: "accept", rev: "p1" }]));
    await waitFor(() => expect(thumbs().some((t) => t.dataset.slide === "ghost:6")).toBe(false));
    // Four left: "n/4" with a change in hand, the count alone with none.
    expect(within(screen.getByRole("toolbar", { name: "Review changes" })).getByText(/^(\d+\/)?4$/)).toBeTruthy();
  });

  it("puts a shape's words in Ask's chip when he picks it on the stage", async () => {
    open(deckView({ slides: [slide(1, { shapes: [{ id: 3, name: "Figures", bbox: [0.1, 0.4, 0.9, 0.7], text: "6,200 stream viewers" }] })], renders: { file: { rev: "f1", size: 10, pages: 1 }, proposed: null } }));
    const shape = await found('[data-shape="3"]');
    fireEvent.click(shape);
    expect(shape.getAttribute("aria-pressed")).toBe("true");
    // Picked is the selection's own outline and handles; the accent outline is the focus ring's, not a second mark.
    expect(shape.className).not.toMatch(/outline-2|outline-\(--accent\)/);
    expect(await screen.findByRole("button", { name: /Ask/ })).toBeTruthy();
  });

  /** A slide of four shapes with their corners: a title, a picture over part of it turned 30 degrees, a connector, and a diagram. */
  const QUADS = [
    { id: 2, name: "Title 1", label: "Title", bbox: [0.1, 0.1, 0.9, 0.3], text: "Who comes", kind: "text", quad: [[0.1, 0.1], [0.9, 0.1], [0.9, 0.3], [0.1, 0.3]] },
    { id: 4, name: "Picture 3", bbox: [0.3, 0.2, 0.7, 0.8], text: "", kind: "picture", rot: 30, quad: [[0.4, 0.2], [0.7, 0.4], [0.6, 0.8], [0.3, 0.6]] },
    { id: 5, name: "Straight Connector 4", bbox: [0.1, 0.85, 0.9, 0.9], text: "", kind: "connector", quad: [[0.1, 0.85], [0.9, 0.85], [0.9, 0.9], [0.1, 0.9]] },
    { id: 6, name: "Diagram 5", bbox: [0.75, 0.5, 0.95, 0.8], text: "", kind: "frame", quad: [[0.75, 0.5], [0.95, 0.5], [0.95, 0.8], [0.75, 0.8]] },
  ] as never;
  async function quads(over: Partial<DeckView> = {}) {
    open(deckView({ slides: [slide(3, { number: 3, shapes: QUADS })], renders: { file: { rev: "f1", size: 10, pages: 1 }, proposed: null }, ...over }));
    const layer = await found("[data-slides-shapes]");
    // jsdom lays nothing out: the stage is given a box, so a press has a place on the slide.
    layer.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 500, right: 1000, bottom: 500, x: 0, y: 0, toJSON: () => ({}) });
    const press = (x: number, y: number): boolean => fireEvent.click(layer, { clientX: x * 1000, clientY: y * 500 });
    return { layer, press };
  }

  it("a press picks the topmost shape under it by its own corners, and draws its outline; where he cannot move it, no handles", async () => {
    const { layer, press } = await quads();
    // Only what can be picked is a shape here: a connector and a diagram are edited in PowerPoint.
    expect([...layer.querySelectorAll("[data-shape]")].map((b) => b.getAttribute("data-shape"))).toEqual(["2", "4"]);
    expect(layer.querySelector("[data-slide-selection]")).toBeNull();
    // Inside the picture's box but outside its turned corners: the title under it is picked.
    press(0.32, 0.22);
    expect(layer.querySelector('[data-shape="2"]')!.getAttribute("aria-pressed")).toBe("true");
    // Inside the turned picture, which lies over the title.
    press(0.5, 0.29);
    expect(layer.querySelector('[data-shape="4"]')!.getAttribute("aria-pressed")).toBe("true");
    // The press took the keyboard there too: Escape and the arrows answer after a pick by pointer.
    expect(document.activeElement).toBe(layer.querySelector('[data-shape="4"]'));
    const selection = layer.querySelector("[data-slide-selection]")!;
    expect(selection.querySelector("polygon")!.getAttribute("stroke")).toBe("var(--sel-line-dark-pic)");
    // A handle that does nothing is not drawn: this deck cannot be edited by hand.
    expect(selection.querySelectorAll("[data-handle]")).toHaveLength(0);
    // A shape with no words is named by what it is, with its place for the agent.
    expect(await screen.findByRole("button", { name: /Ask/ })).toBeTruthy();
    // A press on the connector, the diagram or the bare slide lets the selection go.
    press(0.5, 0.87);
    expect(layer.querySelector("[data-slide-selection]")).toBeNull();
    press(0.5, 0.29);
    press(0.85, 0.65);
    expect(layer.querySelector("[data-slide-selection]")).toBeNull();
  });

  it("draws eight handles and a turn handle, turned with the shape, where he can move it by hand", async () => {
    const own = { box: [0, 0, 100, 100] as [number, number, number, number], rot: 30, flipH: false, flipV: false };
    open(deckView({ slides: [slide(3, { number: 3, shapes: [{ ...(QUADS as unknown as DeckShape[])[1], own }] })], renders: { file: { rev: "f1", size: 10, pages: 1 }, proposed: null }, hand: { undo: false, redo: false } }));
    const shape = await found('[data-shape="4"]');
    act(() => shape.focus());
    const selection = document.querySelector("[data-slide-selection]")!;
    expect(selection.querySelectorAll("rect[data-handle]")).toHaveLength(8);
    expect(selection.querySelector('circle[data-handle="rotate"]')).not.toBeNull();
    expect(selection.querySelector("rect[data-handle]")!.getAttribute("transform")).toMatch(/^rotate\((?!0 )/);
  });

  it("Tab walks the shapes, back to front; the arrows never walk; Escape lets the shape go", async () => {
    const { layer } = await quads();
    const [title, picture] = [layer.querySelector<HTMLElement>('[data-shape="2"]')!, layer.querySelector<HTMLElement>('[data-shape="4"]')!];
    // Each shape is a Tab stop in the slide's own order, from the back: focus is selection.
    expect([...layer.querySelectorAll<HTMLElement>("[data-shape]")].map((b) => b.tabIndex)).toEqual([0, 0]);
    act(() => title.focus());
    expect(title.getAttribute("aria-pressed")).toBe("true");
    act(() => picture.focus());
    expect(picture.getAttribute("aria-pressed")).toBe("true");
    // The arrows are the nudge's (HandEditor.dom.test.tsx): on a deck he cannot edit they move nothing, the focus included.
    fireEvent.keyDown(picture, { key: "ArrowUp" });
    expect(document.activeElement).toBe(picture);
    // An arrow with ⌘ is someone else's key: it is left to go on.
    expect(fireEvent.keyDown(picture, { key: "ArrowDown", metaKey: true })).toBe(true);
    act(() => title.focus());
    fireEvent.keyDown(title, { key: "Escape" });
    expect(layer.querySelector("[data-slide-selection]")).toBeNull();
    expect(title.getAttribute("aria-pressed")).toBe("false");
  });

  it("names each shape for a screen reader by what it is on the slide and its words, never PowerPoint's name", async () => {
    const { layer } = await quads();
    expect(layer.getAttribute("role")).toBe("group");
    expect(layer.getAttribute("aria-label")).toBe("Shapes on this slide");
    // The host's own word for it ("Title"), then its words; a shape with no word from the host by its kind.
    expect([...layer.querySelectorAll("[data-shape]")].map((b) => b.getAttribute("aria-label"))).toEqual(["Title: Who comes", "Picture"]);
  });

  it("follows the host's push when the agent revises the deck", async () => {
    open(deckView());
    await found("[data-slides-stage]");
    act(() => deckHost.push(revised()));
    expect(await screen.findByRole("toolbar", { name: "Review changes" })).toBeTruthy();
  });

  it("lets a replaced render's pictures go without a fault: pdf.js throws when a destroyed document is asked for a page", async () => {
    // As the real engine does once its document is destroyed (seen in a real window: the canvas went down on the first edit).
    const gone: PdfDoc = { ...DECK, release: () => { throw new TypeError("Cannot read properties of null (reading 'sendWithPromise')"); } };
    expect(() => freePage(gone, 3)).not.toThrow();
    expect(() => freePage(null, 3)).not.toThrow();
    open(deckView());
    await found("[data-slides-stage]");
    // The deck changes under the open canvas: a new render, the old one let go. The stage is still there.
    act(() => deckHost.push({ ...deckView(), rev: "r2", renders: { file: { rev: "f2", size: 10, pages: 12 }, proposed: null } }));
    expect(await found("[data-slides-stage]")).toBeTruthy();
    expect(screen.queryByText("It could not be shown")).toBeNull();
  });

  it("offers PowerPoint in the tab row for a hosted deck, and says there what waits in TempCode", async () => {
    open({ ...revised(), hosted: true });
    const tabs = await screen.findByRole("tablist", { name: "Open in" });
    // The 24px switch keeps its pill inside the track: the list is the indicator's box at the switch's height.
    expect(tabs.className).toContain("relative");
    expect(tabs.className).toContain("group-data-[orientation=horizontal]/tabs:h-6");
    fireEvent.click(within(tabs).getByRole("tab", { name: "PowerPoint" }));
    const waiting = await screen.findByText("5 suggestions wait in Docket");
    // In a narrow bar the sentence goes whole and Review stays, never a sentence cut mid-word.
    expect(waiting.hasAttribute("data-narrow-hide")).toBe(true);
    expect(waiting.className).toContain("@max-[560px]/bar:hidden");
    // The deck opened in PowerPoint on the computer its file is on, and the canvas says so; nothing says "Not built yet".
    expect(await screen.findByText("In PowerPoint", { selector: "[data-slot=empty-title]" })).toBeTruthy();
    expect(host.office.calls.filter((c) => c.method === "work.office.switch")).toEqual([{ method: "work.office.switch", params: { source: { at: "file", host: "local", path: "/work/deck.pptx" } } }]);
    expect(screen.queryByText("Not built yet")).toBeNull();
    expect(screen.queryByRole("toolbar", { name: "Review changes" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(await screen.findByRole("toolbar", { name: "Review changes" })).toBeTruthy();
  });

  it("has no PowerPoint side where the deck's computer has no desktop PowerPoint: absent, never greyed", async () => {
    host.office.powerpoint = false;
    open({ ...revised(), hosted: true });
    await found("[data-slides-stage]");
    await waitFor(() => expect(host.office.calls.some((c) => c.method === "work.office.status")).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("tablist", { name: "Open in" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "PowerPoint" })).toBeNull();
  });

  it("says why when PowerPoint did not open the deck, and tries again on his press", async () => {
    host.office.fail = "Microsoft PowerPoint is showing a dialog on this Mac.";
    open({ ...revised(), hosted: true });
    fireEvent.click(within(await screen.findByRole("tablist", { name: "Open in" })).getByRole("tab", { name: "PowerPoint" }));
    expect(await screen.findByText("Couldn't open it in PowerPoint")).toBeTruthy();
    expect(screen.getByText("Microsoft PowerPoint is showing a dialog on this Mac.")).toBeTruthy();
    host.office.fail = null;
    // Council round 12 (the walk): Retry swapped the failure for "Opening in PowerPoint…". It stays, Retry spinning, until the answer.
    let go!: () => void;
    host.office.hold = new Promise((r) => (go = r));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(host.office.calls.filter((c) => c.method === "work.office.switch")).toHaveLength(2));
    expect(screen.getByText("Couldn't open it in PowerPoint")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" }).querySelector("[data-busy]")).not.toBeNull();
    host.office.hold = null;
    await act(async () => go());
    expect(await screen.findByText("In PowerPoint", { selector: "[data-slot=empty-title]" })).toBeTruthy();
    expect(host.office.calls.filter((c) => c.method === "work.office.switch")).toHaveLength(2);
  });

  it("says PowerPoint is not on that computer with no Retry, which would fail the same way", async () => {
    host.office.fail = "Microsoft PowerPoint is not installed on this Mac.";
    open({ ...revised(), hosted: true });
    fireEvent.click(within(await screen.findByRole("tablist", { name: "Open in" })).getByRole("tab", { name: "PowerPoint" }));
    expect(await screen.findByText("Couldn't open it in PowerPoint")).toBeTruthy();
    expect(screen.getByText("Microsoft PowerPoint is not installed on this Mac.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    host.office.fail = null;
  });

  it("Present, at the bar's end, starts a show of the file from the slide on the stage; its menu has the other ways in", async () => {
    shows.asks.length = 0;
    open(deckView());
    await found("[data-slides-stage]");
    fireEvent.click(thumbs()[3]);
    const present = await found("[data-present]");
    expect(present.className).toContain("ms-auto");
    fireEvent.click(within(present).getByRole("button", { name: "Present" }));
    await waitFor(() => expect(shows.asks).toHaveLength(1));
    expect(shows.asks[0]).toMatchObject({ title: "Sponsor deck", from: 4, mode: "full" });
    // The show reads the file through the deck's own host: its slides, its render, its revision.
    const showHost = shows.asks[0].host as import("./show/Show").ShowHost;
    expect((await showHost.show()).slides).toHaveLength(12);
    fireEvent.click(within(present).getByRole("button", { name: "Ways to present" }));
    const rows = await screen.findAllByRole("menuitem");
    // A browser has no second window: In a window is not offered there.
    expect(rows.map((row) => row.textContent?.replace(/[⌘⇧⌥↩]|Ctrl|Shift|Alt|Enter|Return|\+/g, "").trim())).toEqual(["From the start", "From this slide", "Presenter view", "Export…"]);
    fireEvent.click(screen.getByRole("menuitem", { name: /From the start/ }));
    await waitFor(() => expect(shows.asks).toHaveLength(2));
    expect(shows.asks[1]).toMatchObject({ from: "start", mode: "full" });
    fireEvent.click(within(present).getByRole("button", { name: "Ways to present" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Presenter view/ }));
    await waitFor(() => expect(shows.asks).toHaveLength(3));
    expect(shows.asks[2]).toMatchObject({ from: 4, mode: "presenter" });
  });

  it("ends the Present menu with In PowerPoint where the deck's computer can present it, saying how many effects play only there", async () => {
    shows.asks.length = 0;
    host.office.present = true;
    const slides = Array.from({ length: 12 }, (_, i) => slide(i + 1));
    slides[1] = slide(2, { builds: { steps: [{ shapes: [], paras: [] }, { shapes: [], paras: [] }], changed: 2 } });
    slides[4] = slide(5, { transition: { kind: "morph", ms: 700 } });
    // A suggestion waiting is not in the file: what it would add is not counted.
    slides.push(slide(13, { from: "proposed", builds: { steps: [{ shapes: [], paras: [] }], changed: 9 } }));
    open(deckView({ slides }));
    const present = await found("[data-present]");
    fireEvent.click(within(present).getByRole("button", { name: "Ways to present" }));
    const row = await screen.findByRole("menuitem", { name: /In PowerPoint/ });
    expect(row.textContent).toContain("3 effects play only there");
    const rows = screen.getAllByRole("menuitem");
    expect(rows.at(-1)).toBe(row);
    fireEvent.click(row);
    await waitFor(() => expect(host.office.calls.filter((c) => c.method === "work.office.present" && !c.params?.check)).toEqual([{ method: "work.office.present", params: { source: { at: "file", host: "local", path: "/work/deck.pptx" } } }]));
    expect(shows.asks).toHaveLength(0);
  });

  it("gives In PowerPoint no second line when every effect plays as authored", async () => {
    host.office.present = true;
    open(deckView());
    fireEvent.click(within(await found("[data-present]")).getByRole("button", { name: "Ways to present" }));
    const row = await screen.findByRole("menuitem", { name: /In PowerPoint/ });
    expect(row.textContent?.trim()).toBe("In PowerPoint");
  });

  it("PowerPoint's own keys and a clicker's F5 start a show while the keyboard is in the deck", async () => {
    shows.asks.length = 0;
    open(deckView());
    await found("[data-slides-stage]");
    fireEvent.click(thumbs()[1]);
    // Another slide is another stage: the one on screen now.
    const stage = await found("[data-slides-stage]");
    const keys = [
      { key: "Enter", metaKey: true },
      { key: "Enter", metaKey: true, shiftKey: true },
      { key: "Enter", ctrlKey: true, altKey: true },
      { key: "F5" },
    ];
    for (const [i, key] of keys.entries()) {
      expect(fireEvent.keyDown(stage, key)).toBe(false);
      await waitFor(() => expect(shows.asks).toHaveLength(i + 1));
    }
    // Return alone is the deck's, not a show's.
    expect(fireEvent.keyDown(stage, { key: "Enter" })).toBe(true);
    // A field's keys are its own: F5 or ⌘↩ typed in a field in the deck (the notes, a sheet's field) start nothing.
    for (const tag of ["textarea", "input"]) {
      const field = stage.appendChild(document.createElement(tag));
      expect(fireEvent.keyDown(field, { key: "F5" })).toBe(true);
      expect(fireEvent.keyDown(field, { key: "Enter", metaKey: true })).toBe(true);
      field.remove();
    }
    await new Promise((done) => setTimeout(done, 20));
    expect(shows.asks).toHaveLength(keys.length);
    expect(shows.asks.map((a) => [a.from, a.mode])).toEqual([
      [2, "full"],
      ["start", "full"],
      [2, "presenter"],
      ["start", "full"],
    ]);
  });

  it("offers no Present for a deck with no picture, and none while PowerPoint shows it", async () => {
    shows.asks.length = 0;
    open(deckView({ renders: { file: null, proposed: null }, renderError: "LibreOffice is not installed on this host" }));
    const stage = await found("[data-slides-stage]");
    expect(document.querySelector("[data-present]")).toBeNull();
    fireEvent.keyDown(stage, { key: "F5" });
    cleanup();
    open({ ...revised(), hosted: true });
    await found("[data-present]");
    fireEvent.click(within(await screen.findByRole("tablist", { name: "Open in" })).getByRole("tab", { name: "PowerPoint" }));
    await screen.findByText("In PowerPoint", { selector: "[data-slot=empty-title]" });
    expect(document.querySelector("[data-present]")).toBeNull();
    expect(shows.asks).toHaveLength(0);
  });

  it("has no switch for a deck on disk", async () => {
    open(deckView());
    await found("[data-slides-stage]");
    expect(screen.queryByRole("tablist", { name: "Open in" })).toBeNull();
  });

  it("says once when the host cannot draw the slides, and still lists them", async () => {
    open(deckView({ renders: { file: null, proposed: null }, renderError: "LibreOffice is not installed on this host" }));
    const line = await found('[data-canvas-state="failed"]');
    expect(line.textContent).toContain("Can't draw the slides");
    // The way out is said whole, on its own line under the word.
    expect(line.querySelector("[data-canvas-detail]")).not.toBeNull();
    expect(thumbs()).toHaveLength(12);
    expect(thumbs()[2].textContent).toContain("Slide 3");
  });

  it("says a slide pdf.js could not draw in the stage's place, with Retry that draws it again", async () => {
    const paint = DECK.paint;
    let refuse = true;
    DECK.paint = (...args) => (refuse ? Promise.reject(new Error("worker gone")) : paint(...args));
    try {
      open(deckView());
      const failed = await found("[data-slides-stage] [data-slide-failed]");
      expect(failed.textContent).toContain("Couldn't draw this slide");
      // A thumbnail that fails stays a blank: the stage alone says so.
      expect(document.querySelectorAll("[data-slide-failed]")).toHaveLength(1);
      refuse = false;
      fireEvent.click(within(failed).getByRole("button", { name: "Retry" }));
      await waitFor(() => expect(document.querySelector("[data-slides-stage] [data-slide-failed]")).toBeNull());
      await waitFor(() => expect(document.querySelector("[data-slides-stage]")?.textContent).toContain("Slide 1"));
    } finally {
      DECK.paint = paint;
    }
  });

  it("a picture this window could not read gets Retry on the state line, which reads it again; the strip and the diffs stay", async () => {
    refuseReads = 1;
    reads = 0;
    open(deckView({ changes: [change("c1", 1, { edits: [{ where: "Title", before: "Hello", after: "Welcome" }] })], slides: deckView().slides.map((s) => (s.id === 1 ? { ...s, change: "c1" } : s)) }));
    const line = await found('[data-canvas-state="failed"]');
    expect(line.textContent).toContain("Can't draw the slides");
    expect(line.textContent).toContain("The connection to that computer dropped");
    // The strip and the text diff stay drawn under the line.
    expect(thumbs()).toHaveLength(12);
    expect((await found("[data-slide-edits]")).textContent).toContain("Welcome");
    const before = reads;
    fireEvent.click(within(line).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(document.querySelector('[data-canvas-state="failed"]')).toBeNull());
    expect(reads).toBe(before + 1);
    await waitFor(() => expect(document.querySelector("[data-slides-stage]")?.textContent).toContain("Slide 1"));
    expect(document.querySelector("[data-slide-edits]")?.textContent).toContain("Welcome");
  });

  it("Retry reads again only the render that failed, so the slides of the other never blank", async () => {
    reads = 0;
    // The file's render opens first and draws; the proposed one (the second open) fails.
    refuseAt = 2;
    open(revised());
    const line = await found('[data-canvas-state="failed"]');
    expect(line.textContent).toContain("The connection to that computer dropped");
    // The place slide 6 left is the file's picture: on the stage, drawn while the proposed render has failed.
    fireEvent.click(thumbs().find((t) => t.dataset.slide === "ghost:6")!);
    const left = () => document.querySelector("[data-slides-stage]")!;
    await waitFor(() => expect(left().textContent).toContain("Slide 6"));
    const before = reads;
    fireEvent.click(within(line).getByRole("button", { name: "Retry" }));
    // It stays drawn while the proposed render is read again.
    expect(left().textContent).toContain("Slide 6");
    await waitFor(() => expect(document.querySelector('[data-canvas-state="failed"]')).toBeNull());
    expect(reads).toBe(before + 1);
    expect(left().textContent).toContain("Slide 6");
  });

  it("holds the review while the proposed render is being replaced, and binds each press to the one on screen", async () => {
    open(revised());
    const bar = await screen.findByRole("toolbar", { name: "Review changes" });
    await waitFor(() => expect(within(bar).getByRole("button", { name: "Next change" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(within(bar).getByRole("button", { name: "Next change" }));
    await waitFor(() => expect(within(bar).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(false));
    // The agent revises again: a new proposed render, still being read.
    let land!: () => void;
    gate = new Promise((done) => (land = done));
    act(() => deckHost.push({ ...deckHost.view, renders: { ...deckHost.view.renders, proposed: { rev: "p2", size: 1100, pages: 13 } } }));
    const held = () => within(screen.getByRole("toolbar", { name: "Review changes" }));
    await waitFor(() => expect(held().getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(true));
    expect(held().getByRole("button", { name: "Reject" }).hasAttribute("disabled")).toBe(true);
    // The stepper stays drawn, its count and steps still there.
    expect(held().getByRole("button", { name: "Next change" })).toBeTruthy();
    gate = null;
    act(() => land());
    await waitFor(() => expect(held().getByRole("button", { name: "Reject" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(held().getByRole("button", { name: "Reject" }));
    await waitFor(() => expect(deckHost.calls).toContainEqual(["review", { changes: ["c2"], verdict: "reject", rev: "p2" }]));
  });

  it("holds the verdicts until the stage has painted the change's slide from the proposed render on screen", async () => {
    const paint = PROPOSED.paint;
    let paintNow!: () => void;
    let painting: Promise<void> | null = new Promise((done) => (paintNow = done));
    // The stage's paint of the first change's slide (page 2) waits; the rest draw as before.
    PROPOSED.paint = async (...args) => {
      if (painting && args[0] === 2 && args[1].closest("[data-slides-stage]")) await painting;
      return paint(...args);
    };
    try {
      open(revised());
      const bar = await screen.findByRole("toolbar", { name: "Review changes" });
      await waitFor(() => expect(within(bar).getByRole("button", { name: "Next change" }).hasAttribute("disabled")).toBe(false));
      fireEvent.click(within(bar).getByRole("button", { name: "Next change" }));
      await waitFor(() => expect(within(bar).getByText("1/5")).toBeTruthy());
      // The proposed render is open, the stage has not painted the slide: no verdict yet, the stepper still drawn.
      await new Promise((done) => setTimeout(done, 20));
      expect(within(bar).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(true);
      expect(within(bar).getByRole("button", { name: "Reject" }).hasAttribute("disabled")).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "More" }));
      expect((await screen.findByRole("menuitem", { name: "Accept all" })).getAttribute("aria-disabled")).toBe("true");
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      painting = null;
      act(() => paintNow());
      await waitFor(() => expect(within(bar).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(false));
    } finally {
      PROPOSED.paint = paint;
    }
  });

  it("holds only the verdicts while a slide paints: Next stays live and keeps the focus across a slide change", async () => {
    const paint = PROPOSED.paint;
    let paintNow!: () => void;
    let painting: Promise<void> | null = new Promise((done) => (paintNow = done));
    // Every stage paint from the proposed render waits while `painting` is set; the strip's draw as before.
    PROPOSED.paint = async (...args) => {
      if (painting && args[1].closest("[data-slides-stage]")) await painting;
      return paint(...args);
    };
    try {
      open(revised());
      const bar = await screen.findByRole("toolbar", { name: "Review changes" });
      const next = within(bar).getByRole("button", { name: "Next change" });
      await waitFor(() => expect(next.hasAttribute("disabled")).toBe(false));
      // A keyboard review: Next has the focus and is pressed; the stage moves to the first change's slide, not yet painted.
      next.focus();
      fireEvent.click(next);
      await waitFor(() => expect(within(bar).getByText("1/5")).toBeTruthy());
      // Only the verdicts rest; Next is the same button, still live, still focused.
      expect(within(bar).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(true);
      expect(within(bar).getByRole("button", { name: "Reject" }).hasAttribute("disabled")).toBe(true);
      expect(within(bar).getByRole("button", { name: "Next change" })).toBe(next);
      expect(next.hasAttribute("disabled")).toBe(false);
      expect(document.activeElement).toBe(next);
      // Pressed again, it reaches the next change though the first never painted, and keeps the focus.
      fireEvent.click(next);
      await waitFor(() => expect(within(bar).getByText("2/5")).toBeTruthy());
      expect(next.hasAttribute("disabled")).toBe(false);
      expect(within(bar).getByRole("button", { name: "Previous change" }).hasAttribute("disabled")).toBe(false);
      expect(document.activeElement).toBe(next);
      expect(within(bar).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(true);
      // The slide paints: its verdicts open.
      painting = null;
      act(() => paintNow());
      await waitFor(() => expect(within(bar).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(false));
      // A step to a change whose slide has not painted holds its verdicts again until it does; the steps stay live.
      painting = new Promise((done) => (paintNow = done));
      fireEvent.click(next);
      await waitFor(() => expect(within(bar).getByText("3/5")).toBeTruthy());
      await waitFor(() => expect(within(bar).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(true));
      expect(next.hasAttribute("disabled")).toBe(false);
      expect(document.activeElement).toBe(next);
      painting = null;
      act(() => paintNow());
      await waitFor(() => expect(within(bar).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(false));
    } finally {
      PROPOSED.paint = paint;
    }
  });

  it("a paint counts only for the stage mounted now: back on a slide painted before, its new blank stage holds the verdicts", async () => {
    const paint = PROPOSED.paint;
    let paintNow!: () => void;
    let painting: Promise<void> | null = null;
    // Stage paints from the proposed render wait while `painting` is set; the strip's draw as before.
    PROPOSED.paint = async (...args) => {
      if (painting && args[1].closest("[data-slides-stage]")) await painting;
      return paint(...args);
    };
    try {
      open(revised());
      const bar = await screen.findByRole("toolbar", { name: "Review changes" });
      const next = within(bar).getByRole("button", { name: "Next change" });
      const accept = () => within(bar).getByRole("button", { name: "Accept" });
      await waitFor(() => expect(next.hasAttribute("disabled")).toBe(false));
      // Slide A (the second change's) paints: its verdicts open.
      fireEvent.click(next);
      fireEvent.click(next);
      await waitFor(() => expect(within(bar).getByText("2/5")).toBeTruthy());
      await waitFor(() => expect(accept().hasAttribute("disabled")).toBe(false));
      // B is picked while its paint waits, then A again before B's lands: A's stage is new and blank.
      painting = new Promise((done) => (paintNow = done));
      fireEvent.click(next);
      await waitFor(() => expect(within(bar).getByText("3/5")).toBeTruthy());
      await waitFor(() => expect(accept().hasAttribute("disabled")).toBe(true));
      fireEvent.click(within(bar).getByRole("button", { name: "Previous change" }));
      await waitFor(() => expect(within(bar).getByText("2/5")).toBeTruthy());
      // A's earlier paint does not open the verdicts on the stage now blank.
      await new Promise((r) => setTimeout(r, 50));
      expect(accept().hasAttribute("disabled")).toBe(true);
      expect(within(bar).getByRole("button", { name: "Reject" }).hasAttribute("disabled")).toBe(true);
      // Once this stage paints, they open.
      painting = null;
      act(() => paintNow());
      await waitFor(() => expect(accept().hasAttribute("disabled")).toBe(false));
    } finally {
      PROPOSED.paint = paint;
    }
  });

  it("an approval leaves with its stage: PowerPoint and back on the same slide holds the verdicts until the new stage paints", async () => {
    const paint = PROPOSED.paint;
    let paintNow!: () => void;
    let painting: Promise<void> | null = null;
    PROPOSED.paint = async (...args) => {
      if (painting && args[1].closest("[data-slides-stage]")) await painting;
      return paint(...args);
    };
    try {
      open({ ...revised(), hosted: true });
      const tabs = await screen.findByRole("tablist", { name: "Open in" });
      let bar = await screen.findByRole("toolbar", { name: "Review changes" });
      await waitFor(() => expect(within(bar).getByRole("button", { name: "Next change" }).hasAttribute("disabled")).toBe(false));
      fireEvent.click(within(bar).getByRole("button", { name: "Next change" }));
      await waitFor(() => expect(within(bar).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(false));
      // To PowerPoint: the stage goes. Back to Docket on the same slide while its new paint waits.
      painting = new Promise((done) => (paintNow = done));
      fireEvent.click(within(tabs).getByRole("tab", { name: "PowerPoint" }));
      await waitFor(() => expect(document.querySelector("[data-slides-stage]")).toBeNull());
      fireEvent.click(within(tabs).getByRole("tab", { name: "Docket" }));
      await found("[data-slides-stage]");
      bar = await screen.findByRole("toolbar", { name: "Review changes" });
      await new Promise((r) => setTimeout(r, 50));
      expect(within(bar).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(true);
      expect(within(bar).getByRole("button", { name: "Reject" }).hasAttribute("disabled")).toBe(true);
      painting = null;
      act(() => paintNow());
      await waitFor(() => expect(within(bar).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(false));
    } finally {
      PROPOSED.paint = paint;
    }
  });

  it("an approval leaves with its stage: a deck that fails to open takes the stage away, and the stage back holds until it paints", async () => {
    const paint = PROPOSED.paint;
    let paintNow!: () => void;
    let painting: Promise<void> | null = null;
    PROPOSED.paint = async (...args) => {
      if (painting && args[1].closest("[data-slides-stage]")) await painting;
      return paint(...args);
    };
    try {
      open(revised());
      const bar = await screen.findByRole("toolbar", { name: "Review changes" });
      await waitFor(() => expect(within(bar).getByRole("button", { name: "Next change" }).hasAttribute("disabled")).toBe(false));
      fireEvent.click(within(bar).getByRole("button", { name: "Next change" }));
      await waitFor(() => expect(within(bar).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(false));
      // The host refuses the press, and reading the deck again fails: the stage leaves for the centred failure.
      const opened = deckHost.open;
      deckHost.review = async () => {
        throw new Error("The suggestions changed since this preview. Nothing was accepted or rejected; look at them again.");
      };
      deckHost.open = () => Promise.reject(new Error("The deck could not be read."));
      fireEvent.click(within(bar).getByRole("button", { name: "Accept" }));
      const line = await found("[data-canvas-failed]");
      await waitFor(() => expect(document.querySelector("[data-slides-stage]")).toBeNull());
      // Retry brings the deck back on the same slide, its paint waiting: no verdict over the blank stage.
      deckHost.open = opened;
      painting = new Promise((done) => (paintNow = done));
      fireEvent.click(within(line).getByRole("button", { name: "Retry" }));
      await found("[data-slides-stage]");
      const back = await screen.findByRole("toolbar", { name: "Review changes" });
      await new Promise((r) => setTimeout(r, 50));
      expect(within(back).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(true);
      painting = null;
      act(() => paintNow());
      await waitFor(() => expect(within(back).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(false));
    } finally {
      PROPOSED.paint = paint;
    }
  });

  it("holds the verdicts through a failed paint of the slide on the stage, and opens them once Retry paints it", async () => {
    const paint = PROPOSED.paint;
    let refuse = true;
    PROPOSED.paint = (...args) => (refuse && args[0] === 2 && args[1].closest("[data-slides-stage]") ? Promise.reject(new Error("worker gone")) : paint(...args));
    try {
      open(revised());
      const bar = await screen.findByRole("toolbar", { name: "Review changes" });
      await waitFor(() => expect(within(bar).getByRole("button", { name: "Next change" }).hasAttribute("disabled")).toBe(false));
      fireEvent.click(within(bar).getByRole("button", { name: "Next change" }));
      const failed = await found("[data-slides-stage] [data-slide-failed]");
      expect(within(bar).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(true);
      // The change's words stay readable while the stage cannot show it.
      expect((await found("[data-slide-edits]")).textContent).toContain("Why sponsor Spring LAN");
      refuse = false;
      fireEvent.click(within(failed).getByRole("button", { name: "Retry" }));
      await waitFor(() => expect(within(bar).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(false));
      // Every verdict goes with the revision on screen, one change or all of them.
      fireEvent.click(screen.getByRole("button", { name: "More" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Reject all" }));
      await waitFor(() => expect(deckHost.calls).toContainEqual(["review", { changes: "all", verdict: "reject", rev: "p1" }]));
    } finally {
      PROPOSED.paint = paint;
    }
  });

  it("with no picture of the changes, the outline and text diffs are the review, decided on the changes' revision", async () => {
    const view = revised();
    open({ ...view, renders: { file: null, proposed: null }, renderError: "There is no picture of the slides: LibreOffice is not installed on this host or on one it reaches.", changesRev: "c9" });
    const bar = await screen.findByRole("toolbar", { name: "Review changes" });
    fireEvent.click(within(bar).getByRole("button", { name: "Next change" }));
    expect((await found("[data-slide-edits]")).textContent).toContain("Why sponsor Spring LAN");
    await waitFor(() => expect(within(bar).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(within(bar).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(deckHost.calls).toContainEqual(["review", { changes: ["c2"], verdict: "accept", rev: "c9" }]));
  });

  it("never offers a verdict without a revision: a host that names none keeps the verbs off, the diffs still drawn", async () => {
    const view = revised();
    open({ ...view, renders: { file: null, proposed: null }, renderError: "There is no picture of the slides: LibreOffice is not installed on this host or on one it reaches." });
    const bar = await screen.findByRole("toolbar", { name: "Review changes" });
    // The strip still takes him to the change.
    await waitFor(() => expect(thumbs().length).toBeGreaterThan(0));
    fireEvent.click(thumbs().find((t) => t.dataset.slide === "2")!);
    expect((await found("[data-slide-edits]")).textContent).toContain("Why sponsor Spring LAN");
    await new Promise((done) => setTimeout(done, 20));
    expect(within(bar).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(true);
    expect(within(bar).getByRole("button", { name: "Reject" }).hasAttribute("disabled")).toBe(true);
    expect(deckHost.calls.some(([m]) => m === "review")).toBe(false);
  });

  it("a press the host refuses because the changes moved on says so and reads the deck again", async () => {
    open(revised());
    const bar = await screen.findByRole("toolbar", { name: "Review changes" });
    await waitFor(() => expect(within(bar).getByRole("button", { name: "Next change" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(within(bar).getByRole("button", { name: "Next change" }));
    await waitFor(() => expect(within(bar).getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(false));
    deckHost.review = async (changes, verdict, rev) => {
      deckHost.calls.push(["review", { changes, verdict, rev }]);
      throw new Error("The suggestions changed since this preview. Nothing was accepted or rejected; look at them again.");
    };
    const opens = deckHost.calls.filter(([what]) => what === "open").length;
    fireEvent.click(within(bar).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(deckHost.calls.filter(([what]) => what === "open").length).toBe(opens + 1));
  });

  it("bytes from another revision are no failure: the view is read again, with no failed line", async () => {
    moved = true;
    open(deckView());
    await waitFor(() => expect(deckHost.calls.filter(([what]) => what === "open").length).toBe(2));
    await waitFor(() => expect(document.querySelector("[data-slides-stage]")?.textContent).toContain("Slide 1"));
    expect(document.querySelector('[data-canvas-state="failed"]')).toBeNull();
  });

  it("a deck the host has no picture of offers no Retry: there is nothing here to read again", async () => {
    open(deckView({ renders: { file: null, proposed: null }, renderError: "LibreOffice is not installed on this host" }));
    const line = await found('[data-canvas-state="failed"]');
    expect(within(line).queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("says why with the host's reason alone, not the line's own word twice", async () => {
    open(deckView({ renders: { file: null, proposed: null }, renderError: "There is no picture of the slides: LibreOffice is not installed on this host or on one it reaches." }));
    const line = await found('[data-canvas-state="failed"]');
    expect(line.textContent).toContain("Install them under Settings, Connections, Conversion tools.");
    expect(line.textContent).not.toContain("no picture");
    expect(line.textContent).not.toContain("LibreOffice");
    expect(renderDetail("There is no picture of the slides: the converter stopped.")).toBe("The converter stopped.");
    expect(renderDetail("Something else")).toBe("Something else");
    // A program's name never reaches the screen: what he can do instead.
    expect(renderDetail("There is no picture of the slides: LibreOffice is not installed on this host or on one it reaches.")).toBe(
      "The computer that draws this file is missing the tools for it. Install them under Settings, Connections, Conversion tools.",
    );
    // Round 2 R1-O7: the canvas knows the computer that draws the deck (`useFailedWords`), and names it.
    expect(renderDetail("There is no picture of the slides: LibreOffice is not installed on this host or on one it reaches.", "the box")).toBe(
      "The box is missing the tools that draw and read this file. Install them under Settings, Connections, Conversion tools.",
    );
  });

  it("holds the bar's bone and the deck's shape while it loads, the strip under the stage in a narrow canvas", async () => {
    open(deckView(), () => new Promise<DeckView>(() => undefined));
    const bar = await found("[data-canvas-bar]");
    // Skullet's bones, drawn from samples: the bar's Zoom and Present, the strip's numbers, the stage's slide on paper.
    expect(bar.querySelector("[data-region][data-bones]")).not.toBeNull();
    expect(bar.querySelector("[skullet-loading]")?.textContent).toContain("Present");
    const bones = await found("[data-slides-skeleton]");
    expect(bones.querySelector('[data-slot="skeleton"]')).toBeNull();
    expect(bones.querySelectorAll("[data-region][data-bones]")).toHaveLength(4);
    expect(bones.querySelector('[data-slides-skeleton-stage] [data-region][data-bones-on="paper"] [data-paper-bones="slide"]')).not.toBeNull();
    expect(bones.className).toContain("@container");
    expect(bones.lastElementChild!.className).toContain("@max-[400px]:flex-col-reverse");
    // A file he can most often edit by hand holds the format row's place too, so nothing drops when it lands.
    expect(bones.querySelector("[data-slides-skeleton-row]")?.className).toContain("h-9");
    // The stage row sits on the stage band with its inset, as the loaded slide does, so nothing moves when the deck lands.
    const stage = bones.querySelector("[data-slides-skeleton-stage]")!;
    expect(stage.className).toContain("bg-(--slide-stage)");
    expect(stage.className).toContain("pb-(--slide-stage-inset)");
  });

  it("draws the deck over its bones when it lands, and leaves no bone", async () => {
    let land: (() => void) | null = null;
    open(deckView(), () => new Promise<DeckView>((yes) => (land = () => yes(deckHost.view))));
    await found("[data-slides-skeleton] [skullet-loading]");
    await waitFor(() => expect(land).not.toBeNull());
    await act(async () => land!());
    expect(await found("[data-slides-stage]")).toBeTruthy();
    expect(document.querySelector("[data-slides-skeleton]")).toBeNull();
    await waitFor(() => expect(document.querySelector("[skullet-loading]")).toBeNull());
  });

  it("draws a deck the host could not open as the centred failure with its reason and Retry, with no bones and no state line", async () => {
    let fail = true;
    let held: (() => void) | null = null;
    open(deckView(), () => (fail ? Promise.reject(new Error("The deck could not be read.")) : new Promise<DeckView>((yes) => (held = () => yes(deckHost.view)))));
    const failed = await found("[data-canvas-failed]");
    expect(failed.textContent).toContain("Couldn't open this deck");
    expect(failed.textContent).toContain("The deck could not be read.");
    expect(document.querySelector('[data-canvas-state="failed"]')).toBeNull();
    expect(document.querySelector("[data-slides-skeleton]")).toBeNull();
    expect(document.querySelector("[data-canvas-bar] [data-region][data-bones]")).toBeNull();
    fail = false;
    fireEvent.click(within(failed).getByRole("button", { name: "Retry" }));
    // Council round 12 (the walk): Retry spins in place, the failure kept, until the deck answers; never bones first.
    await waitFor(() => expect(held).not.toBeNull());
    expect(within(failed).getByRole("button", { name: "Retry" }).querySelector("[data-busy]")).not.toBeNull();
    expect(document.querySelector("[data-slides-skeleton]")).toBeNull();
    expect(failed.isConnected).toBe(true);
    await act(async () => held!());
    expect(await found("[data-slides-stage]")).toBeTruthy();
    await waitFor(() => expect(document.querySelector("[data-canvas-failed]")).toBeNull());
  });

  it("shows a change to the speaker notes once, in the Notes section", async () => {
    const view = deckView({
      slides: [slide(1, { notes: "Thank the sponsors", change: "c1", tint: "add", from: "proposed" }), ...Array.from({ length: 11 }, (_, i) => slide(i + 2))],
      changes: [change("c1", 1, { edits: [{ where: "Title", before: "Hello", after: "Welcome" }, { where: "Notes", before: "Thank them", after: "Thank the sponsors" }] })],
      renders: { file: { rev: "f1", size: 1000, pages: 12 }, proposed: { rev: "p1", size: 1000, pages: 12 } },
    });
    open(view);
    const edits = await found("[data-slide-edits]");
    expect(edits.textContent).toContain("Welcome");
    expect(edits.textContent).not.toContain("Notes");
    expect(edits.textContent).not.toContain("Thank");
    const notes = await found("[data-slide-notes-edit]");
    expect(notes.querySelector(".line-through")!.textContent).toBe("Thank them");
    expect(notes.textContent).toContain("Thank the sponsors");
    expect(screen.getAllByText(/Thank the sponsors/)).toHaveLength(1);
  });

  it("shows what the agent wrote directly with its Undo", async () => {
    open(deckView({ mode: "writes", written: { id: "w1", text: "Wrote notes for 12 slides", at: Date.UTC(2026, 10, 23, 17) } }));
    const written = await found("[data-canvas-written]");
    expect(written.textContent).toContain("Wrote notes for 12 slides");
    fireEvent.click(within(written).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(deckHost.calls).toContainEqual(["undo", "w1"]));
  });
});

describe("find on a deck's words", () => {
  function words(hand?: DeckView["hand"]) {
    open(
      deckView({
        slides: [
          slide(1, { shapes: [{ id: 2, name: "Title 1", bbox: [0.1, 0.1, 0.9, 0.3], text: "Spring LAN", kind: "text", quad: [[0.1, 0.1], [0.9, 0.1], [0.9, 0.3], [0.1, 0.3]] }] }),
          slide(2, { shapes: [{ id: 3, name: "Body", bbox: [0.1, 0.4, 0.9, 0.7], text: "480 players", kind: "text", quad: [[0.1, 0.4], [0.9, 0.4], [0.9, 0.7], [0.1, 0.7]] }], notes: "Players arrive at 9" }),
          slide(3, { shapes: [{ id: 5, name: "Table 4", bbox: [0.1, 0.4, 0.9, 0.8], text: "", kind: "table", cells: [["Team", "Players"]], quad: [[0.1, 0.4], [0.9, 0.4], [0.9, 0.8], [0.1, 0.8]] }] }),
        ],
        renders: { file: { rev: "f1", size: 10, pages: 3 }, proposed: null },
        ...(hand ? { hand } : {}),
      }),
    );
  }
  const bar = () => document.querySelector<HTMLElement>("[data-deck-find]");
  const count = () => document.querySelector("[data-deck-find-count]")?.textContent;
  const field = () => screen.getByRole("textbox", { name: "Find" });

  it("Edit → Find… opens the bar over the stage, on a deck he can only read too; it finds across slides and notes and steps match to match", async () => {
    words();
    const deck = await found("[data-slides]");
    // The deck answers Find…, so ⌘F with the caret in it is the deck's and not the app's.
    await waitFor(() => expect(deck.closest("[data-editor-answers]")?.getAttribute("data-editor-answers")).toContain("find"));
    expect(bar()).toBeNull();
    act(() => void workCommands.run("find"));
    expect(bar()).not.toBeNull();
    expect(document.activeElement).toBe(field());
    expect(within(bar()!).getByRole("search", { name: "Find in deck" })).toBeTruthy();
    fireEvent.change(field(), { target: { value: "players" } });
    // The shape on slide 2 first: the slide goes on the stage and its shape is outlined.
    expect(count()).toBe("1 of 3");
    await waitFor(() => expect(thumbs()[1].getAttribute("aria-current")).toBe("true"));
    expect((await found('[data-slide-mark="found"]')).querySelector("polygon")!.getAttribute("stroke")).toBe("var(--sel-line-dark-pic)");
    // Return steps on: the notes of the same slide, with no outline on the slide.
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(count()).toBe("2 of 3");
    expect(document.querySelector('[data-slide-mark="found"]')).toBeNull();
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(count()).toBe("3 of 3");
    await waitFor(() => expect(thumbs()[2].getAttribute("aria-current")).toBe("true"));
    // Past the last, the first again; Shift-Return steps back.
    fireEvent.click(screen.getByRole("button", { name: "Next match" }));
    expect(count()).toBe("1 of 3");
    fireEvent.keyDown(field(), { key: "Enter", shiftKey: true });
    expect(count()).toBe("3 of 3");
    // Match case: the notes' "Players" and the table's go.
    fireEvent.click(screen.getByRole("button", { name: "Match case" }));
    expect(count()).toBe("1 of 1");
    fireEvent.change(field(), { target: { value: "nobody" } });
    expect(count()).toBe("No results");
    expect(screen.getByRole("button", { name: "Next match" }).hasAttribute("disabled")).toBe(true);
  });

  it("Escape closes it and gives the keyboard to what he found: the shape picked, the notes' words chosen", async () => {
    words({ undo: false, redo: false });
    await found("[data-slides-stage]");
    act(() => void workCommands.run("find"));
    fireEvent.change(field(), { target: { value: "players" } });
    await found('[data-slide-mark="found"]');
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(bar()).toBeNull();
    const shape = await found('[data-shape="3"]');
    await waitFor(() => expect(shape.getAttribute("aria-pressed")).toBe("true"));
    expect(document.activeElement).toBe(shape);
    // ⌘F again opens on his last words, chosen; the notes' match closed on chooses its words in the field.
    act(() => void workCommands.run("find"));
    expect(field()).toHaveProperty("value", "players");
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(count()).toBe("2 of 3");
    fireEvent.click(screen.getByRole("button", { name: "Close find" }));
    const notes = document.querySelector<HTMLTextAreaElement>("[data-slide-notes-field]")!;
    expect(document.activeElement).toBe(notes);
    expect([notes.selectionStart, notes.selectionEnd]).toEqual([0, 7]);
  });

  it("keeps its keys to itself: F5 and ⌘↩ typed in it start no show", async () => {
    shows.asks.length = 0;
    words();
    await found("[data-slides-stage]");
    act(() => void workCommands.run("find"));
    expect(fireEvent.keyDown(field(), { key: "F5" })).toBe(true);
    expect(fireEvent.keyDown(field(), { key: "Enter", metaKey: true })).toBe(true);
    await new Promise((done) => setTimeout(done, 20));
    expect(shows.asks).toHaveLength(0);
  });
});

describe("slide imports and Google", () => {
  const GOOGLE = { at: "google" as const, fileId: "d1", account: "owner@example.test", mime: "application/vnd.google-apps.presentation" };
  /** Answers the methods a test names, the rest as the fake host does. */
  const answer = (methods: Record<string, (params?: Record<string, unknown>) => Promise<unknown>>) => {
    const original = host.current!.link.request;
    const asked: Array<[string, unknown]> = [];
    host.current!.link.request = (method, params) => {
      asked.push([method, params]);
      return methods[method] ? methods[method](params) : original(method, params);
    };
    return asked;
  };
  const readOnlyView = (from: NonNullable<DeckView["readOnly"]>["from"], over: Partial<DeckView> = {}) => {
    const { mode: _mode, ...view } = deckView({ readOnly: { from }, ...over });
    return view as DeckView;
  };

  it("an import is read only: one quiet line and its press, with its busy state, and no mode", async () => {
    open(readOnlyView("ppt", { name: "Pitch.ppt" }), undefined, undefined, { at: "file", host: "local", path: "/work/Pitch.ppt" });
    let done!: () => void;
    const asked = answer({ "work.slides.copyToEdit": () => new Promise((res) => (done = () => res({ itemId: "copy" }))) });
    const line = await found("[data-slide-notice]");
    expect(line.textContent).toBe("Read onlyMake a copy to editFitPresent");
    // One row above the slides: Present ends the quiet line, and the bar holds none.
    expect(within(line).getByRole("button", { name: "Present" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Present" })).toHaveLength(1);
    // The kind's bar draws nothing of its own for it: the stage's zoom stands before Present in the line.
    expect(document.querySelector("[data-canvas-tools]")?.childElementCount ?? 0).toBe(0);
    expect(line.querySelector("[data-slides-zoom]")?.textContent).toBe("Fit");
    expect(screen.queryByRole("radiogroup")).toBeNull();
    const press = within(line).getByRole("button", { name: "Make a copy to edit" }) as HTMLButtonElement;
    fireEvent.click(press);
    await waitFor(() => expect(press.disabled).toBe(true));
    expect(line.querySelector("[data-slot=spinner]")).not.toBeNull();
    expect(asked).toContainEqual(["work.slides.copyToEdit", { itemId: item.id }]);
    act(() => done());
    await waitFor(() => expect(press.disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(await screen.findByRole("menuitem", { name: "Make a copy to edit" })).toBeTruthy();
  });

  it("says nothing the Files header says: a mail's file keeps the press alone", () => {
    const mail = { at: "mail" as const, account: "a", messageId: "m", attachmentId: "x", name: "Brief.odp" } as unknown as CanvasItem["source"];
    expect(noticeOf({ source: mail, sessionId: "filespane_w1" }, { from: "odp" }, false, async () => {}, async () => {})).toMatchObject({ words: null, press: { label: "Make a copy to edit" } });
    expect(noticeOf({ source: mail, sessionId: "t1" }, { from: "odp" }, false, async () => {}, async () => {})).toMatchObject({ words: "Read only" });
    expect(noticeOf({ source: { at: "file", host: "local", path: "/w/a.pptx" }, sessionId: "t1" }, undefined, false, async () => {}, async () => {})).toBeNull();
  });

  it("offers a deck moved or taken away its folder in Files, not Retry, which cannot bring it back", async () => {
    files.opened.length = 0;
    open(deckView(), async () => {
      throw new Error("Pitch.pptx is not where it was.");
    }, undefined, { at: "file", host: "local", path: "/work/Spring/Pitch.pptx" });
    const failed = await found("[data-canvas-failed]");
    expect(within(failed).queryByRole("button", { name: "Retry" })).toBeNull();
    fireEvent.click(within(failed).getByRole("button", { name: "Show in Files" }));
    await waitFor(() => expect(files.opened).toEqual([[{ id: "w1", environmentId: "local" }, { page: { at: { at: "file", host: "local", path: "/work/Spring" }, name: "Spring" } }]]));
  });

  it("gives the Keynote export instruction by itself, and any other failure its Retry", async () => {
    open(deckView(), async () => {
      throw new Error(KEYNOTE_EXPORT);
    });
    const failed = await found("[data-canvas-failed]");
    expect(failed.textContent).toBe(`Couldn't open this deck${KEYNOTE_EXPORT}`);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    cleanup();
    open(deckView(), async () => {
      throw new Error("No host in reach converts key to pptx.");
    });
    expect(await screen.findByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it.each(["pps", "ppsx"])("shows a %s normally until Files supplies the opening press", async (ext) => {
    shows.asks.length = 0;
    const source = { at: "file" as const, host: "local", path: `/work/demo.${ext}` };
    const view = readOnlyView(ext as "pps", { name: `demo.${ext}` });
    open(view, undefined, undefined, source);
    await screen.findByRole("button", { name: "Present" });
    expect(shows.asks).toHaveLength(0);
    const pushed = canvasItem(`pushed-${ext}`, { kind: "slides", source });
    act(() => host.current!.push([item, pushed], pushed.id));
    await found("[data-slides]");
    expect(shows.asks).toHaveLength(0);
    act(() => noteSlidesOpenedByHand("local", pushed));
    await waitFor(() => expect(shows.asks).toHaveLength(1));
    expect(shows.asks[0]).toMatchObject({ title: "demo", from: "start", mode: "full" });
  });

  it("keeps Google read only and offers Present, Read again, and a copy to edit", async () => {
    open(readOnlyView("google"), undefined, undefined, GOOGLE);
    expect((await found("[data-slide-notice]")).textContent).toBe("Read onlyMake a copy to editFitPresent");
    expect(await screen.findByRole("button", { name: "Present" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(await screen.findByRole("menuitem", { name: "Read again from Google" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Open in Google" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Make a copy to edit" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Save to Google Slides" })).toBeNull();
  });

  it("hears a change in Drive for its own item: Changed in Google, then Read again", async () => {
    open(readOnlyView("google"), undefined, undefined, GOOGLE);
    const asked = answer({ "work.google.watch": async () => ({ behind: false, unsent: 0, url: "u" }), "work.google.reload": async () => ({ behind: false, unsent: 0, url: "u" }) });
    const line = await found("[data-slide-notice]");
    const push = (itemId: string) => act(() => host.pushes.forEach((listener) => listener({ push: "work.google", sessionId: "t1", itemId, state: { behind: true, unsent: 0, url: "u" } } as never)));
    push("another item");
    expect(line.textContent).toBe("Read onlyMake a copy to editFitPresent");
    push(item.id);
    await waitFor(() => expect(document.querySelector("[data-slide-notice]")!.textContent).toBe("Changed in GoogleRead againFitPresent"));
    fireEvent.click(screen.getByRole("button", { name: "Read again" }));
    await waitFor(() => expect(document.querySelector("[data-slide-notice]")!.textContent).toBe("Read onlyMake a copy to editFitPresent"));
    expect(asked.map(([method]) => method)).toContain("work.google.reload");
  });

  it("says when Drive could not be reached and the copy read before is shown, and when that copy was read", async () => {
    open({ ...readOnlyView("google"), readOnly: { from: "google", offline: true } }, undefined, undefined, GOOGLE);
    expect((await found("[data-slide-notice]")).textContent).toBe("Couldn't reach GoogleRead againFitPresent");
    cleanup();
    // Which copy: the time the host says it was read from Drive.
    const at = new Date(new Date().setHours(13, 40, 0, 0)).getTime();
    open({ ...readOnlyView("google"), readOnly: { from: "google", offline: true, readAt: at } }, undefined, undefined, GOOGLE);
    expect((await found("[data-slide-notice]")).textContent).toBe("Copy from 1:40 PMCouldn't reach GoogleRead againFitPresent");
  });

  it("opens the Google account dialog from an uploadable deck", async () => {
    open(deckView({ canUpload: true }));
    const uploads: unknown[] = [];
    answer({
      "work.google.accounts": async () => ({ accounts: [{ account: "owner@example.test", files: true }], picker: false }),
      "work.google.upload": async (params) => (uploads.push(params), { url: "https://docs.google.com/presentation/d/dummy/edit" }),
    });
    await found("[data-slides]");
    expect(document.querySelector("[data-slide-notice]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Save to Google Slides" }));
    const dialog = await screen.findByRole("dialog", { name: "Save to Google Slides" });
    expect(await within(dialog).findByText("owner@example.test")).toBeTruthy();
    const save = within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(uploads).toEqual([{ itemId: item.id, account: "owner@example.test" }]));
  });
});

describe("the stage's rules", () => {
  it("fills the pane at Fit, short enough for the notes; a zoom is the slide at a share of its own size", () => {
    expect(stageWidth(2000, 2000, 16 / 9)).toBe(1968);
    expect(stageWidth(500, 2000, 16 / 9)).toBe(468);
    expect(stageWidth(2000, 450, 16 / 9)).toBe(533);
    // A full Files tab on his 3200pt display: as wide as the notes allow, never 760.
    expect(stageWidth(3200 - 140, 1700, 16 / 9)).toBe(2755);
    expect(stageWidth(800, 700, 16 / 9, 1, 12_192_000)).toBe(1280);
    expect(stageWidth(800, 700, 4 / 3, 0.5, 9_144_000)).toBe(480);
  });
  it("counts the current slide's change and finds a change's slide where it lands", () => {
    const view = revised();
    expect(changeIndex(view, "1")).toBe(-1);
    expect(changeIndex(view, "ghost:6")).toBe(1);
    expect(slideOfChange(view, view.changes[1])!.key).toBe("6");
  });
});
