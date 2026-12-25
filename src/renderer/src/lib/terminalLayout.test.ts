import { describe, expect, it, vi } from "vitest";
import { keepScrollbarTrue, terminalScrollbarWidth } from "./terminalLayout";

describe("terminalScrollbarWidth", () => {
  it("honors an explicit overview ruler width", () => {
    expect(terminalScrollbarWidth({ width: 1 })).toBe(1);
    expect(terminalScrollbarWidth({ width: 0 })).toBe(0);
  });
});

describe("a terminal's scrollbar", () => {
  it("is measured again in the first frame drawn after a resize, and in no other", () => {
    let resize = (): void => {};
    let render = (): void => {};
    const queueSync = vi.fn();
    const on = (set: (fn: () => void) => void) => (fn: () => void) => (set(fn), { dispose: () => {} });
    keepScrollbarTrue({ onResize: on((fn) => (resize = fn)), onRender: on((fn) => (render = fn)), _core: { _viewport: { queueSync } } } as unknown as Parameters<typeof keepScrollbarTrue>[0]);
    render();
    expect(queueSync).not.toHaveBeenCalled();
    resize();
    resize();
    render();
    render();
    expect(queueSync).toHaveBeenCalledTimes(1);
  });
});
