import { describe, expect, it } from "vitest";
import type { TimelineEntry } from "@server/shared/contract-batch";
import { NO_PAGES, accountLines, dayLabel, entryKey, reaches, wantsMore, wantsReach, withHead, withOlder } from "./timelineModel";

const NOW = new Date(2026, 11, 6, 21, 33).getTime();
const min = (n: number) => NOW - n * 60_000;
const status = (at: number, text: string): TimelineEntry => ({ kind: "status", at, text });
const landed = (at: number, title: string): TimelineEntry => ({ kind: "landed", at, title, sessionId: `s-${title}` });

describe("the timeline's pages", () => {
  const first = { entries: [status(min(2), "now"), landed(min(5), "A"), landed(min(9), "B")], before: min(9) };

  it("the first page is the list, with its cursor", () => {
    expect(withHead(NO_PAGES, first)).toEqual({ entries: first.entries, before: min(9) });
  });

  it("a head read again adds what is new on top and keeps the cursor for older pages", () => {
    const held = withOlder(withHead(NO_PAGES, first), { entries: [landed(min(30), "C")], before: null });
    expect(held.before).toBeNull();
    const again = withHead(held, { entries: [status(min(1), "newer"), status(min(2), "now"), landed(min(5), "A")], before: min(5) });
    expect(again.entries.map((e) => e.text ?? e.title)).toEqual(["newer", "now", "A", "B", "C"]);
    expect(again.before).toBeNull();
    // Nothing new: the same list, so nothing draws again.
    expect(withHead(again, { entries: [status(min(1), "newer")], before: min(1) })).toBe(again);
  });

  it("a head page that shares nothing with the list came after a gap: it replaces the list and pages back from itself", () => {
    const held = withHead(NO_PAGES, first);
    const far = { entries: [status(min(0), "much later"), landed(min(1), "Z")], before: min(1) };
    expect(withHead(held, far)).toEqual({ entries: far.entries, before: min(1) });
  });

  it("an older page joins the end once, and its cursor is the next", () => {
    const held = withHead(NO_PAGES, first);
    const older = withOlder(held, { entries: [landed(min(9), "B"), landed(min(40), "D")], before: min(40) });
    expect(older.entries.map((e) => e.title ?? e.text)).toEqual(["now", "A", "B", "D"]);
    expect(older.before).toBe(min(40));
  });

  it("keeps asking for older pages only while too few lines show, more exist and pages are left", () => {
    expect(wantsMore({ entries: [], before: min(9) }, 3, 1)).toBe(true);
    expect(wantsMore({ entries: [], before: null }, 3, 1)).toBe(false);
    expect(wantsMore({ entries: [], before: min(9) }, 20, 1)).toBe(false);
    expect(wantsMore({ entries: [], before: min(9) }, 3, 4)).toBe(false);
    expect(wantsMore(NO_PAGES, 0, 0)).toBe(false);
  });
});

describe("his messages", () => {
  const message = (at: number, seq: number, text: string): TimelineEntry => ({ kind: "message", at, text, seq });

  it("are known by their row on the master, so two sent in one millisecond are two", () => {
    expect(entryKey(message(min(3), 41, "Go"))).toBe("message:41");
    expect(entryKey(message(min(3), 42, "And use Opus"))).not.toBe(entryKey(message(min(3), 41, "Go")));
    // An older host's message, with no row, is known by its time as before.
    expect(entryKey({ kind: "message", at: min(3), text: "Go" })).toBe(`message:${String(min(3))}:::`);
  });

  it("two in one millisecond stay two across a head read again and an older page", () => {
    const head = withHead(NO_PAGES, { entries: [status(min(1), "now"), message(min(3), 42, "And use Opus"), message(min(3), 41, "Go")], before: min(3) });
    expect(head.entries).toHaveLength(3);
    // The same two again in the next head read: nothing doubles.
    const again = withHead(head, { entries: [status(min(0), "newer"), status(min(1), "now"), message(min(3), 42, "And use Opus"), message(min(3), 41, "Go")], before: min(3) });
    expect(again.entries.filter((e) => e.kind === "message").map((e) => e.seq)).toEqual([42, 41]);
    // An older page that repeats one at the seam adds only what is new.
    const older = withOlder(again, { entries: [message(min(3), 41, "Go"), message(min(3), 40, "Plan it")], before: null });
    expect(older.entries.filter((e) => e.kind === "message").map((e) => e.seq)).toEqual([42, 41, 40]);
  });
});

describe("whether the pages reach a mark", () => {
  it("is false before the first answer, true at the timeline's start, else whether the oldest held is at or before the mark", () => {
    expect(reaches(NO_PAGES, min(5))).toBe(false);
    expect(reaches({ entries: [status(min(1), "now")], before: null }, min(60))).toBe(true);
    expect(reaches({ entries: [status(min(1), "now"), status(min(5), "then")], before: min(5) }, min(5))).toBe(true);
    expect(reaches({ entries: [status(min(1), "now"), status(min(5), "then")], before: min(5) }, min(9))).toBe(false);
    // Nothing held, more on the host: it reaches nothing.
    expect(reaches({ entries: [], before: min(5) }, min(9))).toBe(false);
  });
});

describe("how far a read goes", () => {
  it("counts the account's own lines: the master's updates and his messages", () => {
    expect(accountLines([status(min(1), "now"), landed(min(2), "A"), { kind: "message", at: min(3), text: "Go" }, { kind: "thread-status", at: min(4), title: "A", text: "x" }, status(min(5), " ")])).toBe(2);
    // His messages hidden draw no line.
    expect(accountLines([status(min(1), "now"), { kind: "message", at: min(3), text: "Go" }], false)).toBe(1);
  });

  it("reads on to the mark of what he has seen, while pages remain and are left to spend", () => {
    const held = { entries: [status(min(2), "now"), status(min(9), "older")], before: min(9) };
    // The oldest entry held is still newer than the mark: more of what he has not seen may lie under it.
    expect(wantsReach(held, min(30), 1)).toBe(true);
    // The mark is reached, the timeline is at its start, no mark is known, or the pages are spent.
    expect(wantsReach(held, min(9), 1)).toBe(false);
    expect(wantsReach({ ...held, before: null }, min(30), 1)).toBe(false);
    expect(wantsReach(held, null, 1)).toBe(false);
    expect(wantsReach(held, min(30), 12)).toBe(false);
    expect(wantsReach({ entries: [], before: min(9) }, min(30), 0)).toBe(true);
  });

  it("names a day", () => {
    const yesterday = new Date(2026, 11, 5, 23, 48).getTime();
    const friday = new Date(2026, 11, 4, 9, 0).getTime();
    expect([dayLabel(NOW, NOW), dayLabel(yesterday, NOW), dayLabel(friday, NOW, "en-US")]).toEqual(["Today", "Yesterday", "Fri, Dec 4"]);
  });
});
