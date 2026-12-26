import { act, cleanup, render } from "@testing-library/react";
import { createContext, useContext } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Tooltip, TooltipContent, TooltipHost, TooltipTrigger, resetTooltips, tooltipChunk, warmTooltips } from "./tooltip";

/** The primitive's own roots and trigger payloads, recorded as they render. */
const ownRoots = vi.hoisted(() => ({ count: 0 }));
const payloads = vi.hoisted(() => [] as unknown[]);
vi.mock("./tooltip-primitive", async (importOriginal) => {
  const real = await importOriginal<typeof import("./tooltip-primitive")>();
  return {
    ...real,
    Tooltip: (props: Parameters<typeof real.Tooltip>[0]) => {
      ownRoots.count++;
      return real.Tooltip(props);
    },
    TooltipTrigger: (props: Parameters<typeof real.TooltipTrigger>[0]) => {
      if ("payload" in props) payloads.push(props.payload);
      return real.TooltipTrigger(props);
    },
  };
});

beforeAll(async () => {
  await act(async () => { await tooltipChunk.load(); warmTooltips(); });
});
afterEach(() => { cleanup(); ownRoots.count = 0; payloads.length = 0; });

// The host comes first in the tree, as in App.tsx.

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 50)); });
const labels = () => [...document.querySelectorAll('[data-slot="tooltip-content"]')].map((tip) => tip.textContent);
const trigger = (name: string) => document.querySelector<HTMLElement>(`button[aria-label="${name}"]`)!;

function Row({ name, disabled }: { name: string; disabled?: boolean }) {
  return (
    <Tooltip disabled={disabled}>
      <TooltipTrigger render={<button type="button" aria-label={name} />} />
      <TooltipContent>{`${name} label`}</TooltipContent>
    </Tooltip>
  );
}

describe("TooltipHost", () => {
  it("one shared root draws the label of whichever trigger opened it", async () => {
    render(<><TooltipHost /><Row name="one" /><Row name="two" /></>);
    expect(labels()).toEqual([]);
    expect(ownRoots.count).toBe(0);
    await act(async () => { trigger("one").focus(); });
    await settle();
    expect(labels()).toEqual(["one label"]);
    await act(async () => { trigger("two").focus(); });
    await settle();
    expect(labels()).toEqual(["two label"]);
  });

  it("a label holding a component keeps a root of its own, under its trigger's contexts", async () => {
    const Where = createContext("host");
    const Label = () => <>{useContext(Where)}</>;
    const tip = (
      <Where.Provider value="trigger">
        <Tooltip>
          <TooltipTrigger render={<button type="button" aria-label="where" />} />
          <TooltipContent><Label /></TooltipContent>
        </Tooltip>
      </Where.Provider>
    );
    render(<><TooltipHost />{tip}</>);
    await act(async () => { trigger("where").focus(); });
    await settle();
    expect(labels()).toEqual(["trigger"]);
  });

  it("a disabled Tooltip's trigger never opens the shared root", async () => {
    render(<><TooltipHost /><Row name="off" disabled /></>);
    await act(async () => { trigger("off").focus(); });
    await settle();
    expect(labels()).toEqual([]);
  });

  it("a Tooltip held open by its caller keeps a root of its own", async () => {
    render(
      <>
        <TooltipHost />
        <Tooltip open>
          <TooltipTrigger render={<button type="button" aria-label="held" />} />
          <TooltipContent>held label</TooltipContent>
        </Tooltip>
      </>,
    );
    await settle();
    expect(labels()).toEqual(["held label"]);
  });

  it("with no host each Tooltip opens its own root, as before", async () => {
    render(<Row name="alone" />);
    expect(ownRoots.count).toBeGreaterThan(0);
    await act(async () => { trigger("alone").focus(); });
    await settle();
    expect(labels()).toEqual(["alone label"]);
  });

  it("keeps shared payload identity across re-renders with identical label text, and updates when the label changes", async () => {
    const view = render(<><TooltipHost /><Row name="steady" /></>);
    await act(async () => { trigger("steady").focus(); });
    await settle();
    expect(labels()).toEqual(["steady label"]);
    const first = payloads.at(-1);
    view.rerender(<><TooltipHost /><Row name="steady" /></>);
    expect(payloads.at(-1)).toBe(first);
    view.rerender(<><TooltipHost /><Row name="moved" /></>);
    expect(payloads.at(-1)).not.toBe(first);
    await settle();
    expect(labels()).toEqual(["moved label"]);
  });

  it("a wake that comes after its page is gone does nothing", () => {
    vi.stubGlobal("document", undefined);
    try {
      expect(() => warmTooltips()).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not spin when partial wake runs while the tooltip chunk is not yet loaded", async () => {
    const loadedSpy = vi.spyOn(tooltipChunk, "loaded").mockReturnValue(null);
    const loadSpy = vi.spyOn(tooltipChunk, "load").mockResolvedValue(null as never);
    resetTooltips();
    try {
      render(<><TooltipHost /><Row name="cold-1" /><Row name="cold-2" /></>);
      loadedSpy.mockClear();
      // Trigger a partial wake (warmSoon) while another cold tooltip stays mounted.
      await act(async () => { trigger("cold-1").focus(); });
      await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
      expect(labels()).toEqual([]);
      // wake() must return immediately when loaded() is null rather than looping setTimeout(wake, 0).
      expect(loadedSpy.mock.calls.length).toBeLessThanOrEqual(4);
    } finally {
      loadedSpy.mockRestore();
      loadSpy.mockRestore();
      await act(async () => { await tooltipChunk.load(); warmTooltips(); });
    }
  });
});
