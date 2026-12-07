// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { cancelConfirms, confirmChoice, headConfirm } from "./confirmQueue";
import { confirmAction } from "./confirmQueue";
import { ConfirmGate } from "./ConfirmGate";

afterEach(cleanup);

describe("the confirm gate", () => {
  it("draws nothing until a request waits, then the dialog from the dialogs chunk, which answers the caller", async () => {
    const { container } = render(<ConfirmGate />);
    expect(container.innerHTML).toBe("");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    let answer: Promise<boolean> = Promise.resolve(false);
    act(() => {
      answer = confirmAction({ title: "Delete the note?", action: "Delete", danger: true });
    });
    // The dialogs chunk's first import is cold in vitest: 3 to 5 s alone on the box.
    const dialog = await screen.findByRole("alertdialog", { name: "Delete the note?" }, { timeout: 15_000 });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await answer).toBe(true);
  });

  it("answers every waiting confirm as its Cancel when the dialog cannot load, and empties the queue", async () => {
    const first = confirmAction({ title: "Delete the note?", action: "Delete" });
    const second = confirmChoice({ title: "Replace the file?", action: "Replace", other: "Keep both" });
    cancelConfirms();
    expect(await first).toBe(false);
    expect(await second).toBeNull();
    expect(headConfirm()).toBeUndefined();
  });
});
