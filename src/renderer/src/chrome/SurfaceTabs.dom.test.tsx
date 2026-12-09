// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { FilePaneTab } from "../lib/layout";
import { animate } from "motion/react";
import { SPRING_GLIDE } from "../lib/ease";
import { SurfaceTabs, wheelSideways } from "./SurfaceTabs";

vi.mock("motion/react", async (original) => ({
  ...(await original<typeof import("motion/react")>()),
  animate: vi.fn((_from: number, to: number, options: { onUpdate?: (v: number) => void; onComplete?: () => void }) => {
    options.onUpdate?.(to);
    options.onComplete?.();
    return { stop: vi.fn() };
  }),
}));

const file = (id: string, path: string, extra: Partial<FilePaneTab> = {}): FilePaneTab => ({
  id,
  path,
  cwd: "/repo",
  ...extra,
});

const APP = file("app", "/repo/src/app.ts");
const STORE = file("store", "/repo/src/store.ts");
const REVIEW = file("review", "/repo/src/diff.ts", { review: true });

function strip(overrides: Partial<Parameters<typeof SurfaceTabs>[0]> = {}) {
  const props = {
    files: [APP, STORE, REVIEW],
    activeFileId: "app",
    dirtyFileIds: new Set<string>(),
    fileErrorCounts: new Map<string, number>(),
    onSelectFile: vi.fn(),
    onCloseFile: vi.fn(),
    onReorder: vi.fn(),
    ...overrides,
  };
  render(<SurfaceTabs {...props} />);
  return props;
}

const tab = (name: string) => screen.getByRole("tab", { name: new RegExp(name) });
const wrapperOf = (name: string) => tab(name).parentElement as HTMLElement;

beforeAll(() => {
  // jsdom has no layout; the strip scrolls its active tab into view.
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
});
afterEach(cleanup);

