// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { Suspense, use, type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { Boundary } from "./Mount";
import { windowMark } from "./windowMark";

const mark = windowMark("data-here", ".place");
const Marker = () => <i ref={mark} />;
const page = (children: ReactNode) => <div className="one-window"><div className="place">{children}</div></div>;
const marked = () => document.querySelector(".one-window")!.hasAttribute("data-here");

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("goes with its element, and comes again with a new window", () => {
  const view = render(page(<Marker />));
  expect(marked()).toBe(true);
  view.rerender(page(null));
  expect(marked()).toBe(false);
  view.rerender(page(<Marker />));
  // The ordinary window in its place, then One Docket's again, with no reload.
  view.rerender(<main />);
  view.rerender(page(null));
  expect(marked()).toBe(false);
  view.rerender(page(<Marker />));
  expect(marked()).toBe(true);
});

it("stays while a second element stands, whichever goes first", () => {
  const view = render(page(<Marker key="a" />));
  view.rerender(page([<Marker key="a" />, <Marker key="b" />]));
  view.rerender(page(<Marker key="b" />));
  expect(marked()).toBe(true);
  view.rerender(page([<Marker key="a" />, <Marker key="b" />]));
  view.rerender(page(<Marker key="b" />));
  expect(marked()).toBe(true);
  view.rerender(page(null));
  expect(marked()).toBe(false);
});

it("goes when its part fails, and leaves the window with both controls", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const Part = ({ fail }: { fail: boolean }) => {
    if (fail) throw new Error("failed");
    return <Marker />;
  };
  const at = (fail: boolean) => page(<Boundary fallback={<b />}><Part fail={fail} /></Boundary>);
  const view = render(at(false));
  expect(marked()).toBe(true);
  view.rerender(at(true));
  expect([!!document.querySelector("b"), marked()]).toEqual([true, false]);
});

it("goes while React hides its part, and comes back with it", async () => {
  let ready!: () => void;
  const later = new Promise<void>((done) => { ready = done; });
  const Slow = () => { use(later); return null; };
  const at = (slow: boolean) => page(<Suspense fallback={<b />}><Marker />{slow && <Slow />}</Suspense>);
  const view = render(at(false));
  expect(marked()).toBe(true);
  await act(async () => view.rerender(at(true)));
  expect([document.querySelector("i")!.style.display, marked()]).toEqual(["none", false]);
  await act(async () => ready());
  expect([document.querySelector("i")!.style.display, marked()]).toEqual(["", true]);
});
