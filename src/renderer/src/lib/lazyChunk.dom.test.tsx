import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChunkBoundary, defineChunk, PRESS_QUIET_MS, preloadInTurn, preloadQueue, preloadWhenIdle, resetPreloadQueue } from "./lazyChunk";

type Mod = { Thing: (props: { label: string }) => React.JSX.Element };

/** A chunk whose import settles when the test says so. */
function controlled() {
  let resolve!: (m: Mod) => void;
  let reject!: (e: unknown) => void;
  const calls = { n: 0 };
  const chunk = defineChunk<Mod>("test", () => {
    calls.n += 1;
    return new Promise<Mod>((res, rej) => {
      resolve = res;
      reject = rej;
    });
  });
  const mod: Mod = { Thing: ({ label }) => <div data-thing>{label}</div> };
  return { chunk, calls, mod, resolve: () => resolve(mod), reject: (e: unknown) => reject(e) };
}

const tick = () => act(async () => {});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("defineChunk", () => {
  it("renders the fallback until the chunk lands, then the surface", async () => {
    const { chunk, resolve, calls } = controlled();
    const Thing = chunk.surface("Thing", <div data-fallback />);
    const { container } = render(<Thing label="one" />);
    expect(container.querySelector("[data-fallback]")).not.toBeNull();
    expect(container.querySelector("[data-thing]")).toBeNull();
    expect(calls.n).toBe(1);
    await act(async () => resolve());
    await tick();
    expect(container.querySelector("[data-fallback]")).toBeNull();
    expect(container.querySelector("[data-thing]")?.textContent).toBe("one");
    expect(chunk.loaded()).not.toBeNull();
  });

  it("a preloaded chunk mounts its surface in the first commit, with no fallback", async () => {
    const { chunk, resolve } = controlled();
    chunk.preload();
    await act(async () => resolve());
    await tick();
    const commits: boolean[] = [];
    const Thing = chunk.surface("Thing", <div data-fallback />);
    const container = document.body.appendChild(document.createElement("div"));
    render(
      <React.Profiler id="p" onRender={() => commits.push(container.querySelector("[data-fallback]") !== null)}>
        <Thing label="warm" />
      </React.Profiler>,
      { container },
    );
    expect(container.querySelector("[data-thing]")?.textContent).toBe("warm");
    expect(commits).toEqual([false]);
  });

  it("mounts a cold surface through Suspense, never inside the press that asked for it (J31: a picker a menu item opens keeps the focus the closing menu would take back)", async () => {
    // Outside act, as the app runs: React holds what follows a committed Suspense fallback back 300 ms.
    const was = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
    const mod: Mod = { Thing: ({ label }) => <div data-thing>{label}</div> };
    // The module already evaluated (another chunk imported it): its import answers in a microtask, but the chunk was never told.
    // A chunk warmed ahead (the idle warm, a row's intent) is in hand and mounts at once instead (the test above).
    const chunk = defineChunk<Mod>("in-hand", () => Promise.resolve(mod));
    const Thing = chunk.surface("Thing", <div data-fallback />);
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      flushSync(() => root.render(<Thing label="Settings" />));
      expect(host.querySelector("[data-fallback]")).not.toBeNull();
      // React holds a revealed Suspense boundary: the code is in, and still not mounted a moment later. A surface
      // that drew its own fallback and mounted as the import answered (6c2548242) took focus before a closing menu
      // handed it back to its trigger, and lost it.
      await new Promise((r) => setTimeout(r, 80));
      expect(host.querySelector("[data-thing]")).toBeNull();
      await new Promise((r) => setTimeout(r, 400));
      expect(host.querySelector("[data-thing]")?.textContent).toBe("Settings");
    } finally {
      root.unmount();
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = was;
    }
  });

  it("intent handlers and preload start the import once", () => {
    const { chunk, calls } = controlled();
    expect(chunk.started()).toBe(false);
    chunk.intent.onPointerEnter();
    chunk.intent.onFocus();
    chunk.preload();
    void chunk.load();
    expect(calls.n).toBe(1);
    expect(chunk.started()).toBe(true);
    expect(chunk.loaded()).toBeNull();
  });

  it("the same surface is one component however often it is asked for", () => {
    const { chunk } = controlled();
    expect(chunk.surface("Thing")).toBe(chunk.surface("Thing"));
  });

  it("a failed import is retried by the next load", async () => {
    const { chunk, calls, reject } = controlled();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const first = chunk.load();
    reject(new Error("chunk missing"));
    await expect(first).rejects.toThrow("chunk missing");
    expect(chunk.started()).toBe(false);
    chunk.preload();
    expect(calls.n).toBe(2);
  });
});

