import { describe, expect, it } from "vitest";
import type { PollDoc } from "@shared/work/meet";
import type { Calendar } from "./data";
import { cellCount, checkForm, confirmOf, datesSummary, domainsOf, fitWhere, formOf, keptOf, makerDefaults, monthWeeks, nextWeekdays, pollInputOf, shapeLines, shiftMonth, targetKey, weekdaysSummary, withoutPast, type MakerForm } from "./model";

// Sun Dec 6 2026.
const TODAY = "2026-12-06";
const GOOGLE: Calendar = { id: "s1", label: "jordan@example.com", target: { account: "jordan@example.com", calendarId: "primary", route: "google" }, main: true, video: ["meet"] };
const OUTLOOK: Calendar = { id: "s2", label: "Purdue Outlook", target: { account: "jordan@example.edu", route: "local" }, video: [] };

const fresh = (over: Partial<MakerForm> = {}): MakerForm => ({ ...makerDefaults(TODAY, {}, [GOOGLE]), title: "Spring planning call", ...over });

describe("a new poll's defaults", () => {
  it("offers the next five weekdays, 9 to 5 in 30-minute slots, his free time only, closing in a week, kept 30 days", () => {
    const form = makerDefaults(TODAY, {}, [GOOGLE]);
    expect(form.mode).toBe("times");
    expect(form.dates).toEqual(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"]);
    expect([form.from, form.to, form.slot, form.length]).toEqual(["09:00", "17:00", 30, 30]);
    expect(form.onlyFree).toBe(true);
    expect(form.closes).toBe("2026-12-13");
    expect(form.keepDays).toBe(30);
    expect(form.showNames).toBe(true);
    expect(form.anyone).toBe(true);
    // A Google calendar makes the video link with the meeting.
    expect(form.calendar).toBe(targetKey(GOOGLE.target));
    expect(form.where).toBe("meet");
    expect(form.gate).toEqual({ email: "required", domains: [], questions: [] });
  });

  it("starts on the main calendar, and offers a video link only where its carrier makes one", () => {
    expect(makerDefaults(TODAY, {}, [OUTLOOK, GOOGLE]).calendar).toBe(targetKey(GOOGLE.target));
    const outlook = makerDefaults(TODAY, { calendar: targetKey(OUTLOOK.target), where: "meet" }, [GOOGLE, OUTLOOK]);
    expect(outlook.calendar).toBe(targetKey(OUTLOOK.target));
    expect(outlook.where).toBe("later");
    expect(pollInputOf({ ...outlook, title: "x" }, "UTC", [GOOGLE, OUTLOOK]).target).toEqual(OUTLOOK.target);
  });

  it("says I will say later where the job has no Google calendar", () => {
    const form = makerDefaults(TODAY, { where: "meet" }, []);
    expect(form.calendar).toBe("");
    expect(form.where).toBe("later");
  });

  it("takes his last choices for the job over each default, and ignores what no longer holds", () => {
    const form = makerDefaults(TODAY, { mode: "weekly", from: "10:00", to: "15:30", slot: 60, onlyFree: false, length: 60, where: "phone", calls: "them", email: "optional", keepDays: 14, closeDays: 3, showNames: false }, [GOOGLE]);
    expect(form).toMatchObject({ mode: "weekly", from: "10:00", to: "15:30", slot: 60, onlyFree: false, length: 60, where: "phone", calls: "them", keepDays: 14, closes: "2026-12-09", showNames: false });
    expect(form.gate.email).toBe("optional");
    // A slot, a length or a mode the maker does not offer reads as the default.
    expect(makerDefaults(TODAY, { slot: 45, length: 7, mode: "monthly", from: "25:00" }, [GOOGLE])).toMatchObject({ slot: 30, length: 30, mode: "times", from: "09:00" });
  });

  it("keeps what it read back as flat fields", () => {
    expect(keptOf(fresh({ closes: "2026-12-10" }), TODAY)).toMatchObject({ mode: "times", from: "09:00", slot: 30, email: "required", closeDays: 4 });
  });

  it("skips the weekend for the next weekdays", () => {
    expect(nextWeekdays("2026-12-11", 3)).toEqual(["2026-12-14", "2026-12-15", "2026-12-16"]);
  });
});

describe("a place the calendar can carry", () => {
  it("keeps a video link the calendar makes, swaps Meet and Teams for the one it does, else says later", () => {
    expect(fitWhere("meet", ["meet"])).toBe("meet");
    expect(fitWhere("meet", ["teams"])).toBe("teams");
    expect(fitWhere("teams", ["meet"])).toBe("meet");
    expect(fitWhere("teams", [])).toBe("later");
    expect(fitWhere("place", [])).toBe("place");
    expect(fitWhere("phone", ["teams"])).toBe("phone");
  });

  it("defaults an Outlook calendar that makes Teams to Teams", () => {
    const teams: Calendar = { ...OUTLOOK, main: true, video: ["teams"] };
    expect(makerDefaults(TODAY, {}, [teams]).where).toBe("teams");
    expect(makerDefaults(TODAY, { where: "meet" }, [teams]).where).toBe("teams");
    expect(makerDefaults(TODAY, {}, [OUTLOOK]).where).toBe("later");
  });
});

describe("the confirm code", () => {
  it("is on by default once the gate holds the address to a domain or the poll names people asked", () => {
    expect(confirmOf(fresh())).toBe(false);
    expect(confirmOf(fresh({ gate: { email: "required", domains: ["example.com"], questions: [] } }))).toBe(true);
    expect(confirmOf(fresh({ invitees: [{ name: "Sam Ortiz", email: "sam@example.com", must: true }] }))).toBe(true);
    // His own choice wins, and an address not asked is never confirmed.
    expect(confirmOf(fresh({ confirm: false, gate: { email: "required", domains: ["example.com"], questions: [] } }))).toBe(false);
    expect(confirmOf(fresh({ confirm: true, gate: { email: "off", domains: [], questions: [] } }))).toBe(false);
  });
});

describe("the rules a field is held to", () => {
  it("asks only for a title before a draft is saved", () => {
    expect(checkForm(fresh({ title: " ", dates: [] }), TODAY, false)).toEqual({ title: "Give it a title" });
  });

  it("says what is wrong beside each field before Publish", () => {
    expect(checkForm(fresh({ dates: [] }), TODAY, true)).toEqual({ days: "Pick at least one day" });
    expect(checkForm(fresh({ mode: "weekly", weekdays: [] }), TODAY, true)).toEqual({ days: "Pick at least one day of the week" });
    expect(checkForm(fresh({ from: "17:00", to: "09:00" }), TODAY, true)).toEqual({ window: "End after it starts" });
    expect(checkForm(fresh({ from: "09:00", to: "09:15", slot: 30 }), TODAY, true)).toEqual({ window: "Make the hours at least one slot long" });
    expect(checkForm(fresh({ from: "09:00", to: "09:30", length: 60 }), TODAY, true)).toEqual({ window: "The hours are shorter than the meeting" });
    expect(checkForm(fresh({ where: "place", placeText: "" }), TODAY, true)).toEqual({ place: "Say where" });
    expect(checkForm(fresh({ anyone: false }), TODAY, true)).toEqual({ people: "Ask someone, or let anyone with the link answer" });
    expect(checkForm(fresh({ gate: { email: "required", domains: ["example"], questions: [] } }), TODAY, true)).toEqual({ domains: "example is not a domain, like example.com" });
    expect(checkForm(fresh({ closes: "2026-12-01" }), TODAY, true)).toEqual({ closes: "Pick today or a later day" });
    expect(checkForm(fresh(), TODAY, true)).toEqual({});
  });

  it("refuses a poll no one could answer as a person asked: the address is how the people asked are known", () => {
    const off = { email: "off" as const, domains: [], questions: [] };
    expect(checkForm(fresh({ gate: off, invitees: [{ name: "Sam Ortiz", email: "sam@example.com", must: true }] }), TODAY, true)).toEqual({ email: "Ask for their address: the people asked are known by it" });
    expect(checkForm(fresh({ gate: off, anyone: false, invitees: [{ name: "Sam Ortiz", email: "sam@example.com", must: true }] }), TODAY, true).email).toBeTruthy();
    // Anyone with the link and no one named: no address needed.
    expect(checkForm(fresh({ gate: off }), TODAY, true)).toEqual({});
  });

  it("never publishes a day gone by, and drops those a draft or a copy still holds", () => {
    expect(checkForm(fresh({ dates: ["2026-11-30", "2026-12-07"] }), TODAY, true)).toEqual({ days: "A day picked has passed" });
    expect(withoutPast(fresh({ dates: ["2026-11-30", "2026-12-07"] }), TODAY).dates).toEqual(["2026-12-07"]);
  });

  it("holds a days poll to no hours at all, and every poll to LifeOS's size", () => {
    expect(checkForm(fresh({ mode: "days", from: "17:00", to: "09:00" }), TODAY, true)).toEqual({});
    const many = Array.from({ length: 50 }, (_, i) => `2027-01-${String((i % 28) + 1).padStart(2, "0")}`);
    expect(cellCount(fresh({ dates: many, from: "00:00", to: "23:45", slot: 15 }))).toBeGreaterThan(2000);
    expect(checkForm(fresh({ dates: [...new Set(many)], from: "00:00", to: "23:45", slot: 15 }), TODAY, true).days).toBe("Offer fewer days or shorter hours");
  });

  it("reads domains as the gate keeps them", () => {
    expect(domainsOf("Example.com, @school.edu  example.com")).toEqual(["example.com", "school.edu"]);
  });
});

describe("what the maker saves", () => {
  it("is the whole poll with no key left undefined", () => {
    const input = pollInputOf(fresh({ note: "  ", closes: "2026-12-11" }), "America/Chicago", [GOOGLE]);
    expect(Object.values(input).includes(undefined)).toBe(false);
    expect(input).toMatchObject({ title: "Spring planning call", mode: "times", window: { from: 540, to: 1020 }, slot: 30, place: { kind: "video", video: "meet" }, target: GOOGLE.target, onlyFree: true, confirmEmail: false });
    expect("note" in input).toBe(false);
    expect(input.dates).toHaveLength(5);
    expect(input.closesAt).toBe(new Date("2026-12-11T23:59:59").getTime());
  });

  it("drops the hours from a days poll, the weekdays' dates from a weekly one, and domains with the address", () => {
    const days = pollInputOf(fresh({ mode: "days", onlyFree: true }), "UTC", [GOOGLE]);
    expect("window" in days).toBe(false);
    expect(days.onlyFree).toBe(false);
    const weekly = pollInputOf(fresh({ mode: "weekly", weekdays: [3, 1] }), "UTC", [GOOGLE]);
    expect(weekly.weekdays).toEqual([1, 3]);
    expect("dates" in weekly).toBe(false);
    const off = pollInputOf(fresh({ gate: { email: "off", domains: ["example.com"], questions: [] } }), "UTC", [GOOGLE]);
    expect(off.gate.domains).toEqual([]);
    expect(off.confirmEmail).toBe(false);
    expect(pollInputOf(fresh({ calendar: "" }), "UTC", [GOOGLE]).target).toBeNull();
    expect(pollInputOf(fresh({ where: "phone", calls: "them" }), "UTC", []).place).toEqual({ kind: "phone", calls: "them" });
  });

  it("reads a saved poll back into the form it came from", () => {
    const doc = { ...pollInputOf(fresh({ closes: "2026-12-11" }), "America/Chicago", [GOOGLE]), _id: "p1", sector: "purdue", state: "open", rev: 2, createdAt: 0, updatedAt: 0 } as PollDoc;
    const back = formOf(doc);
    expect(back).toMatchObject({ title: "Spring planning call", from: "09:00", to: "17:00", where: "meet", calendar: targetKey(GOOGLE.target), closes: "2026-12-11", confirm: false });
  });
});

describe("an open poll's shape in words", () => {
  it("says dates as runs and weekdays by name", () => {
    expect(datesSummary(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-18"])).toBe("Dec 14 to 16, Dec 18");
    expect(datesSummary(["2026-12-31", "2027-01-01"])).toBe("Dec 31 to Jan 1");
    expect(weekdaysSummary([1, 2, 3, 4, 5])).toBe("Weekdays");
    expect(weekdaysSummary([3, 1])).toBe("Mondays and Wednesdays");
    expect(weekdaysSummary([0, 1, 2, 3, 4, 5, 6])).toBe("Every day");
    expect(shapeLines(fresh({ dates: ["2026-12-14", "2026-12-15"] }))).toEqual({ days: "Dec 14 to 15", hours: "9:00 AM to 5:00 PM, 30 min slots" });
    expect(shapeLines(fresh({ mode: "days", dates: ["2026-12-14"] })).hours).toBe("Whole days, no times");
  });
});

describe("the month he drags across", () => {
  it("lays a month in weeks from Sunday", () => {
    const weeks = monthWeeks("2026-12");
    expect(weeks[0]).toEqual([null, null, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]);
    expect(weeks.at(-1)!.filter(Boolean).at(-1)).toBe("2026-12-31");
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
  });
});
