import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { QueuedMessage } from "../lib/tcserver/types";

const storeState = vi.hoisted(() => ({ status: undefined as string | undefined }));
vi.mock("../lib/tcserver/store", () => ({ useSessionMeta: () => undefined, useSessionStatus: () => storeState.status }));
const motionState = vi.hoisted(() => ({ reduce: true }));
vi.mock("@renderer/lib/motion", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@renderer/lib/motion")>()),
  useReducedMotion: () => motionState.reduce,
}));
vi.mock("../motion/tween", () => ({
  // A drop's glide lands at once, so a test reads where it ends; the call keeps its spring.
  tween: vi.fn((_from: number, to: number, options: { onUpdate?: (v: number) => void; onComplete?: () => void }) => {
    options.onUpdate?.(to);
    options.onComplete?.();
    return { stop: vi.fn() };
  }),
}));
const { tween: animate } = await import("../motion/tween");
const { SPRING_GLIDE } = await import("../lib/ease");

const { MessageQueue, droppedOrder, mergeOrder, sendNowHeld, visibleQueue } = await import("./MessageQueue");
// The tune button's popover is drawn by its parts (components/ui/lazy-menus.tsx): warm its body first.
const { menuChunk } = await import("../surfaces/chunks");
const { warmMenus } = await import("./menuRows");
await menuChunk.load();
warmMenus();

const item = (id: string, text: string, stored?: boolean): QueuedMessage => ({ id, text, ts: 1, ...(stored ? { stored } : {}) });
const noop = () => {};

