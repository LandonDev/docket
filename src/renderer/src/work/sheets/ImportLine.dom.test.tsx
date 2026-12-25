// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ImportLine } from "./ImportLine";

afterEach(cleanup);

describe("the quiet line over a sheet opened as a copy", () => {
  it("is off while its press runs, takes no second press, and comes back when it ends", async () => {
    let end: () => void = () => {};
    let runs = 0;
    render(<ImportLine imported={{ format: "ods", name: "Ledger.ods", stale: true }} shared={false} run={() => (runs++, new Promise<void>((done) => (end = done)))} />);
    const button = screen.getByRole("button", { name: "Save as Excel" }) as HTMLButtonElement;
    fireEvent.click(button);
    expect(button.disabled).toBe(true);
    expect(button.querySelector("[data-busy]")).not.toBeNull();
    fireEvent.click(button);
    expect(runs).toBe(1);
    await act(async () => end());
    expect(button.disabled).toBe(false);
  });

});
