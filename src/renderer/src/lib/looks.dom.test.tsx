// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/** Each read of a picture, held open until the test answers it. */
const reads: { path: string; answer: (src: string | null) => void }[] = [];
/** Each request a link was asked, by host: what the host answers is the test's. */
const asked: { environmentId: string; method: string; params: unknown }[] = [];
let answerOf: (method: string, params: unknown) => unknown = () => null;
vi.mock("./connection", () => ({
  registry: {
    onLink: () => () => {},
    linkOf: (environmentId: string) => ({
      request: async (method: string, params: unknown) => {
        asked.push({ environmentId, method, params });
        return answerOf(method, params);
      },
    }),
  },
}));
vi.mock("../chrome/lightboxStore", () => ({
  imageDataFor: (_env: string, path: string) => new Promise<string | null>((answer) => reads.push({ path, answer })),
}));

import type { ThreadLooks } from "@shared/looks";
import { linkOpened, loadProjectLooks, looksHeld, noteLook, removeLookNote, resetLooksStore, sendLookNotes, useLookImage, useLooks, useLooksVersion } from "./looks";

const answer = (path: string, src: string | null) =>
  act(async () => {
    const at = reads.findIndex((read) => read.path === path);
    reads.splice(at, 1)[0].answer(src);
    await Promise.resolve();
  });

afterEach(() => {
  cleanup();
  reads.length = 0;
  asked.length = 0;
  answerOf = () => null;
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

const doc = (sessionId: string, over: Partial<ThreadLooks> = {}): ThreadLooks => ({ sessionId, looks: [{ id: "a", round: 1, title: "Head", note: "n", at: 1 }], picks: [], ...over });

describe("his notes (noteLook, removeLookNote, sendLookNotes)", () => {
  it("each asks its thread's host and keeps what it answers as that thread's looks", async () => {
    const noted = doc("p1", { notes: [{ id: "n1", lookId: "a", text: "Tighter", at: 2 }] });
    const removed = doc("p1", { notes: [] });
    const sent = doc("p1", { notes: [{ id: "n2", lookId: "a", text: "Wider", at: 3, sentAt: 4 }] });
    const answers: Record<string, ThreadLooks> = { "looks.note": noted, "looks.note.remove": removed, "looks.notes.send": sent };
    answerOf = (method) => answers[method];
    const { result } = renderHook(() => useLooks("box", "p1"));
    await act(async () => {
      await noteLook("box", "p1", "a", { text: "Tighter", point: { x: 0.1, y: 0.2 }, size: "Phone", theme: "Dark" });
    });
    expect(asked.at(-1)).toEqual({ environmentId: "box", method: "looks.note", params: { sessionId: "p1", lookId: "a", text: "Tighter", point: { x: 0.1, y: 0.2 }, size: "Phone", theme: "Dark" } });
    expect(result.current).toBe(noted);
    await act(async () => {
      await removeLookNote("box", "p1", "n1");
    });
    expect(asked.at(-1)).toEqual({ environmentId: "box", method: "looks.note.remove", params: { sessionId: "p1", noteId: "n1" } });
    expect(result.current).toBe(removed);
    await act(async () => {
      await sendLookNotes("box", "p1");
    });
    expect(asked.at(-1)).toEqual({ environmentId: "box", method: "looks.notes.send", params: { sessionId: "p1" } });
    expect(result.current).toBe(sent);
  });

  it("a refusal reaches the caller and keeps nothing", async () => {
    answerOf = () => {
      throw new Error("refused");
    };
    await expect(sendLookNotes("box", "p1")).rejects.toThrow("refused");
    expect(looksHeld("box", "p1")).toBeUndefined();
  });
});

describe("a project's looks (loadProjectLooks, looksHeld, useLooksVersion)", () => {
  it("asks the host once and keeps each thread's looks under its own thread and host", async () => {
    const one = doc("p1");
    const two = doc("p2");
    answerOf = (method) => (method === "looks.list" ? [one, two] : null);
    await expect(loadProjectLooks("box", "proj")).resolves.toEqual([one, two]);
    expect(asked).toEqual([{ environmentId: "box", method: "looks.list", params: { projectId: "proj" } }]);
    expect(looksHeld("box", "p1")).toBe(one);
    expect(looksHeld("box", "p2")).toBe(two);
    expect(looksHeld("mac", "p1")).toBeUndefined();
  });

  it("the version moves on any thread's change", async () => {
    const { result } = renderHook(() => useLooksVersion());
    const seen = [result.current];
    answerOf = (method) => (method === "looks.list" ? [doc("p1")] : doc("p2"));
    await act(async () => {
      await loadProjectLooks("box", "proj");
    });
    seen.push(result.current);
    await act(async () => {
      await sendLookNotes("mac", "p2");
    });
    seen.push(result.current);
    expect(new Set(seen).size).toBe(3);
  });
});
