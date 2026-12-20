import { describe, expect, it } from "vitest";
import type { FeedSeen, TimelineEntry } from "@server/shared/contract-batch";
import { SEEN_ROWS, SEEN_SHOWN, STRETCH_GAP_MS, UNSEEN_SHOWN, accountItems, linesWant, moreWords, newestUpdate, saidOf, stampWords, stretchWords, unseenCount, updateTimes, type AccountInput, type AccountItem } from "./accountModel";

const NOW = new Date(2026, 11, 7, 7, 12).getTime();
const at = (hour: number, minute: number, yesterday = false): number => new Date(2026, 11, yesterday ? 6 : 7, hour, minute).getTime();
const update = (time: number, text: string): TimelineEntry => ({ kind: "status", at: time, text });
const said = (time: number, title: string, text: string): TimelineEntry => ({ kind: "thread-status", at: time, title, text, sessionId: `s-${title}` });
const SEEN: FeedSeen = { at: at(22, 41, true), lookedAt: at(22, 41, true) };

/** A night: he last looked at 10:41 PM; the head shows the 6:52 AM update. */
const HEAD = at(6, 52);
const NIGHT: TimelineEntry[] = [
  update(HEAD, "Offline reading and the outbox work on the phone."),
  said(at(6, 58), "Two-device edits", "Found why the second edit wins."),
  update(at(5, 15), "Sync broke; a new thread is fixing it."),
  { kind: "landed", at: at(3, 44), title: "Outbox", sessionId: "s-Outbox" },
  update(at(3, 40), "The outbox is done."),
  update(at(0, 20), "Offline reading is done."),
  update(at(23, 5, true), "Started the six threads."),
  { kind: "message", at: at(22, 38, true), text: "Go. Use Opus for the reviews.", seq: 14 },
  update(at(22, 30, true), "The plan is written."),
  { kind: "started", at: at(22, 20, true), title: "Outbox", sessionId: "s-Outbox" },
  { kind: "away", at: at(22, 40, true), on: true },
];

const input = (over: Partial<AccountInput> = {}): AccountInput => ({ entries: NIGHT, headAt: HEAD, seen: SEEN, now: NOW, lines: false, earlier: false, more: false, hasOlder: false, busy: false, locale: "en-US", ...over });
const items = (over: Partial<AccountInput> = {}): AccountItem[] => accountItems(input(over));
/** Everything seen: the mark at the head's update. */
const CAUGHT: FeedSeen = { at: HEAD, lookedAt: NOW };
/** A row as one word a kind, its text where it has one. */
const read = (list: AccountItem[]): string[] =>
  list.map((i) =>
    i.kind === "update"
      ? `${i.unseen ? "NEW" : "seen"} ${i.text}`
      : i.kind === "said"
        ? `said ${i.who ? `${i.who}: ` : ""}${i.text}`
        : i.kind === "you"
          ? `you ${i.text}`
          : i.kind === "day"
            ? `day ${i.label}`
            : i.kind === "more"
              ? `more ${String(i.count)}`
              : i.kind === "older" && i.unseen
                ? "older unseen"
                : i.kind,
  );

