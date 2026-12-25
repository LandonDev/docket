import { describe, expect, it } from "vitest";
import type { TellRow } from "@shared/work/tell";
import { carryLegacy, digestNotice, keepClock, listSections, marked, nameOf, nowToasts, onlyToday, openInterrupts, refusedLine, rowWhen, systemNotices, tellDetail, tellingOf, tellingsOf, unansweredLine } from "./notice";
import type { MergedDay } from "./store";

/** What the desktop shows of the digest, as rules over made-up rows. */

const at = (day: number, h: number, m = 0): number => new Date(2026, 10, day, h, m).getTime();
let n = 0;
const row = (over: Partial<TellRow> = {}): TellRow => ({
  id: `t${++n}`,
  host: "box",
  kind: "routines.done",
  group: "results",
  workspaceId: "ws",
  sector: "cosmic",
  title: "Morning summary",
  at: at(23, 9),
  how: "waiting",
  day: null,
  toldAt: null,
  ...over,
});
const day = (d: string, over: Partial<MergedDay> = {}): MergedDay => ({ day: d, madeAt: at(Number(d.slice(-2)), 8), seenAt: null, hosts: ["box"], ...over });

describe("the digest's notice", () => {
  it("is one line for every day he has not opened: the count and the jobs", () => {
    const view = {
      days: [day("2026-11-24"), day("2026-11-23", { seenAt: 5 })],
      rows: [row({ day: "2026-11-24", how: "digest" }), row({ day: "2026-11-24", how: "digest", sector: "purdue" }), row({ day: "2026-11-23", how: "digest", sector: "ref" }), row()],
    };
    const notice = digestNotice(view)!;
    expect(notice.line).toBe("Digest: 2 things in Cosmic and Purdue");
    expect(notice.days.map((d) => d.day)).toEqual(["2026-11-24"]);
  });
  it("covers several unseen days in one notice", () => {
    const view = { days: [day("2026-11-24"), day("2026-11-23")], rows: [row({ day: "2026-11-24", how: "digest" }), row({ day: "2026-11-23", how: "digest", sector: "ref" })] };
    expect(digestNotice(view)!.line).toBe("Digest: 2 things in Cosmic and Ref");
    expect(digestNotice(view)!.days).toHaveLength(2);
  });
  it("is gone once the day is seen anywhere, and says nothing of a day whose rows have all gone", () => {
    expect(digestNotice({ days: [day("2026-11-24", { seenAt: 9 })], rows: [row({ day: "2026-11-24", how: "digest" })] })).toBeNull();
    expect(digestNotice({ days: [day("2026-11-24")], rows: [] })).toBeNull();
    // one he was told of at once, before the day was made, is in the day's list, not in its count
    expect(digestNotice({ days: [day("2026-11-24")], rows: [row({ day: "2026-11-24", how: "now", toldAt: at(24, 7) })] })).toBeNull();
    expect(digestNotice({ days: [], rows: [row()] })).toBeNull();
  });
  it("keeps saying a thing that waited and whose clock came due after the day was made: the day is still not opened", () => {
    const waited = row({ day: "2026-11-24", how: "now", toldAt: at(24, 9), sector: "purdue" });
    expect(digestNotice({ days: [day("2026-11-24")], rows: [waited] })!.line).toBe("Digest: 1 thing in Purdue");
  });
  it("judges a row by when its own host made the day: a host that made it late told its rows before that", () => {
    // The box made the day at 8:00, the Mac at 8:20; the Mac told this at once at 8:10, before its own day.
    const days = [day("2026-11-24", { hosts: ["box", "mac"], madeBy: { box: at(24, 8), mac: at(24, 8, 20) } })];
    const told = { ...row({ day: "2026-11-24", how: "now", toldAt: at(24, 8, 10) }), environmentId: "mac" };
    expect(digestNotice({ days, rows: [told] })).toBeNull();
    expect(digestNotice({ days, rows: [{ ...told, environmentId: "box" }] })!.line).toBe("Digest: 1 thing in Cosmic");
  });
  it("opens Today only when the one unseen day is today: Today shows that day alone", () => {
    const now = at(24, 10);
    expect(onlyToday([day("2026-11-24")], now)).toBe(true);
    expect(onlyToday([day("2026-11-24"), day("2026-11-23")], now)).toBe(false);
    expect(onlyToday([day("2026-11-23")], now)).toBe(false);
    expect(onlyToday([], now)).toBe(false);
  });
});

