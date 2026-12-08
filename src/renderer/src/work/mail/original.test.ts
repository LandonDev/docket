import { describe, expect, it, vi } from "vitest";
import { emlLink, emlName } from "./original";

const bytes = (text: string) => new TextEncoder().encode(text);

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
    } as never;
    return { convex, stop, answer: (next: unknown) => ((result = next), update()) };
  }

  it("waits for LifeOS's link, then stops watching", async () => {
    const w = watched();
    const link = emlLink(w.convex, "f1");
    w.answer({ messageId: "m", status: "pending" });
    w.answer({ messageId: "m", status: "ready", url: "https://lifeos.test/api/storage/x" });
    await expect(link).resolves.toBe("https://lifeos.test/api/storage/x");
    expect(w.stop).toHaveBeenCalled();
  });

  it("ends on LifeOS's reason when the fetch failed, and on its own when it never comes", async () => {
    const failed = watched();
    const link = emlLink(failed.convex, "f1");
    failed.answer({ messageId: "m", status: "failed", error: "The provider no longer has this mail" });
    await expect(link).rejects.toThrow("The provider no longer has this mail");
    vi.useFakeTimers();
    const slow = watched();
    const late = emlLink(slow.convex, "f2", 1000);
    vi.advanceTimersByTime(1000);
    await expect(late).rejects.toThrow("in time");
    expect(slow.stop).toHaveBeenCalled();
    vi.useRealTimers();
  });
});