describe("the account", () => {
  it("lists the updates he has not seen above the rule, the head's own left out, and folds what he has seen", () => {
    expect(read(items())).toEqual(["head", "NEW Sync broke; a new thread is fixing it.", "NEW The outbox is done.", "NEW Offline reading is done.", "day Yesterday", "NEW Started the six threads.", "rule", "earlier"]);
    const rule = items().find((i) => i.kind === "rule");
    // The rule says when he last looked and names the newest update, the head's: what a look marks seen.
    expect(rule).toMatchObject({ lookedAt: SEEN.lookedAt, newest: HEAD });
  });

  it("opens the history in place under its days, his messages in it with their rows", () => {
    const open = items({ earlier: true });
    expect(read(open).slice(-4)).toEqual(["rule", "earlier", "you Go. Use Opus for the reviews.", "seen The plan is written."]);
    expect(open.find((i) => i.kind === "you")).toMatchObject({ seq: 14 });
    // Older pages on the host: the press that reads on closes the open history.
    expect(read(items({ earlier: true, hasOlder: true })).at(-1)).toBe("older");
    expect(read(items({ earlier: false, hasOlder: true })).at(-1)).toBe("earlier");
    // A press for older pages that failed marks that row, and no other.
    expect(items({ earlier: true, hasOlder: true, olderFailed: true }).at(-1)).toMatchObject({ kind: "older", failed: true });
    expect(items({ earlier: true, hasOlder: true }).at(-1)).not.toHaveProperty("failed");
  });

  it("lays the threads' lines in their place in time only when he asks for them", () => {
    expect(read(items({ lines: true }))).toEqual([
      "head",
      "said Two-device edits: Found why the second edit wins.",
      "NEW Sync broke; a new thread is fixing it.",
      "said Outbox is done and merged",
      "NEW The outbox is done.",
      "NEW Offline reading is done.",
      "day Yesterday",
      "NEW Started the six threads.",
      "rule",
      "earlier",
    ]);
    // A thread starting and Away are never lines.
    expect(read(items({ lines: true, earlier: true })).some((line) => /started|away/i.test(line) && !line.startsWith("NEW"))).toBe(false);
  });

  it("folds the unseen updates past the newest five into one line that opens in place", () => {
    const many = [update(HEAD, "head"), ...Array.from({ length: 8 }, (_, i) => update(at(6, 40 - i), `Update ${String(i)}`))];
    const folded = read(items({ entries: many }));
    expect(folded).toEqual(["head", ...Array.from({ length: UNSEEN_SHOWN }, (_, i) => `NEW Update ${String(i)}`), "more 3", "rule"]);
    expect(moreWords(3)).toBe("3 more");
    expect(items({ entries: many }).find((i) => i.kind === "more")).toEqual({ kind: "more", key: "a:more", count: 3, open: false });
    expect(read(items({ entries: many, more: true })).slice(UNSEEN_SHOWN + 1)).toEqual(["more 3", "NEW Update 5", "NEW Update 6", "NEW Update 7", "rule"]);
  });

  // R2-S3: one post between two looks is the most ordinary visit. The head says its own update is new; under it the
  // rows he has seen lay out as at rest, with no rule over nothing and nothing folded away.
  it("with only the head's update unseen draws no rule and folds nothing: the seen rows lay out as at rest", () => {
    const headOnly: FeedSeen = { at: at(5, 15), lookedAt: at(6, 0) };
    expect(unseenCount(NIGHT, HEAD, headOnly)).toBe(1);
    for (const over of [{}, { lines: true }, { earlier: true }] satisfies Partial<AccountInput>[]) {
      const list = items({ ...over, seen: headOnly });
      expect(list.some((i) => i.kind === "rule")).toBe(false);
      expect(read(list)).toEqual(read(items({ ...over, seen: { ...headOnly, also: [HEAD] } })));
    }
    expect(read(items({ seen: headOnly }))).toEqual(["head", "seen Sync broke; a new thread is fixing it.", "seen The outbox is done.", "seen Offline reading is done.", "earlier"]);
    expect(items({ seen: headOnly }).find((i) => i.kind === "earlier")).toMatchObject({ seen: false });
    // An unresolved gap still stands above a rule, the head alone unseen or not.
    expect(read(items({ seen: headOnly, hasOlder: true, reached: false }))).toContain("rule");
  });

  it("draws no rule for the head's update alone, and none once everything is seen", () => {
    const only = [update(HEAD, "head"), update(at(22, 30, true), "The plan is written.")];
    // The head's update alone unseen: the head says so, and what he has seen stays in view.
    expect(read(items({ entries: only }))).toEqual(["head", "day Yesterday", "seen The plan is written."]);
    // The head's update alone, nothing else held: no section.
    expect(items({ entries: [update(HEAD, "head")] })).toEqual([]);
    // Nothing unseen: the newest three he has seen stay in view, the rest behind Earlier updates.
    expect(SEEN_SHOWN).toBe(3);
    expect(read(items({ seen: CAUGHT }))).toEqual(["head", "seen Sync broke; a new thread is fixing it.", "seen The outbox is done.", "seen Offline reading is done.", "earlier"]);
    // Thread lines newer than every update he has seen show at the top, with no rule, once asked for; the seen
    // updates keep what lies between them.
    expect(read(items({ seen: CAUGHT, lines: true }))).toEqual([
      "head",
      "said Two-device edits: Found why the second edit wins.",
      "seen Sync broke; a new thread is fixing it.",
      "said Outbox is done and merged",
      "seen The outbox is done.",
      "seen Offline reading is done.",
      "earlier",
    ]);
  });

  it("at rest keeps no more than SEEN_ROWS rows of what he has seen in view, however many lines lie between the updates", () => {
    const busy = [update(HEAD, "head"), update(at(6, 0), "One."), ...Array.from({ length: 10 }, (_, i) => said(at(5, 50 - i), `T${String(i)}`, "Working.")), update(at(4, 0), "Two."), update(at(3, 0), "Three.")];
    const list = read(items({ entries: busy, seen: CAUGHT, lines: true }));
    expect(SEEN_ROWS).toBe(8);
    expect(list).toEqual(["head", "seen One.", ...Array.from({ length: 7 }, (_, i) => `said T${String(i)}: Working.`), "earlier"]);
    // Opened, the rest is under the fold in its place.
    expect(read(items({ entries: busy, seen: CAUGHT, lines: true, earlier: true })).slice(-6)).toEqual(["earlier", "said T7: Working.", "said T8: Working.", "said T9: Working.", "seen Two.", "seen Three."]);
  });

  it("reads the newest five and leaves four older unseen: the four above the rule, the rule with no time, the five under it", () => {
    // He read the newest five updates one by one last night; the four before them were never on screen.
    const five = [at(5, 15), at(3, 40), at(0, 20), at(23, 5, true), at(22, 30, true)];
    const older = [20, 15, 10, 5].map((m) => update(at(21, m, true), `Older ${String(m)}.`));
    const entries = [update(HEAD, "head"), ...five.map((t, i) => update(t, `Read ${String(i)}.`)), ...older];
    const seen: FeedSeen = { at: at(21, 0, true), lookedAt: at(6, 0), also: [HEAD, ...five] };
    const list = read(items({ entries, seen, earlier: true }));
    const rule = list.indexOf("rule");
    expect(list.slice(0, rule)).toEqual(["head", "day Yesterday", "NEW Older 20.", "NEW Older 15.", "NEW Older 10.", "NEW Older 5."]);
    expect(items({ entries, seen }).find((i) => i.kind === "rule")).toMatchObject({ lookedAt: 0, never: false });
    // Under it, what he read, in Earlier updates: a "Today" heading follows the rule after the Yesterday rows above it.
    expect(list.slice(rule)).toEqual(["rule", "earlier", "day Today", "seen Read 0.", "seen Read 1.", "seen Read 2.", "day Yesterday", "seen Read 3.", "seen Read 4."]);
    expect(unseenCount(entries, HEAD, seen)).toBe(4);
  });

  it("an update he read stands under the rule though an older one he has not reached stands above it", () => {
    const seen: FeedSeen = { at: SEEN.at, lookedAt: SEEN.lookedAt, also: [at(3, 40)] };
    const list = read(items({ seen, earlier: true }));
    expect(list.indexOf("NEW Sync broke; a new thread is fixing it.")).toBeLessThan(list.indexOf("rule"));
    expect(list.indexOf("NEW Offline reading is done.")).toBeLessThan(list.indexOf("rule"));
    expect(list.indexOf("seen The outbox is done.")).toBeGreaterThan(list.indexOf("rule"));
    expect(list).not.toContain("NEW The outbox is done.");
  });

  it("his messages and the threads' lines stand above the rule when they came after his last look, by the later of the mark's times", () => {
    const lineAt = at(6, 58);
    // His mark's `at` is old, but he looked after the line: it is under the rule with what he has seen.
    const lookedSince: FeedSeen = { at: SEEN.at, lookedAt: at(7, 0) };
    expect(read(items({ seen: lookedSince, lines: true, earlier: true })).indexOf("said Two-device edits: Found why the second edit wins.")).toBeGreaterThan(read(items({ seen: lookedSince, lines: true, earlier: true })).indexOf("rule"));
    // He looked before it: above the rule.
    const lookedBefore: FeedSeen = { at: SEEN.at, lookedAt: lineAt - 60_000 };
    expect(read(items({ seen: lookedBefore, lines: true })).indexOf("said Two-device edits: Found why the second edit wins.")).toBeLessThan(read(items({ seen: lookedBefore, lines: true })).indexOf("rule"));
  });

  it("the rule says New to you only when he has never looked, and names no time after a look that missed what is above it", () => {
    const ruleWith = (seen: FeedSeen) => items({ seen }).find((i) => i.kind === "rule") as Extract<AccountItem, { kind: "rule" }>;
    expect(ruleWith({ at: SEEN.at, lookedAt: 0 })).toMatchObject({ lookedAt: 0, never: true });
    expect(ruleWith({ at: SEEN.at, lookedAt: at(4, 0) })).toMatchObject({ lookedAt: 0, never: false });
    expect(ruleWith({ at: SEEN.at, lookedAt: SEEN.lookedAt })).toMatchObject({ lookedAt: SEEN.lookedAt, never: false });
  });

  it("on a host that keeps no mark reads nothing as unseen, draws no rule, and lists the newest three as seen above the fold", () => {
    expect(read(items({ seen: null }))).toEqual(["head", "seen Sync broke; a new thread is fixing it.", "seen The outbox is done.", "seen Offline reading is done.", "earlier"]);
    expect(read(items({ seen: null, earlier: true })).slice(5)).toEqual(["day Yesterday", "seen Started the six threads.", "you Go. Use Opus for the reviews.", "seen The plan is written."]);
  });

  it("is no section with nothing to show, and keeps its heading while the entries hold a thread line though none is listed", () => {
    expect(items({ entries: [], headAt: null })).toEqual([]);
    expect(items({ entries: [update(HEAD, "head")], seen: CAUGHT })).toEqual([]);
    // Lines off, no update but the head's: the heading's press is the one way to the line, so it stays.
    const lineOnly = [update(HEAD, "head"), said(at(7, 1), "Outbox", "Sending the held mail.")];
    expect(read(items({ entries: lineOnly, seen: CAUGHT }))).toEqual(["head"]);
    expect(read(items({ entries: lineOnly, seen: CAUGHT, lines: true }))).toEqual(["head", "said Outbox: Sending the held mail."]);
    // A thread starting is no line: it holds no heading.
    expect(items({ entries: [update(HEAD, "head"), { kind: "started", at: at(7, 1), title: "Outbox", sessionId: "s-Outbox" }], seen: CAUGHT })).toEqual([]);
  });

  it("the rule says the day of his last look in words and carries no time of its own", () => {
    const ruleOf = (lookedAt: number, seenAt = SEEN.at) => items({ seen: { at: seenAt, lookedAt } }).find((i) => i.kind === "rule") as Extract<AccountItem, { kind: "rule" }>;
    // Today, before the oldest unseen update (0:20 AM): the time alone.
    expect(ruleOf(at(0, 10), at(0, 10))).toMatchObject({ lookedAt: at(0, 10), day: "" });
    expect(ruleOf(at(22, 41, true)).day).toBe("yesterday");
    expect(ruleOf(new Date(2026, 11, 4, 22, 41).getTime()).day).toBe("Fri, Dec 4");
    // Five unseen (the head's among them): the rule offers Summarize too, and still no time of its own.
    expect(Object.keys(ruleOf(at(6, 0))).sort()).toEqual(["day", "key", "kind", "lookedAt", "never", "newest", "summarize"]);
    // Never looked: no day.
    expect(ruleOf(0)).toMatchObject({ lookedAt: 0, never: true, day: "" });
    // A look since the oldest unseen update (it was never on screen): no time to name, so New to you.
    expect(ruleOf(at(1, 0))).toMatchObject({ lookedAt: 0, never: false, day: "" });
    expect(ruleOf(at(23, 6, true))).toMatchObject({ lookedAt: 0 });
    // A look just before it still names its time.
    expect(ruleOf(at(23, 4, true))).toMatchObject({ lookedAt: at(23, 4, true), day: "yesterday" });
  });

  it("with older pages short of what he has seen, offers the press that loads them above the rule, and none inside Earlier", () => {
    // The pages held stop before his mark: nothing he has seen is here yet.
    const short = NIGHT.filter((e) => e.at > SEEN.at);
    expect(read(items({ entries: short, hasOlder: true, reached: false }))).toEqual(["head", "NEW Sync broke; a new thread is fixing it.", "NEW The outbox is done.", "NEW Offline reading is done.", "day Yesterday", "NEW Started the six threads.", "older unseen", "rule"]);
    expect(items({ entries: short, hasOlder: true, reached: false }).find((i) => i.kind === "older")).toEqual({ kind: "older", key: "a:older:unseen", busy: false, unseen: true });
    // With what he has seen behind Earlier, opened: the one press is still the unseen one above the rule.
    expect(read(items({ hasOlder: true, reached: false, earlier: true })).filter((l) => l.startsWith("older"))).toEqual(["older unseen"]);
    // Reached: the press is the history's again, inside Earlier.
    expect(read(items({ hasOlder: true, reached: true, earlier: true })).filter((l) => l.startsWith("older"))).toEqual(["older"]);
    // A host that keeps no mark: no gap is known, and the press is the history's, inside Earlier.
    expect(read(items({ seen: null, hasOlder: true, reached: false, earlier: true })).filter((l) => l.startsWith("older"))).toEqual(["older"]);
  });

  it("with everything held seen but the pages short of the mark, still offers the loader above a rule that claims no time", () => {
    // Every update held is newer than his mark and was read one by one; what lies between them and the mark is on the host.
    const held = NIGHT.filter((e) => e.at > SEEN.at);
    const seen: FeedSeen = { at: SEEN.at, lookedAt: at(6, 0), also: updateTimes(held, HEAD) };
    const list = items({ entries: held, seen, hasOlder: true, reached: false });
    expect(read(list)).toEqual(["head", "older unseen", "rule", "earlier"]);
    expect(list.find((i) => i.kind === "rule")).toMatchObject({ lookedAt: 0, never: false });
    // Nothing seen is listed at rest outside the fold, and the fold says it holds what was seen.
    expect(list.find((i) => i.kind === "earlier")).toEqual({ kind: "earlier", key: "a:earlier", open: false, seen: true });
    // A mark that says he never looked: the rule says so.
    expect(items({ entries: held, seen: { ...seen, lookedAt: 0 }, hasOlder: true, reached: false }).find((i) => i.kind === "rule")).toMatchObject({ lookedAt: 0, never: true });
    // Reached: no gap, nothing unseen, so no rule, the newest three in view and the fold is Earlier updates again.
    const rest = items({ entries: held, seen, hasOlder: true, reached: true });
    expect(rest.some((i) => i.kind === "rule" || i.kind === "older")).toBe(false);
    expect(rest.find((i) => i.kind === "earlier")).toMatchObject({ seen: false });
  });

  it("the fold under the rule holds seen updates; at rest it holds earlier ones", () => {
    // The reviewer's case: the newest five read one by one, the four oldest of nine still unseen.
    const nine = [update(HEAD, "head"), ...Array.from({ length: 9 }, (_, i) => update(at(6, 40 - i * 5), `Update ${String(i)}`))];
    const fiveNewest = Array.from({ length: 5 }, (_, i) => at(6, 40 - i * 5));
    const split = items({ entries: nine, seen: { at: SEEN.at, lookedAt: at(6, 45), also: [HEAD, ...fiveNewest] } });
    expect(read(split).filter((l) => l.startsWith("NEW"))).toEqual(["NEW Update 5", "NEW Update 6", "NEW Update 7", "NEW Update 8"]);
    expect(split.find((i) => i.kind === "earlier")).toMatchObject({ seen: true });
    // At rest: everything seen, the newest three in view, the rest Earlier updates.
    expect(items({ entries: nine, seen: CAUGHT }).find((i) => i.kind === "earlier")).toMatchObject({ seen: false });
  });

  it("leaves the head's own update out by its time, and by its words too when they are given", () => {
    // An old pair: two posts of one time, the head showing the second.
    const pair = [update(HEAD, "The first of the pair."), update(HEAD, "The second of the pair."), update(at(5, 15), "Sync broke.")];
    const listed = (headLine?: string) => read(items({ entries: pair, seen: CAUGHT, headLine })).filter((l) => l.startsWith("seen"));
    expect(listed("The second of the pair.")).toEqual(["seen The first of the pair.", "seen Sync broke."]);
    // Without the head's words, both go by the time.
    expect(listed(undefined)).toEqual(["seen Sync broke."]);
    // The head's words with a single post of that time: left out as before.
    expect(read(items({ seen: CAUGHT, headLine: "Offline reading and the outbox work on the phone." }))).not.toContain("seen Offline reading and the outbox work on the phone.");
  });

  it("puts the unseen Older after the N more fold, and only once that fold is open", () => {
    const many = [update(HEAD, "head"), ...Array.from({ length: 8 }, (_, i) => update(at(6, 40 - i), `Update ${String(i)}`))];
    expect(read(items({ entries: many, hasOlder: true, reached: false }))).toEqual(["head", ...Array.from({ length: UNSEEN_SHOWN }, (_, i) => `NEW Update ${String(i)}`), "more 3", "rule"]);
    expect(read(items({ entries: many, hasOlder: true, reached: false, more: true })).slice(-3)).toEqual(["NEW Update 7", "older unseen", "rule"]);
  });

  it("reads entries that come out of order as if they were newest first", () => {
    const shuffled = [...NIGHT].reverse();
    expect(read(items({ entries: shuffled, lines: true, earlier: true }))).toEqual(read(items({ lines: true, earlier: true })));
  });

  it("a press for thread lines opens the fold that holds the newest line when no line would show outside one", () => {
    const old = [update(HEAD, "head"), update(at(5, 15), "Sync broke."), said(at(22, 35, true), "iPad layout", "Portrait is next.")];
    // Something unseen: what he has seen, the line among it, is all behind Earlier updates.
    expect(linesWant(input({ entries: old }))).toEqual({ earlier: true });
    expect(linesWant(input({ entries: old, earlier: true }))).toBeNull();
    // A line above the fold: the press shows it there.
    expect(linesWant(input({ entries: [...old, said(at(6, 0), "Outbox", "Sending.")] }))).toBeNull();
    // No line at all: nothing to open for.
    expect(linesWant(input({ entries: old.slice(0, 2) }))).toBeNull();
  });

  it("a press for thread lines opens N more when the newest line is behind it, before Earlier updates", () => {
    // Eight unseen updates: the oldest three fold behind "3 more", and the one line lies among them.
    const many = [update(HEAD, "head"), ...Array.from({ length: 8 }, (_, i) => update(at(6, 40 - i), `Update ${String(i)}`)), said(at(6, 32, false) + 30_000, "Outbox", "Sending.")];
    expect(read(items({ entries: many })).filter((l) => l.startsWith("more"))).toEqual(["more 3"]);
    expect(linesWant(input({ entries: many }))).toEqual({ more: true });
    expect(linesWant(input({ entries: many, more: true }))).toBeNull();
  });


  it("says a first read and a failed one", () => {
    expect(read(items({ loading: true }))).toEqual(["head", "loading"]);
    expect(items({ loading: true, headAt: null })).toEqual([]);
    expect(read(items({ failed: true }))).toEqual(["head", "failed"]);
  });

  it("counts what he has not seen, and names the newest update", () => {
    expect(unseenCount(NIGHT, HEAD, SEEN)).toBe(5);
    expect(unseenCount(NIGHT, HEAD, { at: HEAD })).toBe(0);
    expect(unseenCount(NIGHT, HEAD, null)).toBe(0);
    expect(newestUpdate(NIGHT, null)).toBe(HEAD);
    expect(newestUpdate([], null)).toBe(0);
  });

  it("names every update's time once, the head's among them, and none with no words", () => {
    expect(updateTimes(NIGHT, HEAD).sort((a, b) => a - b)).toEqual([at(22, 30, true), at(23, 5, true), at(0, 20), at(3, 40), at(5, 15), HEAD]);
    expect(updateTimes([update(at(1, 0), " ")], null)).toEqual([]);
    expect(updateTimes([], HEAD)).toEqual([HEAD]);
  });
});

