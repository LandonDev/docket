// @vitest-environment jsdom
import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AccessPicker } from "./AccessPicker";
import { selectChunk } from "../surfaces/chunks";

afterEach(cleanup);

// The real select at mount; components/lazy-select.dom.test.tsx proves the cold trigger.
beforeAll(async () => {
  await selectChunk.load();
});

async function openMenu() {
  await act(async () => {
    fireEvent.click(screen.getByRole("combobox", { name: "Permission mode: Supervised" }));
  });
}

describe("AccessPicker", () => {
  it("Escape leaves the focus on its trigger and the field alone", async () => {
    const onClose = vi.fn();
    render(<AccessPicker value="supervised" onChange={() => {}} onClose={onClose} />);
    await openMenu();
    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    });
    expect(onClose).not.toHaveBeenCalled();
    // The trigger as it is now: its tooltip, waking meanwhile, draws the button again.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Permission mode: Supervised" })));
  });

  it("offers one mode per policy, and a thread stored as auto reads Auto-accept edits", async () => {
    render(<AccessPicker value="auto" onChange={() => {}} onClose={() => {}} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("combobox", { name: "Permission mode: Auto-accept edits" }));
    });
    const names = screen.getAllByRole("option").map((o) => o.querySelector("span > span")?.textContent);
    expect(names).toEqual(["Supervised", "Auto-accept edits", "Full access"]);
    expect(document.body.textContent).not.toContain("AI reviewer");
  });

  it("a pick hands the focus to the field", async () => {
    const onClose = vi.fn();
    const onChange = vi.fn();
    render(<AccessPicker value="supervised" onChange={onChange} onClose={onClose} />);
    await openMenu();
    const option = screen.getByRole("option", { name: /Full access/ });
    await act(async () => {
      fireEvent.pointerDown(option, { pointerType: "mouse" });
      fireEvent.mouseDown(option);
      fireEvent.pointerUp(option, { pointerType: "mouse" });
      fireEvent.mouseUp(option);
      fireEvent.click(option);
    });
    expect(onChange).toHaveBeenCalledWith("full-access");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
