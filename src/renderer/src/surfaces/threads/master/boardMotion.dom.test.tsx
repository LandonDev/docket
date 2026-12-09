// @vitest-environment jsdom
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOARD_LIVE, DUR, WRITTEN } from "../../../lib/ease";
import type { BoardDigest } from "@server/shared/contract-batch";
import { tooltipChunk, TooltipProvider, warmTooltips } from "../../../components/ui/tooltip";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { wireMeta } from "../../../test/fakeMetaLink";
import { MasterRowView } from "./MasterRow";
import { arrive, fadeIn, liveChange, liveMove, ownRequest, riseIn, settleBoardMotionForTest, useBoardMotion, useListMotion, useLiveFade, type Entering } from "./boardMotion";

/**
 * Motion on the master board (boardMotion.ts): what may move, and that
 * nothing else does. A change moves only when it arrived by itself on a
 * board that has stood a moment in a window he has been looking at; never at
 * first paint, for his own act, or while catching up. Every animation is
 * finite, and the arrival mark's layer is removed when its fade ends.
 */

let reduced = false;
vi.mock("../../../lib/motion", () => ({ reducedMotion: () => reduced }));

type Fake = { keyframes: Keyframe[]; options: KeyframeAnimationOptions; el: Element; onfinish: (() => void) | null; oncancel: (() => void) | null; cancel: () => void; cut: boolean };
let played: Fake[] = [];

beforeEach(() => {
  reduced = false;
  played = [];
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  (HTMLElement.prototype as unknown as { animate: unknown }).animate = function (this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
    const fake: Fake = {
      keyframes,
      options,
      el: this,
      onfinish: null,
      oncancel: null,
      cut: false,
      cancel() {
        if (fake.cut) return;
        fake.cut = true;
        fake.oncancel?.();
      },
    };
    played.push(fake);
    return fake;
  };
});
afterEach(() => {
  cleanup();
  settleBoardMotionForTest(false);
  delete (HTMLElement.prototype as unknown as { animate?: unknown }).animate;
  vi.useRealTimers();
});

const wait = (ms: number): void => act(() => void vi.advanceTimersByTime(ms));
/** A board on screen that has stood, watched, with no input of his. */
const board = () => {
  const view = renderHook(() => useBoardMotion());
  wait(Math.max(BOARD_LIVE.openMs, BOARD_LIVE.catchUpMs, BOARD_LIVE.inputMs) + 1);
  return view;
};
const el = (): HTMLElement => {
  const node = document.createElement("div");
  document.body.append(node);
  return node;
};

describe("the gate", () => {
  it("lets nothing move with no board on screen, or at a board's first paint", () => {
    expect(liveChange()).toBe(false);
    renderHook(() => useBoardMotion());
    expect(liveChange()).toBe(false);
    wait(BOARD_LIVE.openMs - 1);
    expect(liveChange()).toBe(false);
    wait(BOARD_LIVE.catchUpMs);
    expect(liveChange()).toBe(true);
  });

  it("lets nothing move for his own act: a press, a key or a scroll answers in the same frame", () => {
    board();
    for (const type of ["pointerdown", "keydown", "wheel", "scroll"]) {
      act(() => void window.dispatchEvent(new Event(type)));
      expect(liveChange()).toBe(false);
      wait(BOARD_LIVE.inputMs - 1);
      expect(liveChange()).toBe(false);
      wait(2);
      expect(liveChange()).toBe(true);
    }
  });

  it("lets nothing move while the window is hidden, nor for what arrives as it comes back", () => {
    board();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    expect(liveChange()).toBe(false);
    hidden.mockReturnValue(false);
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(liveChange()).toBe(false);
    wait(BOARD_LIVE.catchUpMs + 1);
    expect(liveChange()).toBe(true);
    hidden.mockRestore();
  });

  it("lets nothing move for the answer to a request of his own, however late it comes", async () => {
    board();
    let answer = (): void => {};
    const asked = ownRequest(new Promise<void>((done) => (answer = done)));
    wait(BOARD_LIVE.inputMs * 5);
    expect(liveChange()).toBe(false);
    answer();
    await act(async () => void (await asked));
    expect(liveChange()).toBe(false);
    wait(BOARD_LIVE.inputMs + 1);
    expect(liveChange()).toBe(true);
    // A request that fails ends the hold as well.
    const failed = ownRequest(Promise.reject(new Error("no")));
    await act(async () => void (await failed.catch(() => {})));
    wait(BOARD_LIVE.inputMs + 1);
    expect(liveChange()).toBe(true);
  });

  it("stops watching when the last board leaves", () => {
    const a = board();
    const b = renderHook(() => useBoardMotion());
    wait(BOARD_LIVE.openMs + BOARD_LIVE.catchUpMs);
    a.unmount();
    expect(liveChange()).toBe(true);
    b.unmount();
    expect(liveChange()).toBe(false);
  });

  it("cuts movement, not fades, under reduced motion", () => {
    board();
    reduced = true;
    expect(liveChange()).toBe(true);
    expect(liveMove()).toBe(false);
  });
});