describe("his own messages hidden", () => {
  const you = (time: number, text: string): TimelineEntry => ({ kind: "message", at: time, text, seq: 1 });
  const hidden = (over: Partial<AccountInput> = {}): AccountItem[] => items({ messages: false, ...over });

  it("lists them unless he hides them, and the heading says which", () => {
    expect(items().find((i) => i.kind === "head")).toMatchObject({ messages: true });
    expect(hidden().find((i) => i.kind === "head")).toMatchObject({ messages: false });
    expect(read(items({ earlier: true }))).toContain("you Go. Use Opus for the reviews.");
    expect(read(hidden({ earlier: true })).some((row) => row.startsWith("you "))).toBe(false);
  });

  it("leaves every other row, the rule and the folds as they were, in Seen updates and with the threads' lines on", () => {
    const without = (rows: string[]): string[] => rows.filter((row) => !row.startsWith("you "));
    for (const over of [{}, { earlier: true }, { lines: true }, { lines: true, earlier: true }, { seen: null, earlier: true }, { seen: CAUGHT, earlier: true }] satisfies Partial<AccountInput>[]) {
      expect(read(hidden(over))).toEqual(without(read(items(over))));
    }
    // The rule still says when he last looked and names the newest update.
    expect(hidden().find((i) => i.kind === "rule")).toEqual(items().find((i) => i.kind === "rule"));
  });

  it("draws no day heading for a day whose only rows were his messages, and keeps one whose first row was his", () => {
    const entries = [update(HEAD, "head"), update(at(5, 0), "Today's update."), you(at(23, 50, true), "Night note."), update(at(23, 0, true), "Late update."), you(new Date(2026, 11, 5, 9, 0).getTime(), "Two days back.")];
    const all = read(items({ entries, seen: null, earlier: true }));
    expect(all).toEqual(["head", "seen Today's update.", "day Yesterday", "you Night note.", "seen Late update.", "day Sat, Dec 5", "you Two days back."]);
    // Yesterday keeps its heading over the update that is left; Saturday, his message's alone, has none.
    expect(read(hidden({ entries, seen: null, earlier: true }))).toEqual(["head", "seen Today's update.", "day Yesterday", "seen Late update."]);
  });

  it("counts the folds without them: a fold that held only his messages is gone, and N more counts updates alone", () => {
    // Seen: three shown, then a fold whose one row is his message.
    const entries = [update(HEAD, "head"), update(at(5, 0), "One."), update(at(4, 0), "Two."), update(at(3, 0), "Three."), ...Array.from({ length: SEEN_ROWS }, (_, i) => you(at(2, 30 - i), `Note ${String(i)}.`))];
    expect(read(items({ entries, seen: null })).at(-1)).toBe("earlier");
    expect(read(hidden({ entries, seen: null }))).toEqual(["head", "seen One.", "seen Two.", "seen Three."]);
    // Unseen: his messages among them take no place in the newest five nor in the count behind them.
    const many = [update(HEAD, "head"), ...Array.from({ length: UNSEEN_SHOWN + 2 }, (_, i) => [update(at(6, 40 - i * 2), `U${String(i)}`), you(at(6, 39 - i * 2), `Y${String(i)}`)]).flat()];
    const more = hidden({ entries: many }).find((i) => i.kind === "more");
    expect(more).toMatchObject({ count: 2 });
    expect(read(hidden({ entries: many, more: true })).filter((row) => row.startsWith("NEW "))).toHaveLength(UNSEEN_SHOWN + 2);
  });

  it("a message newer than his last look draws no rule by itself, and says nothing of what is hidden", () => {
    const entries = [update(HEAD, "head"), you(at(7, 5), "Ship it.")];
    expect(read(items({ entries, seen: CAUGHT }))).toContain("you Ship it.");
    // Nothing else to list: the heading stands alone, since its menu is the way to show them again.
    const rows = hidden({ entries, seen: CAUGHT });
    expect(read(rows)).toEqual(["head"]);
    expect(JSON.stringify(rows)).not.toMatch(/hidden|Ship it/);
    // With no message at all the section is no section, as before.
    expect(hidden({ entries: [update(HEAD, "head")], seen: CAUGHT })).toEqual([]);
    // A message of no words holds no heading.
    expect(hidden({ entries: [update(HEAD, "head"), you(at(7, 5), "  ")], seen: CAUGHT })).toEqual([]);
  });
});