describe("MessageQueue", () => {
  afterEach(() => {
    cleanup();
    storeState.status = undefined;
  });
  it("offers no Send now on a /compact mid-turn, nor on any row behind one: the host would refuse the press", () => {
    const items = [item("a", "before"), item("c", "/compact keep the plan"), item("b", "after")];
    const sendNow = () => screen.queryAllByRole("button", { name: "Send now" }).length;
    storeState.status = "running";
    const { rerender } = render(<MessageQueue sessionId="s" items={items} onSteer={noop} onRemove={noop} onUpdate={noop} onReorder={noop} />);
    expect(sendNow()).toBe(1);
    expect(sendNowHeld(items, true)).toEqual(new Set(["c", "b"]));
    // Between turns the command may go now; the row behind it still waits for it.
    storeState.status = "idle";
    rerender(<MessageQueue sessionId="s" items={items} onSteer={noop} onRemove={noop} onUpdate={noop} onReorder={noop} />);
    expect(sendNow()).toBe(2);
    expect(sendNowHeld(items, false)).toEqual(new Set(["b"]));
  });
  it("offers no Send now on a board order while the thread waits on his answer to a card; an ordinary message keeps it (R10-S3)", () => {
    const items = [{ ...item("o", "Run the batch's Gate step again."), order: true }, item("m", "and check the log")];
    const sendNow = () => screen.queryAllByRole("button", { name: "Send now" }).length;
    storeState.status = "waiting";
    const { rerender } = render(<MessageQueue sessionId="s" items={items} asking onSteer={noop} onRemove={noop} onUpdate={noop} onReorder={noop} />);
    expect(sendNow()).toBe(1);
    expect(sendNowHeld(items, true, true)).toEqual(new Set(["o"]));
    // The card answered: the order may go now.
    storeState.status = "running";
    rerender(<MessageQueue sessionId="s" items={items} onSteer={noop} onRemove={noop} onUpdate={noop} onReorder={noop} />);
    expect(sendNow()).toBe(2);
    expect(sendNowHeld(items, true, false)).toEqual(new Set());
  });
  it("a forward whose line leads with /compact is no command: it and the rows behind it keep Send now (R2-S13)", () => {
    const items = [{ ...item("f", "/compact first\n\n<forwarded-message from=\"T\" wrote=\"thread\">\nx\n</forwarded-message>\nnotes"), forward: true }, item("b", "after")];
    expect(sendNowHeld(items, true)).toEqual(new Set());
  });
  it.each([["xhigh", "Extra high"], ["ultra", "Ultra"]])("uses the shared effort word for %s", (reasoning, word) => {
    const { container, unmount } = render(<MessageQueue sessionId="s" items={[{ ...item("model", "follow up"), reasoning }]} onSteer={noop} onRemove={noop} onUpdate={noop} onReorder={noop} />);
    expect(container.querySelector('[aria-label="Model for this message"]')?.textContent).toContain(word);
    unmount();
  });

  it("on a queued thread, skips a stored item, the held-back boot's first message the transcript already shows", () => {
    expect(visibleQueue([item("a", "first", true), item("b", "second")], true).map((m) => m.id)).toEqual(["b"]);
    expect(visibleQueue([item("a", "first", true), item("b", "second")], false).map((m) => m.id)).toEqual(["a", "b"]);
    render(<MessageQueue items={[item("a", "first", true), item("b", "second")]} queued onSteer={noop} onRemove={noop} onUpdate={noop} onReorder={noop} />);
    expect(screen.getByText("Queued").textContent).toBe("Queued1");
    expect(screen.getByRole("button", { name: "Edit: second" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit: first" })).toBeNull();
  });

  it("draws nothing when every item is stored on a queued thread; elsewhere a stored item keeps its row and controls", () => {
    const { container, unmount } = render(<MessageQueue items={[item("a", "first", true)]} queued onSteer={noop} onRemove={noop} onUpdate={noop} onReorder={noop} />);
    expect(container.innerHTML).toBe("");
    unmount();
    render(<MessageQueue items={[item("a", "first", true)]} onSteer={noop} onRemove={noop} onUpdate={noop} onReorder={noop} />);
    expect(screen.getByRole("button", { name: "Edit: first" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Remove from queue" }).length).toBeGreaterThan(0);
  });

  it("a reorder of the shown rows keeps a hidden item where it was", () => {
    const items = [item("first", "task", true), item("a", "A"), item("b", "B")];
    expect(mergeOrder(items, ["b", "a"])).toEqual(["first", "b", "a"]);
    expect(mergeOrder([item("a", "A"), item("first", "task", true), item("b", "B")], ["b", "a"])).toEqual(["b", "first", "a"]);
    expect(mergeOrder(items, ["a", "b"])).toEqual(["first", "a", "b"]);
  });

  it("a tuned message shows its settings at rest, outside the reveal", () => {
    render(<MessageQueue sessionId="s1" items={[{ ...item("a", "first"), provider: "claude", model: "claude-opus-5-5" }]} onSteer={noop} onRemove={noop} onUpdate={noop} onReorder={noop} />);
    expect(screen.getByRole("button", { name: "Model for this message" }).parentElement!.className).not.toContain("opacity-0");
  });

  it("a tuned Claude message names its model as the picker does, the maker left to the mark", () => {
    render(<MessageQueue sessionId="s1" items={[{ ...item("a", "first"), provider: "claude", model: "claude-opus-5-5", reasoning: "high" }]} onSteer={noop} onRemove={noop} onUpdate={noop} onReorder={noop} />);
    const tune = screen.getByRole("button", { name: "Model for this message" });
    expect(tune.textContent).not.toMatch(/Claude/);
    expect(tune.textContent).toMatch(/^Opus/);
  });

  it("an arriving row enters on a full transform string; under reduced motion it only fades", () => {
    motionState.reduce = false;
    const view = render(<MessageQueue items={[item("a", "first")]} onSteer={noop} onRemove={noop} onUpdate={noop} onReorder={noop} />);
    view.rerender(<MessageQueue items={[item("a", "first"), item("b", "second")]} onSteer={noop} onRemove={noop} onUpdate={noop} onReorder={noop} />);
    const arrived = document.querySelector<HTMLElement>('[data-queue-row="b"]')!;
    expect(arrived.style.transform).toContain("translateY(4px)");
    expect(arrived.style.opacity).toBe("0");
    view.unmount();
    motionState.reduce = true;
    const reduced = render(<MessageQueue items={[item("a", "first")]} onSteer={noop} onRemove={noop} onUpdate={noop} onReorder={noop} />);
    reduced.rerender(<MessageQueue items={[item("a", "first"), item("b", "second")]} onSteer={noop} onRemove={noop} onUpdate={noop} onReorder={noop} />);
    const faded = document.querySelector<HTMLElement>('[data-queue-row="b"]')!;
    expect(faded.style.transform).toBe("");
    expect(faded.style.opacity).toBe("0");
  });

  it("a dropped order shows at once, made against the rows as they are; the host's next order wins", () => {
    const rows = [item("a", "A"), item("b", "B")];
    expect(droppedOrder(rows, { base: "a\u0000b", order: ["b", "a"] }).map((m) => m.id)).toEqual(["b", "a"]);
    expect(droppedOrder(rows, { base: "x\u0000y", order: ["b", "a"] }).map((m) => m.id)).toEqual(["a", "b"]);
    expect(droppedOrder(rows, null).map((m) => m.id)).toEqual(["a", "b"]);
  });
});

describe("MessageQueue reorder", () => {
  // jsdom has no pointer capture.
  HTMLElement.prototype.setPointerCapture ??= () => {};
  HTMLElement.prototype.releasePointerCapture ??= () => {};
  const row = (id: string) => document.querySelector<HTMLElement>(`[data-queue-row="${id}"]`)!;
  const grip = (id: string) => row(id).querySelector<HTMLElement>("[data-queue-grip]")!;
  const order = () => [...document.querySelectorAll<HTMLElement>("[data-queue-row]")].map((el) => el.dataset.queueRow);

  /** Each row 40px tall in its column, its `translate` added, as a browser draws it. */
  function layOut() {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const index = this.dataset.queueRow ? [...this.parentElement!.children].indexOf(this) : 0;
      const y = parseFloat((this.style.translate || "0px 0px").split(" ")[1]!) || 0;
      const top = index * 40 + y;
      return { left: 0, right: 300, width: 300, top, bottom: top + 40, height: 40, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    });
  }

  afterEach(() => {
    cleanup();
    vi.mocked(animate).mockClear();
    vi.restoreAllMocks();
  });

  const three = [item("a", "A"), item("b", "B"), item("c", "C")];

  it("a drag by the grip moves the dragged row alone, the others hold with the insertion line, and the drop shows the new order", () => {
    layOut();
    const onReorder = vi.fn();
    render(<MessageQueue items={three} onSteer={noop} onRemove={noop} onUpdate={noop} onReorder={onReorder} />);
    fireEvent.pointerDown(grip("a"), { button: 0, pointerId: 1, clientX: 10, clientY: 20 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 10, clientY: 45 });
    expect(row("a").style.translate).toBe("0px 25px");
    expect(row("b").style.translate).toBe("");
    expect(row("c").style.translate).toBe("");
    // a, drawn at 25..65, sits before b's middle at 60: the line marks the bottom of b.
    const line = row("b").querySelector<HTMLElement>("[data-queue-drop]")!;
    expect(line.className).toContain("bottom-0");
    expect(document.querySelectorAll("[data-queue-drop]")).toHaveLength(1);
    act(() => {
      fireEvent.pointerUp(window, { pointerId: 1, clientX: 10, clientY: 45 });
    });
    expect(onReorder).toHaveBeenCalledWith(["b", "a", "c"]);
    expect(order()).toEqual(["b", "a", "c"]);
    // Drawn at 25, its new slot at 40: it glides the last 15px down into it, on SPRING_GLIDE.
    const [from, to, options] = vi.mocked(animate).mock.calls.at(-1)! as unknown as [number, number, typeof SPRING_GLIDE];
    expect([from, to]).toEqual([-15, 0]);
    expect(options.stiffness).toBe(SPRING_GLIDE.stiffness);
    expect(document.querySelectorAll("[data-queue-drop]")).toHaveLength(0);
  });

  it("Escape glides the row back to its own slot and reorders nothing", () => {
    layOut();
    const onReorder = vi.fn();
    render(<MessageQueue items={three} onSteer={noop} onRemove={noop} onUpdate={noop} onReorder={onReorder} />);
    fireEvent.pointerDown(grip("a"), { button: 0, pointerId: 1, clientX: 10, clientY: 20 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 10, clientY: 70 });
    fireEvent.keyDown(window, { key: "Escape" });
    const [from, to, options] = vi.mocked(animate).mock.calls.at(-1)! as unknown as [number, number, typeof SPRING_GLIDE];
    expect([from, to]).toEqual([50, 0]);
    expect(options.damping).toBe(SPRING_GLIDE.damping);
    expect(row("a").style.translate).toBe("");
    expect(onReorder).not.toHaveBeenCalled();
    expect(order()).toEqual(["a", "b", "c"]);
  });

  it("a press on the text edits it; only the grip drags", () => {
    render(<MessageQueue items={three} onSteer={noop} onRemove={noop} onUpdate={noop} onReorder={noop} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit: B" }));
    expect(screen.getByRole("textbox", { name: "Edit queued message" })).toBeTruthy();
  });
});
