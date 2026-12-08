import { afterEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ dismiss: vi.fn(), loading: vi.fn(() => "t1") }));
vi.mock("../../components/ui/toaster", () => ({ loadToast: async () => toast }));
const saveDownload = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../../lib/native", () => ({ saveDownload }));

const { emlLink, emlName, saveOriginal } = await import("./original");

const bytes = (text: string) => new TextEncoder().encode(text);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Download original", () => {
  it("names the file by its subject, folded and made safe, and by a fixed name when the subject is encoded or missing", () => {
    expect(emlName(bytes("From: a@b.c\r\nSubject: Budget for\r\n Q3: final?\r\n\r\nSubject: not this"))).toBe("Budget for Q3 final.eml");
    expect(emlName(bytes("Subject: =?UTF-8?B?w6k=?=\n\nbody"))).toBe("Original message.eml");
    expect(emlName(bytes("From: a@b.c\n\nSubject: in the body"))).toBe("Original message.eml");
  });

  function watched() {
    let result: unknown;
    let update = (): void => {};
    const stop = vi.fn();
    const convex = {
      watchQuery: () => ({
        localQueryResult: () => result,
        onUpdate: (fn: () => void) => ((update = fn), stop),
      }),
    };
    return { convex, stop, answer: (next: unknown) => ((result = next), update()) };
  }

  it("waits for LifeOS's link, then stops watching", async () => {
    const w = watched();
    const link = emlLink(w.convex as never, "f1", new AbortController().signal);
    w.answer({ messageId: "m", status: "pending" });
    w.answer({ messageId: "m", status: "ready", url: "https://lifeos.test/api/storage/x" });
    await expect(link).resolves.toBe("https://lifeos.test/api/storage/x");
    expect(w.stop).toHaveBeenCalled();
  });

  it("ends on LifeOS's reason when the fetch failed, and on the deadline's when it never comes", async () => {
    const failed = watched();
    const link = emlLink(failed.convex as never, "f1", new AbortController().signal);
    failed.answer({ messageId: "m", status: "failed", error: "The provider no longer has this mail" });
    await expect(link).rejects.toThrow("The provider no longer has this mail");
    const slow = watched();
    const deadline = new AbortController();
    const late = emlLink(slow.convex as never, "f2", deadline.signal);
    deadline.abort(new Error("LifeOS did not fetch the original in time"));
    await expect(late).rejects.toThrow("in time");
    expect(slow.stop).toHaveBeenCalled();
  });

  it("gives the whole download one deadline: a stalled asking ends at it, and the toast goes", async () => {
    vi.useFakeTimers();
    const convex = { mutation: () => new Promise(() => {}), watchQuery: vi.fn() };
    const ended = expect(saveOriginal(convex as never, "m1", 1000)).rejects.toThrow("in time");
    await vi.advanceTimersByTimeAsync(1000);
    await ended;
    expect(convex.watchQuery).not.toHaveBeenCalled();
    expect(toast.dismiss).toHaveBeenCalledWith("t1");
  });

  it("aborts a stalled transfer when the deadline, counted from the start, runs out", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        signal = init.signal!;
        return new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));
      }),
    );
    const w = watched();
    const ended = expect(saveOriginal({ ...w.convex, mutation: async () => "f1" } as never, "m1", 1000)).rejects.toThrow("in time");
    await vi.advanceTimersByTimeAsync(600);
    w.answer({ messageId: "m1", status: "ready", url: "https://lifeos.test/api/storage/x" });
    await vi.advanceTimersByTimeAsync(399);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await ended;
    expect(signal?.aborted).toBe(true);
    expect(saveDownload).not.toHaveBeenCalled();
  });
});
