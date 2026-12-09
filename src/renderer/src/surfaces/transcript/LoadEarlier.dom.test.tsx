// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoadEarlierButton } from "./LoadEarlier";

afterEach(cleanup);

describe("LoadEarlierButton", () => {
  it("spins from the press until the page lands, and a second press sends nothing", async () => {
    let land!: () => void;
    const onLoad = vi.fn(() => new Promise<void>((resolve) => (land = resolve)));
    render(<LoadEarlierButton variant="secondary" size="sm" onLoad={onLoad} label="Load earlier messages" busyLabel="Loading…" />);
    const button = screen.getByRole("button");
    expect(button.querySelector('[data-slot="busy-label"]')!.getAttribute("data-busy")).toBeNull();
    fireEvent.click(button);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.querySelector('[data-slot="busy-label"]')!.getAttribute("data-busy")).toBe("true");
    expect(button.textContent).toContain("Loading…");
    fireEvent.click(button);
    expect(onLoad).toHaveBeenCalledTimes(1);
    await act(async () => land());
    expect(button.getAttribute("aria-busy")).toBeNull();
    expect(button.textContent).toBe("Load earlier messages");
  });

  it("a page that fails says so in one red line with Retry in the button's place, and a Retry that lands puts the button back", async () => {
    let fail!: () => void;
    let land!: () => void;
    const onLoad = vi
      .fn<() => Promise<void>>()
      .mockImplementationOnce(() => new Promise<void>((_, reject) => (fail = () => reject(new Error("x")))))
      .mockImplementationOnce(() => new Promise<void>((resolve) => (land = resolve)));
    render(<LoadEarlierButton onLoad={onLoad} label="Earlier messages" />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button").getAttribute("aria-busy")).toBe("true");
    await act(async () => fail());
    // Never the same words back with no reason: what could not be read, and the way to ask again.
    expect(screen.getByRole("alert").textContent).toBe("Couldn't load earlier messages");
    expect(screen.getByRole("alert").className).toContain("text-destructive");
    const retry = screen.getByRole("button", { name: "Retry" });
    expect(retry.getAttribute("aria-busy")).toBeNull();
    fireEvent.click(retry);
    // The line stays while Retry spins.
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button").getAttribute("aria-busy")).toBe("true");
    expect(onLoad).toHaveBeenCalledTimes(2);
    await act(async () => land());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button").textContent).toBe("Earlier messages");
  });

  // Round 2 (R2-O11): in the outline the failed line sat px-2 off the rows' 10px edge and cut at "Couldn't load earli…".
  it("keeps the button's className and text edge when it fails, in a place's own short words", async () => {
    const onLoad = vi.fn(() => Promise.reject(new Error("x")));
    const { container } = render(<LoadEarlierButton variant="ghost" size="sm" className="w-full justify-start" onLoad={onLoad} label="Earlier messages" failedLabel="Couldn't load" />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button"));
    });
    const line = container.querySelector<HTMLElement>('[data-slot="load-earlier-failed"]')!;
    expect(line.className.split(" ")).toEqual(expect.arrayContaining(["w-full", "justify-start", "px-2.5"]));
    expect(line.className.split(" ")).not.toContain("px-2");
    expect(screen.getByRole("alert").textContent).toBe("Couldn't load");
  });

  it("a load with nothing to wait on never spins", () => {
    render(<LoadEarlierButton onLoad={() => undefined} label="Earlier messages" />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button").getAttribute("aria-busy")).toBeNull();
  });
});
