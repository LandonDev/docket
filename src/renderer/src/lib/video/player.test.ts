import { describe, expect, it } from "vitest";
import { encodeFrame, encodePong, header, MESSAGE_TYPES, parseAck, parseHeader, parseInput, type CursorShape } from "@server/shared/video/nsl1";
import { MAX_PENDING, STALL_MS, StreamPlayer, type DecoderConfig, type PlayerDeps, type PlayerFault, type PlayerSocket, type Surface } from "./player";

interface FakeFrame {
  timestamp: number;
  closed: boolean;
  close(): void;
}

class FakeSocket implements PlayerSocket {
  binaryType = "";
  readyState = 1;
  sent: Uint8Array[] = [];
  closedWith: number | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {}
  send(data: Uint8Array): void {
    this.sent.push(data);
  }
  close(code?: number): void {
    this.closedWith = code ?? 1005;
    this.readyState = 3;
  }
  acks(): [number, number][] {
    return this.sent.map((b) => parseAck(b)).map((a) => [a.generation, a.sequence]);
  }
}

// an access unit whose first NAL is an SPS of constrained baseline, so the codec string can be read from it
const KEY = Uint8Array.of(0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x2a, 0xda, 0x01, 0, 0, 0, 1, 0x65, 0x88);
const DELTA = Uint8Array.of(0, 0, 0, 1, 0x41, 0x9a, 0x24);

