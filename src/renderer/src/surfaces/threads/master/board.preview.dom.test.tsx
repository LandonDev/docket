// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { BoardNight, BoardNightHeld } from "./board.preview";

/**
 * The board's pictures draw what the app draws (MasterView's `LiveHead` and `boardItems`): while the master's host is
 * out of reach no finish is said, in the head or on a row, and every clock is the time in its state.
 */
afterEach(cleanup);

const draw = (ui: React.ReactElement) => render(<TooltipProvider>{ui}</TooltipProvider>);
const outsideBones = (selector: string) => [...document.querySelectorAll(selector)].filter((el) => !el.closest("[skullet-loading]"));

describe("BoardNightHeld", () => {
  it("draws no figures, no finish and no Done by while the master's host is held", () => {
    draw(<BoardNightHeld />);
    expect(outsideBones("[data-head-figures]")).toHaveLength(0);
    expect(outsideBones("[data-finish-needs]")).toHaveLength(0);
    expect(outsideBones("[data-clock][data-due]")).toHaveLength(0);
    expect(outsideBones("[data-group-times]")).toHaveLength(0);
  });

  it("is the same board as BoardNight, which shows its figures and its rows' finish times", () => {
    draw(<BoardNight />);
    expect(outsideBones("[data-head-figures]")).toHaveLength(1);
    expect(outsideBones("[data-clock][data-due]").length).toBeGreaterThan(0);
    // Something on the night board waits on him (`needsHim`), so the finish says it holds only once he has acted.
    expect(outsideBones("[data-finish-needs]")).toHaveLength(1);
  });
});