describe("an interrupt", () => {
  const now = at(23, 12);
  it("is a toast while it is told, a day old at most, and not closed or opened here", () => {
    const a = row({ key: "prep:1", how: "now", toldAt: at(23, 11) });
    const b = row({ key: "clash:2", how: "now", toldAt: at(23, 10) });
    const old = row({ how: "now", toldAt: at(22, 9) });
    const view = { rows: [a, b, old, row()] };
    expect(openInterrupts(view, new Set(), now).map((r) => r.id)).toEqual([b.id, a.id]);
    expect(openInterrupts(view, new Set([tellingOf(a)]), now).map((r) => r.id)).toEqual([b.id]);
  });
  it("closed once, a new telling shows again: a send that fails a second time, a deadline brought forward", () => {
    const first = row({ key: `unsent:host:h1@${at(23, 10)}`, how: "now", toldAt: at(23, 10), by: at(23, 10) });
    const closed = new Set([tellingOf(first)]);
    expect(openInterrupts({ rows: [first] }, closed, now)).toEqual([]);
    const again = { ...first, key: `unsent:host:h1@${at(23, 11)}`, toldAt: at(23, 11, 30), by: at(23, 11) };
    expect(openInterrupts({ rows: [again] }, closed, now).map((r) => r.id)).toEqual([first.id]);
    const invite = row({ key: "held:lifeos:calendarOps:op1", how: "now", toldAt: at(23, 9), by: at(23, 15) });
    const sooner = { ...invite, toldAt: at(23, 11), by: at(23, 14) };
    expect(openInterrupts({ rows: [sooner] }, new Set([tellingOf(invite)]), now)).toHaveLength(1);
  });
  it("is the same telling unless its clock moved earlier, or it has one where the closed one had none", () => {
    const told = row({ key: "unsent:lifeos:outbox:ob1", how: "now", toldAt: at(23, 10), by: at(23, 10) });
    const marks = new Set([tellingOf(told)]);
    // a day old, its clock dropped: the same one
    expect(marked(marks, { ...told, by: undefined })).toBe(true);
    // a later clock: the same one (the host does not tell it again either)
    expect(marked(marks, { ...told, by: at(23, 12) })).toBe(true);
    // an earlier clock: new
    expect(marked(marks, { ...told, by: at(23, 9) })).toBe(false);
    // closed with no clock, told with one: new
    expect(marked(new Set([tellingOf({ ...told, by: undefined })]), told)).toBe(false);
  });
  it("carries forward a mark the release before saved, for the live row it names, in either old form", () => {
    const meeting = row({ key: "prep:ev1:1", how: "now", toldAt: at(23, 9), by: at(23, 14) });
    const message = row({ key: "messages:c1", how: "now", toldAt: at(23, 11) });
    // before round 3: key@toldAt; round 3: key@by. A new telling under the message's key (another toldAt) is not carried.
    expect(carryLegacy(new Set([`k:prep:ev1:1@${at(23, 9)}`, `k:messages:c1@${at(23, 8)}`]), [meeting, message])).toEqual([tellingOf(meeting)]);
    expect(carryLegacy(new Set([`k:prep:ev1:1@${at(23, 14)}`]), [meeting])).toEqual([tellingOf(meeting)]);
  });
  it("names a row by its key on every host, and by its own id where it has none", () => {
    expect(nameOf(row({ key: "clash:1", host: "box" }))).toBe(nameOf(row({ key: "clash:1", host: "mac" })));
    expect(nameOf(row({ id: "x", host: "box" }))).not.toBe(nameOf(row({ id: "x", host: "mac" })));
  });
});

describe("the system notifications", () => {
  it("say a long fold's tellings as a short fingerprint of the whole list, so one deadline moved is still a new notice", () => {
    const many = Array.from({ length: 40 }, (_, i) => row({ key: `held:lifeos:outbox:${"x".repeat(30)}${i}`, how: "now", toldAt: 1_000 + i }));
    const moved = many.map((r, i) => (i === 17 ? { ...r, by: 9_999 } : r));
    const a = systemNotices(null, nowToasts(many))[0]!;
    const b = systemNotices(null, nowToasts(moved))[0]!;
    expect(a.body).toBe(b.body);
    expect(a.telling!.length).toBeLessThan(1_000);
    expect(a.telling).not.toBe(b.telling);
    expect(tellingsOf(many)).toBe(tellingsOf([...many]));
  });
});

