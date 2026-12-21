import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerPush } from "@server/shared/contract";
import { VIDEO_CLOSE, VIDEO_RETRIES, type VideoOpenAnswer, type VideoSizeAnswer } from "@server/shared/contract-video";
import { SIZE_REST_MS } from "@server/shared/video/guestSize";
import { afterClose, RETRY_DELAYS_MS, streamUrl, type FromWorker, type ToWorker } from "./messages";
import { LINGER_MS, VideoStreams, lingerOf, type StreamLink, type WorkerLike } from "./streams";
import { nextEdge, pixelRatioOf, SHRINK_QUIET_MS, videoEdge } from "./support";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function rig(answers: (VideoOpenAnswer | Error)[] = [], sizeAnswers: (VideoSizeAnswer | Error | Promise<VideoSizeAnswer>)[] = []) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const pushers = new Set<(push: ServerPush) => void>();
  const openers = new Set<() => void>();
  let n = 0;
  const link: StreamLink = {
    transport: { url: "wss://box.example/ws?ticket=old" },
    request: async <T,>(method: string, params?: unknown): Promise<T> => {
      calls.push({ method, params: params as Record<string, unknown> });
      if (method === "video.size") {
        const answer = sizeAnswers.shift() ?? { ok: true, width: 1280, height: 800, scale: 100 };
        if (answer instanceof Error) throw answer;
        return (await answer) as T;
      }
      if (method !== "video.open") return null as T;
      n++;
      const answer = answers.length ? answers.shift()! : ({ ok: true, stream: `s${n}`, ticket: `t${n}`, width: 1280, height: 800, fps: 120 } satisfies VideoOpenAnswer);
      if (answer instanceof Error) throw answer;
      return answer as T;
    },
    onPush: (fn) => (pushers.add(fn), () => void pushers.delete(fn)),
    onOpen: (fn) => (openers.add(fn), () => void openers.delete(fn)),
  };
  const posted: ToWorker[] = [];
  let workers = 0;
  const worker: WorkerLike = { postMessage: (m) => void posted.push(m), onmessage: null, onerror: null };
  const collected: (() => void)[] = [];
  const state = { link: link as StreamLink | null, offscreen: true };
  const streams = new VideoStreams({
    link: () => state.link,
    worker: () => (workers++, worker),
    offscreen: () => (state.offscreen ? ({} as OffscreenCanvas) : null),
    collected: (_canvas, fn) => void collected.push(fn),
  });
  const say = (message: FromWorker): void => worker.onmessage?.({ data: message });
  const opens = () => calls.filter((c) => c.method === "video.open").map((c) => c.params);
  const sizes = () => calls.filter((c) => c.method === "video.size").map((c) => c.params);
  const closes = () => calls.filter((c) => c.method === "video.close").map((c) => c.params.stream);
  const canvas = (): HTMLCanvasElement => ({}) as HTMLCanvasElement;
  return { streams, calls, posted, say, opens, sizes, closes, canvas, state, pushers, openers, collected, workers: () => workers, worker };
}

const fit = { mode: "fit", width: 960, height: 720, scale: 2, detail: "sharp" } as const;
const drive = { edge: 1280, take: true, drive: true };
const drawn = { t: "drawn", stream: 1, width: 1280, height: 800 } as const;
const input = { type: "keyDown", key: 4 } as const;
const tick = (ms = SIZE_REST_MS) => vi.advanceTimersByTimeAsync(ms);

it("keeps cursor and timing on a shared handle and clears them when control or video ends", async () => {
  const r = rig();
  const watch = r.streams.acquire("box", "vm:windows", { edge: 1280, take: false });
  await settle();
  const driver = r.streams.acquire("box", "vm:windows", drive);
  await settle();
  expect(r.opens().map((o) => o.accepts)).toEqual([["pong"], ["cursor", "pong"]]);
  expect(driver.cursor()).toBeNull();
  r.say(drawn);
  const shape = { generation: 1, width: 1, height: 1, hotX: 0, hotY: 0, rgba: Uint8Array.of(0, 0, 0, 255) };
  r.say({ t: "cursor", stream: 1, shape });
  expect(driver.cursor()).toBe(shape);
  expect(watch.cursor()).toBeNull();
  const timing = { fps: 30, link: "good", roundTripMs: 24, drawMs: 4, captureMs: 7 } as const;
  const heard = vi.fn();
  watch.onReading(heard);
  r.say({ t: "reading", stream: 1, reading: timing });
  expect(heard).toHaveBeenCalledWith(timing);
  expect(driver.reading()).toBe(timing);
  driver.release();
  expect(driver.cursor()).toBeNull();
  r.say({ t: "closed", stream: 1, code: VIDEO_CLOSE.slow, link: "poor" });
  expect(watch.reading()).toMatchObject({ link: "poor" });
  r.say({ t: "closed", stream: 1, code: VIDEO_CLOSE.ended });
  expect(watch.reading()).toBeNull();
});