describe("a summary", () => {
  /** The summary he asked for is the head; it covers everything up to 6:00 AM. */
  const SUM = at(7, 5);
  const THROUGH = at(6, 0);
  const SUMMED: TimelineEntry[] = [
    { kind: "status", at: SUM, text: "Four threads landed; sync is fixed and the outbox ships.", summary: { through: THROUGH, count: 4 } },
    update(at(6, 30), "Arrived while it wrote."),
    said(at(6, 10), "Outbox", "Sending."),
    update(THROUGH, "The sync fix landed."),
    said(at(5, 30), "Inbox", "Writing tests."),
    { kind: "message", at: at(5, 0), text: "Keep going.", seq: 20 },
    { kind: "status", at: at(3, 0), text: "Two threads are done.", summary: { through: at(1, 0), count: 2 } },
    update(at(1, 0), "Offline reading is done."),
    update(at(23, 0, true), "Started the six threads."),
  ];
  const summed = (over: Partial<AccountInput> = {}): AccountItem[] => items({ entries: SUMMED, headAt: SUM, summary: { through: THROUGH }, ...over });
  /** Rows by kind and words, without the weight: where each stands, not how it reads. */
  const plain = (list: AccountItem[]): string[] => read(list).map((row) => row.replace(/^(NEW|seen) /, "update "));
  const ruleIn = (list: AccountItem[]) => list.find((i) => i.kind === "rule") as Extract<AccountItem, { kind: "rule" }> | undefined;

  it("archives what it covers: updates, thread lines and his messages are only in the open fold, in order under their days", () => {
    const list = summed({ lines: true, earlier: true });
    expect(plain(list)).toEqual([
      "head",
      "update Arrived while it wrote.",
      "said Outbox: Sending.",
      "rule",
      "earlier",
      "update The sync fix landed.",
      "said Inbox: Writing tests.",
      "you Keep going.",
      "update Two threads are done.",
      "update Offline reading is done.",
      "day Yesterday",
      "update Started the six threads.",
    ]);
    // The fold under the rule says it holds what was seen.
    expect(list.find((i) => i.kind === "earlier")).toMatchObject({ seen: true });
    // Folded, none of it is drawn; his message is newer than his last look, yet archived it is not above the rule.
    expect(plain(summed({ lines: true }))).toEqual(["head", "update Arrived while it wrote.", "said Outbox: Sending.", "rule", "earlier"]);
    // The older summary stands among the updates it once covered, and says what it is; the others say nothing.
    expect(list.find((i) => i.kind === "update" && i.text === "Two threads are done.")).toMatchObject({ summary: true });
    expect(list.filter((i) => i.kind === "update" && "summary" in i)).toHaveLength(1);
  });

  it("an archived update reads seen in the fold, whatever mark the visit draws from", () => {
    const rows = read(summed({ earlier: true })).filter((row) => /^(NEW|seen) /.test(row));
    expect(rows).toEqual(["NEW Arrived while it wrote.", "seen The sync fix landed.", "seen Two threads are done.", "seen Offline reading is done.", "seen Started the six threads."]);
  });

  it("at rest with nothing unseen keeps nothing archived in view, and the fold line stands", () => {
    const rest = summed({ seen: { at: SUM, lookedAt: NOW }, lines: true });
    expect(read(rest)).toEqual(["head", "seen Arrived while it wrote.", "said Outbox: Sending.", "earlier"]);
    expect(rest.find((i) => i.kind === "earlier")).toMatchObject({ seen: false, open: false });
    expect(ruleIn(rest)).toBeUndefined();
    // Lines off: the one update after the summary's edge, then the fold, though SEEN_SHOWN would keep three.
    expect(read(summed({ seen: { at: SUM, lookedAt: NOW } }))).toEqual(["head", "seen Arrived while it wrote.", "earlier"]);
    // Opened, the archive is behind it in its place.
    expect(plain(summed({ seen: { at: SUM, lookedAt: NOW }, earlier: true })).slice(3)).toEqual(["update The sync fix landed.", "you Keep going.", "update Two threads are done.", "update Offline reading is done.", "day Yesterday", "update Started the six threads."]);
  });

  it("with the visit's mark older than its edge, nothing archived reads unseen above the rule nor counts toward Summarize", () => {
    const list = summed();
    const rule = list.indexOf(ruleIn(list)!);
    // Above the rule only the update that came after the edge, and it alone reads unseen there.
    expect(read(list.slice(0, rule))).toEqual(["head", "NEW Arrived while it wrote."]);
    // The head's and that one: two unseen, so no Summarize, though the mark leaves six unseen without the archive.
    expect(ruleIn(list)?.summarize).toBeUndefined();
    expect(ruleIn(summed({ summary: null }))?.summarize).toBe(true);
    // The rule's time is said of the oldest unseen update that is not archived: a look before it still names it.
    expect(ruleIn(summed({ seen: { at: SEEN.at, lookedAt: at(6, 20) } }))).toMatchObject({ lookedAt: at(6, 20) });
  });

  it("an update later than the edge, which came while the master wrote, stays out of the archive", () => {
    const list = summed({ seen: { at: SUM, lookedAt: NOW } });
    expect(list.find((i) => i.kind === "update" && i.text === "Arrived while it wrote.")).toBeDefined();
    // Unseen, it stands above the rule.
    const seen: FeedSeen = { at: SEEN.at, lookedAt: SEEN.lookedAt, also: [SUM] };
    expect(read(summed({ seen }))).toEqual(["head", "NEW Arrived while it wrote.", "rule", "earlier"]);
  });

  it("offers Summarize at more than two unseen, the head's counted: not at two, at three", () => {
    const head = update(HEAD, "head");
    const two = [head, update(at(5, 0), "One.")];
    const three = [head, update(at(5, 0), "One."), update(at(4, 0), "Two.")];
    expect(unseenCount(two, HEAD, SEEN)).toBe(2);
    expect(ruleIn(items({ entries: two }))?.summarize).toBeUndefined();
    expect(unseenCount(three, HEAD, SEEN)).toBe(3);
    expect(ruleIn(items({ entries: three }))).toMatchObject({ summarize: true });
    // The head seen, three others unseen: three still.
    const four = [...three, update(at(3, 0), "Three.")];
    expect(ruleIn(items({ entries: four, seen: { ...SEEN, also: [HEAD] } }))).toMatchObject({ summarize: true });
    expect(ruleIn(items({ entries: three, seen: { ...SEEN, also: [HEAD] } }))?.summarize).toBeUndefined();
  });

  it("keeps Summarize, busy, while the master writes, though fewer are unseen", () => {
    const asking = { through: 0, asking: { at: at(7, 0), until: at(7, 10) } };
    const two = [update(HEAD, "head"), update(at(5, 0), "One.")];
    expect(ruleIn(items({ entries: two, summary: asking }))).toMatchObject({ summarize: true, summarizing: true });
    // Not asked: two unseen offer nothing.
    expect(ruleIn(items({ entries: two, summary: { through: 0 } }))).not.toHaveProperty("summarize");
    expect(ruleIn(items({ entries: two, summary: { through: 0 } }))).not.toHaveProperty("summarizing");
    // The head's alone unseen: no rule, so no press, as with nothing unseen (below).
    expect(ruleIn(items({ entries: [update(HEAD, "head"), update(at(22, 30, true), "Seen.")], summary: asking }))).toBeUndefined();
  });

  // The question: he marks everything seen while the master writes. With nothing unseen and no gap there is no rule,
  // so neither Summarize nor its busy state is drawn until the summary lands and draws one again.
  it("with nothing unseen while the master writes, draws no rule, so no busy press", () => {
    const asking = { through: 0, asking: { at: at(7, 0), until: at(7, 10) } };
    const list = items({ seen: CAUGHT, summary: asking });
    expect(ruleIn(list)).toBeUndefined();
    expect(list.some((i) => i.kind === "rule" && !!i.summarizing)).toBe(false);
  });

  it("with no summary, or one at 0, changes nothing", () => {
    for (const over of [{}, { earlier: true }, { lines: true }, { lines: true, earlier: true }, { seen: CAUGHT, earlier: true }, { seen: CAUGHT, lines: true }, { seen: null, earlier: true }, { hasOlder: true, reached: false }] satisfies Partial<AccountInput>[]) {
      const base = items(over);
      expect(items({ ...over, summary: null })).toEqual(base);
      expect(items({ ...over, summary: { through: 0 } })).toEqual(base);
    }
    expect(read(items({ summary: { through: 0 } }))).toEqual(["head", "NEW Sync broke; a new thread is fixing it.", "NEW The outbox is done.", "NEW Offline reading is done.", "day Yesterday", "NEW Started the six threads.", "rule", "earlier"]);
  });

  it("archives a line at its edge, and not one a millisecond after it", () => {
    const entries = [update(HEAD, "head"), update(at(5, 0), "At the edge.")];
    // Archived, it is seen: the head's update alone is unseen, so no rule, and the archive is behind Earlier updates.
    expect(read(items({ entries, summary: { through: at(5, 0) } }))).toEqual(["head", "earlier"]);
    expect(read(items({ entries, summary: { through: at(5, 0) - 1 } }))).toEqual(["head", "NEW At the edge.", "rule"]);
  });
});

