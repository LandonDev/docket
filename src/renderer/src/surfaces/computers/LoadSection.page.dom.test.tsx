// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { LoadHost } from "./hostLoads";
import { BOX_TIGHT } from "./LoadSection.fixtures";

/**
 * The Load section as a computer's page draws it (LoadSection.tsx `LoadSection`): under its heading, its bones until
 * the first answer, nothing for a computer out of reach (the page's own line says that), and a press on a thread's row
 * that closes Settings and opens the thread on its host through App's opener (lib/hostThreadOpen.ts).
 */

let hosts: LoadHost[] = [];
const asked = vi.hoisted(() => [] as (string | undefined)[]);
vi.mock("./hostLoads", async (original) => ({
  ...(await original<typeof import("./hostLoads")>()),
  useHostLoads: (only?: string) => (asked.push(only), hosts),
}));

const { LoadSection } = await import("./LoadSection");
const { setHostThreadOpener } = await import("../../lib/hostThreadOpen");
const { shell } = await import("../../stores/shell");

afterEach(() => {
  cleanup();
  setHostThreadOpener(null);
  asked.length = 0;
  vi.restoreAllMocks();
});

const box = (state: LoadHost["state"], load?: LoadHost["load"]): LoadHost => ({ id: "env_box", name: { name: "The box", own: false }, state, ...(load ? { load } : {}) });

describe("a computer's Load section", () => {
  it("reads its own computer alone and stands under its heading, as the map names it", () => {
    hosts = [box("ok", BOX_TIGHT)];
    const { container } = render(<LoadSection environmentId="env_box" of="pc.load" />);
    expect(asked).toContain("env_box");
    const section = container.querySelector("[data-setting='pc.load']")!;
    expect(section.textContent).toContain("Load");
    expect(section.querySelectorAll("[data-load-meter]")).toHaveLength(2);
    // The meters stack under 30rem of the section's own width, as they did on the page.
    expect(section.querySelector("[data-load-host]")?.className).toContain("@container/load");
  });

  it("waits in bones until the first answer", () => {
    hosts = [box("waiting")];
    const { container } = render(<LoadSection environmentId="env_box" of="pc.load" />);
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it("draws nothing for a computer out of reach, or one this window does not hold", () => {
    hosts = [box("out")];
    expect(render(<LoadSection environmentId="env_box" of="pc.load" />).container.innerHTML).toBe("");
    cleanup();
    hosts = [];
    expect(render(<LoadSection environmentId="env_box" of="pc.load" />).container.innerHTML).toBe("");
  });

  it("closes Settings and opens a thread's row on its host", () => {
    hosts = [box("ok", BOX_TIGHT)];
    const opened = vi.fn();
    setHostThreadOpener(opened);
    const close = vi.spyOn(shell, "closeSettings").mockImplementation(() => {});
    render(<LoadSection environmentId="env_box" of="pc.load" />);
    fireEvent.click(screen.getByRole("button", { name: /Java build/ }));
    expect(close).toHaveBeenCalled();
    expect(opened).toHaveBeenCalledWith("t-mine", "env_box");
  });
});
