// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerPush } from "@server/shared/contract";

/** The renderer's list of who watches this computer (lib/videoWatchers.ts): read, kept by push, cleared on a close. */

type Fn = (...a: never[]) => void;
function fakeLink() {
  const on: Record<string, Fn[]> = { push: [], open: [], close: [] };
  let answer: (v: unknown) => void = () => {};
  const link = {
    environmentId: "local",
    connected: true,
    request: vi.fn(() => new Promise((resolve) => (answer = resolve))),
    onPush: (fn: Fn) => (on.push.push(fn), () => {}),
    onOpen: (fn: Fn) => (on.open.push(fn), () => {}),
    onClose: (fn: Fn) => (on.close.push(fn), () => {}),
  };
  return { link, emit: (kind: string, arg?: unknown) => on[kind].forEach((fn) => (fn as (a: unknown) => void)(arg)), answer: (v: unknown) => answer(v) };
}

afterEach(() => vi.resetModules());

async function load(link: unknown) {
  vi.doMock("./connection/registry", () => ({ LOCAL_ENVIRONMENT_ID: "local", registry: { onLink: () => () => {}, link: () => link } }));
  vi.doMock("./nativeWeb", () => ({ isWebMode: () => false }));
  vi.doMock("./tcserver/openPhase", () => ({ afterOpen: (_l: unknown, task: () => void) => task() }));
  return import("./videoWatchers");
}

const w = (name: string) => ({ id: name, viewer: "giver" as const, name, since: 1 });

describe("who watches this computer", () => {
  it("reads the list, takes each push, and a read that was out across a push loses to it", async () => {
    const f = fakeLink();
    const m = await load(f.link);
    const { renderHook } = await import("@testing-library/react");
    const { result } = renderHook(() => m.useVideoWatchers());
    expect(f.link.request).toHaveBeenCalledWith("video.watchers", {});
    const { act } = await import("@testing-library/react");
    act(() => f.emit("push", { push: "video-watchers", watchers: [w("iPhone")] } as ServerPush));
    expect(result.current.map((x) => x.name)).toEqual(["iPhone"]);
    await act(async () => f.answer({ watchers: [] }));
    expect(result.current.map((x) => x.name)).toEqual(["iPhone"]);
    act(() => f.emit("close"));
    expect(result.current).toEqual([]);
  });
});
