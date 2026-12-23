// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { frameCovered } from "../../lib/paneCover";
import { PageGuard } from "./PageGuard";

/** A page of the frame in small: closed until its door is pressed, then drawn over the pane. It throws while `broken`. */
const doors = new Set<() => void>();
const openPage = () => doors.forEach((open) => open());
let broken = false;
function Page() {
  const anchor = useRef<HTMLSpanElement>(null);
  const [root, setRoot] = useState<Element | null>(null);
  useEffect(() => {
    const open = () => setRoot(anchor.current?.closest(".one-window") ?? null);
    doors.add(open);
    return () => void doors.delete(open);
  }, []);
  useLayoutEffect(() => {
    if (!root) return;
    root.setAttribute("data-show-models", "");
    return () => root.removeAttribute("data-show-models");
  }, [root]);
  return (
    <>
      <span ref={anchor} hidden />
      {root ? createPortal(<Body />, root) : null}
    </>
  );
}
function Body() {
  if (broken) throw new Error("no seats");
  return <p>The tests</p>;
}

const tab = vi.fn();
const draw = () =>
  render(
    <div className="one-window">
      <div className="one-top">
        <button onClick={tab}>Operations</button>
        <PageGuard label="Models" reopen={openPage}>
          <Page />
        </PageGuard>
      </div>
      <div className="app-shell">The thread</div>
    </div>,
  );
const press = () => act(() => openPage());

beforeEach(() => {
  broken = false;
  tab.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("gives a page that throws its own header, one line and Retry, and Retry opens the page again", () => {
  draw();
  broken = true;
  press();
  expect(screen.getByRole("region", { name: "Models" })).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toBe("Couldn't load this page");
  expect(frameCovered()).toBe(true);
  broken = false;
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(screen.getByText("The tests")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("keeps every way out: a press in the top row does what it says, and nothing is left over the pane", () => {
  const { container } = draw();
  broken = true;
  press();
  fireEvent.click(screen.getByRole("button", { name: "Operations" }));
  expect(tab).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(container.querySelector(".one-window")!.getAttributeNames()).toEqual(["class"]);
  expect(frameCovered()).toBe(false);
  // and the page can be asked for again
  broken = false;
  press();
  expect(screen.getByText("The tests")).toBeTruthy();
});

it("leaves by Back and by Escape", () => {
  draw();
  broken = true;
  press();
  fireEvent.click(screen.getByRole("button", { name: "Back from Models" }));
  expect(screen.queryByRole("alert")).toBeNull();
  press();
  fireEvent.keyDown(screen.getByRole("button", { name: "Back from Models" }), { key: "Escape" });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(frameCovered()).toBe(false);
});

it("covers nothing when a page he never opened throws as the frame mounts, unless its store says it is open", () => {
  const Broken = () => {
    throw new Error("at once");
  };
  const { unmount } = render(<div className="one-window"><PageGuard label="Resources"><Broken /></PageGuard></div>);
  expect(screen.queryByRole("alert")).toBeNull();
  unmount();
  const leave = vi.fn();
  render(<div className="one-window"><PageGuard label="Resources" isOpen={() => true} leave={leave}><Broken /></PageGuard></div>);
  fireEvent.click(screen.getByRole("button", { name: "Back from Resources" }));
  expect(leave).toHaveBeenCalled();
});