describe("the list", () => {
  const now = at(24, 10);
  it("is sections by time, newest first: what waits, today's digest with its time, yesterday, then dates", () => {
    const view = {
      days: [day("2026-11-24"), day("2026-11-23"), day("2026-11-20")],
      rows: [row({ title: "Since" }), row({ day: "2026-11-24", how: "digest" }), row({ day: "2026-11-23", how: "digest" }), row({ day: "2026-11-20", how: "digest" })],
    };
    expect(listSections(view, now, "en-US").map((s) => s.title)).toEqual(["Since the digest", "Today, 8:00 AM", "Yesterday", "Fri, Nov 20"]);
  });
  it("orders a section by job, then newest, with what is about no one job last", () => {
    const view = {
      days: [day("2026-11-24")],
      rows: [
        row({ day: "2026-11-24", sector: "purdue", at: 1, title: "p-old" }),
        row({ day: "2026-11-24", sector: null, at: 9, title: "none" }),
        row({ day: "2026-11-24", sector: "cosmic", at: 2, title: "c" }),
        row({ day: "2026-11-24", sector: "purdue", at: 5, title: "p-new" }),
      ],
    };
    expect(listSections(view, now)[0]!.rows.map((r) => r.title)).toEqual(["c", "p-new", "p-old", "none"]);
  });
  it("leaves out a day whose rows have all gone, and is empty when nothing was told", () => {
    expect(listSections({ days: [day("2026-11-24")], rows: [] }, now)).toEqual([]);
  });
  it("ends a row with its clock in words when it has one, else when it was told, naming a day that is not today", () => {
    const held = { title: "Held: Invite Dana Reyes to Spring LAN walkthrough" };
    expect(rowWhen({ ...held, at: at(24, 9, 5) }, now, "en-US")).toBe("9:05 AM");
    expect(rowWhen({ ...held, at: at(23, 16, 20) }, now, "en-US")).toBe("Mon 4:20 PM");
    expect(rowWhen({ ...held, at: at(24, 9), by: at(24, 14) }, now, "en-US")).toBe("by 2:00 PM");
    expect(rowWhen({ ...held, at: at(23, 9), by: at(26, 14) }, now, "en-US")).toBe("by Nov 26, 2:00 PM");
  });
  it("under a day's heading the told time names its day only when it is another day's: the heading is not said again on its rows", () => {
    const told = { title: "Morning summary" };
    // yesterday's digest: a row told that morning, and one told the evening before
    expect(rowWhen({ ...told, at: at(23, 7, 1) }, now, "en-US", "2026-11-23")).toBe("7:01 AM");
    expect(rowWhen({ ...told, at: at(22, 21, 14) }, now, "en-US", "2026-11-23")).toBe("Sun 9:14 PM");
    // today's digest holds what was told yesterday afternoon
    expect(rowWhen({ ...told, at: at(23, 16, 20) }, now, "en-US", "2026-11-24")).toBe("Mon 4:20 PM");
    const view = { days: [day("2026-11-23")], rows: [row({ day: "2026-11-23", how: "digest" })] };
    expect(listSections(view, now, "en-US").map((s) => s.day)).toEqual(["2026-11-23"]);
    expect(listSections({ days: [], rows: [row()] }, now, "en-US")[0]!.day).toBe("2026-11-24");
  });
  it("a clock already past when it was told is no deadline: a failed send ends with when it failed", () => {
    expect(rowWhen({ title: "Not sent: Send to Rivera Dental", at: at(24, 5, 17), by: at(24, 5, 17) }, now, "en-US")).toBe("5:17 AM");
    expect(rowWhen({ title: "Not sent: Send to Rivera Dental", at: at(24, 5, 18), by: at(24, 5, 17) }, now, "en-US")).toBe("5:18 AM");
  });
  it("never says a clock twice: a row whose words carry its time ends with when it was told", () => {
    expect(rowWhen({ title: "Budget review starts at 2:00 PM", detail: "With Dana Reyes", at: at(24, 13, 50), by: at(24, 14) }, at(24, 13, 55), "en-US")).toBe("1:50 PM");
    expect(rowWhen({ title: "Prep is ready for Budget review", detail: "2:00 PM, with Dana Reyes", at: at(24, 8), by: at(24, 14) }, now, "en-US")).toBe("8:00 AM");
    // whichever space the host's formatter put before PM
    expect(rowWhen({ title: "Budget review starts at 2:00\u202fPM", at: at(24, 13, 50), by: at(24, 14) }, at(24, 13, 55), "en-US")).toBe("1:50 PM");
  });
  it("yesterday is the calendar day before, also on the night the clocks go back", () => {
    // Nov 1, 2026, 11:30 PM in a zone that fell back that morning: 24 hours earlier is still Nov 1 there.
    const late = new Date(2026, 10, 1, 23, 30).getTime();
    const view = { days: [day("2026-10-31", { madeAt: new Date(2026, 9, 31, 8).getTime() })], rows: [row({ day: "2026-10-31", how: "digest" })] };
    expect(listSections(view, late, "en-US").map((s) => s.title)).toEqual(["Yesterday"]);
  });
  it("names the hosts that did not answer or did not take a setting, in his words", () => {
    expect(unansweredLine([])).toBe("");
    expect(unansweredLine(["The Mac"])).toBe("The Mac did not answer");
    expect(unansweredLine(["The box", "The Mac", "The PC"])).toBe("The box, The Mac and The PC did not answer");
    expect(refusedLine([])).toBe("");
    expect(refusedLine(["The box", "The Mac"])).toBe("The box and The Mac did not take it");
  });
});

