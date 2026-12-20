import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BoardHeader } from "./Header";
import { boardNow, closeBoard, openBoard, subscribeBoard } from "./store";
import { useSyncExternalStore } from "react";

const { change, failed } = vi.hoisted(() => ({ change: vi.fn(), failed: vi.fn() }));
vi.mock("../actions", () => ({ change, failed }));
vi.mock("../place", () => ({ heldPorts: () => null }));
vi.mock("./marks", () => ({ ThreadMark: ({ provider }: { provider: string }) => <i data-testid="mark" data-provider={provider} /> }));
vi.mock("../../../../surfaces/threads/SplitShell", () => ({
  ChatToggle: ({ open, onToggle }: { open: boolean; onToggle: (open: boolean) => void }) => (
    <button aria-label="Conversation" aria-pressed={open} onClick={() => onToggle(!open)} />
  ),
}));
vi.mock("../../../../chrome/menuRows", () => ({
  RowsMenu: ({ rows, onPick }: { rows: () => { id?: string; label?: string }[]; onPick: (id: string) => void }) => (
    <>
      {rows()
        .filter((r) => r.label)
        .map((r) => (
          <button key={r.id} onClick={() => onPick(r.id!)}>
            {r.label}
          </button>
        ))}
    </>
  ),
}));

/** The header over the store, as the cover draws it: the board's name is the store's. */
function Shown() {
  const board = useSyncExternalStore(subscribeBoard, boardNow);
  return board ? <BoardHeader board={board} onClose={closeBoard} /> : null;
}

beforeEach(() => {
  change.mockReset().mockResolvedValue({});
  failed.mockReset();
});
afterEach(() => {
  cleanup();
  closeBoard();
});

it("renames in place: a press on the name edits it, Enter keeps it through the row's rename", async () => {
  openBoard({ environmentId: "box", id: "b1", title: "Chapter order" });
  render(<Shown />);
  fireEvent.click(screen.getByRole("button", { name: "Chapter order" }));
  const field = screen.getByRole("textbox", { name: "Board name" });
  fireEvent.change(field, { target: { value: "  Chapter plan " } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(change).toHaveBeenCalledWith("box", { act: "rename", id: "b1", title: "Chapter plan" });
  expect(screen.getByRole("button", { name: "Chapter plan" })).toBeTruthy();
  expect(boardNow()?.title).toBe("Chapter plan");
});

it("puts the name back on Escape, and the board stays open", () => {
  openBoard({ environmentId: "box", id: "b1", title: "Chapter order" });
  const outer = vi.fn();
  render(
    <div onKeyDown={outer}>
      <Shown />
    </div>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Chapter order" }));
  const field = screen.getByRole("textbox", { name: "Board name" });
  fireEvent.change(field, { target: { value: "Something else" } });
  fireEvent.keyDown(field, { key: "Escape" });
  expect(outer).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Chapter order" })).toBeTruthy();
  expect(boardNow()).not.toBeNull();
});

it("opens a new board with its name ready to type over", () => {
  openBoard({ environmentId: "box", id: "b2", title: "Untitled board", naming: true });
  render(<Shown />);
  const field = screen.getByRole("textbox", { name: "Board name" }) as HTMLInputElement;
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe("Untitled board");
});

it("puts the old name back when the host refuses the rename", async () => {
  change.mockRejectedValueOnce(new Error("no"));
  openBoard({ environmentId: "box", id: "b1", title: "Chapter order" });
  render(<Shown />);
  fireEvent.click(screen.getByRole("button", { name: "Chapter order" }));
  const field = screen.getByRole("textbox", { name: "Board name" });
  fireEvent.change(field, { target: { value: "Chapter plan" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(failed).toHaveBeenCalled());
  expect(boardNow()?.title).toBe("Chapter order");
});

it("says a thread maker by its mark and title, never as a bare You", () => {
  openBoard({ environmentId: "box", id: "b1", title: "Chapter order", madeAt: Date.now(), thread: { sessionId: "s", title: "You", provider: "claude", model: "claude-fable-5-2" } });
  render(<Shown />);
  expect(screen.getByTestId("mark").nextElementSibling?.textContent).toBe("You");
  act(() => {
    closeBoard();
    openBoard({ environmentId: "box", id: "b3", title: "Mine" });
  });
  expect(screen.getByText("You")).toBeTruthy();
  expect(screen.queryByTestId("mark")).toBeNull();
});