describe("asking for the guest's size", () => {
  it("asks on taking the drive and never from the watch stream", async () => {
    const r = rig();
    const watch = r.streams.acquire("box", "vm:windows", { edge: 1280, take: false });
    watch.setGuestSize(fit);
    await settle();
    r.say(drawn);
    await tick();
    expect(r.sizes()).toEqual([]);
    const driver = r.streams.acquire("box", "vm:windows", drive);
    driver.setGuestSize(fit);
    await tick();
    expect(r.sizes()).toEqual([]);
    r.say(drawn);
    await tick(1);
    expect(r.sizes()).toEqual([{ stream: "s2", ...fit }]);
    driver.release();
    r.streams.acquire("box", "vm:windows", { edge: 1280, take: true });
    const again = r.streams.acquire("box", "vm:windows", drive);
    again.setGuestSize(fit);
    await settle();
    r.say(drawn);
    await tick();
    expect(r.sizes()).toEqual([{ stream: "s2", ...fit }, { stream: "s3", ...fit }]);
  });

  it("gets a drive ticket if he takes over while the watch ticket is still on its way", async () => {
    const r = rig();
    r.streams.acquire("box", "vm:windows", { edge: 1280, take: false });
    const driver = r.streams.acquire("box", "vm:windows", drive);
    driver.setGuestSize(fit);
    await settle();
    r.say(drawn);
    await tick();
    expect(r.opens().map((p) => p.drive)).toEqual([undefined, true]);
    expect(r.sizes()).toEqual([{ stream: "s2", ...fit }]);
  });

  it("keeps the last ask when a place replaces its handle to change the stream edge", async () => {
    const r = rig();
    r.streams.acquire("box", "vm:windows", { edge: 640, take: false });
    const driver = r.streams.acquire("box", "vm:windows", drive);
    driver.setGuestSize(fit);
    await settle();
    r.say(drawn);
    await tick();
    driver.release();
    const bigger = r.streams.acquire("box", "vm:windows", { ...drive, edge: 1920 });
    bigger.setGuestSize(fit);
    await settle();
    r.say(drawn);
    await tick();
    expect(r.opens().at(-1)?.maxEdge).toBe(1920);
    expect(r.sizes()).toEqual([{ stream: "s2", ...fit }]);
  });

  it("asks once at the end of a drag at least 16 points from the last ask", async () => {
    const r = rig();
    const h = r.streams.acquire("box", "vm:windows", drive);
    h.setGuestSize(fit);
    await settle();
    r.say(drawn);
    await tick();
    h.setGuestSize({ ...fit, width: fit.width + 15 });
    await tick();
    expect(r.sizes()).toHaveLength(1);
    for (const height of [736, 744, 768]) {
      h.setGuestSize({ ...fit, height });
      await tick(SIZE_REST_MS - 1);
      expect(r.sizes()).toHaveLength(1);
    }
    // The same measurement can arrive again without restarting the wait.
    h.setGuestSize({ ...fit, height: 768 });
    await tick(1);
    expect(r.sizes()).toEqual([{ stream: "s1", ...fit }, { stream: "s1", ...fit, height: 768 }]);
  });

  it("lets two driving places share a stream, sizing for the latest one to send input", async () => {
    const r = rig();
    const stage = r.streams.acquire("box", "vm:windows", drive);
    stage.setGuestSize(fit);
    const pop = r.streams.acquire("box", "vm:windows", drive);
    pop.setGuestSize({ ...fit, scale: 1, width: 800 });
    await settle();
    r.say(drawn);
    await tick();
    stage.setGuestSize({ ...fit, width: 1000 });
    stage.input({ type: "releaseAll" });
    await tick();
    expect(r.sizes()).toEqual([{ stream: "s1", ...fit, scale: 1, width: 800 }]);
    stage.input(input);
    await tick();
    expect(r.sizes().at(-1)).toEqual({ stream: "s1", ...fit, width: 1000 });
  });

  it("asks for a fixed setting once, including through a resized reopen", async () => {
    const r = rig();
    const h = r.streams.acquire("box", "vm:windows", drive);
    const fixed = { mode: "fixed", width: 1920, height: 1200, detail: "faster" } as const;
    h.setGuestSize(fixed);
    await settle();
    r.say(drawn);
    await tick(1);
    r.say({ t: "closed", stream: 1, code: VIDEO_CLOSE.resized });
    h.setGuestSize({ ...fixed });
    await settle();
    r.say(drawn);
    await tick();
    expect(r.sizes()).toEqual([{ stream: "s1", ...fixed }]);
  });

  it("stops asking quietly when sizing is unsupported", async () => {
    const r = rig([], [{ ok: false, reason: "unsupported" }]);
    const h = r.streams.acquire("box", "vm:windows", drive);
    h.setGuestSize(fit);
    await settle();
    r.say(drawn);
    await tick();
    h.setGuestSize({ ...fit, width: 1000 });
    h.input(input);
    r.say({ t: "closed", stream: 1, code: VIDEO_CLOSE.resized });
    await settle();
    r.say(drawn);
    await tick();
    expect(r.sizes()).toEqual([{ stream: "s1", ...fit }]);
    expect(h.view().status).toBe("live");
  });

  it("waits for input after elsewhere, then asks for the current room even if it stays put", async () => {
    const elsewhere = { ok: false, reason: "elsewhere" } as const;
    const r = rig([], [elsewhere, elsewhere]);
    const h = r.streams.acquire("box", "vm:windows", drive);
    h.setGuestSize(fit);
    await settle();
    r.say(drawn);
    await tick();
    const room = { ...fit, width: 1000 };
    h.setGuestSize(room);
    h.input({ type: "releaseAll" });
    await tick();
    expect(r.sizes()).toEqual([{ stream: "s1", ...fit }]);
    h.input(input);
    expect(r.posted.at(-1)).toMatchObject({ t: "input", event: input });
    await tick();
    expect(r.sizes().at(-1)).toEqual({ stream: "s1", ...room });
    h.input(input);
    await tick();
    expect(r.sizes()).toEqual([{ stream: "s1", ...fit }, { stream: "s1", ...room }, { stream: "s1", ...room }]);
  });

  it("also retries when input arrives while the elsewhere answer is in flight", async () => {
    const result = Promise.withResolvers<VideoSizeAnswer>();
    const r = rig([], [result.promise]);
    const h = r.streams.acquire("box", "vm:windows", drive);
    h.setGuestSize(fit);
    await settle();
    r.say(drawn);
    await tick();
    h.input(input);
    result.resolve({ ok: false, reason: "elsewhere" });
    await settle();
    await tick();
    expect(r.sizes()).toEqual([{ stream: "s1", ...fit }, { stream: "s1", ...fit }]);
  });

  it("keeps playing on an RPC error and waits for the room to change before asking again", async () => {
    const r = rig([], [new Error("no such method")]);
    const h = r.streams.acquire("box", "vm:windows", drive);
    h.setGuestSize(fit);
    await settle();
    r.say(drawn);
    await tick();
    await tick();
    expect(r.sizes()).toHaveLength(1);
    expect(h.view().status).toBe("live");
    h.setGuestSize({ ...fit, width: 1000 });
    await tick();
    expect(r.sizes()).toHaveLength(2);
  });

  it("asks after reopening only if the room changed", async () => {
    const r = rig();
    const h = r.streams.acquire("box", "vm:windows", drive);
    h.setGuestSize(fit);
    await settle();
    r.say(drawn);
    await tick();
    r.say({ t: "closed", stream: 1, code: VIDEO_CLOSE.resized });
    await settle();
    r.say(drawn);
    await tick();
    expect(r.sizes()).toEqual([{ stream: "s1", ...fit }]);
    r.say({ t: "closed", stream: 1, code: VIDEO_CLOSE.resized });
    h.setGuestSize({ ...fit, width: 1000 });
    await settle();
    await tick();
    expect(r.sizes()).toHaveLength(1);
    r.say(drawn);
    await tick(1);
    expect(r.sizes().at(-1)).toEqual({ stream: "s3", ...fit, width: 1000 });
  });
});