function rig(opts: { supported?: boolean; auto?: boolean; drive?: boolean } = {}) {
  const state = { now: 1000, wakes: 0 };
  let socket!: FakeSocket;
  const configs: DecoderConfig[] = [];
  const decoders: { chunks: { type: string; timestamp: number }[]; closed: boolean; out(timestamp: number): FakeFrame; fail(): void }[] = [];
  const frames: FakeFrame[] = [];
  const deps: PlayerDeps<FakeFrame> = {
    socket: (url, protocols) => (socket = new FakeSocket(url, protocols)),
    decoder: (init) => {
      const decoder = {
        chunks: [] as { type: string; timestamp: number }[],
        closed: false,
        out(timestamp: number): FakeFrame {
          const frame: FakeFrame = { timestamp, closed: false, close: () => void (frame.closed = true) };
          frames.push(frame);
          init.output(frame);
          return frame;
        },
        fail: () => init.error(new Error("bad stream")),
      };
      decoders.push(decoder);
      return {
        configure: (config) => void configs.push(config),
        decode: (chunk) => {
          decoder.chunks.push({ type: chunk.type, timestamp: chunk.timestamp });
          // a decoder that answers at once, unless the test hands frames out itself
          if (opts.auto !== false) decoder.out(chunk.timestamp);
        },
        close: () => void (decoder.closed = true),
      };
    },
    supported: async () => opts.supported ?? true,
    now: () => state.now,
    wake: () => void state.wakes++,
  };
  const drawn: [number, number][] = [];
  const shapes: CursorShape[] = [];
  const arrived: [number, number][] = [];
  const closed: [number, PlayerFault | undefined][] = [];
  const player = new StreamPlayer<FakeFrame>("ws://127.0.0.1:1/video/s?ticket=t", deps, { cursor: (shape) => shapes.push(shape), arrived: (at, late) => arrived.push([at, late]), drawn: (w, h) => drawn.push([w, h]), closed: (code, fault) => closed.push([code, fault]) }, opts.drive);
  const send = (sequence: number, more: { generation?: number; keyframe?: boolean; width?: number; height?: number; at?: number } = {}): void => {
    const keyframe = more.keyframe ?? sequence === 1;
    const bytes = encodeFrame({ generation: more.generation ?? 1, sequence, keyframe, width: more.width ?? 1280, height: more.height ?? 800, timestamp: (more.at ?? state.now) * 1000, data: keyframe ? KEY : DELTA });
    socket.onmessage?.({ data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
  };
  const surface = (): Surface<FakeFrame> & { drew: [number, number, number][] } => {
    const drew: [number, number, number][] = [];
    return { drew, draw: (frame, width, height) => void drew.push([frame.timestamp, width, height]) };
  };
  return { state, player, socket: () => socket, configs, decoders, frames, drawn, closed, shapes, arrived, send, surface };
}

describe("a live stream in the worker", () => {
  it("accepts cursor shape changes before and between frames while driving", () => {
    const r = rig({ drive: true });
    const sendCursor = (alpha: number) => {
      const bytes = header(MESSAGE_TYPES.cursor, 1, 0, 12);
      bytes.set([0, 1, 0, 1, 0, 0, 0, 0, 1, 2, 3, alpha], 20);
      r.socket().onmessage?.({ data: bytes.buffer });
    };
    sendCursor(255);
    r.send(1);
    sendCursor(0);
    r.send(2);
    r.player.watch();
    sendCursor(255);
    expect(r.closed).toEqual([]);
    expect(r.shapes.map((shape) => shape.rgba[3])).toEqual([255, 0]);
    expect(r.player.frames).toBe(2);
  });

  it("matches pongs to its probe and reads the median arrival-to-draw time", () => {
    const r = rig({ auto: false, drive: true });
    r.send(1);
    r.state.now += 4;
    r.decoders[0].out(1);
    r.send(2);
    r.state.now += 8;
    r.decoders[0].out(2);
    r.send(3); // A frame that has not drawn is not part of the median.
    r.player.ping(r.state.now);
    const { sequence, type } = parseHeader(r.socket().sent.at(-1)!);
    expect(type).toBe(MESSAGE_TYPES.ping);
    r.socket().onmessage?.({ data: encodePong(sequence + 1, 70).buffer });
    expect(r.player.timing(r.state.now)).toMatchObject({ drawMs: 6, roundTripMs: undefined });
    r.state.now += 12;
    r.socket().onmessage?.({ data: encodePong(sequence, 3.5).buffer });
    expect(r.player.timing(r.state.now)).toEqual({ drawMs: 6, roundTripMs: 12, captureMs: 3.5 });
    expect(r.player.timing(r.state.now + 5000).roundTripMs).toBeUndefined();
    expect(r.arrived).toEqual([[1000, 0], [1004, 0], [1012, 0]]);
  });

  it("opens its socket as nsl1 and reads bytes", () => {
    const r = rig();
    expect(r.socket().url).toBe("ws://127.0.0.1:1/video/s?ticket=t");
    expect(r.socket().protocols).toEqual(["nsl1"]);
    expect(r.socket().binaryType).toBe("arraybuffer");
  });

  it("configures the decoder from the first keyframe, low latency, at the frame's own size", () => {
    const r = rig();
    r.send(1);
    expect(r.configs).toEqual([{ codec: "avc1.42c02a", codedWidth: 1280, codedHeight: 800, optimizeForLatency: true }]);
    expect(r.decoders[0].chunks).toEqual([{ type: "key", timestamp: 1 }]);
    r.send(2);
    expect(r.decoders[0].chunks[1]).toEqual({ type: "delta", timestamp: 2 });
    expect(r.configs).toHaveLength(1);
  });

  it("draws a frame on every canvas shown, says so once per size, and acks it after the draw", () => {
    const r = rig();
    const a = r.surface();
    const b = r.surface();
    r.player.show(a);
    r.player.show(b);
    r.send(1);
    expect(a.drew).toEqual([[1, 1280, 800]]);
    expect(b.drew).toEqual([[1, 1280, 800]]);
    expect(r.drawn).toEqual([[1280, 800]]);
    expect(r.socket().acks()).toEqual([[1, 1]]);
    expect(r.frames[0].closed).toBe(true);
    expect(r.player.frames).toBe(1);
    // a canvas taken off is drawn on no more
    r.player.hide(b);
    r.state.now += 9;
    r.player.refresh(r.state.now);
    r.send(2);
    expect(a.drew).toHaveLength(2);
    expect(b.drew).toHaveLength(1);
    expect(r.drawn).toHaveLength(1);
  });

  it("acks frames in order with arrival-to-draw time and retires held frames on close", () => {
    const r = rig({ auto: false });
    r.send(1);
    r.state.now += 8;
    r.send(2);
    r.state.now += 16;
    r.decoders[0].out(1);
    r.decoders[0].out(2);
    expect(r.socket().acks()).toEqual([[1, 1], [1, 2]]);
    expect(r.socket().sent.map((b) => parseAck(b).waitMicros)).toEqual([24000, 16000]);
    r.send(3, { at: r.state.now - 20 });
    r.decoders[0].out(3);
    r.state.now += 4;
    r.send(4, { at: r.state.now - 20 });
    r.decoders[0].out(4);
    r.state.now += 20;
    r.send(5);
    r.decoders[0].out(5);
    expect(r.frames[4].closed).toBe(false);
    r.player.close();
    expect(r.socket().acks()).toEqual([[1, 1], [1, 2], [1, 3], [1, 4], [1, 5]]);
    expect(r.frames.every((f) => f.closed)).toBe(true);
    expect(r.socket().closedWith).toBe(1000);
    expect(r.closed).toEqual([]);
  });

  it.each([true, false])("reopens a drive stream alone after 500 ms of frames at least 250 ms behind (drive: %s)", (drive) => {
    const r = rig({ drive });
    const picture = r.surface();
    r.player.show(picture);
    r.send(1, { at: 900 });
    for (let i = 0; i < 10; i++) {
      r.state.now = 1300 + i * 50;
      r.send(i + 2, { at: r.state.now - 350 });
    }
    expect(r.closed).toEqual([]);
    const last = picture.drew.at(-1);
    r.state.now = 1800;
    r.send(12, { at: 1450 });
    expect(r.closed).toEqual(drive ? [[0, "behind"]] : []);
    expect(r.socket().closedWith).toBe(drive ? 1000 : null);
    if (drive) {
      expect(picture.drew.at(-1)).toBe(last);
      expect(r.decoders[0].chunks).toHaveLength(11);
      r.send(13);
      expect(picture.drew.at(-1)).toBe(last);
    }
  });

  it("starts the late span over after a fresh frame and clears it when the driver hands back", () => {
    const r = rig({ drive: true });
    r.send(1);
    r.state.now = 1300;
    r.send(2, { at: 1050 });
    r.state.now = 1600;
    r.send(3, { at: 1351 });
    r.state.now = 1800;
    r.send(4, { at: 1550 });
    r.state.now = 2100;
    r.send(5, { at: 1850 });
    expect(r.closed).toEqual([]);
    r.player.watch();
    r.state.now = 2300;
    r.send(6, { at: 2050 });
    expect(r.closed).toEqual([]);
  });

  it("waits for a draw on the new stream before sending input", () => {
    const r = rig({ drive: true, auto: false });
    r.send(1);
    r.player.input({ type: "keyDown", key: 4 });
    expect(r.socket().sent).toEqual([]);
    r.decoders[0].out(1);
    r.player.input({ type: "keyDown", key: 4 });
    expect(parseInput(r.socket().sent[1]).type).toBe("keyDown");
  });

  it("takes a new generation only from a keyframe numbered 1, with a decoder of its own", () => {
    const r = rig();
    r.send(1);
    r.send(2);
    r.send(1, { generation: 2, width: 640, height: 400 });
    expect(r.decoders).toHaveLength(2);
    expect(r.decoders[0].closed).toBe(true);
    expect(r.configs[1]).toMatchObject({ codedWidth: 640, codedHeight: 400 });
    r.state.now += 8;
    r.player.refresh(r.state.now);
    r.state.now += 8;
    r.player.refresh(r.state.now);
    expect(r.drawn).toEqual([
      [1280, 800],
      [640, 400],
    ]);
    expect(r.closed).toEqual([]);
    // one that starts in its middle is a broken stream
    const bad = rig();
    bad.send(1);
    bad.send(5, { generation: 2, keyframe: false });
    expect(bad.closed).toEqual([[0, "wire"]]);
    expect(bad.socket().closedWith).toBe(1000);
  });

  it("retires held frames of an old generation before a new keyframe can reuse their sequences", () => {
    const r = rig({ drive: true });
    const picture = r.surface();
    r.player.show(picture);
    r.send(1);
    r.state.now = 1040;
    r.send(2, { at: 1010 });
    r.state.now = 1050;
    r.send(3, { at: 1020 });
    r.state.now = 1060;
    r.send(4);
    expect(r.frames[3].closed).toBe(false);
    r.state.now = 1070;
    r.send(1, { generation: 2, width: 640, height: 400 });
    expect(r.frames[3].closed).toBe(true);
    expect(r.socket().acks().at(-1)).toEqual([1, 4]);
    r.player.refresh(1100);
    expect(r.socket().acks().at(-1)).toEqual([2, 1]);
    expect(picture.drew.slice(-2)).toEqual([[3, 1280, 800], [1, 640, 400]]);
  });

  it("gives up on a gap, an older generation, bytes that are no frame, and a decoder that fails", () => {
    const gap = rig();
    gap.send(1);
    gap.send(3);
    expect(gap.closed).toEqual([[0, "wire"]]);
    const stale = rig();
    stale.send(1, { generation: 4 });
    stale.send(2, { generation: 3 });
    expect(stale.closed).toEqual([[0, "wire"]]);
    const junk = rig();
    junk.socket().onmessage?.({ data: new ArrayBuffer(8) });
    junk.socket().onmessage?.({ data: "text" });
    expect(junk.closed).toEqual([[0, "wire"]]);
    const broken = rig({ auto: false });
    broken.send(1);
    broken.decoders[0].fail();
    expect(broken.closed).toEqual([[0, "decode"]]);
    // nothing after it is over
    broken.send(2);
    expect(broken.decoders[0].chunks).toHaveLength(1);
  });

  it("says unsupported when this machine cannot decode the stream", async () => {
    const r = rig({ supported: false });
    r.send(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(r.closed).toEqual([[0, "unsupported"]]);
  });

  it("gives up on a stream whose first frame never comes, or whose decoder goes quiet, and on too many frames unanswered", () => {
    const silent = rig();
    silent.socket().onopen?.();
    silent.state.now += STALL_MS - 1;
    silent.player.check(silent.state.now);
    expect(silent.closed).toEqual([]);
    silent.state.now += 2;
    silent.player.check(silent.state.now);
    expect(silent.closed).toEqual([[0, "stalled"]]);
    const quiet = rig({ auto: false });
    quiet.send(1);
    quiet.state.now += STALL_MS + 1;
    quiet.player.check(quiet.state.now);
    expect(quiet.closed).toEqual([[0, "stalled"]]);
    // a still page is no stall: its one frame came and was answered
    const still = rig();
    still.send(1);
    still.state.now += 60_000;
    still.player.check(still.state.now);
    expect(still.closed).toEqual([]);
    const flood = rig({ auto: false });
    for (let i = 1; i <= MAX_PENDING + 1; i++) flood.send(i);
    expect(flood.closed).toEqual([[0, "wire"]]);
  });

  it("passes the socket's own close code on, and frees what it held", () => {
    const r = rig({ auto: false });
    r.send(1);
    r.send(2);
    const first = r.decoders[0].out(1);
    r.socket().readyState = 3;
    r.socket().onclose?.({ code: 4101 });
    expect(r.closed).toEqual([[4101, undefined]]);
    expect(first.closed).toBe(true);
    expect(r.decoders[0].closed).toBe(true);
    // a frame the decoder still hands out is closed, not kept
    const late = r.decoders[0].out(2);
    expect(late.closed).toBe(true);
    // and nothing is said twice
    r.player.close();
    expect(r.closed).toHaveLength(1);
  });

  it("sends his input numbered for the source's connection, and nothing before a frame has said that number", () => {
    const r = rig();
    r.player.input({ type: "keyDown", key: 4 });
    expect(r.socket().sent).toEqual([]);
    r.send(1, { generation: 7 });
    const before = r.socket().sent.length;
    r.player.input({ type: "keyDown", key: 4, modifiers: 2 });
    r.player.input({ type: "pointerMove", x: 0.5, y: 0.25 });
    const [key, move] = r.socket().sent.slice(before);
    expect(parseHeader(key)).toMatchObject({ generation: 7, sequence: 0 });
    expect(parseInput(key)).toMatchObject({ type: "keyDown", key: 4, modifiers: 2 });
    expect(parseInput(move).type).toBe("pointerMove");
    // an event the wire does not take is dropped, and breaks nothing
    r.player.input({ type: "keyDown", key: -1 });
    expect(r.socket().sent).toHaveLength(before + 2);
    expect(r.closed).toEqual([]);
    r.player.close();
    r.player.input({ type: "keyUp", key: 4 });
    expect(r.socket().sent).toHaveLength(before + 2);
  });

  it("retires superseded burst frames undrawn when a newer pending frame is already due, keeping ACKs in order", () => {
    const r = rig({ auto: false, drive: true });
    const picture = r.surface();
    r.player.show(picture);
    // First frame establishes stream size and draws normally.
    r.send(1, { at: 1000 });
    r.decoders[0].out(1);
    expect(picture.drew).toEqual([[1, 1280, 800]]);
    // Burst of 5 already-due frames arrives after a network hiccup and enters the decoder together.
    r.state.now = 1120;
    for (let s = 2; s <= 6; s++) r.send(s, { at: 1000 + (s - 1) * 16 });
    for (let s = 2; s <= 6; s++) r.decoders[0].out(s);
    // Frames 2..4 are retired undrawn while >= 2 newer frames remain pending; frame 5 (last before fresh
    // frame 6, protecting 1-frame holding decoders) and frame 6 draw, with all ACKs in strict order.
    expect(picture.drew).toEqual([[1, 1280, 800], [5, 1280, 800], [6, 1280, 800]]);
    expect(r.player.dropped).toBe(3);
    expect(r.socket().acks()).toEqual([[1, 1], [1, 2], [1, 3], [1, 4], [1, 5], [1, 6]]);
    expect(r.frames.every((f) => f.closed)).toBe(true);
  });

  it("bounds pre-draw skips under steady multi-frame backlog so the picture still draws at least once per display frame", () => {
    const r = rig({ auto: false, drive: true });
    const picture = r.surface();
    r.player.show(picture);
    // Frame 1 establishes stream size and draws at t = 1000.
    r.send(1, { at: 1000 });
    r.decoders[0].out(1);
    const drawTimes = [r.state.now];
    // Feed a continuous multi-frame backlog (2 newer due frames always queued in pending):
    // every 4 ms a new frame arrives and the oldest pending frame finishes decoding.
    r.send(2, { at: 1004 });
    r.send(3, { at: 1008 });
    for (let seq = 2; seq <= 30; seq++) {
      r.state.now += 4;
      r.send(seq + 2, { at: 1000 + (seq + 1) * 4 });
      const before = picture.drew.length;
      r.decoders[0].out(seq);
      if (picture.drew.length > before) drawTimes.push(r.state.now);
    }
    r.decoders[0].out(31);
    r.decoders[0].out(32);
    // Never freezes at 0 fps: anchored to lastDrawAt so draws land every <= 16 ms while still skipping superseded frames.
    expect(drawTimes.length).toBeGreaterThanOrEqual(8);
    for (let i = 1; i < drawTimes.length; i++) expect(drawTimes[i] - drawTimes[i - 1]).toBeLessThanOrEqual(16);
    expect(r.player.dropped).toBeGreaterThan(15);
    expect(r.socket().acks()).toEqual(Array.from({ length: 32 }, (_, i) => [1, i + 1]));
    expect(r.frames.every((f) => f.closed)).toBe(true);
  });

  it.each([17, 16, 8])("does not drop frames under drive when a pipelined decoder holds 1 frame back (%s ms spacing, +25 ms RTT)", (stepMs) => {
    const r = rig({ auto: false, drive: true });
    const picture = r.surface();
    r.player.show(picture);
    // Frame 1 establishes a low clock base; subsequent frames arrive with +25 ms higher RTT (well below BEHIND_MS).
    r.send(1, { at: 1000 });
    const drawTimes: number[] = [];
    for (let seq = 1; seq <= 24; seq++) {
      r.state.now = 1000 + seq * stepMs + 25;
      r.send(seq + 1, { at: 1000 + seq * stepMs });
      const before = picture.drew.length;
      r.decoders[0].out(seq);
      if (picture.drew.length > before) drawTimes.push(r.state.now);
    }
    r.state.now = 1000 + 25 * stepMs + 25;
    r.decoders[0].out(25);
    drawTimes.push(r.state.now);
    // Zero frames dropped despite +25 ms RTT rise above clock.base: full source cadence preserved.
    expect(r.player.dropped).toBe(0);
    expect(picture.drew).toHaveLength(25);
    for (let i = 1; i < drawTimes.length; i++) expect(drawTimes[i] - drawTimes[i - 1]).toBe(stepMs);
    expect(r.socket().acks()).toEqual(Array.from({ length: 25 }, (_, i) => [1, i + 1]));
    expect(r.frames.every((f) => f.closed)).toBe(true);
  });

  it.each([16, 17, 33])("does not halve 30-60 Hz cadence when a steady pipeline holds 2 frames back (%s ms spacing)", (stepMs) => {
    const r = rig({ auto: false, drive: true });
    const picture = r.surface();
    r.player.show(picture);
    // Two-frame pipeline: frame N outputs as frame N+2 arrives.
    r.send(1, { at: 1000 });
    r.state.now = 1000 + stepMs;
    r.send(2, { at: 1000 + stepMs });
    const drawTimes: number[] = [];
    for (let seq = 1; seq <= 20; seq++) {
      r.state.now = 1000 + (seq + 1) * stepMs;
      r.send(seq + 2, { at: 1000 + (seq + 1) * stepMs });
      const before = picture.drew.length;
      r.decoders[0].out(seq);
      if (picture.drew.length > before) drawTimes.push(r.state.now);
    }
    r.state.now = 1000 + 22 * stepMs;
    r.decoders[0].out(21);
    drawTimes.push(r.state.now);
    r.state.now = 1000 + 23 * stepMs;
    r.decoders[0].out(22);
    drawTimes.push(r.state.now);
    // Steady 30-60 Hz spacing is never halved to 15-30 fps by pre-draw skipping.
    expect(r.player.dropped).toBe(0);
    expect(picture.drew).toHaveLength(22);
    for (let i = 1; i < drawTimes.length; i++) expect(drawTimes[i] - drawTimes[i - 1]).toBe(stepMs);
    expect(r.socket().acks()).toEqual(Array.from({ length: 22 }, (_, i) => [1, i + 1]));
    expect(r.frames.every((f) => f.closed)).toBe(true);
  });

  it("does not drop waiting frames when a future frame in the presenter prevents pre-draw skipping", () => {
    const r = rig({ auto: false, drive: false });
    const picture = r.surface();
    r.player.show(picture);
    // Frame 1 draws at t = 1000; jitter spike raises watch hold to 32 ms.
    r.send(1, { at: 1000 });
    r.decoders[0].out(1);
    r.state.now = 1060;
    r.send(2, { at: 1016 }); // late by 44 ms -> holdMs = 32 ms
    r.decoders[0].out(2); // due immediately (1016 + 0 + 32 = 1048 <= 1060), draws
    // Queue two future frames into the presenter: frame 3 due at 1072, frame 4 due at 1092.
    r.send(3, { at: 1040 });
    r.decoders[0].out(3);
    r.send(4, { at: 1060 });
    r.decoders[0].out(4);
    // At t = 1075, frame 3 is due (1072 <= 1075) while frame 4 is still future (1092 > 1075).
    // Even with a newer already-due frame 6 in pending, `allDue(1075)` is false so frame 3 is NOT dropped
    // prematurely by `dropDue`; instead `presenter.push` draws frame 3 normally with zero drops.
    r.state.now = 1075;
    r.send(5, { at: 1065 });
    r.send(6, { at: 1030 }); // dueAt = 1030 + 0 + 32 = 1062 <= 1075 without triggering clock jump
    r.decoders[0].out(5);
    expect(picture.drew.map((d) => d[0])).toEqual([1, 2, 3]);
    expect(r.player.dropped).toBe(0);
    r.decoders[0].out(6);
    r.state.now = 1100;
    r.player.refresh(r.state.now);
    expect(r.socket().acks()).toEqual([[1, 1], [1, 2], [1, 3], [1, 4], [1, 5], [1, 6]]);
    expect(r.frames.every((f) => f.closed)).toBe(true);
  });
});
