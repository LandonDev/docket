// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { OrderComputer } from "@shared/hostOrder";
import { ComputerOrderDialog } from "./ComputerOrderDialog";

/** New threads → Order of computers: moved by ⌥↑ and ⌥↓ with the keyboard kept, saved once changed, a refusal kept in the dialog. */

afterEach(cleanup);

const COMPUTERS: OrderComputer[] = [
  { id: "env_mac", name: "MacBook Pro", platform: "darwin", online: true },
  { id: "env_box", name: "The box", platform: "linux", online: true },
  { id: "env_mini", name: "Mac mini", platform: "darwin", online: false },
];

const rows = () => within(screen.getByRole("list", { name: "Order of computers" })).getAllByRole("listitem");
const names = () => rows().map((row) => row.getAttribute("aria-label"));

describe("ComputerOrderDialog", () => {
  it("lists the computers in order, one away marked offline", () => {
    render(<ComputerOrderDialog computers={COMPUTERS} onClose={() => {}} onSave={async () => {}} />);
    expect(names()).toEqual(["1. MacBook Pro", "2. The box", "3. Mac mini, offline"]);
    expect(within(rows()[2]!).getByText("Offline")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
  });

  it("moves a row by ⌥↓ and ⌥↑, keeping the keyboard on it, and saves the new order", async () => {
    const onSave = vi.fn(async () => {});
    render(<ComputerOrderDialog computers={COMPUTERS} onClose={() => {}} onSave={onSave} />);
    rows()[0]!.focus();
    fireEvent.keyDown(rows()[0]!, { key: "ArrowDown", altKey: true });
    expect(names()).toEqual(["1. The box", "2. MacBook Pro", "3. Mac mini, offline"]);
    await waitFor(() => expect(document.activeElement?.getAttribute("data-computer")).toBe("env_mac"));
    fireEvent.keyDown(rows()[1]!, { key: "ArrowDown", altKey: true });
    fireEvent.keyDown(rows()[2]!, { key: "ArrowDown", altKey: true });
    expect(names()).toEqual(["1. The box", "2. Mac mini, offline", "3. MacBook Pro"]);
    // ↑ alone moves the keyboard, not the row.
    fireEvent.keyDown(rows()[2]!, { key: "ArrowUp" });
    expect(document.activeElement?.getAttribute("data-computer")).toBe("env_mini");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(["env_box", "env_mini", "env_mac"]));
  });

  it("keeps a refusal in the dialog, with the order he made", async () => {
    const onClose = vi.fn();
    render(<ComputerOrderDialog computers={COMPUTERS} onClose={onClose} onSave={async () => Promise.reject(new Error("The box is offline"))} />);
    fireEvent.keyDown(rows()[1]!, { key: "ArrowUp", altKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/The box is offline/);
    expect(names()[0]).toBe("1. The box");
    expect(onClose).not.toHaveBeenCalled();
  });
});