describe("where a stream's socket is, and what a closed one does next", () => {
  it("puts the stream's socket beside the RPC socket, with the ticket and nothing of the old address", () => {
    expect(streamUrl("ws://127.0.0.1:4123", "abc", "tk")).toBe("ws://127.0.0.1:4123/video/abc?ticket=tk");
    expect(streamUrl("wss://box.example/ws?ticket=old&profile=remote", "a/b", "t k")).toBe("wss://box.example/video/a%2Fb?ticket=t+k");
  });

  it("opens a dropped or slow stream again five times, then gives way to the picture", () => {
    for (const code of [1006, 1001, VIDEO_CLOSE.slow]) {
      expect(afterClose(code, undefined, 0)).toEqual({ then: "again", delayMs: RETRY_DELAYS_MS[0] });
      expect(afterClose(code, undefined, VIDEO_RETRIES - 1)).toEqual({ then: "again", delayMs: RETRY_DELAYS_MS[4] });
      expect(afterClose(code, undefined, VIDEO_RETRIES)).toEqual({ then: "over", face: "picture" });
    }
    // a decoder that failed or went quiet is one more drop
    expect(afterClose(0, "decode", 1).then).toBe("again");
    expect(afterClose(0, "stalled", VIDEO_RETRIES)).toEqual({ then: "over", face: "picture" });
  });

  it("never opens again a stream the host ended, and gives way at once on a machine that cannot decode it", () => {
    expect(afterClose(VIDEO_CLOSE.moved, undefined, 0)).toEqual({ then: "over", face: "picture" });
    expect(afterClose(VIDEO_CLOSE.busy, undefined, 0)).toEqual({ then: "over", face: "picture" });
    expect(afterClose(VIDEO_CLOSE.held, undefined, 0)).toEqual({ then: "over", face: "kept" });
    expect(afterClose(VIDEO_CLOSE.ended, undefined, 0)).toEqual({ then: "over", face: "stopped" });
    expect(afterClose(VIDEO_CLOSE.revoked, undefined, 0)).toEqual({ then: "over", face: "stopped" });
    expect(afterClose(VIDEO_CLOSE.error, undefined, 0)).toEqual({ then: "over", face: "stopped", retry: true });
    expect(afterClose(VIDEO_CLOSE.permission, undefined, 0)).toEqual({ then: "over", face: "permission" });
    expect(afterClose(0, "unsupported", 0)).toEqual({ then: "over", face: "picture" });
  });

  it("asks again past 5% larger (REGROW) or below six tenths, and in the pixels of the window the picture is in", () => {
    expect(nextEdge(null, 1280)).toBe(1280);
    // <= 5% growth (1280 * 1.05 = 1344) stays put; past 5% upgrades immediately on settle so resize never stays blurry
    expect(nextEdge(1280, 1344)).toBe(1280);
    expect(nextEdge(1280, 1408)).toBe(1408);
    expect(nextEdge(1280, 832)).toBe(1280);
    expect(nextEdge(1280, 704)).toBe(704);
    const inPopOut = { ownerDocument: { defaultView: { devicePixelRatio: 1 } } } as unknown as Element;
    const onRetina = { ownerDocument: { defaultView: { devicePixelRatio: 2 } } } as unknown as Element;
    expect(pixelRatioOf(inPopOut)).toBe(1);
    expect(pixelRatioOf(onRetina)).toBe(2);
  });

  it("asks for the place's long edge (width or height) in device pixels, in steps of 64, inside the wire's bounds", () => {
    expect(videoEdge(640, 2)).toBe(1280);
    expect(videoEdge(333, 2)).toBe(704);
    expect(videoEdge(10, 1)).toBe(256);
    expect(videoEdge(5000, 2)).toBe(3840);
    // portrait box uses its taller height as the long edge
    expect(videoEdge(600, 2, 1000)).toBe(2048);
  });

  it("recognizes 2 px even alignment in heldDown and upgrades on resize without falsely reopening a smaller native window", async () => {
    const r = rig([
      { ok: true, stream: "s1", ticket: "t1", width: 1918, height: 1078, fps: 60 },
      { ok: true, stream: "s2", ticket: "t2", width: 2000, height: 1124, fps: 60 },
    ]);
    const h = r.streams.acquire("box", "t1", { edge: 1920, take: true });
    await settle();
    r.say({ t: "drawn", stream: 1, width: 1918, height: 1078 });
    // growing past 5% (1920 -> 2112) reopens because 1918 is within 2 px even alignment of 1920
    h.update({ edge: 2112, take: true });
    await settle();
    expect(r.opens().map((o) => o.maxEdge)).toEqual([1920, 2112]);
    // native 2000 px window answered below 2112 - 2: growing further does not cause a wasted reopen
    h.update({ edge: 2560, take: true });
    await settle();
    expect(r.opens().map((o) => o.maxEdge)).toEqual([1920, 2112]);
  });
});

