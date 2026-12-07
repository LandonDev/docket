import { describe, expect, it } from "vitest";
import type { TimelineEntry } from "@server/shared/contract-batch";
import { LEFT_KEPT_MS, NO_PAGES, dayLabel, leftAt, timelineDays, timelineLines, wantsMore, withHead, withOlder } from "./timelineModel";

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

describe("the timeline's lines", () => {
  const entries: TimelineEntry[] = [
    status(min(2), "Design tokens landed and the gate is running."),
    landed(min(2) - 1, "Design tokens"),
    { kind: "message", at: min(7), text: "Skip the watch complications for now" },
    { kind: "limited", at: min(9), title: "Inbox swipe", sessionId: "s1" },
    { kind: "started", at: min(10), title: "Inbox swipe", sessionId: "s1" },
    { kind: "step", at: min(31), stepId: "gate", title: "Gate", stepStatus: "failed", text: "typecheck: src/rail.ts(4,2) error TS2322" },
    { kind: "step", at: min(32), stepId: "shots", title: "Screenshot pass", stepStatus: "failed", text: "error: 2 screens differ." },
    { kind: "step", at: min(35), stepId: "gate", title: "Gate", stepStatus: "running", text: "queued" },
    { kind: "errored", at: min(40), title: "Inbox empty state", text: "Ended its turn without finishing", sessionId: "s2" },
    status(min(53), "Eight threads are started."),
    { kind: "step", at: min(200), stepId: "gate", title: "Gate", stepStatus: "passed", text: "passed in 4m 12s" },
  ];

  it("a status is the master's sentence, a fact one line; the head's own status is not said again", () => {
    const lines = timelineLines(entries, { shownAt: min(2), now: NOW });
    expect(lines.map((l) => (l.kind === "status" ? l.text : l.kind === "you" ? `You ${l.text}` : l.kind === "fact" ? `${l.word} | ${l.detail}` : "left"))).toEqual([
      "Landed | Design tokens",
      "You Skip the watch complications for now",
      "Limit | Inbox swipe",
      // The word says the gate failed; the detail says where, once.
      "Gate failed | In typecheck",
      "Screenshot pass failed | 2 screens differ",
      "Failed | Inbox empty state, Ended its turn without finishing",
      "Eight threads are started.",
      "Gate passed | in 4m 12s",
    ]);
  });

  it("a limit reads as a wait and only a failure is red", () => {
    const lines = timelineLines(entries, { now: NOW });
    const tone = (word: string) => lines.find((l) => l.kind === "fact" && l.word === word);
    expect(tone("Limit")).toMatchObject({ state: "waiting" });
    expect(tone("Gate failed")).toMatchObject({ state: "failed" });
    expect(tone("Landed")).toMatchObject({ state: "done" });
    // With no status at the head, the newest one is the first line.
    expect(lines[0]).toMatchObject({ kind: "status" });
  });

  it("leaves out a thread starting and a step beginning", () => {
    const lines = timelineLines(entries, { now: NOW });
    expect(lines.some((l) => l.kind === "fact" && /start|running/i.test(l.word))).toBe(false);
    expect(lines).toHaveLength(9);
  });

  it("marks where he left, with what happened since above it", () => {
    const away: TimelineEntry[] = [...entries, { kind: "away", at: min(20), on: true }, { kind: "away", at: min(500), on: true }, { kind: "away", at: min(400), on: false }];
    const lines = timelineLines(away, { shownAt: min(2), now: NOW });
    const at = lines.findIndex((l) => l.kind === "left");
    expect(lines.filter((l) => l.kind === "left")).toHaveLength(1);
    expect(lines[at]).toMatchObject({ at: min(20) });
    expect(lines.slice(0, at).every((l) => l.at > min(20))).toBe(true);
    expect(lines.slice(at + 1).every((l) => l.at <= min(20))).toBe(true);
  });

  it("draws no mark with nothing since, nor long after he is back", () => {
    expect(timelineLines([{ kind: "away", at: min(1), on: true }, landed(min(5), "A")], { now: NOW }).some((l) => l.kind === "left")).toBe(false);
    const back: TimelineEntry[] = [landed(min(1), "A"), { kind: "away", at: NOW - LEFT_KEPT_MS - 120 * 60_000, on: true }, { kind: "away", at: NOW - LEFT_KEPT_MS - 60_000, on: false }];
    expect(leftAt(back, NOW)).toBeNull();
    expect(leftAt([{ kind: "away", at: min(600), on: true }, { kind: "away", at: min(30), on: false }], NOW)).toBe(min(600));
    expect(leftAt([{ kind: "away", at: min(30), on: false }], NOW)).toBeNull();
  });

  it("sets the lines under day headings, newest day first", () => {
    const yesterday = new Date(2026, 11, 5, 23, 48).getTime();
    const friday = new Date(2026, 11, 4, 9, 0).getTime();
    const lines = timelineLines([status(min(2), "today"), status(yesterday, "last night"), status(friday, "friday")], { now: NOW });
    expect(timelineDays(lines, NOW, "en-US").map((d) => [d.label, d.lines.length])).toEqual([
      ["Today", 1],
      ["Yesterday", 1],
      ["Fri, Dec 4", 1],
    ]);
    expect(dayLabel(NOW, NOW)).toBe("Today");
  });
});
