// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { blinkByTimer } from "./cursorBlink";

let el: HTMLElement;
let field: HTMLTextAreaElement;
let render: () => void;
let end: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = `<div class="xterm"><textarea></textarea><div class="xterm-rows xterm-focus"><span class="xterm-cursor xterm-cursor-blink xterm-cursor-bar"></span></div></div>`;
  el = document.querySelector(".xterm")!;
  field = document.querySelector("textarea")!;
  end = blinkByTimer({ element: el, textarea: field, onRender: ((fn: () => void) => ((render = fn), { dispose: () => (render = () => {}) })) as never });
});
afterEach(() => {
  end();
  vi.useRealTimers();
});
const after = (ms: number): string | undefined => (vi.advanceTimersByTime(ms), el.dataset.cursor);

it("blinks half a second each way, and is whole while anything is drawn", () => {
  expect([after(0), after(499), after(1), after(500), after(500)]).toEqual(["on", "on", "off", "on", "off"]);
  render();
  expect(el.dataset.cursor).toBe("on");
  for (let i = 0; i < 5; i++) {
    expect(after(400)).toBe("on");
    render();
  }
  expect(after(500)).toBe("off");
});

it("runs no timer while the terminal has no keyboard or its program asked for a steady cursor", () => {
  document.querySelector(".xterm-rows")!.classList.remove("xterm-focus");
  expect([after(500), vi.getTimerCount()]).toEqual(["on", 0]);
  document.querySelector(".xterm-rows")!.classList.add("xterm-focus");
  field.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  expect(after(500)).toBe("off");
  document.querySelector(".xterm-cursor")!.classList.remove("xterm-cursor-blink");
  render();
  expect([after(500), vi.getTimerCount()]).toEqual(["on", 0]);
});

it("keeps a capital xterm has sent out of its hidden field, and leaves every other key", () => {
  const press = (init: KeyboardEventInit): boolean => field.dispatchEvent(new KeyboardEvent("keypress", { ...init, bubbles: true, cancelable: true }));
  expect(press({ key: "A" })).toBe(false);
  expect(press({ key: "é" })).toBe(true);
  expect(press({ key: "A", ctrlKey: true })).toBe(true);
});
