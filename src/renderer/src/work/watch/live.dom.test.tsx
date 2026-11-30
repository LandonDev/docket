// @vitest-environment jsdom
import { act, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkingPush } from "@shared/contract-work-working";

/** A kind's body and its item's touches: every agent's heard, the followed subagent's taken to its place, again on a rejoin. */

vi.mock("../../lib/connection", async (original) => {
  const link = { environmentId: "local", request: async () => ({ pane: "t1", names: [] }), onPush: () => () => undefined, onOpen: () => () => undefined };
  return { ...(await original<typeof import("../../lib/connection")>()), registry: { linkOf: () => link, onLink: () => () => undefined } };
});

import { resetCanvasStore, setWatch, watchOf } from "../canvas/store";
import { rejoined } from "./follow";
import { useFollowedPlace, useItemTouches } from "./live";
import { applyTouch, resetTouches, watchPane } from "./touches";
import { rejoin, startWatch } from "./watchSeat";
import { blockElement, WrittenTints } from "../docs/writtenTint";
import { WRITTEN } from "../../lib/ease";

const ITEM = { id: "doc", sessionId: "t1" };
let seq = 0;
const touch = (over: Partial<WorkingPush>) => act(() => applyTouch("local", { push: "work.touch", pane: "t1", by: "kid", ref: "r", item: "doc", effect: "write", seq: ++seq, at: 0, ...over }));
let off = () => {};

beforeEach(() => {
  resetTouches();
  resetCanvasStore();
  off = watchPane("local", "t1");
});
afterEach(() => {
  off();
  vi.useRealTimers();
});

describe("the item's touches", () => {
  it("are heard by the item's body alone, from any agent", () => {
    const heard = vi.fn();
    renderHook(() => useItemTouches("local", ITEM, heard));
    touch({ by: "a" });
    touch({ by: "b", item: "other" });
    expect(heard.mock.calls.map(([t]) => t.by)).toEqual(["a"]);
  });

  it("take a following view to the followed subagent's place, never another's or once he took over, and to its last on a rejoin", () => {
    setWatch("t1", startWatch("kid", false, true));
    const place = vi.fn();
    renderHook(() => useFollowedPlace("local", ITEM, place));
    touch({ where: { page: 3 } });
    touch({ by: "sib", where: { page: 9 } });
    expect(place.mock.calls.map(([t]) => t.where)).toEqual([{ page: 3 }]);
    act(() => setWatch("t1", { ...watchOf("t1")!, following: false }));
    touch({ where: { page: 4 } });
    expect(place).toHaveBeenCalledTimes(1);
    // Follow: the store moves, then the rejoin is told before anything renders again.
    setWatch("t1", rejoin(watchOf("t1")!));
    rejoined("t1", "doc");
    expect(place.mock.calls.at(-1)?.[0].where).toEqual({ page: 4 });
  });
});