describe("the three moves", () => {
  it("do nothing when the change is not live", () => {
    const node = el();
    fadeIn(node);
    riseIn(node);
    arrive(node);
    expect(played).toEqual([]);
    expect(node.querySelector("[data-arrival]")).toBeNull();
  });

  it("fade a changed line in over the fast step, opacity alone", () => {
    board();
    fadeIn(el());
    expect(played).toHaveLength(1);
    expect(played[0].keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(played[0].options.duration).toBe(DUR.fast * 1000);
    expect(played[0].options.iterations ?? 1).toBe(1);
  });

  it("bring what arrived in on the one entrance: a fade up 4px over the base step; reduced, the fade alone", () => {
    board();
    riseIn(el());
    expect(played[0].keyframes).toEqual([{ opacity: 0, transform: `translateY(${String(BOARD_LIVE.risePx)}px)` }, { opacity: 1, transform: "translateY(0px)" }]);
    expect(played[0].options.duration).toBe(DUR.base * 1000);
    reduced = true;
    riseIn(el());
    expect(played[1].keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });

  it("lay the arrival mark over the head, hold it, fade it, and take its layer away when the fade ends or is cut", () => {
    board();
    const node = el();
    arrive(node);
    const mark = node.querySelector<HTMLElement>("[data-arrival]")!;
    expect(mark.getAttribute("aria-hidden")).toBe("true");
    expect(mark.className).toContain("pointer-events-none");
    expect(mark.className).toContain("bg-foreground/5");
    expect(mark.className).not.toMatch(/shadow|ring|border-l|blur/);
    const fade = played.at(-1)!;
    expect(fade.el).toBe(mark);
    expect(fade.options.duration).toBe(WRITTEN.holdMs + WRITTEN.fadeMs);
    expect(fade.keyframes.map((k) => k.opacity)).toEqual([1, 1, 0]);
    expect(fade.options.iterations ?? 1).toBe(1);
    fade.onfinish?.();
    expect(node.querySelector("[data-arrival]")).toBeNull();
    // A second arrival replaces the first mark and cuts its fade: one at a time, and none left running on a node
    // that is gone.
    arrive(node);
    const first = played.at(-1)!;
    arrive(node);
    expect(first.cut).toBe(true);
    expect(node.querySelectorAll("[data-arrival]")).toHaveLength(1);
    played.at(-1)!.cancel();
    expect(node.querySelector("[data-arrival]")).toBeNull();
    // The head's band is square, edge to edge.
    arrive(node);
    expect(node.querySelector<HTMLElement>("[data-arrival]")!.className).not.toContain("rounded");
  });

  it("cut the fade of a mark whose host has left the page, at his next scroll", () => {
    board();
    const node = el();
    arrive(node);
    const fade = played.at(-1)!;
    node.remove();
    act(() => void window.dispatchEvent(new Event("scroll")));
    expect(fade.cut).toBe(true);
  });
});

describe("a line that changes in place", () => {
  function Line({ value }: { value: string }) {
    const ref = useLiveFade(value);
    return <span ref={ref}>{value}</span>;
  }

  it("fades its new words in, with nothing at its first paint and nothing for the same words", () => {
    board();
    const view = render(<Line value="Wiring the list" />);
    expect(played).toEqual([]);
    view.rerender(<Line value="Wiring the list" />);
    expect(played).toEqual([]);
    view.rerender(<Line value="The list is wired" />);
    expect(played).toHaveLength(1);
    expect(played[0].el.textContent).toBe("The list is wired");
  });

  it("fades only the parts that changed, where the line holds more than them", () => {
    function Row({ value }: { value: string }) {
      const ref = useLiveFade(value, "[data-says], [data-age]");
      return (
        <span ref={ref}>
          <i data-age>just now</i>
          <b data-says>{value}</b>
          <em data-fact>2 of 5</em>
        </span>
      );
    }
    board();
    const view = render(<Row value="a" />);
    view.rerender(<Row value="b" />);
    expect(played.map((p) => (p.el as HTMLElement).tagName)).toEqual(["I", "B"]);
  });

  describe("on a Working row", () => {
    const NOW = new Date(2026, 11, 7, 7, 12).getTime();
    const MIN = 60_000;
    const menu = { rowsFor: () => [], onPick: () => {}, onOpenChange: () => {} };
    const meta = (over: Partial<SessionMeta> = {}) => ({ ...wireMeta("c1"), environmentId: "local", status: "running", activity: "Editing", ...over }) as SessionMeta;
    const Row = ({ m = meta(), digest }: { m?: SessionMeta; digest: BoardDigest }) => (
      <TooltipProvider>
        <MasterRowView meta={m} digest={digest} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="working" clock="41m" now={NOW} />
      </TooltipProvider>
    );
    // The working spinner's turn is the mark's own, endless by design; every other animation here is a fade.
    const faded = () => played.filter((p) => p.el.getAttribute("data-slot") !== "spinner").map((p) => p.el);

    it("fades the status's sentence (`[data-row-said]`) when the thread says something new, and nothing else of the row", () => {
      board();
      const view = render(<Row digest={{ state: "Wiring the list.", stateAt: NOW - 2 * MIN }} />);
      expect(faded()).toEqual([]);
      view.rerender(<Row digest={{ state: "Wiring the list.", stateAt: NOW - 2 * MIN }} />);
      expect(faded()).toEqual([]);
      view.rerender(<Row digest={{ state: "The list is wired.", stateAt: NOW - MIN }} />);
      const said = document.querySelector("[data-row-said]")!;
      expect(said.textContent).toBe("The list is wired");
      expect(faded()).toContain(said);
      // Only the status's words and when they were said: never the title, the clock, the percent or the row.
      for (const el of faded()) expect(el.matches("[data-row-said], [data-row-status], [data-line-age]")).toBe(true);
      for (const part of ["[data-row-title]", "[data-clock]", "[data-percent]", "[data-board-key], [data-menu-id]"]) {
        const el = document.querySelector(part);
        if (el) expect(faded()).not.toContain(el);
      }
      expect(document.querySelector("[data-bar-aside]")).toBeNull();
    });

    // Once tooltips wake, a worded mark is its cut line's tooltip trigger and its slot becomes the trigger's: the
    // fade finds it by an attribute of its own (`[data-row-status]`), in every session.
    it("keeps the worded status findable after the tooltips woke", async () => {
      board();
      await act(async () => {
        warmTooltips();
        await tooltipChunk.load();
      });
      render(<Row m={meta({ status: "error", activity: undefined, error: "The harness is gone" } as Partial<SessionMeta>)} digest={{}} />);
      const mark = document.querySelector<HTMLElement>("[data-row-status]");
      expect(mark).not.toBeNull();
      // As a trigger it no longer answers to the mark's slot, which the fade once looked for.
      expect(mark!.getAttribute("data-slot")).not.toBe("status-mark");
    });

    it("fades the status's age with its sentence: its place in the lead column, and the one under the sentence for a narrow pane", () => {
      board();
      const view = render(<Row digest={{ state: "Wiring the list.", stateAt: NOW - 2 * MIN }} />);
      view.rerender(<Row digest={{ state: "The list is wired.", stateAt: NOW - MIN }} />);
      const age = document.querySelector("[data-line-age]:not([data-line-age='under'])")!;
      expect(age.textContent).toBe("1 min ago");
      expect(age.closest("[data-row-lead]")).not.toBeNull();
      expect(faded()).toContain(age);
      const under = document.querySelector("[data-line-age='under']")!;
      expect(under.closest("[data-row-thread]")).not.toBeNull();
      expect(faded()).toContain(under);
      // Each faded once.
      expect(new Set(faded()).size).toBe(faded().length);
    });

    it("fades the count's sentence with the words it joins, but not for a tick of the count alone", () => {
      board();
      const busy = (count: number) => meta({ busyWith: { line: "Running the sign-in tests", since: NOW - 5 * MIN, item: "t1", lastOutputAt: NOW - 20_000, count: { done: count, total: 40 } } });
      const view = render(<Row m={busy(14)} digest={{}} />);
      view.rerender(<Row m={busy(15)} digest={{}} />);
      // The busy line is no status of the thread's own: the fade is a status's alone.
      expect(faded()).toEqual([]);
    });
  });

  it("changes at once when the change is his own act", () => {
    board();
    const view = render(<Line value="a" />);
    act(() => void window.dispatchEvent(new Event("pointerdown")));
    view.rerender(<Line value="b" />);
    expect(played).toEqual([]);
  });
});

describe("the list", () => {
  const items = (keys: string[], still: string[] = []): Entering[] => keys.map((key) => ({ key, move: !still.includes(key) }));
  const holder = { current: document.body as HTMLElement };
  function List({ keys, still = [] }: { keys: string[]; still?: string[] }) {
    const moving = useListMotion(keys.join("\n"), holder, () => items(keys, still));
    return (
      <div data-moving={moving || undefined}>
        {keys.map((key) => (
          <div key={key} data-item-key={key}>
            <p>{key}</p>
          </div>
        ))}
      </div>
    );
  }
  const moving = (): boolean => !!document.querySelector("[data-moving]");

  it("lets rows travel for one transition after the order changed by itself, and not at first paint", () => {
    board();
    const view = render(<List keys={["a", "b", "c"]} />);
    expect(moving()).toBe(false);
    view.rerender(<List keys={["b", "a", "c"]} />);
    expect(moving()).toBe(true);
    wait(DUR.slow * 1000 + 100);
    expect(moving()).toBe(false);
  });

  it("holds the travel for the named settle beat past the transition, and no longer", () => {
    board();
    const view = render(<List keys={["a", "b", "c"]} />);
    view.rerender(<List keys={["b", "a", "c"]} />);
    expect(BOARD_LIVE.settleMs).toBe(40);
    wait(DUR.slow * 1000 + BOARD_LIVE.settleMs - 1);
    expect(moving()).toBe(true);
    wait(2);
    expect(moving()).toBe(false);
  });

  it("moves nothing for a change he made, nor under reduced motion", () => {
    board();
    const view = render(<List keys={["a", "b", "c"]} />);
    act(() => void window.dispatchEvent(new Event("keydown")));
    view.rerender(<List keys={["b", "a", "c"]} />);
    expect(moving()).toBe(false);
    wait(BOARD_LIVE.inputMs + 1);
    reduced = true;
    view.rerender(<List keys={["c", "b", "a"]} />);
    expect(moving()).toBe(false);
  });

  it("brings a new row in on the entrance with no mark, and leaves the rows that stayed and a new heading alone", () => {
    board();
    const view = render(<List keys={["a", "b"]} />);
    view.rerender(<List keys={["head", "new", "a", "b"]} still={["head"]} />);
    const row = document.querySelector("[data-item-key='new']")!.firstElementChild!;
    expect(played.map((p) => p.el)).toEqual([row]);
    expect(document.querySelector("[data-item-key] [data-arrival]")).toBeNull();
  });

  // R2-S5 (motion M1): a row that comes in is placed at once where the travel is still opening its place. Its entrance
  // runs on the travel's clock: hidden until the rows that stood there have gone, so it never shows over them or over
  // the rule under them. With nothing travelling it comes in at once.
  it("holds a new row's entrance until the rows travelling out of its place have gone", () => {
    board();
    const view = render(<List keys={["head", "a", "rule"]} still={["head", "rule"]} />);
    view.rerender(<List keys={["head", "new", "a", "rule"]} still={["head", "rule"]} />);
    expect(moving()).toBe(true);
    expect(played).toHaveLength(1);
    expect(played[0].options.delay).toBe(DUR.slow * 1000);
    // Hidden while it waits: the first frame's opacity holds until the entrance starts.
    expect(played[0].options.fill).toBe("backwards");
    expect(played[0].keyframes[0]).toMatchObject({ opacity: 0 });
    // Reduced: nothing travels, so nothing is in its place and it fades in at once.
    reduced = true;
    view.rerender(<List keys={["head", "newer", "new", "a", "rule"]} still={["head", "rule"]} />);
    expect(played).toHaveLength(2);
    expect(played[1].options.delay ?? 0).toBe(0);
  });

  it("ends the travel at his scroll, so the rest snap", () => {
    board();
    const view = render(<List keys={["a", "b", "c"]} />);
    view.rerender(<List keys={["b", "a", "c"]} />);
    expect(moving()).toBe(true);
    act(() => void holder.current.dispatchEvent(new Event("scroll")));
    expect(moving()).toBe(false);
  });

  it("brings a page of rows read at once in still: more than a few new rows is no arrival", () => {
    board();
    const view = render(<List keys={["a"]} />);
    view.rerender(<List keys={[...Array.from({ length: BOARD_LIVE.bulk + 1 }, (_, i) => `n${String(i)}`), "a"]} />);
    expect(played).toEqual([]);
    // Nor do the rows under them glide.
    expect(moving()).toBe(false);
  });
});