describe("a line under the updates", () => {
  const line = (e: Partial<TimelineEntry> & Pick<TimelineEntry, "kind">) => {
    const s = saidOf({ at: 1, ...e } as TimelineEntry);
    return s ? [s.who, s.text, s.mark] : null;
  };
  it("is a thread's own words under its name, or what happened as a plain sentence that names the thread", () => {
    expect(line({ kind: "thread-status", title: "Outbox", text: "A held message sends itself." })).toEqual(["Outbox", "A held message sends itself.", null]);
    expect(line({ kind: "decision", title: "Outbox", text: "Used tabs." })).toEqual(["Outbox", "Decided: Used tabs.", null]);
    expect(line({ kind: "landed", title: "Outbox" })).toEqual(["", "Outbox is done and merged", "done"]);
    expect(line({ kind: "errored", title: "Inbox", text: "Ended its turn without finishing." })).toEqual(["", "Inbox failed: Ended its turn without finishing", "failed"]);
    expect(line({ kind: "limited", title: "Inbox", text: "Personal hit its 5-hour limit" })).toEqual(["", "Inbox stopped on a usage limit", "limit"]);
  });
  it("says a step's end in words, and nothing of its start; the stored Gate is Tests", () => {
    expect(line({ kind: "step", title: "Gate", stepStatus: "passed", text: "passed in 4m 12s" })).toEqual(["", "Tests passed in 4m 12s", "done"]);
    expect(line({ kind: "step", title: "Gate", stepStatus: "failed", text: "typecheck: src/rail.ts(4,2) error TS2322" })).toEqual(["", "Tests failed in typecheck", "failed"]);
    // The tests failing in the tests is said once.
    expect(line({ kind: "step", title: "Gate", stepStatus: "failed", text: "vitest: src/total.test.ts > rounds the total" })).toEqual(["", "Tests failed", "failed"]);
    // A step he named keeps its name, and its part said in full.
    expect(line({ kind: "step", title: "Checks", stepStatus: "failed", text: "vitest: src/total.test.ts > rounds the total" })).toEqual(["", "Checks failed in the tests", "failed"]);
    expect(line({ kind: "step", title: "Screenshot pass", stepStatus: "failed", text: "error: 2 screens differ." })).toEqual(["", "Screenshot pass failed: 2 screens differ", "failed"]);
    expect(line({ kind: "step", title: "Gate", stepStatus: "running", text: "queued" })).toBeNull();
  });
  it("says a moved time on this device's clock with why it moved: a thread's under its name, the batch's as a sentence", () => {
    const HOUR = 3_600_000;
    // Three in the afternoon on this machine's own clock, whatever its zone: 18 hours on is the next morning there.
    const moved = new Date(2026, 11, 7, 15, 0).getTime();
    const of = (e: Partial<TimelineEntry>) => {
      const s = saidOf({ kind: "eta", at: moved, ...e } as TimelineEntry, moved + 30 * HOUR);
      return s ? [s.who, s.text, s.mark, s.sessionId] : null;
    };
    const thread = of({ sessionId: "o", title: "Outbox", eta: moved + HOUR, was: moved + HOUR / 2, why: "gate-failed", text: "a check failed before merge" })!;
    expect(thread[0]).toBe("Outbox");
    expect(thread[1]).toMatch(/^Now about \d{1,2}:\d\d [AP]M: a check failed before merge$/);
    expect(thread.slice(2)).toEqual([null, "o"]);
    // The batch's own names no thread; with no known cause the time before is said.
    expect(of({ eta: moved + HOUR, was: moved + HOUR / 2 })![1]).toMatch(/^The batch is now due about \d{1,2}:\d\d [AP]M \(was \d{1,2}:\d\d [AP]M\)$/);
    expect(of({ eta: moved + HOUR, was: moved + HOUR / 2 })![0]).toBe("");
    // Said as it stood when it moved, another day by its weekday, which reads right whenever the line is read.
    expect(of({ sessionId: "o", title: "Outbox", eta: moved + 18 * HOUR, why: "more-work" })![1]).toMatch(/^Now about (Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2}(:\d\d)? [AP]M: work was added$/);
    // A cause the host named is said before the older reason: the threads added, by count.
    expect(of({ eta: moved + HOUR, was: moved + HOUR / 2, why: "more-work", text: "work was added", cause: { kind: "threads-added", count: 3 } })![1]).toMatch(/^The batch is now due about \d{1,2}:\d\d [AP]M: 3 threads were added$/);
    expect(of({ sessionId: "o", title: "Outbox", eta: moved + HOUR, why: "review-round", cause: { kind: "round-failed", round: 2, score: 6 } })![1]).toMatch(/^Now about \d{1,2}:\d\d [AP]M: review round 2 needs fixes \(6\/10\)$/);
    // An entry with no time says nothing.
    expect(of({ sessionId: "o", title: "Outbox", text: "it moved" })).toBeNull();
  });
  it("reads a kind it does not know by its title and text, and leaves out what is no line", () => {
    expect(line({ kind: "later" as TimelineEntry["kind"], title: "Outbox", text: "Something new" })).toEqual(["Outbox", "Something new", null]);
    for (const kind of ["status", "message", "started", "away"] as const) expect(line({ kind, title: "x", text: "y" })).toBeNull();
    expect(line({ kind: "thread-status", title: "Outbox", text: " " })).toBeNull();
  });
});

