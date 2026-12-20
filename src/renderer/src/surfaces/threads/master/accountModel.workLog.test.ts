import { describe, expect, it } from "vitest";
import type { TimelineEntry } from "@server/shared/contract-batch";
import type { LogEntry } from "@shared/contract-log";
import { accountItems, logOf, saidOf, type AccountInput, type AccountItem } from "./accountModel";
import { entryKey, withHead } from "./timelineModel";

const NOW = new Date(2026, 11, 19, 16, 0).getTime();
const at = (hour: number, minute: number): number => new Date(2026, 11, 19, hour, minute).getTime();
const HEAD = at(15, 50);
const LOG: LogEntry[] = [
  { kind: "status", at: HEAD, text: "Two landed; the third is in review." },
  { kind: "plan", at: at(15, 45), planId: "p1", planState: "proposed", title: "Round 2" },
  { kind: "said", at: at(15, 40), text: "Here is the order I plan.\nOpus reviews each.", seq: 40, more: true },
  { kind: "asked", at: at(15, 30), text: "Which look?", requestId: "q1", seq: 30 },
  { kind: "page", at: at(15, 20), title: "How the night went", pageId: "pg1", seq: 20 },
  { kind: "need", at: at(15, 10), text: "Enter the code on your phone", needId: "n1", on: true },
  { kind: "thread-status", at: at(15, 5), title: "Outbox", text: "Tests pass.", sessionId: "s1" },
  { kind: "status", at: at(15, 0), text: "Started the batch." },
];
const input = (over: Partial<AccountInput> = {}): AccountInput => ({ entries: LOG as TimelineEntry[], headAt: HEAD, seen: { at: HEAD, lookedAt: NOW }, now: NOW, lines: false, earlier: true, more: false, hasOlder: false, busy: false, locale: "en-US", ...over });
const rows = (items: AccountItem[]) => items.filter((i) => i.kind === "log" || i.kind === "update" || i.kind === "said").map((i) => (i.kind === "log" ? `${i.line} ${i.text}` : i.kind === "update" ? `update ${i.text}` : `thread ${i.text}`));

describe("the work log's own lines in the account", () => {
  it("shows the master's lines with its updates, newest first, whatever the thread lines do", () => {
    expect(rows(accountItems(input()))).toEqual([
      "plan Round 2",
      "said Here is the order I plan.\nOpus reviews each.",
      "asked Which look?",
      "page How the night went",
      "need Enter the code on your phone",
      "update Started the batch.",
    ]);
    expect(rows(accountItems(input({ lines: true })))).toContain("thread Tests pass.");
  });

  it("reads each line's state", () => {
    expect(logOf(LOG[2]!)).toMatchObject({ line: "said", more: true, seq: 40 });
    expect(logOf(LOG[3]!)).toMatchObject({ line: "asked", open: true });
    expect(logOf({ ...LOG[3]!, closed: at(15, 35) })).toMatchObject({ open: false });
    expect(logOf({ ...LOG[5]!, on: false })).toMatchObject({ line: "need", on: false });
    expect(logOf({ kind: "plan", at: 1, planId: "p", planState: "started" })).toMatchObject({ started: true });
    expect(logOf({ kind: "page", at: 1, title: "x" })).toBeNull();
  });

  it("never reads a log line as a thread's", () => {
    for (const entry of LOG.filter((e) => ["said", "asked", "page", "need", "plan"].includes(e.kind))) expect(saidOf(entry as TimelineEntry)).toBeNull();
  });

  it("gives what the master said an update's seen ink: new only past his last look", () => {
    const said = (seen: number) => accountItems(input({ seen: { at: seen, lookedAt: seen } })).find((i) => i.kind === "log" && i.line === "said") as { unseen?: boolean } | undefined;
    expect(said(at(15, 0))?.unseen).toBe(true);
    expect(said(NOW)?.unseen).toBeUndefined();
  });

  it("is never drawn from batch.timeline, which holds none of them", () => {
    const timeline = LOG.filter((e) => e.kind === "status" || e.kind === "thread-status") as TimelineEntry[];
    expect(accountItems(input({ entries: timeline })).some((i) => i.kind === "log")).toBe(false);
  });
});