describe("a surface that fails", () => {
  it("a failed import shows the fallback with Retry; Retry calls the loader again and mounts the component", async () => {
    const { chunk, calls, reject, resolve } = controlled();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const Thing = chunk.surface("Thing", <div data-fallback data-surface-skeleton="pane" />);
    const { container } = render(<Thing label="back" />);
    await act(async () => reject(new Error("chunk missing")));
    await tick();
    expect(container.querySelector("[data-fallback]")).not.toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Couldn't load");
    // Nothing is loading: the fallback's bones stand still under the line (Skullet reads the property where they are).
    expect(container.querySelector("[data-chunk-failed]")!.className).toContain("[--skullet-animation:none]");
    expect(calls.n).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await tick();
    expect(calls.n).toBe(2);
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => resolve());
    await tick();
    expect(container.querySelector("[data-thing]")?.textContent).toBe("back");
    expect(container.querySelector("[data-fallback]")).toBeNull();
  });

  it("a later mount of a failed surface asks the loader again instead of rethrowing the old failure", async () => {
    const { chunk, calls, reject, resolve } = controlled();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const Thing = chunk.surface("Thing", <div data-fallback />);
    const first = render(<Thing label="a" />);
    await act(async () => reject(new Error("chunk missing")));
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    first.unmount();
    expect(calls.n).toBe(2);
    await act(async () => resolve());
    const second = render(<Thing label="b" />);
    await tick();
    expect(second.container.querySelector("[data-thing]")?.textContent).toBe("b");
  });

  it("the rail beside a failed surface stays mounted", async () => {
    const { chunk, reject } = controlled();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const Thing = chunk.surface("Thing", <div data-fallback />);
    const { container } = render(
      <div>
        <nav data-rail>rail</nav>
        <Thing label="x" />
      </div>,
    );
    await act(async () => reject(new Error("chunk missing")));
    await tick();
    expect(container.querySelector("[data-rail]")?.textContent).toBe("rail");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("a surface that throws while rendering is held in its own boundary too", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const Boom = (): React.JSX.Element => {
      throw new Error("render broke");
    };
    const chunk = defineChunk("boom", async () => ({ Boom }));
    const Surface = chunk.surface("Boom", <div data-fallback />);
    const { container } = render(
      <div>
        <nav data-rail>rail</nav>
        <Surface />
      </div>,
    );
    await tick();
    await tick();
    expect(container.querySelector("[data-rail]")).not.toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Couldn't load");
  });

  it("a boundary with its own failed view draws that alone, and its retry remounts the children", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let broken = true;
    const Flaky = (): React.JSX.Element => {
      if (broken) throw new Error("render broke");
      return <div data-thing>back</div>;
    };
    const { container } = render(
      <ChunkBoundary name="own" fallback={<div data-fallback />} onRetry={() => {}} failed={(retry) => <button type="button" onClick={retry}>Again</button>}>
        <Flaky />
      </ChunkBoundary>,
    );
    expect(container.querySelector("[data-fallback]")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    broken = false;
    fireEvent.click(screen.getByRole("button", { name: "Again" }));
    expect(container.querySelector("[data-thing]")?.textContent).toBe("back");
  });
});

beforeEach(() => resetPreloadQueue());