describe("a toast's clock", () => {
  it("keeps the time and its AM or PM on one line", () => {
    expect(keepClock("Budget review starts at 2:00 PM")).toBe("Budget review starts at 2:00\u00a0PM");
    expect(keepClock("By 9 AM, then 4:30 PM")).toBe("By 9\u00a0AM, then 4:30\u00a0PM");
    expect(keepClock("PM review at noon")).toBe("PM review at noon");
  });
});

describe("held interrupts", () => {
  it("are held only when every thing in the toast is held work", async () => {
    const { heldOnly } = await import("./notice");
    const row = (group: string) => ({ group }) as never;
    expect(heldOnly({ rows: [row("held")] })).toBe(true);
    expect(heldOnly({ rows: [row("held"), row("meetings")] })).toBe(false);
    expect(heldOnly({ rows: [] })).toBe(false);
  });
});

describe("a clash's detail", () => {
  const ws = (sector: string, name: string) => ({ kind: "work" as const, sector, name, environmentId: "box" });
  const jobs = [ws("purdue", "Purdue Esports"), ws("cosmic", "Cosmic Games")];
  it("names its jobs by their workspaces, whatever word the host wrote, so a notice already saved reads right", () => {
    expect(tellDetail({ kind: "clashes.new", detail: "Wed Nov 26, 2:00 PM, Purdue" }, jobs)).toBe("Wed Nov 26, 2:00 PM, Purdue Esports");
    expect(tellDetail({ kind: "clashes.new", detail: "Wed Nov 26, second 1:30 AM, Purdue and Cosmic" }, jobs)).toBe("Wed Nov 26, second 1:30 AM, Purdue Esports and Cosmic Games");
  });
  it("leaves a name the host already wrote, a sector no workspace holds, and every other kind as they are", () => {
    expect(tellDetail({ kind: "clashes.new", detail: "Wed Nov 26, 2:00 PM, Purdue Esports" }, jobs)).toBe("Wed Nov 26, 2:00 PM, Purdue Esports");
    expect(tellDetail({ kind: "clashes.new", detail: "Wed Nov 26, 2:00 PM, Ref" }, jobs)).toBe("Wed Nov 26, 2:00 PM, Ref");
    expect(tellDetail({ kind: "routines.done", detail: "Done, Purdue" }, jobs)).toBe("Done, Purdue");
    expect(tellDetail({ kind: "clashes.new", detail: undefined }, jobs)).toBeUndefined();
  });
});
