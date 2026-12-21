import { afterEach, expect, it, vi } from "vitest";
import { VIDEO_CLOSE } from "@server/shared/contract-video";
import type { FromWorker, ToWorker } from "./messages";
import type { PlayerEvents } from "./player";

const players = vi.hoisted(() => [] as { frames: number; nextDrawAt?: number; refresh: ReturnType<typeof vi.fn>; wake: () => void; events: PlayerEvents; ping: ReturnType<typeof vi.fn> }[]);
vi.mock("./player", () => ({
  StreamPlayer: class {
    frames = 0;
    nextDrawAt: number | undefined = undefined;
    ping = vi.fn();
    refresh = vi.fn(() => false);
    wake: () => void;

    constructor(_url: string, deps: { wake: () => void }, readonly events: PlayerEvents) {
      this.wake = deps.wake;
      players.push(this);
    }

    check() {}
    close() {}
    watch() {}
    timing() {
      return { drawMs: 7, roundTripMs: 24, captureMs: 6 };
    }
  },
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
  players.length = 0;
});

it("reports drawn frames per second through idle periods and tracks slow closes across reopens", async () => {
  vi.useFakeTimers();
  const posted: FromWorker[] = [];
  const scope = { postMessage: (message: FromWorker) => posted.push(message), onmessage: null as ((event: { data: ToWorker }) => void) | null };
  vi.stubGlobal("self", scope);
  await import("./video.worker");
  const open = () => scope.onmessage?.({ data: { t: "open", stream: 1, url: "ws://example.test/video/1", drive: true } });
  open();
  players[0].frames = 48;
  await vi.advanceTimersByTimeAsync(1000);
  expect(posted.at(-1)).toMatchObject({ t: "reading", reading: { fps: 48, drawMs: 7, captureMs: 6, roundTripMs: 24, link: "good" } });
  expect(players[0].ping).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1000);
  expect(posted.at(-1)).toMatchObject({ t: "reading", reading: { fps: 0 } });
  players[0].events.closed(VIDEO_CLOSE.slow);
  expect(posted.at(-1)).toMatchObject({ t: "closed", link: "good" });
  open();
  players[1].events.closed(VIDEO_CLOSE.slow);
  expect(posted.at(-1)).toMatchObject({ t: "closed", link: "poor" });
  open();
  await vi.advanceTimersByTimeAsync(5000);
  expect(posted.at(-1)).toMatchObject({ t: "reading", reading: { link: "good" } });
});

it("runs no interval without a player: the counts and readings start with the first and stop with the last", async () => {
  vi.useFakeTimers();
  const scope = { postMessage: () => {}, onmessage: null as ((event: { data: ToWorker }) => void) | null };
  vi.stubGlobal("self", scope);
  await import("./video.worker");
  expect(vi.getTimerCount()).toBe(0);
  const open = (stream: number) => scope.onmessage?.({ data: { t: "open", stream, url: `ws://example.test/video/${stream}`, drive: true } });
  open(1);
  open(2);
  expect(vi.getTimerCount()).toBe(2);
  scope.onmessage?.({ data: { t: "close", stream: 1 } });
  expect(vi.getTimerCount()).toBe(2);
  players[1].events.closed(VIDEO_CLOSE.slow);
  expect(vi.getTimerCount()).toBe(0);
  open(3);
  expect(vi.getTimerCount()).toBe(2);
  scope.onmessage?.({ data: { t: "close", stream: 3 } });
  expect(vi.getTimerCount()).toBe(0);
});

it("refreshes watch streams via a fallback timer when requestAnimationFrame stalls, and cancels cleanly on close", async () => {
  vi.useFakeTimers();
  let rafId = 0;
  const pendingRaf = new Map<number, () => void>();
  const scope = {
    postMessage: () => {},
    onmessage: null as ((event: { data: ToWorker }) => void) | null,
    requestAnimationFrame: vi.fn((cb: () => void) => {
      const id = ++rafId;
      pendingRaf.set(id, cb);
      return id;
    }),
    cancelAnimationFrame: vi.fn((id: number) => {
      pendingRaf.delete(id);
    }),
  };
  vi.stubGlobal("self", scope);
  await import("./video.worker");
  scope.onmessage?.({ data: { t: "open", stream: 1, url: "ws://example.test/video/1", drive: false } });
  players[0].nextDrawAt = performance.now() + 8;
  players[0].wake();
  expect(scope.requestAnimationFrame).toHaveBeenCalledTimes(1);
  // Healthy 60 Hz display rAF (16.7 ms) fires before the fallback timer can race it
  await vi.advanceTimersByTimeAsync(17);
  expect(players[0].refresh).toHaveBeenCalledTimes(0);
  // rAF stalls (never fires): fallback timer refreshes the watch player by 25 ms and cancels the stale rAF
  await vi.advanceTimersByTimeAsync(8);
  expect(players[0].refresh).toHaveBeenCalledTimes(1);
  expect(scope.cancelAnimationFrame).toHaveBeenCalledWith(1);
  expect(pendingRaf.size).toBe(0);
  // If another wake is scheduled and the stream closes before it fires, both rAF and timer are cancelled cleanly
  players[0].nextDrawAt = performance.now() + 8;
  players[0].wake();
  scope.onmessage?.({ data: { t: "close", stream: 1 } });
  expect(pendingRaf.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("cancels the fallback timer when healthy requestAnimationFrame fires first", async () => {
  vi.useFakeTimers();
  let rafId = 0;
  const pendingRaf = new Map<number, () => void>();
  const scope = {
    postMessage: () => {},
    onmessage: null as ((event: { data: ToWorker }) => void) | null,
    requestAnimationFrame: vi.fn((cb: () => void) => {
      const id = ++rafId;
      pendingRaf.set(id, cb);
      return id;
    }),
    cancelAnimationFrame: vi.fn((id: number) => {
      pendingRaf.delete(id);
    }),
  };
  vi.stubGlobal("self", scope);
  await import("./video.worker");
  scope.onmessage?.({ data: { t: "open", stream: 1, url: "ws://example.test/video/1", drive: false } });
  players[0].nextDrawAt = performance.now() + 8;
  players[0].wake();
  // Healthy 60 Hz display rAF fires at 16 ms before the 25 ms fallback timer.
  await vi.advanceTimersByTimeAsync(16);
  const cb = pendingRaf.get(1);
  expect(cb).toBeDefined();
  pendingRaf.delete(1);
  cb!();
  expect(players[0].refresh).toHaveBeenCalledTimes(1);
  // Advancing past the fallback deadline must not trigger a second refresh.
  await vi.advanceTimersByTimeAsync(50);
  expect(players[0].refresh).toHaveBeenCalledTimes(1);
  scope.onmessage?.({ data: { t: "close", stream: 1 } });
  expect(vi.getTimerCount()).toBe(0);
});
