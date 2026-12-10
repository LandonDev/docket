// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";

/**
 * How Overview and a computer's Load section ask (hostLoads.tsx `useHostLoads`): one read out per computer at a time, the newest answer kept,
 * a reading that has gone quiet shown as "Did not answer", and a computer out of reach dropping its reading.
 */

type Waiter = { resolve: (value: unknown) => void; reject: (error: Error) => void };
const asked: Waiter[] = [];
let transport = "open";
const link = { request: vi.fn(() => new Promise((resolve, reject) => asked.push({ resolve, reject }))) };

vi.mock("../../lib/connection/registry", () => ({
  registry: { link: () => link, statusOf: () => ({ transport }), onLink: () => () => {} },
}));
vi.mock("../../lib/connection/status", () => ({
  useEnvironments: () => ENVIRONMENTS,
  useEnvironmentStatuses: () => new Map([["env_box", { transport }]]),
}));
vi.mock("../../lib/settings/computerName", async (original) => ({
  ...(await original<typeof import("../../lib/settings/computerName")>()),
  useComputerNames: () => () => ({ name: "The box", own: false }),
}));
let visible = true;
vi.mock("../../hooks/paneVisibility", () => ({ useDocumentVisible: () => visible }));

const ENVIRONMENTS = [{ id: "env_box", name: "The box", routes: [] }];
const { useHostLoads, LOAD_POLL_MS, LOAD_STALE_MS } = await import("./hostLoads");
const { BOX_CALM, BOX_TIGHT } = await import("./LoadSection.fixtures");

let clock = 0;
beforeEach(() => {
  vi.useFakeTimers();
  clock = 1_000;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  transport = "open";
  visible = true;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  asked.length = 0;
  link.request.mockClear();
});

const tick = async (ms: number): Promise<void> => {
  clock += ms;
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
};
const answer = async (i: number, value: unknown): Promise<void> => {
  await act(async () => {
    asked[i].resolve(value);
  });
};

describe("the reads", () => {
  it("waits for a slow computer's answer before it asks again", async () => {
    const { result } = renderHook(() => useHostLoads());
    expect(result.current[0].state).toBe("waiting");
    expect(link.request).toHaveBeenCalledTimes(1);
    await tick(LOAD_POLL_MS * 3);
    expect(link.request).toHaveBeenCalledTimes(1);
    await answer(0, BOX_CALM);
    expect(result.current[0]).toMatchObject({ state: "ok", load: BOX_CALM });
    await tick(LOAD_POLL_MS);
    expect(link.request).toHaveBeenCalledTimes(2);
  });

  it("shows a reading that has gone quiet as no answer, and never an old one as current", async () => {
    const { result } = renderHook(() => useHostLoads());
    await answer(0, BOX_TIGHT);
    expect(result.current[0].state).toBe("ok");
    // The box keeps the link open and answers nothing more.
    await tick(LOAD_STALE_MS + LOAD_POLL_MS);
    expect(result.current[0].state).toBe("silent");
    expect(result.current[0].load).toBeUndefined();
  });

  it("does not call a computer silent for the time the window was hidden", async () => {
    const { result, rerender } = renderHook(() => useHostLoads());
    await answer(0, BOX_CALM);
    // He hides the window for 20 s: nothing is asked meanwhile, so the reading he left stays as old as that.
    visible = false;
    rerender();
    await tick(20_000);
    visible = true;
    rerender();
    // Back: the computer is asked at once, and until it answers its last reading still stands.
    expect(link.request).toHaveBeenCalledTimes(2);
    expect(result.current[0]).toMatchObject({ state: "ok", load: BOX_CALM });
    // A computer that then says nothing for LOAD_STALE_MS of his looking has stopped answering.
    await tick(LOAD_STALE_MS + LOAD_POLL_MS);
    expect(result.current[0].state).toBe("silent");
  });

  it("drops a computer's reading once it is out of reach, so a reconnect waits for a fresh one", async () => {
    const { result, rerender } = renderHook(() => useHostLoads());
    await answer(0, BOX_TIGHT);
    transport = "closed";
    await tick(LOAD_POLL_MS);
    rerender();
    expect(result.current[0].state).toBe("out");
    transport = "open";
    rerender();
    expect(result.current[0].state).toBe("waiting");
  });

  it("says an older Docket when the computer does not know the read", async () => {
    const { result } = renderHook(() => useHostLoads());
    await act(async () => {
      asked[0].reject(new Error("unknown method: load.get"));
    });
    expect(result.current[0].state).toBe("old");
  });

  it("reads one computer alone for its own page, and asks no other", async () => {
    const { result } = renderHook(() => useHostLoads("env_box"));
    expect(result.current.map((h) => h.id)).toEqual(["env_box"]);
    expect(link.request).toHaveBeenCalledTimes(1);
    cleanup();
    link.request.mockClear();
    const other = renderHook(() => useHostLoads("env_mini"));
    expect(other.result.current).toEqual([]);
    expect(link.request).not.toHaveBeenCalled();
  });
});
