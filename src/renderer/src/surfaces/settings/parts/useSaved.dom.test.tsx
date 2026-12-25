// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@renderer/lib/sounds", () => ({ playCue: () => {} }));

import { SettingSwitch } from "../../../components/setting-switch";
import { SettingRow } from "./SettingRow";
import { NOT_SAVED, SAVED_HOLD_MS, SAVE_SLOW_MS, useSaved } from "./useSaved";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** A row whose change the test settles by hand. */
function Row({ change }: { change: (on: boolean) => Promise<unknown> }) {
  const [on, setOn] = useState(false);
  const saved = useSaved();
  return (
    <SettingRow id="sub.commands" saved={saved}>
      <SettingSwitch label="May run commands itself" on={on} onChange={(next) => saved.run(() => change(next).then(() => setOn(next)))} />
    </SettingRow>
  );
}

const mark = () => document.querySelector("[data-slot=save-mark]")!;
const flip = () => fireEvent.click(screen.getByRole("switch"));
const checked = () => screen.getByRole("switch").getAttribute("aria-checked");

describe("a row's save, said one way", () => {
  it("moves the control at once and shows nothing while the answer is quick", async () => {
    let land: () => void = () => {};
    render(<Row change={() => new Promise<void>((done) => (land = done))} />);
    flip();
    expect(checked()).toBe("true");
    expect(mark().getAttribute("data-state")).toBe("saving");
    expect(mark().textContent).toBe("");
    await act(async () => land());
    expect(mark().textContent).toBe("Saved");
  });

  it("puts a spinner before the control once the answer takes over 150 ms", async () => {
    render(<Row change={() => new Promise(() => {})} />);
    flip();
    await act(async () => vi.advanceTimersByTime(SAVE_SLOW_MS - 1));
    expect(mark().querySelector("[data-slot=spinner]")).toBeNull();
    await act(async () => vi.advanceTimersByTime(2));
    expect(mark().querySelector("[data-slot=spinner]")).not.toBeNull();
    // Before the control: the control itself never moves.
    expect(mark().nextElementSibling?.getAttribute("role") ?? mark().nextElementSibling?.querySelector("[role=switch]")?.getAttribute("role")).toBe("switch");
  });

  it("holds a check and Saved for 1.4 s, then goes", async () => {
    render(<Row change={() => Promise.resolve()} />);
    flip();
    await act(async () => {});
    expect(mark().textContent).toBe("Saved");
    await act(async () => vi.advanceTimersByTime(SAVED_HOLD_MS - 1));
    expect(mark().textContent).toBe("Saved");
    await act(async () => vi.advanceTimersByTime(2));
    expect(mark().textContent).toBe("");
  });

  it("on a refusal puts the control back and says why under the row, in the house's words", async () => {
    render(<Row change={() => Promise.reject(new Error("refused: the box is offline"))} />);
    flip();
    expect(checked()).toBe("true");
    await act(async () => {});
    expect(checked()).toBe("false");
    expect(screen.getByText("The box is offline")).toBeTruthy();
    expect(mark().textContent).toBe("");
  });

  it("says it did not save when the computer gave no reason, and drops the line at the next try", async () => {
    let fail = true;
    render(<Row change={() => (fail ? Promise.reject(new Error("")) : Promise.resolve())} />);
    flip();
    await act(async () => {});
    expect(screen.getByText(NOT_SAVED)).toBeTruthy();
    fail = false;
    flip();
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
    await act(async () => {});
    expect(checked()).toBe("true");
  });

  it("lets the newest change own the marks: an older answer changes nothing", async () => {
    const lands: (() => void)[] = [];
    render(<Row change={() => new Promise<void>((done) => lands.push(done))} />);
    flip();
    flip();
    await act(async () => lands[0]());
    expect(mark().textContent).toBe("");
    await act(async () => lands[1]());
    expect(mark().textContent).toBe("Saved");
  });

});

describe("SettingRow and SettingSection", () => {
  it("ends a row that opens something in a chevron, unless it has a control of its own", () => {
    const { rerender } = render(<SettingRow id="general.picker" onOpen={() => {}} openLabel="Model picker shows" />);
    expect(document.querySelector('[data-setting="general.picker"] [data-slot=open-cue]')).not.toBeNull();
    rerender(
      <SettingRow id="general.picker" onOpen={() => {}} openLabel="Model picker shows">
        <button type="button">Change…</button>
      </SettingRow>,
    );
    expect(document.querySelector("[data-slot=open-cue]")).toBeNull();
    rerender(<SettingRow id="general.sounds" />);
    expect(document.querySelector("[data-slot=open-cue]")).toBeNull();
  });

});