describe("a row's time", () => {
  const AT = new Date(2026, 11, 6, 22, 41).getTime();
  const MIN = 60_000;
  it("is how long ago under an hour and the clock time after", () => {
    expect(stampWords(AT, AT)).toBe("just now");
    expect(stampWords(AT, AT + 59_000)).toBe("just now");
    expect(stampWords(AT, AT + MIN)).toBe("1 min ago");
    expect(stampWords(AT, AT + 59 * MIN + 59_999)).toBe("59 min ago");
    expect(stampWords(AT, AT + 60 * MIN)).toBe("10:41 PM");
    expect(stampWords(AT, AT + 26 * 60 * MIN)).toBe("10:41 PM");
    expect(stampWords(AT, AT - 5 * MIN)).toBe("just now");
  });
});

describe("an entry's row", () => {
  const AT = new Date(2026, 11, 6, 22, 41).getTime();
  const input = (entries: TimelineEntry[], lines = true): AccountInput => ({ entries, headAt: null, seen: null, now: AT + 60_000, lines, earlier: true, more: true, hasOlder: false, busy: false });
  const kinds = (items: AccountItem[]) => items.filter((i): i is Extract<AccountItem, { kind: "update" | "said" | "you" }> => i.kind === "update" || i.kind === "said" || i.kind === "you");

  it("rides the master's update, his message and a thread's own post or decision, and no fact that has none", () => {
    const rows = kinds(
      accountItems(
        input([
          { kind: "status", at: AT + 5, text: "Search landed.", seq: 300 },
          { kind: "thread-status", at: AT + 4, sessionId: "c1", title: "Search", text: "Wiring the box", seq: 88 },
          { kind: "decision", at: AT + 3, sessionId: "c1", title: "Search", text: "Kept the old index", seq: 80 },
          { kind: "landed", at: AT + 2, sessionId: "c1", title: "Search", seq: 79 },
          { kind: "message", at: AT + 1, text: "Go", seq: 12 },
          { kind: "status", at: AT, text: "Started." },
        ]),
      ),
    );
    expect(rows.map((r) => [r.kind, "seq" in r ? r.seq : undefined])).toEqual([
      ["update", 300],
      ["said", 88],
      ["said", 80],
      // A landing is no row of the thread's own words: the thread opens as it stands.
      ["said", undefined],
      ["you", 12],
      // An update from a host that sends no row: plain.
      ["update", undefined],
    ]);
  });
});