describe("the window's streams", () => {
  it("presses a chord on a live drive stream only, keys down in order and up in reverse", async () => {
    const r = rig();
    const h = r.streams.acquire("box", "vm:windows", { edge: 1280, take: true, drive: true });
    expect(r.streams.press("box", "vm:windows", [224, 226, 76])).toBe(false);
    await settle();
    r.say({ t: "drawn", stream: 1, width: 1280, height: 800 });
    expect(h.view().status).toBe("live");
    expect(r.streams.press("box", "vm:windows", [224, 226, 76])).toBe(true);
    const inputs = r.posted.filter((m) => m.t === "input").map((m) => (m.t === "input" && "key" in m.event ? `${m.event.type === "keyDown" ? "+" : "-"}${m.event.key}` : ""));
    expect(inputs).toEqual(["+224", "+226", "+76", "-76", "-226", "-224"]);
    // not on a stream asked only to watch
    r.streams.acquire("box", "t2", { edge: 640, take: false });
    await settle();
    expect(r.streams.press("box", "t2", [227])).toBe(false);
  });

  it("asks for a computer that outlives every thread by its name", async () => {
    const r = rig();
    r.streams.acquire("box", "vm:windows", { edge: 1280, take: true });
    await settle();
    expect(r.opens()).toEqual([{ threadId: "vm:windows", computer: "vm:windows", maxEdge: 1280, take: true, accepts: ["pong"] }]);
  });

  it("opens one stream for a host and thread, however many places show it, and tells the worker where its socket is", async () => {
    const r = rig();
    const a = r.streams.acquire("box", "thread-1", { edge: 1280, take: true });
    const b = r.streams.acquire("box", "thread-1", { edge: 640, take: false });
    await settle();
    expect(r.opens()).toEqual([{ threadId: "thread-1", maxEdge: 1280, take: true, accepts: ["pong"] }]);
    expect(r.posted).toEqual([{ t: "open", stream: 1, openId: 1, url: "wss://box.example/video/s1?ticket=t1" }]);
    expect(r.workers()).toBe(1);
    // the shape is known before the first frame
    expect(a.view()).toEqual({ status: "opening", width: 1280, height: 800 });
    const seen: string[] = [];
    b.subscribe(() => seen.push(b.view().status));
    r.say({ t: "drawn", stream: 1, width: 1280, height: 800 });
    expect(a.view()).toEqual({ status: "live", width: 1280, height: 800 });
    expect(seen).toEqual(["live"]);
    // another thread is another stream
    r.streams.acquire("box", "thread-2", { edge: 640, take: false });
    await settle();
    expect(r.opens()[1]).toEqual({ threadId: "thread-2", maxEdge: 640, accepts: ["pong"] });
    expect(r.posted.at(-1)).toMatchObject({ t: "open", stream: 2 });
  });

  it("reopens a behind drive stream with a fresh ticket and keeps its live canvas bound", async () => {
    const r = rig();
    const h = r.streams.acquire("box", "t1", { edge: 640, take: true, drive: true });
    await settle();
    h.show(r.canvas());
    r.say({ t: "drawn", stream: 1, width: 1280, height: 800 });
    r.say({ t: "closed", stream: 1, code: 0, fault: "behind" });
    expect(r.calls.slice(-2)).toEqual([
      { method: "video.close", params: { stream: "s1" } },
      { method: "video.open", params: { threadId: "t1", maxEdge: 640, take: true, drive: true, accepts: ["cursor", "pong"] } },
    ]);
    expect(h.view()).toEqual({ status: "live", width: 1280, height: 800 });
    await settle();
    expect(r.posted.at(-1)).toEqual({ t: "open", stream: 1, openId: 2, url: "wss://box.example/video/s2?ticket=t2", drive: true });
    expect(r.posted.filter((m) => m.t === "bind")).toEqual([{ t: "bind", surface: 1, stream: 1 }]);
  });

  it("reopens resized at once, with its live canvas and all five ordinary retries", async () => {
    const r = rig();
    const h = r.streams.acquire("box", "vm:windows", drive);
    await settle();
    h.show(r.canvas());
    r.say(drawn);
    for (let i = 0; i <= VIDEO_RETRIES; i++) {
      r.say({ t: "closed", stream: 1, code: VIDEO_CLOSE.resized });
      expect(r.opens()).toHaveLength(i + 2);
      await settle();
    }
    expect(h.view()).toEqual({ status: "live", width: 1280, height: 800 });
    expect(r.posted.at(-1)).toEqual({ t: "open", stream: 1, openId: 7, url: "wss://box.example/video/s7?ticket=t7", drive: true });
    expect(r.posted.filter((m) => m.t === "bind")).toEqual([{ t: "bind", surface: 1, stream: 1 }]);
    for (const delay of RETRY_DELAYS_MS) {
      r.say({ t: "closed", stream: 1, code: 1006 });
      await tick(delay);
    }
    expect(r.opens()).toHaveLength(2 * VIDEO_RETRIES + 2);
    r.say({ t: "closed", stream: 1, code: VIDEO_CLOSE.resized });
    expect(r.opens()).toHaveLength(2 * VIDEO_RETRIES + 3);
    await settle();
    r.say({ t: "closed", stream: 1, code: 1006 });
    expect(h.view()).toEqual({ status: "over", face: "picture" });
  });

  it("switches the worker to watch on hand back and waits for a new ticket before driving again", async () => {
    const r = rig();
    const watch = r.streams.acquire("box", "t1", { edge: 640, take: true });
    await settle();
    const drive = r.streams.acquire("box", "t1", { edge: 640, take: true, drive: true });
    await settle();
    expect(r.posted.at(-1)).toMatchObject({ t: "open", drive: true });
    drive.release();
    expect(r.posted.at(-1)).toEqual({ t: "watch", stream: 1 });
    expect(r.opens()).toHaveLength(2);
    const again = r.streams.acquire("box", "t1", { edge: 640, take: true, drive: true });
    await settle();
    expect(r.posted.at(-1)).toMatchObject({ t: "open", drive: true, url: "wss://box.example/video/s3?ticket=t3" });
    again.release();
    watch.release();
  });

  it("hands a canvas to the worker once, and binds it to the stream it shows", async () => {
    const r = rig();
    const a = r.streams.acquire("box", "t1", { edge: 640, take: true });
    const b = r.streams.acquire("box", "t2", { edge: 640, take: true });
    await settle();
    const canvas = r.canvas();
    const off = a.show(canvas);
    expect(r.posted.filter((m) => m.t === "surface")).toHaveLength(1);
    expect(r.posted.at(-1)).toEqual({ t: "bind", surface: 1, stream: 1 });
    // the same canvas on another stream: handed over already, bound anew
    const off2 = b.show(canvas);
    expect(r.posted.filter((m) => m.t === "surface")).toHaveLength(1);
    expect(r.posted.at(-1)).toEqual({ t: "bind", surface: 1, stream: 2 });
    // the first stream's undo does not take it from the second
    off();
    expect(r.posted.at(-1)).toEqual({ t: "bind", surface: 1, stream: 2 });
    off2();
    expect(r.posted.at(-1)).toEqual({ t: "bind", surface: 1, stream: null });
    // a canvas that is gone for good is forgotten by the worker
    r.collected[0]();
    expect(r.posted.at(-1)).toEqual({ t: "forget", surface: 1 });
    // one that cannot be handed over shows nothing and breaks nothing
    r.state.offscreen = false;
    const before = r.posted.length;
    a.show(r.canvas())();
    expect(r.posted).toHaveLength(before);
  });

  it("passes on the counts and the agent's clicks of its own stream", async () => {
    const r = rig();
    const a = r.streams.acquire("box", "t1", { edge: 640, take: true });
    await settle();
    const counts: [number, number][] = [];
    const clicks: [number, number][] = [];
    a.onCount((frames, fps) => counts.push([frames, fps]));
    a.onClick((x, y) => clicks.push([x, y]));
    r.say({ t: "count", stream: 1, frames: 30, fps: 118 });
    for (const push of r.pushers) {
      push({ push: "computer-click", preview: "s1", at: [320, 200], width: 1280, height: 800 });
      push({ push: "computer-click", preview: "another", at: [1, 1], width: 10, height: 10 });
    }
    expect(counts).toEqual([[30, 118]]);
    expect(clicks).toEqual([[0.25, 0.25]]);
  });

  it("opens a dropped stream again with a fresh ticket, five times, keeping the last frame, then gives way", async () => {
    const r = rig();
    const a = r.streams.acquire("box", "t1", { edge: 640, take: true });
    await settle();
    r.say({ t: "drawn", stream: 1, width: 1280, height: 800 });
    for (let i = 0; i < VIDEO_RETRIES; i++) {
      r.say({ t: "closed", stream: 1, code: 1006 });
      // the picture he has stays while the stream is opened again
      expect(a.view().status).toBe("live");
      await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[i] - 1);
      expect(r.opens()).toHaveLength(i + 1);
      await vi.advanceTimersByTimeAsync(1);
      await settle();
      expect(r.opens()).toHaveLength(i + 2);
      expect(r.posted.at(-1)).toEqual({ t: "open", stream: 1, openId: i + 2, url: `wss://box.example/video/s${i + 2}?ticket=t${i + 2}` });
    }
    r.say({ t: "closed", stream: 1, code: 1006 });
    expect(a.view()).toEqual({ status: "over", face: "picture" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(r.opens()).toHaveLength(VIDEO_RETRIES + 1);
    // a frame drawn in between starts the count again
    const r2 = rig();
    r2.streams.acquire("box", "t1", { edge: 640, take: true });
    await settle();
    for (let i = 0; i < 12; i++) {
      r2.say({ t: "closed", stream: 1, code: VIDEO_CLOSE.slow });
      await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
      await settle();
      r2.say({ t: "drawn", stream: 1, width: 1280, height: 800 });
    }
    expect(r2.opens()).toHaveLength(13);
  });

  it("does not open again a stream the display was taken from, and shows why a stream the host ended is over", async () => {
    const r = rig();
    const a = r.streams.acquire("box", "t1", { edge: 640, take: true });
    await settle();
    r.say({ t: "closed", stream: 1, code: VIDEO_CLOSE.moved });
    expect(a.view()).toEqual({ status: "over", face: "picture" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(r.opens()).toHaveLength(1);
    // Retry is his: it asks once more
    a.retry();
    expect(a.view()).toEqual({ status: "opening" });
    await settle();
    expect(r.opens()).toHaveLength(2);
    r.say({ t: "closed", stream: 1, code: VIDEO_CLOSE.error });
    expect(a.view()).toEqual({ status: "over", face: "stopped", retry: true });
    r.say({ t: "closed", stream: 1, code: VIDEO_CLOSE.permission });
    expect(a.view()).toEqual({ status: "over", face: "permission" });
  });

  it("gives way to the picture when the host refuses, does not know the call, or is not connected", async () => {
    const refused = rig([{ ok: false, reason: "busy" }]);
    const a = refused.streams.acquire("box", "t1", { edge: 640, take: false });
    await settle();
    expect(a.view()).toEqual({ status: "over", face: "picture" });
    expect(refused.posted).toEqual([]);
    // somebody who takes the display joins: it is asked again, with take
    refused.streams.acquire("box", "t1", { edge: 640, take: true });
    await settle();
    expect(refused.opens()).toEqual([
      { threadId: "t1", maxEdge: 640, accepts: ["pong"] },
      { threadId: "t1", maxEdge: 640, take: true, accepts: ["pong"] },
    ]);
    expect(a.view().status).toBe("opening");
    const old = rig([new Error("unknown method video.open")]);
    const b = old.streams.acquire("mac", "t1", { edge: 640, take: true });
    await settle();
    expect(b.view()).toEqual({ status: "over", face: "picture" });
    const offline = rig();
    offline.state.link = null;
    expect(offline.streams.acquire("mac", "t1", { edge: 640, take: true }).view()).toEqual({ status: "over", face: "picture" });
  });

  it("keeps a whole screen's refusal to say, and never gives a screen way to a picture it does not have", async () => {
    const refused = rig([{ ok: false, reason: "permission" }]);
    const a = refused.streams.acquire("env_mini", "screen:env_mini", { edge: 1280, take: false });
    await settle();
    expect(refused.opens()).toEqual([{ threadId: "screen:env_mini", computer: "screen:env_mini", maxEdge: 1280, accepts: ["pong"] }]);
    expect(a.view()).toEqual({ status: "over", face: "refused", reason: "permission" });
    expect(refused.posted).toEqual([]);
    // a host that does not know the call: stopped, with Retry
    const old = rig([new Error("unknown method video.open")]);
    const b = old.streams.acquire("env_mini", "screen:env_mini", { edge: 1280, take: false });
    await settle();
    expect(b.view()).toEqual({ status: "over", face: "stopped", retry: true });
    // the retries spent
    const r = rig();
    const c = r.streams.acquire("env_mini", "screen:env_mini", { edge: 1280, take: false });
    await settle();
    for (let i = 0; i <= VIDEO_RETRIES; i++) {
      r.say({ t: "closed", stream: 1, code: 1006 });
      await vi.runOnlyPendingTimersAsync();
    }
    expect(c.view()).toEqual({ status: "over", face: "stopped", retry: true });
    // no link at all
    const offline = rig();
    offline.state.link = null;
    expect(offline.streams.acquire("env_mini", "screen:env_mini", { edge: 1280, take: false }).view()).toEqual({ status: "over", face: "stopped", retry: true });
  });

  it("asks nothing more once this machine cannot decode a stream, or the worker fails", async () => {
    const r = rig();
    const a = r.streams.acquire("box", "t1", { edge: 640, take: true });
    const b = r.streams.acquire("box", "t2", { edge: 640, take: true });
    await settle();
    r.say({ t: "closed", stream: 1, code: 0, fault: "unsupported" });
    expect(a.view()).toEqual({ status: "over", face: "picture" });
    expect(b.view()).toEqual({ status: "over", face: "picture" });
    const before = r.opens().length;
    expect(r.streams.acquire("box", "t3", { edge: 640, take: true }).view()).toEqual({ status: "over", face: "picture" });
    a.retry();
    await settle();
    expect(r.opens()).toHaveLength(before);
    const crashed = rig();
    const c = crashed.streams.acquire("box", "t1", { edge: 640, take: true });
    await settle();
    crashed.worker.onerror?.({});
    expect(c.view()).toEqual({ status: "over", face: "picture" });
  });

  it("opens it again larger when a place grows past REGROW (5%), but not a stream whose size is the source's own", async () => {
    const mac = rig([
      { ok: true, stream: "m1", ticket: "t", width: 640, height: 400, fps: 120 },
      { ok: true, stream: "m2", ticket: "t", width: 768, height: 480, fps: 120 },
    ]);
    mac.streams.acquire("mac", "t1", { edge: 640, take: true });
    await settle();
    // within 5% (640 * 1.05 = 672): not worth a new encoder
    mac.streams.acquire("mac", "t1", { edge: 672, take: true });
    await settle();
    expect(mac.opens()).toHaveLength(1);
    // 20% larger (768): upgrades immediately instead of staying upscaled and blurred
    mac.streams.acquire("mac", "t1", { edge: 768, take: true });
    await settle();
    expect(mac.opens()[1]).toEqual({ threadId: "t1", maxEdge: 768, take: true, accepts: ["pong"] });
    expect(mac.closes()).toEqual(["m1"]);
    // the full view
    mac.streams.acquire("mac", "t1", { edge: 2560, take: true });
    await settle();
    expect(mac.opens()[2]).toEqual({ threadId: "t1", maxEdge: 2560, take: true, accepts: ["pong"] });
    expect(mac.closes()).toEqual(["m1", "m2"]);
    // the box's page is 1280 wide whatever is asked
    const box = rig();
    box.streams.acquire("box", "t1", { edge: 640, take: true });
    await settle();
    box.streams.acquire("box", "t1", { edge: 2560, take: true });
    await settle();
    expect(box.opens()).toHaveLength(1);
  });

  it("opens it again smaller once every place has shown it below six tenths of its edge for five seconds, and not while one still shows it large", async () => {
    const mac = rig([
      { ok: true, stream: "m1", ticket: "t", width: 2560, height: 1600, fps: 120 },
      { ok: true, stream: "m2", ticket: "t", width: 1280, height: 800, fps: 120 },
    ]);
    // the stage asks large, the pop-out small
    const stage = mac.streams.acquire("mac", "t1", { edge: 2560, take: true });
    await settle();
    const pop = mac.streams.acquire("mac", "t1", { edge: 1280, take: false });
    await settle();
    vi.advanceTimersByTime(SHRINK_QUIET_MS * 2);
    await settle();
    expect(mac.opens()).toHaveLength(1);
    // he leaves the page: the pop-out alone does not hold the large stream open
    stage.release();
    vi.advanceTimersByTime(SHRINK_QUIET_MS - 1);
    await settle();
    expect(mac.opens()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    await settle();
    expect(mac.opens()[1]).toEqual({ threadId: "t1", maxEdge: 1280, accepts: ["pong"] });
    expect(mac.closes()).toEqual(["m1"]);
    pop.release();
  });

  it("does not shrink a stream that comes at the source's own size, and a place that grows back in time keeps it", async () => {
    const box = rig();
    const a = box.streams.acquire("box", "t1", { edge: 2560, take: true });
    await settle();
    box.streams.acquire("box", "t1", { edge: 512, take: false });
    a.release();
    vi.advanceTimersByTime(SHRINK_QUIET_MS * 2);
    await settle();
    // the box's page answered 1280 to an ask of 2560: the edge is not what sizes it
    expect(box.opens()).toHaveLength(1);
    const mac = rig([{ ok: true, stream: "m1", ticket: "t", width: 2560, height: 1600, fps: 120 }]);
    const big = mac.streams.acquire("mac", "t1", { edge: 2560, take: true });
    await settle();
    const small = mac.streams.acquire("mac", "t1", { edge: 1024, take: false });
    big.release();
    vi.advanceTimersByTime(SHRINK_QUIET_MS - 100);
    // back on the stage before the five seconds are out
    mac.streams.acquire("mac", "t1", { edge: 2560, take: true });
    vi.advanceTimersByTime(SHRINK_QUIET_MS);
    await settle();
    expect(mac.opens()).toHaveLength(1);
    small.release();
  });

  it("keeps a stream a moment after its last place has gone, then closes it on the host and in the worker", async () => {
    const r = rig();
    const a = r.streams.acquire("box", "t1", { edge: 640, take: true });
    await settle();
    a.release();
    a.release();
    await vi.advanceTimersByTimeAsync(LINGER_MS - 1);
    // the place that takes over from it finds the stream running
    const b = r.streams.acquire("box", "t1", { edge: 640, take: true });
    await settle();
    expect(r.opens()).toHaveLength(1);
    b.release();
    await vi.advanceTimersByTimeAsync(LINGER_MS);
    expect(r.posted.at(-1)).toEqual({ t: "close", stream: 1 });
    expect(r.closes()).toEqual(["s1"]);
    // the worker's last word of it reaches nobody
    r.say({ t: "closed", stream: 1, code: 1000 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(r.opens()).toHaveLength(1);
    // shown again later, it is a new stream
    r.streams.acquire("box", "t1", { edge: 640, take: true });
    await settle();
    expect(r.posted.at(-1)).toMatchObject({ t: "open", stream: 2 });
  });

  it("stops saying he drives a whole screen when its stream ends, or opens to watch after asking to drive", async () => {
    const { resetScreens, screensStore, setScreenDriving } = await import("../screens");
    resetScreens();
    // he drives it from here; the computer opened it to watch: his Take over ended there (his Stop, its switch)
    setScreenDriving("env_mini", true);
    const watch = rig([{ ok: true, stream: "w1", ticket: "t", width: 1920, height: 1200, fps: 60, drive: false }]);
    const a = watch.streams.acquire("env_mini", "screen:env_mini", drive);
    await settle();
    expect(screensStore.getState().driving).toEqual({});
    // and its bar says so, rather than going back to Take over with no word
    expect(screensStore.getState().refused).toEqual({ env_mini: "The Take over ended there" });
    a.release();
    // an older host says nothing of it: who drives is left as it was
    setScreenDriving("env_mini", true);
    const old = rig();
    const b = old.streams.acquire("env_mini", "screen:env_mini", drive);
    await settle();
    expect(screensStore.getState().driving).toEqual({ env_mini: true });
    // the stream ended there (his Stop on that Mac): he no longer drives it from here
    old.say({ t: "closed", stream: 1, code: VIDEO_CLOSE.revoked });
    expect(b.view().status).toBe("over");
    expect(screensStore.getState().driving).toEqual({});
    b.release();
    // a window's stream ending touches no screen
    setScreenDriving("env_mini", true);
    const page = rig();
    page.streams.acquire("box", "t1", drive);
    await settle();
    page.say({ t: "closed", stream: 1, code: VIDEO_CLOSE.revoked });
    expect(screensStore.getState().driving).toEqual({ env_mini: true });
    resetScreens();
  });

  it("closes a whole screen as its last place goes, with no linger, yet keeps it through a place that asks again at once", async () => {
    const r = rig();
    const a = r.streams.acquire("env_mini", "screen:env_mini", { edge: 1920, take: true });
    await settle();
    // the place's own re-ask (its size or drive changed) comes before the next task: the stream stays
    a.release();
    const b = r.streams.acquire("env_mini", "screen:env_mini", { edge: 1920, take: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(r.opens()).toHaveLength(1);
    expect(r.closes()).toEqual([]);
    // the pick moved on: closed at once, not 1.5 s later
    b.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(r.closes()).toEqual(["s1"]);
    expect(lingerOf("screen:env_mini")).toBe(0);
    expect(lingerOf("t1")).toBe(LINGER_MS);
  });

  it("asks again when the RPC socket comes back, and when a place shows a stream that was over", async () => {
    const r = rig();
    const a = r.streams.acquire("box", "t1", { edge: 640, take: true });
    await settle();
    r.say({ t: "closed", stream: 1, code: VIDEO_CLOSE.revoked });
    expect(a.view()).toEqual({ status: "over", face: "stopped" });
    for (const fn of r.openers) fn();
    await settle();
    expect(r.opens()).toHaveLength(2);
    expect(a.view().status).toBe("opening");
    // over, left, and shown again within the moment it is kept
    r.say({ t: "closed", stream: 1, code: VIDEO_CLOSE.moved });
    a.release();
    const b = r.streams.acquire("box", "t1", { edge: 640, take: true });
    await settle();
    expect(r.opens()).toHaveLength(3);
    expect(b.view().status).toBe("opening");
  });

  it("drops the answer to an open that a newer one overtook, and closes the stream it made", async () => {
    let release!: (answer: VideoOpenAnswer) => void;
    const r = rig();
    const slow = new Promise<VideoOpenAnswer>((resolve) => (release = resolve));
    const request = r.state.link!.request.bind(r.state.link);
    let first = true;
    r.state.link = {
      ...r.state.link!,
      request: (async <T,>(method: string, params?: unknown): Promise<T> => {
        if (method === "video.open" && first) {
          first = false;
          r.calls.push({ method, params: params as Record<string, unknown> });
          return (await slow) as T;
        }
        return request<T>(method, params);
      }) as StreamLink["request"],
    };
    const a = r.streams.acquire("box", "t1", { edge: 640, take: true });
    a.release();
    await vi.advanceTimersByTimeAsync(LINGER_MS);
    release({ ok: true, stream: "late", ticket: "t", width: 1280, height: 800, fps: 120 });
    await settle();
    expect(r.closes()).toEqual(["late"]);
    expect(r.posted.filter((m) => m.t === "open")).toEqual([]);
  });

  it("asks for a stream he drives when a place drives, and a new one each time he takes over", async () => {
    const r = rig();
    const watching = r.streams.acquire("box", "t1", { edge: 640, take: true });
    await settle();
    expect(r.opens()).toEqual([{ threadId: "t1", maxEdge: 640, take: true, accepts: ["pong"] }]);
    // he took over: a watch stream is never turned into a drive stream
    const driving = r.streams.acquire("box", "t1", { edge: 640, take: true, drive: true });
    await settle();
    expect(r.opens()[1]).toEqual({ threadId: "t1", maxEdge: 640, take: true, drive: true, accepts: ["cursor", "pong"] });
    expect(r.closes()).toEqual(["s1"]);
    // he handed back: the stream plays on as a watch stream, with no new one
    driving.release();
    await settle();
    expect(r.opens()).toHaveLength(2);
    // and took over again: the host made the old one a watch stream, so a new one is asked for
    r.streams.acquire("box", "t1", { edge: 640, take: true, drive: true });
    await settle();
    expect(r.opens()).toHaveLength(3);
    expect(r.opens()[2]).toMatchObject({ drive: true });
    watching.release();
  });

  it("passes his input and his paste only on a stream he drives that is live", async () => {
    const r = rig();
    const watch = r.streams.acquire("box", "t1", { edge: 640, take: true });
    await settle();
    r.say({ t: "drawn", stream: 1, width: 1280, height: 800 });
    watch.input({ type: "keyDown", key: 4 });
    await watch.paste("hunter2");
    expect(r.posted.filter((m) => m.t === "input")).toEqual([]);
    expect(r.calls.filter((c) => c.method === "video.paste")).toEqual([]);
    const drive = r.streams.acquire("box", "t2", { edge: 640, take: true, drive: true });
    await settle();
    // not before a frame is on screen: he cannot act on what he does not see
    drive.input({ type: "keyDown", key: 4 });
    expect(r.posted.filter((m) => m.t === "input")).toEqual([]);
    r.say({ t: "drawn", stream: 2, width: 1280, height: 800 });
    drive.input({ type: "keyDown", key: 4 });
    expect(r.posted.at(-1)).toEqual({ t: "input", stream: 2, event: { type: "keyDown", key: 4 } });
    await drive.paste("hunter2");
    await drive.paste("");
    expect(r.calls.filter((c) => c.method === "video.paste").map((c) => c.params)).toEqual([{ stream: "s2", text: "hunter2" }]);
  });

  it("uses make-before-break when promoting watch to drive so a 4100 close from the old socket cannot abort the drive stream", async () => {
    const r = rig();
    const watch = r.streams.acquire("box", "screen:env_mini", { edge: 1920, take: true });
    await settle();
    r.say({ t: "drawn", stream: 1, openId: 1, width: 1920, height: 1080 });
    expect(watch.view()).toEqual({ status: "live", width: 1920, height: 1080 });

    // Promote in place without releasing the handle: new video.open starts while old stream s1 stays open.
    watch.update({ edge: 1920, take: true, drive: true });
    // Even if the old socket closes with 4100 while the new drive open is in flight, it must not abort the swap.
    r.say({ t: "closed", stream: 1, openId: 1, code: VIDEO_CLOSE.ended });
    await settle();
    // New drive stream s2 opens first, worker switches to openId 2, then old s1 closes.
    expect(r.opens()).toHaveLength(2);
    expect(r.opens()[1]).toMatchObject({ threadId: "screen:env_mini", drive: true });
    expect(r.posted.at(-1)).toEqual({ t: "open", stream: 1, openId: 2, url: "wss://box.example/video/s2?ticket=t2", drive: true });
    expect(r.closes()).toEqual(["s1"]);
    // A late 4100 close carrying the superseded openId 1 is ignored after the swap too.
    r.say({ t: "closed", stream: 1, openId: 1, code: VIDEO_CLOSE.ended });
    r.say({ t: "drawn", stream: 1, openId: 2, width: 1920, height: 1080 });
    expect(watch.view()).toEqual({ status: "live", width: 1920, height: 1080 });
    expect(r.streams.driveReady("box", "screen:env_mini")).toBe(true);
    await expect(r.streams.waitForDrive("box", "screen:env_mini", 1000)).resolves.toEqual({ ok: true });
  });

  it("retries once after closing its own previous stream when make-before-break hits busy", async () => {
    const r = rig([
      { ok: true, stream: "s1", ticket: "t1", width: 1280, height: 800, fps: 120 },
      { ok: false, reason: "busy" },
      { ok: true, stream: "s2", ticket: "t2", width: 1280, height: 800, fps: 120 },
    ]);
    const h = r.streams.acquire("box", "vm:windows", { edge: 1280, take: true });
    await settle();
    r.say({ t: "drawn", stream: 1, openId: 1, width: 1280, height: 800 });
    h.update({ edge: 1280, take: true, drive: true });
    await vi.advanceTimersByTimeAsync(50);
    await settle();
    expect(r.closes()).toEqual(["s1"]);
    expect(r.posted.at(-1)).toEqual({ t: "open", stream: 1, openId: 3, url: "wss://box.example/video/s2?ticket=t2", drive: true });
  });

  it("severs the old worker openId when a make-before-break open is refused so stale closes cannot overwrite refusal, and reopens on a fresh drive edge", async () => {
    const r = rig([
      { ok: true, stream: "s1", ticket: "t1", width: 1920, height: 1080, fps: 120 },
      { ok: false, reason: "permission" },
      { ok: true, stream: "s2", ticket: "t2", width: 1920, height: 1080, fps: 120, drive: true },
    ]);
    const h = r.streams.acquire("env_mini", "screen:env_mini", { edge: 1920, take: true });
    await settle();
    r.say({ t: "drawn", stream: 1, openId: 1, width: 1920, height: 1080 });
    h.update({ edge: 1920, take: true, drive: true });
    await settle();
    expect(h.view()).toEqual({ status: "over", face: "refused", reason: "permission" });
    // Late drawn / closed events from the superseded worker socket (openId 1) must be ignored.
    r.say({ t: "drawn", stream: 1, openId: 1, width: 1920, height: 1080 });
    r.say({ t: "closed", stream: 1, openId: 1, code: VIDEO_CLOSE.ended });
    expect(h.view()).toEqual({ status: "over", face: "refused", reason: "permission" });

    // Dropping drive then pressing Take over again (rising edge) reopens even after an earlier refusal.
    h.update({ edge: 1920, take: true, drive: false });
    r.streams.prepareDrive("env_mini", "screen:env_mini");
    const waiting = r.streams.waitForDrive("env_mini", "screen:env_mini", 1000);
    h.update({ edge: 1920, take: true, drive: true });
    await settle();
    const lastOpen = r.posted.at(-1) as { t: "open"; openId: number };
    expect(lastOpen.t).toBe("open");
    r.say({ t: "drawn", stream: 1, openId: lastOpen.openId, width: 1920, height: 1080 });
    await expect(waiting).resolves.toEqual({ ok: true });
  });

  it("counts a refused drive stream on the box's page as driving through its picture, and fails only a whole screen", async () => {
    const box = rig([{ ok: false, reason: "busy" }]);
    const a = box.streams.acquire("box", "t1", { edge: 1280, take: true, drive: true });
    await settle();
    expect(a.view()).toEqual({ status: "over", face: "picture" });
    await expect(box.streams.waitForDrive("box", "t1", 500)).resolves.toEqual({ ok: true });
    a.release();
    // the same when the open throws (an older Docket there that does not know the call), but never past a refusal
    const old = rig([new Error("unknown method video.open")]);
    const c = old.streams.acquire("box", "t1", { edge: 1280, take: true, drive: true });
    await settle();
    await expect(old.streams.waitForDrive("box", "t1", 500)).resolves.toEqual({ ok: true });
    c.release();
    const barred = rig([new Error("forbidden: video.open needs operate")]);
    const d = barred.streams.acquire("box", "t1", { edge: 1280, take: true, drive: true });
    await settle();
    await expect(barred.streams.waitForDrive("box", "t1", 500)).resolves.toEqual({ ok: false, reason: "video.open needs operate" });
    d.release();
    const mini = rig([{ ok: false, reason: "busy" }]);
    const b = mini.streams.acquire("env_mini", "screen:env_mini", { edge: 1920, take: true, drive: true });
    await settle();
    await expect(mini.streams.waitForDrive("env_mini", "screen:env_mini", 500)).resolves.toEqual({ ok: false, reason: "The display is busy right now." });
    b.release();
  });

  it("does not wait out the limit on a pending entry no place will turn to drive", async () => {
    // held only by a place that watches (the thread's Computer section): taken as watch-only after a second
    const r = rig([{ ok: true, stream: "s1", ticket: "k1", width: 1280, height: 800, fps: 30 }]);
    const h = r.streams.acquire("box", "t1", { edge: 640, take: false });
    await settle();
    r.streams.prepareDrive("box", "t1");
    let got: unknown = null;
    void r.streams.waitForDrive("box", "t1", 12_000).then((res) => (got = res));
    await vi.advanceTimersByTimeAsync(900);
    expect(got).toBeNull();
    await vi.advanceTimersByTimeAsync(200);
    expect(got).toEqual({ ok: true });
    // lingering after its last place left: as with no entry at all
    r.streams.prepareDrive("box", "t1");
    h.release();
    got = null;
    void r.streams.waitForDrive("box", "t1", 12_000).then((res) => (got = res));
    await vi.advanceTimersByTimeAsync(300);
    expect(got).toEqual({ ok: true });
  });

  it("does not retry explicit refused: errors in open catch and preserves the refusal words, and ignores late prepareDrive on an already-driving entry", async () => {
    const r = rig([new Error("refused: peer denied publish")]);
    const h = r.streams.acquire("env_mini", "screen:env_mini", { edge: 1920, take: true, drive: true });
    await settle();
    // Late prepareDrive after the entry already wants drive must NOT mask the failure into a timeout.
    r.streams.prepareDrive("env_mini", "screen:env_mini");
    expect(r.opens()).toHaveLength(1);
    await expect(r.streams.waitForDrive("env_mini", "screen:env_mini", 500)).resolves.toEqual({ ok: false, reason: "peer denied publish" });
    h.release();
  });
});
