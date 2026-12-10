// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetVideoWatchers } from "../lib/videoWatchers";
import { WatchedLine, WatchedLineView } from "./WatchedLine";

afterEach(() => {
  cleanup();
  resetVideoWatchers();
});

describe("WatchedLineView", () => {
  it("says who watches, each name once, and its press is his Stop", () => {
    const onStop = vi.fn();
    render(<WatchedLineView names={["MacBook Pro", "iPhone", "MacBook Pro"]} onStop={onStop} />);
    const row = screen.getByRole("button", { name: "MacBook Pro and iPhone are watching. Stop" });
    expect(row.textContent).toContain("MacBook Pro and iPhone are watching");
    expect(row.textContent).toContain("Stop");
    fireEvent.click(row);
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("is held while a Stop is on its way", () => {
    render(<WatchedLineView names={["Mac mini"]} stopping onStop={() => {}} />);
    expect((screen.getByRole("button", { name: /Mac mini/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("says who drives the screen while a Take over from there holds", () => {
    render(<WatchedLineView names={["MacBook Pro", "iPhone"]} drivers={["MacBook Pro"]} onStop={() => {}} />);
    expect(screen.getByRole("button", { name: "MacBook Pro is driving. Stop" })).toBeTruthy();
  });

  it("draws nothing while nobody watches", () => {
    const { container } = render(<WatchedLineView names={[]} onStop={() => {}} />);
    expect(container.innerHTML).toBe("");
  });
});

describe("WatchedLine", () => {
  it("comes with the first watcher and leaves with the last", () => {
    const { container } = render(<WatchedLine />);
    expect(container.querySelector("[data-watched-line]")).toBeNull();
    act(() => resetVideoWatchers([{ id: "w1", viewer: "giver", name: "MacBook Pro", since: 1 }]));
    expect(screen.getByRole("button", { name: /MacBook Pro is watching/ })).toBeTruthy();
    act(() => resetVideoWatchers([]));
    expect(container.querySelector("[data-watched-line]")).toBeNull();
  });
});
