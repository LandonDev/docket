// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaneVisibilityContext } from "../../hooks/paneVisibility";
import { MARK } from "../../lib/ease";

const reduced = vi.hoisted(() => ({ value: false }));
vi.mock("@renderer/lib/motion", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@renderer/lib/motion")>()),
  useReducedMotion: () => reduced.value,
  reducedMotion: () => reduced.value,
}));

import { WorkingMark } from "./working-mark";

// jsdom has no Web Animations: each one is a handle that records its start.
const handles: { cancel: ReturnType<typeof vi.fn>; startTime: number | null }[] = [];
const animate = vi.fn((_frames: Keyframe[], _timing: KeyframeAnimationOptions) => {
  const handle = { cancel: vi.fn(), startTime: null };
  handles.push(handle);
  return handle as unknown as Animation;
});
const hidden = { value: false };
Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden.value });

beforeEach(() => {
  Object.defineProperty(Element.prototype, "animate", { configurable: true, value: animate });
});
afterEach(() => {
  cleanup();
  reduced.value = false;
  hidden.value = false;
  handles.length = 0;
  delete (Element.prototype as { animate?: unknown }).animate;
  vi.clearAllMocks();
});

const dots = (container: HTMLElement) => [...container.querySelectorAll("[data-slot=working-mark] > span")] as HTMLElement[];

describe("WorkingMark", () => {
  it("moves each dot by one transform animation on MARK's timing, all from 0 on the document timeline", () => {
    const { container } = render(<WorkingMark />);
    expect(animate).toHaveBeenCalledTimes(3);
    dots(container).forEach((dot, i) => {
      expect(animate.mock.contexts[i]).toBe(dot);
      expect(animate.mock.calls[i]).toEqual([MARK.dots[i], MARK.timing]);
    });
    expect(handles.map((h) => h.startTime)).toEqual([0, 0, 0]);
  });

  it("moves under reduced motion too, a sign of work a few pixels wide", () => {
    reduced.value = true;
    render(<WorkingMark />);
    reduced.value = false;
    expect(animate).toHaveBeenCalledTimes(3);
  });

  it("holds still in a hidden pane", () => {
    render(
      <PaneVisibilityContext.Provider value={false}>
        <WorkingMark />
      </PaneVisibilityContext.Provider>,
    );
    expect(animate).not.toHaveBeenCalled();
  });

  it("rests while the document is hidden and moves again when it shows", () => {
    render(<WorkingMark />);
    expect(animate).toHaveBeenCalledTimes(3);
    act(() => {
      hidden.value = true;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    for (const h of handles) expect(h.cancel).toHaveBeenCalled();
    act(() => {
      hidden.value = false;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(animate).toHaveBeenCalledTimes(6);
  });
});
