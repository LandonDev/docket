// @vitest-environment jsdom
/**
 * A whole screen's tile plays (docs/agents/live-video.md "A whole screen"): the real `useLiveStream` and
 * `useComputerVideo` over the real `VideoStreams` with a fake link and worker. Its entry asks that computer's lane for
 * `video.open` by the screen's key at 1,920 at most, never the 4 fps picture; a refusal keeps its reason, so the stage
 * can say why, and still never falls to the picture.
 */
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ServerPush } from "@server/shared/contract";
import type { VideoOpenAnswer } from "@server/shared/contract-video";
import { SCREEN_EDGE, screenKey } from "@server/shared/video/screen";
import type { StreamLink, WorkerLike } from "./video/streams";

const h = vi.hoisted(() => ({
  calls: [] as { host: string; method: string; params: Record<string, unknown> }[],
  answer: null as VideoOpenAnswer | null,
}));

function fakeLink(host: string): StreamLink {
  return {
    transport: { url: "wss://box.example/ws?ticket=t" },
    request: async <T,>(method: string, params?: unknown): Promise<T> => {
      h.calls.push({ host, method, params: params as Record<string, unknown> });
      if (method !== "video.open") return null as T;
      return (h.answer ?? { ok: true, stream: "s1", ticket: "k1", width: 1920, height: 1080, fps: 60 }) as T;
    },
    onPush: (_fn: (push: ServerPush) => void) => () => {},
    onOpen: () => () => {},
  };
}

vi.mock("./video/streams", async (original) => {
  const real = await original<typeof import("./video/streams")>();
  const worker: WorkerLike = { postMessage: () => {}, onmessage: null, onerror: null };
  return { ...real, videoStreams: new real.VideoStreams({ link: (host) => fakeLink(host), worker: () => worker, offscreen: () => ({}) as OffscreenCanvas }) };
});
vi.mock("./computerPreview", async (original) => {
  const real = await original<typeof import("./computerPreview")>();
  return { ...real, useComputerPreview: vi.fn(real.useComputerPreview) };
});

import { useComputerPreview } from "./computerPreview";
import { registry } from "./connection/registry";
import { resetScreens, screenRowKey, screenTiles, screensStore } from "./screens";
import { useLiveStream } from "../surfaces/threads/computer/Viewport";

// the window's streams outlive a test by their linger: each test watches a computer of its own
let ENV = "";
let n = 0;

beforeEach(() => {
  h.calls.length = 0;
  h.answer = null;
  vi.stubGlobal("Worker", class {});
  vi.stubGlobal("VideoDecoder", class {});
  Object.defineProperty(HTMLCanvasElement.prototype, "transferControlToOffscreen", { configurable: true, value: () => ({}) });
  vi.spyOn(registry, "link").mockImplementation(() => null);
  ENV = `env_mac${++n}`;
  resetScreens({ pick: screenRowKey(ENV) });
  vi.mocked(useComputerPreview).mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderTile() {
  const tile = screenTiles(screensStore.getState(), () => "Mac mini")[0]!;
  const measure = { current: Object.assign(document.createElement("div"), {}) };
  Object.defineProperty(measure.current, "clientWidth", { value: 3000 });
  const box = { current: document.createElement("div") };
  return renderHook(() => useLiveStream(tile.entry, true, box, measure, { take: true, drive: true }));
}

const opens = () => h.calls.filter((c) => c.method === "video.open");

it("asks that computer's lane for its screen by the screen's key, at 1,920 at most", async () => {
  renderTile();
  await waitFor(() => expect(opens()).toHaveLength(1));
  const [open] = opens();
  expect(open!.host).toBe(ENV);
  expect(open!.params).toMatchObject({ threadId: screenKey(ENV), computer: screenKey(ENV) });
  expect(open!.params.maxEdge as number).toBeLessThanOrEqual(SCREEN_EDGE);
});

it("keeps a refusal's reason and never runs the 4 fps picture for a screen", async () => {
  h.answer = { ok: false, reason: "unsupported" };
  const { result } = renderTile();
  await waitFor(() => expect(result.current.state.status).toBe("ended"));
  expect(opens()).toHaveLength(1);
  expect(result.current.mode).toBe("video");
  expect(result.current.state).toEqual({ status: "ended", reason: "refused", refused: "unsupported" });
  // the preview's hook may be called (hooks run in order) but never asked to run for a screen
  for (const [, opts] of vi.mocked(useComputerPreview).mock.calls) expect(opts.run).toBe(false);
});
