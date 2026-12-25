// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChartFrame } from "./chart";
import { ChartLegend } from "./legend";
import { SERIES } from "./palette";

// jsdom has no layout, so ResponsiveContainer would measure 0×0 and draw nothing.
vi.mock("recharts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("recharts")>();
  return { ...actual, ResponsiveContainer: ({ children }: { children: ReactNode }) => <div style={{ width: 600, height: 200 }}>{children}</div> };
});

// A chart mounts once it nears the viewport; here it always has.
class SeenObserver {
  constructor(private cb: IntersectionObserverCallback) {}
  observe(): void {
    this.cb([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
  disconnect(): void {}
}

beforeEach(() => vi.stubGlobal("IntersectionObserver", SeenObserver));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the chart module", () => {
  it("draws a legend only for two or more series", () => {
    const { container, rerender } = render(<ChartLegend items={[{ label: "One", color: SERIES[0] }]} />);
    expect(container.querySelector("[data-slot=chart-legend]")).toBeNull();
    rerender(
      <ChartLegend
        items={[
          { label: "One", color: SERIES[0] },
          { label: "Two", color: SERIES[1] },
        ]}
      />,
    );
    expect(container.querySelector("[data-slot=chart-legend]")?.textContent).toBe("OneTwo");
  });

  // council 5 S F8.1: a day chart spaces its labels by the frame's width, so the frame hands it on as it resizes.
  it("hands a function child the frame's measured width, and its new width on a resize", async () => {
    let fire: (width: number) => void = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private cb: ResizeObserverCallback) {
          fire = (width) => this.cb([{ contentRect: { width } } as ResizeObserverEntry], this as unknown as ResizeObserver);
        }
        observe(): void {}
        disconnect(): void {}
      },
    );
    const seen: number[] = [];
    const { container } = render(
      <ChartFrame label="Days">
        {(width) => {
          seen.push(width);
          return <div data-width={width} />;
        }}
      </ChartFrame>,
    );
    await act(async () => fire(296));
    expect(container.querySelector("[data-width]")?.getAttribute("data-width")).toBe("296");
    await act(async () => fire(700));
    expect(container.querySelector("[data-width]")?.getAttribute("data-width")).toBe("700");
    expect(seen[0]).toBe(0);
  });

});