describe("a card he answered", () => {
  it("replaces its open line when the newest page says it was answered", () => {
    const held = { entries: LOG as TimelineEntry[], before: null };
    const answered = { ...LOG[3]!, closed: at(15, 35) } as TimelineEntry;
    const next = withHead(held, { entries: [LOG[0]!, answered] as TimelineEntry[], before: null });
    const card = next.entries.filter((e) => entryKey(e) === "asked:q1");
    expect(card).toHaveLength(1);
    expect((card[0] as LogEntry).closed).toBe(at(15, 35));
  });
  it("keeps what is held when nothing changed", () => {
    const held = { entries: LOG as TimelineEntry[], before: null };
    expect(withHead(held, { entries: [LOG[0]!] as TimelineEntry[], before: null })).toBe(held);
  });
});

describe("a host older than the work log", () => {
  it("is known by its refusal, so the board reads its timeline instead", async () => {
    const { lacksLog } = await import("./useTimeline");
    expect(lacksLog(new Error('bad request: [{"code":"invalid_union"}]'))).toBe(true);
    expect(lacksLog(new Error("unknown method batch.log"))).toBe(true);
    expect(lacksLog(new Error("The master's host is not connected"))).toBe(false);
    expect(lacksLog(new Error("socket closed"))).toBe(false);
  });
});

describe("pages that stop short of what he has seen, with nothing new to him among them", () => {
  // A long master: his mark stands far back at an update he never reached, the pages held do not go back to it, and
  // every update they hold he has seen one by one (`also`). The host holds more; nothing held is new to him. Forty
  // minutes apart, so no two are one stretch.
  const older: LogEntry[] = Array.from({ length: 6 }, (_, i): LogEntry => ({ kind: "status", at: at(14, 50 - i * 40), text: `Older update ${String(i)}.` }));
  const seen = { at: at(9, 0), lookedAt: NOW, also: [HEAD, at(15, 0), ...older.map((e) => e.at)] };
  const held = (over: Partial<AccountInput> = {}) => accountItems(input({ seen, hasOlder: true, reached: false, earlier: false, ...over }));
  const kinds = (items: AccountItem[]) => items.map((i) => (i.kind === "log" ? `log:${i.line}` : i.kind === "older" ? `older${i.unseen ? ":unseen" : ""}${i.load ? ":load" : ""}` : i.kind));

  it("lays the log out at rest on One Docket's page: the newest lines in view, the rest behind Earlier updates, Load older updates at the foot", () => {
    const items = held({ gapAtRest: true });
    expect(kinds(items)).toEqual(["head", "log:plan", "log:said", "log:asked", "log:page", "log:need", "update", "older:load"]);
    expect(items.some((i) => i.kind === "rule")).toBe(false);
    // Nothing claims to be unseen, so the head offers no Show unseen.
    expect(items.some((i) => (i.kind === "update" && i.unseen) || i.kind === "more" || (i.kind === "older" && i.unseen))).toBe(false);
    // More than the few kept in view: the rest folds, and the press for older pages stays at the foot, outside the fold.
    expect(kinds(held({ gapAtRest: true, entries: [...LOG, ...older] as TimelineEntry[] })).slice(-2)).toEqual(["earlier", "older:load"]);
  });

  it("splits as before where an update held is new to him, and in Classic, which asks for no such layout", () => {
    const fresh = kinds(held({ gapAtRest: true, seen: { ...seen, also: [HEAD] } }));
    expect(fresh).toContain("rule");
    expect(fresh).toContain("older:unseen");
    expect(kinds(held())).toEqual(["head", "older:unseen", "rule", "earlier"]);
  });
});