describe("a refresh that failed after a good read", () => {
  it("keeps every row and stands one red line under the heading, on a live link alone (the caller's `stale`)", () => {
    const kept = items();
    const marked = items({ stale: true });
    expect(marked[0]!.kind).toBe("head");
    expect(marked[1]).toEqual({ kind: "stale", key: "a:stale" });
    expect(marked.slice(2)).toEqual(kept.slice(1));
    expect(kept.some((item) => item.kind === "stale")).toBe(false);
  });

  // Round 5: a good read with nothing to list drew no section. A refresh that then fails brings the heading back to
  // carry the line and its Retry: what he is not shown may now be missing.
  it("brings the heading back to carry the line when the last good read had nothing to list", () => {
    expect(items({ entries: [], headAt: null, hasOlder: false })).toEqual([]);
    const marked = items({ stale: true, entries: [], headAt: null, hasOlder: false });
    expect(marked.map((item) => item.kind)).toEqual(["head", "stale"]);
  });
});

describe("a stretch of updates", () => {
  // A master that posts at nearly every reply: ten updates five minutes apart under the head's, all seen.
  const ten = (from = HEAD): TimelineEntry[] => Array.from({ length: 10 }, (_, i) => update(from - (i + 1) * 5 * 60_000, `Step ${String(i)}`));
  const rows = (list: AccountItem[]): string[] => list.map((i) => (i.kind === "stretch" ? `stretch ${String(i.count)}${i.open ? " open" : ""}` : i.kind === "update" ? `${i.unseen ? "NEW" : "seen"} ${i.text}` : i.kind));
  const fold = (list: AccountItem[]) => list.find((i) => i.kind === "stretch");
  const folding = (over: Partial<AccountInput>) => items({ foldStretches: true, ...over });

  it("keeps its newest in view and folds the rest under it, so the log at rest shows what the master said last", () => {
    expect(rows(folding({ entries: [update(HEAD, "head"), ...ten()], seen: CAUGHT }))).toEqual(["head", "seen Step 0", "stretch 9"]);
  });

  it("folds nothing in Classic, where foldStretches is absent: every update stands as before", () => {
    expect(items({ entries: [update(HEAD, "head"), ...ten()], seen: CAUGHT }).some((i) => i.kind === "stretch")).toBe(false);
  });

  it("opens in place, every update of it under its fold, and keeps its key as newer updates join", () => {
    const shut = fold(folding({ entries: [update(HEAD, "head"), ...ten()], seen: CAUGHT }))!;
    const open = folding({ entries: [update(HEAD, "head"), ...ten()], seen: CAUGHT, stretches: new Set([shut.key]) });
    expect(rows(open)).toEqual(["head", "seen Step 0", "stretch 9 open", ...Array.from({ length: 9 }, (_, i) => `seen Step ${String(i + 1)}`)]);
    // A new head: the old head's update joins the stretch as its newest, and the fold keeps the key he opened it by.
    const later = HEAD + 4 * 60_000;
    const grown = folding({ entries: [update(later, "newer"), update(HEAD, "head"), ...ten()], headAt: later, seen: { at: later, lookedAt: NOW } });
    expect(rows(grown).slice(0, 3)).toEqual(["head", "seen head", "stretch 10"]);
    expect(fold(grown)).toMatchObject({ key: shut.key, count: 10 });
  });

  it("past something listed between, its newest stands and the rest fold, but never to one", () => {
    const note: TimelineEntry = { kind: "message", at: HEAD - 2 * 60_000, text: "Keep going.", seq: 3 };
    expect(rows(folding({ entries: [update(HEAD, "head"), note, ...ten()], seen: CAUGHT }))).toEqual(["head", "you", "seen Step 0", "stretch 9"]);
    expect(rows(folding({ entries: [update(HEAD, "head"), note, ...ten().slice(0, 2)], seen: CAUGHT }))).toEqual(["head", "you", "seen Step 0", "seen Step 1"]);
  });

  it("takes in what the master said between its updates, as a master that posts at every reply leaves them", () => {
    // Each reply: what it said, then its update a minute later. Its question breaks the run: he answers it.
    const replies = ten().flatMap((u, i) => [u, { kind: "said", at: u.at - 60_000, text: `Reply ${String(i)}`, seq: 100 - i } as TimelineEntry]);
    const words = (list: AccountItem[]) => rows(list).map((r, i) => (list[i]!.kind === "log" ? `log ${(list[i] as { line: string }).line}` : r));
    expect(words(folding({ entries: [update(HEAD, "head"), ...replies], seen: CAUGHT }))).toEqual(["head", "seen Step 0", "stretch 19"]);
    const asked = { kind: "asked", at: HEAD - 2 * 60_000, text: "Which look?", requestId: "q1", seq: 200 } as TimelineEntry;
    expect(words(folding({ entries: [update(HEAD, "head"), asked, ...replies.slice(0, 4)], seen: CAUGHT }))).toEqual(["head", "log asked", "seen Step 0", "stretch 3"]);
  });

  it("folds two, never one", () => {
    expect(rows(folding({ entries: [update(HEAD, "head"), ...ten().slice(0, 2)], seen: CAUGHT }))).toEqual(["head", "seen Step 0", "seen Step 1"]);
    expect(rows(folding({ entries: [update(HEAD, "head"), ...ten().slice(0, 3)], seen: CAUGHT }))).toEqual(["head", "seen Step 0", "stretch 2"]);
  });

  it("ends at a quiet gap longer than STRETCH_GAP_MS: what is before it is a stretch of its own", () => {
    const before = ten(HEAD - 10 * 5 * 60_000 - STRETCH_GAP_MS - 60_000).slice(0, 4);
    const list = folding({ entries: [update(HEAD, "head"), ...ten().slice(0, 3), ...before], seen: CAUGHT });
    expect(rows(list)).toEqual(["head", "seen Step 0", "stretch 2", "seen Step 0", "stretch 3"]);
  });

  it("never folds what he has not seen, and leaves the split as it was", () => {
    const list = folding({ entries: [update(HEAD, "head"), ...ten().slice(0, 3)], seen: SEEN });
    expect(list.some((i) => i.kind === "stretch")).toBe(false);
    expect(rows(list).filter((r) => r.startsWith("NEW"))).toEqual(["NEW Step 0", "NEW Step 1", "NEW Step 2"]);
  });

  it("counts a fold as no row of what stays in view: what is older than it still shows its newest few", () => {
    const old = Array.from({ length: 4 }, (_, i) => update(HEAD - 3 * 3_600_000 - i * 3_600_000, `Old ${String(i)}`));
    expect(rows(folding({ entries: [update(HEAD, "head"), ...ten(), ...old], seen: CAUGHT }))).toEqual(["head", "seen Step 0", "stretch 9", "seen Old 0", "seen Old 1", "earlier"]);
  });

  it("says its count as what it folds: 4 before this", () => {
    expect(stretchWords(4)).toBe("4 before this");
  });
});

