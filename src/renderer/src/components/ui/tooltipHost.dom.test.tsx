import { act, cleanup, render } from "@testing-library/react";
import { createContext, useContext } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Tooltip, TooltipContent, TooltipHost, TooltipTrigger, tooltipChunk, warmTooltips } from "./tooltip";

/** The primitive's own roots, counted as they mount. */
const ownRoots = vi.hoisted(() => ({ count: 0 }));
vi.mock("./tooltip-primitive", async (importOriginal) => {
  const real = await importOriginal<typeof import("./tooltip-primitive")>();
  return { ...real, Tooltip: (props: Parameters<typeof real.Tooltip>[0]) => { ownRoots.count++; return real.Tooltip(props); } };
});

beforeAll(async () => {
  await act(async () => { await tooltipChunk.load(); warmTooltips(); });
});
afterEach(() => { cleanup(); ownRoots.count = 0; });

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
});
