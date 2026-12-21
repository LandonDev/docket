// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { IS_MAC } from "../lib/platform";
import { useSelectAllWithin } from "./useSelectAllWithin";

function Page() {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  useSelectAllWithin(root);
  return (
    <>
      <p data-testid="outside">The board beside it.</p>
      <div ref={setRoot} data-testid="pane">
        <p>First answer.</p>
        <button type="button">Fold</button>
        <p>Second answer.</p>
      </div>
      <textarea aria-label="field" defaultValue="his own words" />
    </>
  );
}

afterEach(() => {
  cleanup();
  window.getSelection()?.removeAllRanges();
});

/** The platform's command key (lib/keys.ts `modKey`), and the other one, which is no select all here. */
const MOD: KeyboardEventInit = IS_MAC ? { metaKey: true } : { ctrlKey: true };
const OTHER: KeyboardEventInit = IS_MAC ? { ctrlKey: true } : { metaKey: true };
const selectAll = (target: Element | Document = document, init: KeyboardEventInit = MOD) => fireEvent.keyDown(target, { key: "a", ...init });
const selected = () => window.getSelection()!.toString();

it("after a press in the pane, select all takes the pane's words and nothing beside them", () => {
  render(<Page />);
  fireEvent.pointerDown(screen.getByText("First answer."));
  // fireEvent answers false when the key's default was prevented.
  expect(selectAll()).toBe(false);
  expect(selected()).toContain("First answer.");
  expect(selected()).toContain("Second answer.");
  expect(selected()).not.toContain("The board beside it.");
  expect(selected()).not.toContain("his own words");
  // The key as Shift or Caps Lock sends it.
  window.getSelection()!.removeAllRanges();
  expect(fireEvent.keyDown(document, { key: "A", ...MOD })).toBe(false);
  expect(selected()).toContain("Second answer.");
});

it("a press outside the pane gives the key back to the window", () => {
  render(<Page />);
  fireEvent.pointerDown(screen.getByText("First answer."));
  fireEvent.pointerDown(screen.getByTestId("outside"));
  expect(selectAll()).toBe(true);
  expect(selected()).toBe("");
});

it("a field keeps its own select all, and so does any other chord on the key", () => {
  render(<Page />);
  fireEvent.pointerDown(screen.getByText("First answer."));
  const field = screen.getByLabelText("field");
  field.focus();
  expect(selectAll(field)).toBe(true);
  expect(selected()).toBe("");
  field.blur();
  expect(selectAll(document, { ...MOD, shiftKey: true })).toBe(true);
  expect(selectAll(document, { ...MOD, altKey: true })).toBe(true);
  expect(selectAll(document, { metaKey: true, ctrlKey: true })).toBe(true);
  expect(selectAll(document, OTHER)).toBe(true);
  expect(selectAll(document, {})).toBe(true);
  expect(selected()).toBe("");
});

it("the focus on a control inside the pane holds his place there, whatever he pressed last", () => {
  render(<Page />);
  fireEvent.pointerDown(screen.getByTestId("outside"));
  screen.getByRole("button", { name: "Fold" }).focus();
  expect(selectAll()).toBe(false);
  expect(selected()).toContain("First answer.");
});

function Whole() {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  useSelectAllWithin(root);
  return (
    <>
      <p>The page behind the dialog.</p>
      <div role="dialog" tabIndex={-1} data-testid="dialog">
        <button type="button">Close</button>
        <div ref={setRoot}>
          <p>The page opened whole.</p>
        </div>
      </div>
    </>
  );
}

it("words in a dialog are selected while the focus is anywhere in that dialog, with no press on them", () => {
  render(<Whole />);
  // A modal holds the focus on itself or its close button.
  screen.getByTestId("dialog").focus();
  expect(selectAll()).toBe(false);
  expect(selected()).toBe("The page opened whole.");
  window.getSelection()!.removeAllRanges();
  screen.getByRole("button", { name: "Close" }).focus();
  expect(selectAll()).toBe(false);
  expect(selected()).toBe("The page opened whole.");
});