describe("a document's written tint", () => {
  function editorOf() {
    const dom = document.createElement("div");
    dom.innerHTML = '<div data-doc-scroller><div data-id="b0">Title</div><div data-id="b1">The second block</div></div>';
    document.body.append(dom);
    const changes = new Set<() => void>();
    return {
      document: [{ id: "b0" }, { id: "b1" }],
      domElement: dom,
      onChange: (listener: () => void) => (changes.add(listener), () => changes.delete(listener)),
      /** The editor takes a change: the write's frames came. */
      change: () => act(() => changes.forEach((l) => l())),
    };
  }

  it("names a block by its place among the top-level blocks, and none past the end", () => {
    const editor = editorOf();
    expect(blockElement(editor, 1)?.textContent).toBe("The second block");
    expect(blockElement(editor, 5)).toBeNull();
    expect(blockElement(editor, undefined)).toBeNull();
  });

  it("tints the block a write landed in once the editor takes the change, fades it after its hold, and lets it go; a read or a suggestion tints nothing", () => {
    vi.useFakeTimers();
    const editor = editorOf();
    const view = render(<WrittenTints env="local" item={ITEM} editor={editor} />);
    touch({ effect: "read", where: { block: 1 } });
    touch({ effect: "suggest", where: { block: 1 } });
    editor.change();
    act(() => vi.advanceTimersByTime(WRITTEN.waitMs));
    expect(view.container.querySelector("[data-written]")).toBeNull();
    touch({ where: { block: 1 } });
    expect(view.container.querySelector("[data-written]")).toBeNull();
    editor.change();
    expect(view.container.querySelector("[data-written]")?.getAttribute("data-written")).toBe("on");
    act(() => vi.advanceTimersByTime(WRITTEN.holdMs));
    expect(view.container.querySelector("[data-written]")?.getAttribute("data-written")).toBe("fading");
    act(() => vi.advanceTimersByTime(WRITTEN.fadeMs));
    expect(view.container.querySelector("[data-written]")).toBeNull();
    touch({ where: { block: 7 } });
    editor.change();
    expect(view.container.querySelector("[data-written]")).toBeNull();
  });

  it("lays a write's mark on the text as it stands when the editor took its change before the touch came", () => {
    vi.useFakeTimers();
    const view = render(<WrittenTints env="local" item={ITEM} editor={editorOf()} />);
    touch({ where: { block: 1 } });
    act(() => vi.advanceTimersByTime(WRITTEN.waitMs - 1));
    expect(view.container.querySelector("[data-written]")).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(view.container.querySelector("[data-written]")).toBeTruthy();
  });

  /** The editor with its block below the fold: the scroller 400px tall at the top, the block at 900. */
  function belowTheFold(editor: ReturnType<typeof editorOf>) {
    const block = blockElement(editor, 1)!;
    const scroller = block.closest<HTMLElement>("[data-doc-scroller]")!;
    scroller.getBoundingClientRect = () => ({ top: 0, bottom: 400, left: 0, right: 10, width: 10, height: 400, x: 0, y: 0, toJSON: () => ({}) });
    Object.defineProperty(scroller, "clientHeight", { value: 400 });
    block.getBoundingClientRect = () => ({ top: 900, bottom: 940, left: 0, right: 10, width: 10, height: 40, x: 0, y: 900, toJSON: () => ({}) });
    return scroller;
  }

  it("brings the followed subagent's block into view with its mark, and leaves one in view where it is", () => {
    document.documentElement.dataset.motion = "reduced";
    setWatch("t1", startWatch("kid", false, true));
    const editor = editorOf();
    const scroller = blockElement(editor, 1)!.closest<HTMLElement>("[data-doc-scroller]")!;
    render(<WrittenTints env="local" item={ITEM} editor={editor} />);
    touch({ where: { block: 1 } });
    editor.change();
    expect(scroller.scrollTop).toBe(0);
    belowTheFold(editor);
    touch({ where: { block: 1 } });
    // The scroll waits for the change, as the mark does.
    expect(scroller.scrollTop).toBe(0);
    editor.change();
    // The block's middle at the scroller's: 900 - (400 - 40) / 2.
    expect(scroller.scrollTop).toBe(720);
    delete document.documentElement.dataset.motion;
  });

  it("tints but doesn't scroll when he took over, or the view went to another subagent, between the touch and its mark", () => {
    document.documentElement.dataset.motion = "reduced";
    setWatch("t1", startWatch("kid", false, true));
    const editor = editorOf();
    const scroller = belowTheFold(editor);
    const view = render(<WrittenTints env="local" item={ITEM} editor={editor} />);
    touch({ where: { block: 1 } });
    act(() => setWatch("t1", { ...watchOf("t1")!, following: false }));
    editor.change();
    expect(scroller.scrollTop).toBe(0);
    expect(view.container.querySelector("[data-written]")).toBeTruthy();
    act(() => setWatch("t1", startWatch("kid", false, true)));
    touch({ where: { block: 1 } });
    act(() => setWatch("t1", startWatch("sib", false, true)));
    editor.change();
    expect(scroller.scrollTop).toBe(0);
    expect(view.container.querySelectorAll("[data-written]")).toHaveLength(2);
    delete document.documentElement.dataset.motion;
  });

  it("keeps a write waiting through another change that doesn't show its block yet", () => {
    vi.useFakeTimers();
    const editor = editorOf();
    const view = render(<WrittenTints env="local" item={ITEM} editor={editor} />);
    touch({ where: { block: 2 } });
    editor.change();
    expect(view.container.querySelector("[data-written]")).toBeNull();
    // The block the write made arrives with the next change.
    editor.domElement.querySelector("[data-doc-scroller]")!.insertAdjacentHTML("beforeend", '<div data-id="b2">New</div>');
    editor.document.push({ id: "b2" });
    editor.change();
    expect(view.container.querySelector("[data-written]")).toBeTruthy();
  });
});