describe("SurfaceTabs", () => {
  it("marks the active tab selected and no other", () => {
    strip();
    expect(tab("app.ts").getAttribute("aria-selected")).toBe("true");
    expect(tab("store.ts").getAttribute("aria-selected")).toBe("false");
  });

  it("shows a dirty tab's dot, and its close button on hover", () => {
    strip({ dirtyFileIds: new Set(["store"]) });
    expect(screen.getByRole("img", { name: "Unsaved changes" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close store.ts" })).toBeNull();

    fireEvent.mouseEnter(wrapperOf("store.ts"));
    expect(screen.getByRole("button", { name: "Close store.ts" })).toBeTruthy();
    expect(screen.queryByRole("img", { name: "Unsaved changes" })).toBeNull();

    fireEvent.mouseLeave(wrapperOf("store.ts"));
    expect(screen.getByRole("img", { name: "Unsaved changes" })).toBeTruthy();
  });

  it("offers close on the active tab without a hover", () => {
    strip();
    expect(screen.getByRole("button", { name: "Close app.ts" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close store.ts" })).toBeNull();
  });

  it("keeps the dirty dot on the active tab until it is hovered", () => {
    strip({ dirtyFileIds: new Set(["app"]) });
    expect(screen.getByRole("img", { name: "Unsaved changes" })).toBeTruthy();
    fireEvent.mouseEnter(wrapperOf("app.ts"));
    expect(screen.getByRole("button", { name: "Close app.ts" })).toBeTruthy();
  });

  it("calls onClose from the close button without selecting the tab", () => {
    const props = strip();
    fireEvent.mouseEnter(wrapperOf("store.ts"));
    const close = screen.getByRole("button", { name: "Close store.ts" });
    fireEvent.pointerDown(close, { button: 0 });
    fireEvent.click(close);
    expect(props.onCloseFile).toHaveBeenCalledWith("store");
    expect(props.onSelectFile).not.toHaveBeenCalled();
  });

  it("selects a tab on press", () => {
    const props = strip();
    fireEvent.pointerDown(tab("store.ts"), { button: 0 });
    expect(props.onSelectFile).toHaveBeenCalledWith("store");
  });

  it("keeps a short name whole: a tab is its content's width up to 208px, never shrunk, and the bar scrolls", () => {
    strip();
    for (const name of ["app.ts", "store.ts", "diff.ts"]) {
      const classes = wrapperOf(name).className.split(/\s+/);
      expect(classes).toEqual(expect.arrayContaining(["shrink-0", "max-w-52"]));
      expect(classes).not.toContain("shrink");
      expect(classes).not.toContain("min-w-24");
    }
    const list = screen.getByRole("tablist");
    expect(list.className).toContain("overflow-x-auto");
  });

  it("turns a mouse's vertical wheel into a sideways scroll while the strip overflows, and leaves other wheels alone", () => {
    const el = document.createElement("div");
    Object.defineProperty(el, "clientWidth", { value: 200, configurable: true });
    Object.defineProperty(el, "scrollWidth", { value: 600, configurable: true });
    const off = wheelSideways(el);
    const wheel = (deltaX: number, deltaY: number) => {
      const event = new WheelEvent("wheel", { deltaX, deltaY, cancelable: true });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(wheel(0, 40)).toBe(true);
    expect(el.scrollLeft).toBe(40);
    // A sideways swipe is the browser's own.
    expect(wheel(30, 5)).toBe(false);
    expect(el.scrollLeft).toBe(40);
    // A strip that fits takes no wheel: it passes on to whatever scrolls behind it.
    Object.defineProperty(el, "scrollWidth", { value: 200, configurable: true });
    expect(wheel(0, 40)).toBe(false);
    expect(el.scrollLeft).toBe(40);
    off();
    Object.defineProperty(el, "scrollWidth", { value: 600, configurable: true });
    expect(wheel(0, 40)).toBe(false);
  });

  it("prints no change counts in any tab", () => {
    strip({ files: [APP, STORE, REVIEW] });
    for (const el of screen.getAllByRole("tab")) {
      expect(el.textContent).not.toMatch(/[+−-]\d/);
    }
  });

  it("sets a review tab's name in italic", () => {
    strip();
    const name = screen.getByText(/^diff\.ts/);
    expect(name.className).toMatch(/\bitalic\b/);
    expect(screen.getByText("app.ts").className).not.toMatch(/\bitalic\b/);
  });

  it("drags the pane from the bar's empty end, with no grip button", () => {
    const onPaneDragStart = vi.fn();
    const { container } = render(
      <SurfaceTabs
        files={[APP]}
        activeFileId="app"
        dirtyFileIds={new Set()}
        fileErrorCounts={new Map()}
        onSelectFile={() => {}}
        onCloseFile={() => {}}
        onReorder={() => {}}
        onPaneDragStart={onPaneDragStart}
      />,
    );
    expect(screen.queryByRole("button", { name: "Drag to reorder pane" })).toBeNull();
    const trailing = container.querySelector<HTMLElement>(".cursor-grab")!;
    fireEvent.pointerDown(trailing, { button: 0 });
    expect(onPaneDragStart).toHaveBeenCalledTimes(1);
  });

  it("uses no title attributes for its hover labels", () => {
    const { container } = render(
      <SurfaceTabs
        files={[APP, STORE]}
        activeFileId="app"
        dirtyFileIds={new Set(["store"])}
        fileErrorCounts={new Map([["app", 2]])}
        onSelectFile={() => {}}
        onCloseFile={() => {}}
        onReorder={() => {}}
        onPaneDragStart={() => {}}
      />,
    );
    expect(container.querySelector("[title]")).toBeNull();
  });
});

describe("SurfaceTabs drag", () => {
  afterEach(() => {
    vi.mocked(animate).mockClear();
    vi.restoreAllMocks();
  });

  it("the dragged tab follows the pointer along the strip, the others still, and a drop that changes nothing glides it home", () => {
    // Each tab 100px wide in a row.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const index = [...(this.parentElement?.children ?? [])].indexOf(this);
      const left = Math.max(0, index) * 100 + (parseFloat((this.style.translate || "0px").split(" ")[0]!) || 0);
      return { left, right: left + 100, width: 100, top: 0, bottom: 28, height: 28, x: left, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    const props = strip();
    fireEvent.pointerDown(tab("app.ts"), { button: 0, pointerId: 1, clientX: 20, clientY: 10 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 40, clientY: 50 });
    // Along the strip only: 20px across, nothing down.
    expect(wrapperOf("app.ts").style.translate).toBe("20px 0px");
    expect(wrapperOf("app.ts").className).toContain("z-10");
    expect(wrapperOf("app.ts").className).not.toContain("opacity-40");
    expect(wrapperOf("store.ts").style.translate).toBe("");
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 40, clientY: 50 });
    expect(props.onReorder).not.toHaveBeenCalled();
    const [from, to, options] = vi.mocked(animate).mock.calls.at(-1)! as unknown as [number, number, typeof SPRING_GLIDE];
    expect([from, to]).toEqual([20, 0]);
    expect(options.stiffness).toBe(SPRING_GLIDE.stiffness);
    expect(wrapperOf("app.ts").style.translate).toBe("");
  });
});
