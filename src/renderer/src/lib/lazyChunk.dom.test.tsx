import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChunkBoundary, defineChunk, PRESS_QUIET_MS, preloadInTurn, preloadQueue, preloadWhenIdle, quietFailed, resetPreloadQueue } from "./lazyChunk";
import { rendererErrorLine } from "./rendererErrors";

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

/** A chunk whose every import settles as `next` says: an error to reject with, or nothing to land. */
function scripted(name = "test") {
  const calls = { n: 0 };
  const reload = vi.fn();
  const mod: Mod = { Thing: ({ label }) => <div data-thing>{label}</div> };
  const script = { next: undefined as unknown };
  const chunk = defineChunk<Mod>(name, () => ((calls.n += 1), script.next === undefined ? Promise.resolve(mod) : Promise.reject(script.next)), reload);
  return { chunk, calls, reload, script };
}

describe("an import the window keeps failed", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("Retry asks the loader again, and the same error handed back reloads the window", async () => {
    const { chunk, calls, reload, script } = scripted();
    // A module that threw while it was evaluated: every import of it rejects with this one object.
    script.next = new Error("unknown environment: env_far");
    const Thing = chunk.surface("Thing", <div data-fallback />);
    render(<Thing label="x" />);
    await tick();
    expect(screen.getByRole("alert").textContent).toContain("Couldn't load");
    expect(calls.n).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await tick();
    expect(calls.n).toBe(2);
    expect(reload).toHaveBeenCalledTimes(1);
    // Known spent, the button says what a press now does, and a further press asks nothing of the loader.
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(calls.n).toBe(2);
    expect(reload).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("a failure that is new each time (a file not fetched) is retried in place, with no reload", async () => {
    const { chunk, calls, reload, script } = scripted();
    script.next = new TypeError("Failed to fetch dynamically imported module");
    const Thing = chunk.surface("Thing", <div data-fallback />);
    const { container } = render(<Thing label="back" />);
    await tick();
    script.next = new TypeError("Failed to fetch dynamically imported module");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await tick();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    script.next = undefined;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await tick();
    expect(container.querySelector("[data-thing]")?.textContent).toBe("back");
    expect(calls.n).toBe(3);
    expect(reload).not.toHaveBeenCalled();
  });

  it("a warm-up that meets the same error reloads nothing: only his press does", async () => {
    const { chunk, calls, reload, script } = scripted();
    script.next = new Error("threw while evaluated");
    const Thing = chunk.surface("Thing", <div data-fallback />);
    render(<Thing label="x" />);
    await tick();
    chunk.preload();
    await tick();
    expect(calls.n).toBe(2);
    expect(reload).not.toHaveBeenCalled();
    // The view already on screen hears of it: its button no longer says Retry.
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(calls.n).toBe(2);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("a chunk that imports a module another chunk already failed on reloads at the first press", async () => {
    const first = scripted("first");
    const second = scripted("second");
    first.script.next = second.script.next = new Error("threw while evaluated");
    const One = first.chunk.surface("Thing", <div data-fallback />);
    const Two = second.chunk.surface("Thing", <div data-fallback />);
    const one = render(<One label="x" />);
    await tick();
    expect(one.container.querySelector("button")!.textContent).toBe("Retry");
    const two = render(<Two label="x" />);
    await tick();
    // The second import handed the first one's error back: both buttons say Reload, the first without a press.
    expect(one.container.querySelector("button")!.textContent).toBe("Reload");
    expect(two.container.querySelector("button")!.textContent).toBe("Reload");
    fireEvent.click(two.container.querySelector("button")!);
    expect(first.reload).not.toHaveBeenCalled();
    expect(second.calls.n).toBe(1);
    expect(second.reload).toHaveBeenCalledTimes(1);
  });
});

describe("a surface with no fallback", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("says it failed in one row with the button, and stays silent only where the host asks to (a question he must answer is never lost)", async () => {
    const asks = scripted("transcript");
    const away = scripted("away-return");
    asks.script.next = new TypeError("Failed to fetch dynamically imported module");
    away.script.next = new TypeError("Failed to fetch dynamically imported module");
    const QuestionCard = asks.chunk.surface("Thing");
    const AwayReturn = away.chunk.surface("Thing", null, away.chunk.quiet);
    const { container } = render(
      <>
        <div data-transcript>
          <QuestionCard label="Which branch?" />
        </div>
        <div data-app>
          <AwayReturn label="back" />
        </div>
      </>,
    );
    await tick();
    const row = container.querySelector("[data-transcript] > [data-chunk-failed]") as HTMLElement;
    expect(row.getAttribute("data-chunk-failed")).toBe("transcript.Thing");
    expect(row.hidden).toBe(false);
    expect(screen.getAllByRole("alert").map((el) => el.textContent)).toEqual(["Couldn't load"]);
    expect(screen.getAllByRole("button").map((el) => el.textContent)).toEqual(["Retry"]);
    // A row where the surface stands, never the block that fills its parent.
    expect(row.className).not.toMatch(/h-full|flex-1|absolute/);
    expect(row.getAttribute("data-slot")).toBe("fail-line");
    const host = container.querySelector("[data-app]")!;
    expect(host.textContent).toBe("");
    expect([...host.children].map((el) => [el.tagName, (el as HTMLElement).hidden, el.getAttribute("data-chunk-failed")])).toEqual([["SPAN", true, "away-return.Thing"]]);
    asks.script.next = undefined;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await tick();
    expect(container.querySelector("[data-transcript]")!.textContent).toBe("Which branch?");
    expect(asks.reload).not.toHaveBeenCalled();
  });

  it("the row's button says Reload once the import is spent", async () => {
    const { chunk, reload, script } = scripted();
    script.next = new Error("unknown environment: env_far");
    const Card = chunk.surface("Thing");
    render(<Card label="x" />);
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await tick();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button").textContent).toBe("Reload");
    expect(screen.getByRole("alert").textContent).toBe("Couldn't load");
  });

  it("a quiet host draws nothing when it fails, and its next mount asks the loader again", async () => {
    const { chunk, calls, reload, script } = scripted();
    script.next = new TypeError("Failed to fetch dynamically imported module");
    const Host = chunk.surface("Thing", null, quietFailed);
    const first = render(
      <div data-page>
        <Host label="here" />
      </div>,
    );
    await tick();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    const page = first.container.querySelector("[data-page]")!;
    expect(page.textContent).toBe("");
    expect([...page.children].map((el) => [el.tagName, (el as HTMLElement).hidden, el.getAttribute("data-chunk-failed")])).toEqual([["SPAN", true, "test.Thing"]]);
    first.unmount();
    script.next = undefined;
    const second = render(<Host label="here" />);
    await tick();
    expect(calls.n).toBe(2);
    expect(second.container.querySelector("[data-thing]")?.textContent).toBe("here");
    expect(reload).not.toHaveBeenCalled();
  });

  it("names itself on the error's line, with every surface the one error failed", async () => {
    const first = scripted("work-shell");
    const second = scripted("work-digest");
    const error = new Error("unknown environment: env_far");
    first.script.next = second.script.next = error;
    const One = first.chunk.surface("Thing", null, quietFailed);
    const Two = second.chunk.surface("Thing");
    let line = "";
    render(
      <>
        <One label="x" />
        <Two label="x" />
      </>,
      { onCaughtError: () => queueMicrotask(() => (line = rendererErrorLine("caught", error))) },
    );
    await tick();
    expect(line).toBe("caught Error: unknown environment: env_far chunk=work-shell.Thing,work-digest.Thing");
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

  it.each(["waiting", "loading"])("a reset while %s keeps the old warm-up from taking a second slot", async (phase) => {
    const idle = slots();
    try {
      const old = controlled();
      const fresh = controlled();
      preloadWhenIdle(old.chunk);
      if (phase === "loading") idle.open();
      resetPreloadQueue();
      preloadWhenIdle(fresh.chunk);
      if (phase === "loading") await act(async () => old.resolve());
      else idle.open();
      expect(idle.left()).toBe(1);
      expect(fresh.calls.n).toBe(0);
      idle.open();
      expect(fresh.calls.n).toBe(1);
    } finally {
      idle.done();
    }
  });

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

it("tries another shown afresh, so a pane that threw never holds the place of the next thing he opens", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const Thread = ({ id }: { id: string }) => {
    if (id === "broken") throw new Error("a row");
    return <p>{id}</p>;
  };
  const pane = (id: string) => (
    <ChunkBoundary name="pane" fallback={<></>} shows={id} onRetry={() => {}}>
      <Thread id={id} />
    </ChunkBoundary>
  );
  const view = render(pane("broken"));
  expect(view.getByRole("alert").textContent).toContain("Couldn't load");
  view.rerender(pane("next"));
  expect(view.queryByRole("alert")).toBeNull();
  expect(view.getByText("next")).toBeTruthy();
});
