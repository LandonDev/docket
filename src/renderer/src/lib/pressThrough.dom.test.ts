// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { pressThrough } from "./pressThrough";

function dissolve() {
  let end!: () => void;
  const finished = new Promise<void>((resolve) => (end = resolve));
  let live = true;
  const transition = { finished, skipTransition: vi.fn(() => void (live = false)) };
  return { transition, running: () => live, end: () => { live = false; end(); } };
}
const press = (init: PointerEventInit = {}) => {
  const event = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 5, clientY: 5, ...init }) as PointerEvent;
  Object.defineProperty(event, "pointerType", { value: (init as { pointerType?: string }).pointerType ?? "mouse" });
  document.documentElement.dispatchEvent(event);
  return event;
};

afterEach(() => {
  document.body.innerHTML = "";
  Reflect.deleteProperty(document, "elementFromPoint");
});

describe("a press during a dissolve", () => {
  it("ends the dissolve and activates the navigation row under it, once", () => {
    const row = document.createElement("button");
    row.setAttribute("data-nav", "");
    const label = document.createElement("span");
    row.append(label);
    document.body.append(row);
    const clicked = vi.fn();
    row.addEventListener("click", clicked);
    Object.defineProperty(document, "elementFromPoint", { value: () => label, configurable: true });
    const d = dissolve();
    pressThrough(d.transition, d.running);
    press();
    expect(d.transition.skipTransition).toHaveBeenCalledTimes(1);
    expect(clicked).toHaveBeenCalledTimes(1);
    // The next press is the page's own: nothing is passed on twice.
    press();
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it("only ends it on anything else: an editor, a control, a secondary button, a touch, a modified press", () => {
    const field = document.createElement("textarea");
    document.body.append(field);
    Object.defineProperty(document, "elementFromPoint", { value: () => field, configurable: true });
    for (const init of [{}, { button: 2 }, { pointerType: "touch" }, { ctrlKey: true }, { metaKey: true }]) {
      const d = dissolve();
      const clicked = vi.fn();
      field.addEventListener("click", clicked);
      pressThrough(d.transition, d.running);
      press(init as PointerEventInit);
      expect(d.transition.skipTransition).toHaveBeenCalledTimes(1);
      expect(clicked).not.toHaveBeenCalled();
    }
  });

  it("passes a Control-click or a modified press on a row on to nothing: it is a context menu, not an activation", () => {
    const row = document.createElement("button");
    row.setAttribute("data-nav", "");
    document.body.append(row);
    const clicked = vi.fn();
    row.addEventListener("click", clicked);
    Object.defineProperty(document, "elementFromPoint", { value: () => row, configurable: true });
    for (const init of [{ ctrlKey: true }, { shiftKey: true }, { button: 1 }]) {
      const d = dissolve();
      pressThrough(d.transition, d.running);
      press(init as PointerEventInit);
      expect(d.transition.skipTransition).toHaveBeenCalledTimes(1);
    }
    expect(clicked).not.toHaveBeenCalled();
  });

  it("hears nothing once the dissolve has ended", async () => {
    const d = dissolve();
    pressThrough(d.transition, d.running);
    d.end();
    await Promise.resolve();
    press();
    expect(d.transition.skipTransition).not.toHaveBeenCalled();
  });
});
