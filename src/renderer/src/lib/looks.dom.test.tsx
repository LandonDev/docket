// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/** Each read of a picture, held open until the test answers it. */
const reads: { path: string; answer: (src: string | null) => void }[] = [];
vi.mock("./connection", () => ({ registry: { onLink: () => () => {}, linkOf: () => ({ request: async () => null }) } }));
vi.mock("../chrome/lightboxStore", () => ({
  imageDataFor: (_env: string, path: string) => new Promise<string | null>((answer) => reads.push({ path, answer })),
}));

import { linkOpened, resetLooksStore, useLookImage } from "./looks";

const answer = (path: string, src: string | null) =>
  act(async () => {
    const at = reads.findIndex((read) => read.path === path);
    reads.splice(at, 1)[0].answer(src);
    await Promise.resolve();
  });

afterEach(() => {
  cleanup();
  reads.length = 0;
  resetLooksStore();
});

describe("a look's picture (useLookImage)", () => {
  it("draws the small copy first, then the picture itself in its place", async () => {
    const { result } = renderHook(() => useLookImage("box", "/att/a.png", "/att/a.thumb.png"));
    expect(result.current).toMatchObject({ src: null, state: "loading" });
    await answer("/att/a.thumb.png", "data:small");
    expect(result.current).toMatchObject({ src: "data:small", state: "ready" });
    await answer("/att/a.png", "data:whole");
    expect(result.current).toMatchObject({ src: "data:whole", state: "ready" });
  });

  it("a small copy that arrives after the picture never takes its place", async () => {
    const { result } = renderHook(() => useLookImage("box", "/att/a.png", "/att/a.thumb.png"));
    await answer("/att/a.png", "data:whole");
    await answer("/att/a.thumb.png", "data:small");
    expect(result.current).toMatchObject({ src: "data:whole", state: "ready" });
  });

  it("a read that failed while its host was away is made again when that host's link opens, and no other host's", async () => {
    const { result } = renderHook(() => useLookImage("box", "/att/a.png"));
    await answer("/att/a.png", null);
    expect(result.current).toMatchObject({ src: null, state: "failed" });
    act(() => linkOpened("mac"));
    expect(reads).toEqual([]);
    act(() => linkOpened("box"));
    expect(reads.map((read) => read.path)).toEqual(["/att/a.png"]);
    await answer("/att/a.png", "data:whole");
    expect(result.current).toMatchObject({ src: "data:whole", state: "ready" });
    // Drawn, it is left alone when the link opens again.
    act(() => linkOpened("box"));
    expect(reads).toEqual([]);
    expect(result.current).toMatchObject({ src: "data:whole", state: "ready" });
  });

  it("the picture's own read that failed under a small copy is made again when the host's link opens", async () => {
    const { result } = renderHook(() => useLookImage("box", "/att/a.png", "/att/a.thumb.png"));
    await answer("/att/a.thumb.png", "data:small");
    await answer("/att/a.png", null);
    // The small copy stays drawn; the picture is still owed.
    expect(result.current).toMatchObject({ src: "data:small", state: "ready" });
    act(() => linkOpened("box"));
    expect(reads.map((read) => read.path).sort()).toEqual(["/att/a.png", "/att/a.thumb.png"]);
    await answer("/att/a.thumb.png", "data:small");
    await answer("/att/a.png", "data:whole");
    expect(result.current).toMatchObject({ src: "data:whole", state: "ready" });
    act(() => linkOpened("box"));
    expect(reads).toEqual([]);
  });

  it("what came but is no picture reads as failed", async () => {
    const { result } = renderHook(() => useLookImage("box", "/att/a.png"));
    await answer("/att/a.png", "data:not-a-picture");
    act(() => result.current.fail());
    expect(result.current).toMatchObject({ src: null, state: "failed" });
  });

  it("a look with no picture has none to read", () => {
    const { result } = renderHook(() => useLookImage("box", undefined));
    expect(result.current).toMatchObject({ src: null, state: "failed" });
    expect(reads).toEqual([]);
  });
});