describe("preloadWhenIdle", () => {
  it("preloads in an idle callback and not twice", () => {
    const { chunk, calls } = controlled();
    const idle = vi.fn((cb: () => void) => {
      cb();
      return 1;
    });
    (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback = idle;
    try {
      preloadWhenIdle(chunk);
      preloadWhenIdle(chunk);
      expect(idle).toHaveBeenCalledTimes(1);
      expect(calls.n).toBe(1);
    } finally {
      delete (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback;
    }
  });

  it("falls back to a timer without requestIdleCallback", () => {
    vi.useFakeTimers();
    try {
      const { chunk, calls } = controlled();
      preloadWhenIdle(chunk);
      expect(calls.n).toBe(0);
      vi.advanceTimersByTime(300);
      expect(calls.n).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("preloadInTurn", () => {
  /** Idle slots the test opens by hand: nothing runs until `open()`. */
  function slots() {
    const waiting: (() => void)[] = [];
    (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback = (cb: () => void) => (waiting.push(cb), waiting.length);
    return {
      open: () => waiting.shift()?.(),
      left: () => waiting.length,
      done: () => void delete (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback,
    };
  }

  it("asks for one chunk at a time, each in an idle slot after the one before it landed, in the order given", async () => {
    const idle = slots();
    try {
      const a = controlled();
      const b = controlled();
      const c = controlled();
      preloadInTurn([a.chunk, b.chunk, c.chunk]);
      // Nothing is asked for before its idle slot, and only the first has one.
      expect([a.calls.n, b.calls.n, c.calls.n]).toEqual([0, 0, 0]);
      expect(idle.left()).toBe(1);
      idle.open();
      expect([a.calls.n, b.calls.n, c.calls.n]).toEqual([1, 0, 0]);
      // The second waits for the first to land, then for a slot of its own.
      expect(idle.left()).toBe(0);
      await act(async () => a.resolve());
      expect(idle.left()).toBe(1);
      expect(b.calls.n).toBe(0);
      idle.open();
      expect([a.calls.n, b.calls.n, c.calls.n]).toEqual([1, 1, 0]);
      // A chunk that fails does not end the row.
      vi.spyOn(console, "warn").mockImplementation(() => {});
      await act(async () => b.reject(new Error("gone")));
      idle.open();
      expect(c.calls.n).toBe(1);
    } finally {
      idle.done();
    }
  });

  it("passes over a chunk a load already started for, and asks for nothing more once stopped", async () => {
    const idle = slots();
    try {
      const a = controlled();
      const b = controlled();
      const c = controlled();
      a.chunk.preload();
      expect(a.calls.n).toBe(1);
      const stop = preloadInTurn([a.chunk, b.chunk, c.chunk]);
      idle.open();
      expect([a.calls.n, b.calls.n, c.calls.n]).toEqual([1, 1, 0]);
      stop();
      await act(async () => b.resolve());
      idle.open();
      expect(c.calls.n).toBe(0);
    } finally {
      idle.done();
    }
  });
});


describe("the one preload queue", () => {
  function slots() {
    const waiting: (() => void)[] = [];
    (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback = (cb: () => void) => (waiting.push(cb), waiting.length);
    return {
      open: () => waiting.shift()?.(),
      left: () => waiting.length,
      done: () => void delete (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback,
    };
  }

  it("takes the idle warm and a row's warm-ups in one line, one import at a time", async () => {
    const idle = slots();
    try {
      const a = controlled();
      const b = controlled();
      preloadWhenIdle(a.chunk);
      preloadInTurn([b.chunk]);
      expect(preloadQueue()).toHaveLength(2);
      idle.open();
      expect([a.calls.n, b.calls.n]).toEqual([1, 0]);
      expect(idle.left()).toBe(0);
      await act(async () => a.resolve());
      idle.open();
      expect(b.calls.n).toBe(1);
    } finally {
      idle.done();
    }
  });

  it("starts nothing within a second of a press, and lets an explicit open through at once", async () => {
    vi.useFakeTimers();
    const idle = slots();
    try {
      const a = controlled();
      const pressed = controlled();
      preloadWhenIdle(a.chunk);
      window.dispatchEvent(new Event("pointerdown"));
      // The press's own chunk does not queue.
      void pressed.chunk.load();
      expect(pressed.calls.n).toBe(1);
      idle.open();
      expect(a.calls.n).toBe(0);
      vi.advanceTimersByTime(PRESS_QUIET_MS);
      idle.open();
      expect(a.calls.n).toBe(1);
    } finally {
      idle.done();
      vi.useRealTimers();
    }
  });

  it("takes a hover's or a focus's warm-up as a guess, in the queue, never at once", () => {
    const idle = slots();
    try {
      const a = controlled();
      a.chunk.intent.onPointerEnter?.({} as never);
      a.chunk.intent.onFocus?.({} as never);
      expect(a.calls.n).toBe(0);
      expect(preloadQueue()).toEqual([a.chunk.name]);
      idle.open();
      expect(a.calls.n).toBe(1);
    } finally {
      idle.done();
    }
  });
});
