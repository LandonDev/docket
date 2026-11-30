// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { ParkedTab } from "./ParkedTab";
import { PARKED, leaveFocus } from "../lib/parked";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
afterEach(() => host?.remove());

function mount(parked: boolean) {
  host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = (next: boolean) =>
    act(() =>
      root.render(
        <ParkedTab parked={next}>
          <input data-testid="field" />
        </ParkedTab>,
      ),
    );
  render(parked);
  return { render, tab: () => host.firstElementChild as HTMLElement, field: () => host.querySelector("input")! };
}

describe("a parked tab", () => {
  it("is marked data-parked and parked by class, with no inert or aria-hidden to restyle it whole", () => {
    const { render, tab } = mount(false);
    expect(tab().hasAttribute("data-parked")).toBe(false);
    expect(tab().className).not.toContain("tab-parked");
    render(true);
    expect(tab().hasAttribute("data-parked")).toBe(true);
    expect(tab().className).toContain("tab-parked");
    expect(tab().hasAttribute("inert")).toBe(false);
    expect(tab().hasAttribute("aria-hidden")).toBe(false);
    expect(tab().matches(PARKED)).toBe(true);
  });

  it("lets go of focus as it parks, and takes none back as it shows", () => {
    const { render, field } = mount(false);
    field().focus();
    expect(document.activeElement).toBe(field());
    render(true);
    expect(document.activeElement).toBe(document.body);
    render(false);
    expect(document.activeElement).toBe(document.body);
  });

  it("leaves focus that is elsewhere alone", () => {
    const outside = document.createElement("button");
    document.body.append(outside);
    outside.focus();
    const { render } = mount(false);
    render(true);
    expect(document.activeElement).toBe(outside);
    leaveFocus(null);
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it("is how App parks every tab, the one under a Work view included, and the board under a page", () => {
    const app = readFileSync(join(__dirname, "../App.tsx"), "utf8");
    expect(app).toContain("parked={tab.id !== shownTabId || workViewShown}");
    expect(app).toContain("visible={tab.id === shownTabId && !workViewShown}");
    expect(app).toContain("data-parked={boardParked || undefined}");
    expect(app).not.toMatch(/inert=\{tab\.id/);
  });
});
