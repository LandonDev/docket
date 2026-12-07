import { describe, expect, it } from "vitest";
import type { Calendar } from "./data";
import { checkPage, hoursFault, lengthId, lengthNames, nameFitsColumn, newLength, pageConfirms, pageDefaults, type PageForm, pageFormOf, pageInputOf, withTitle } from "./pageModel";
import { targetKey } from "./model";
import { PAGE } from "./samples";

const GOOGLE: Calendar = { id: "g", label: "Esports calendar", target: { account: "esports@example.com", calendarId: "primary", route: "google" }, main: true, video: ["meet"] };
const OUTLOOK: Calendar = { id: "o", label: "Outlook", target: { account: "jordan@example.edu", route: "local" }, video: [] };
const TODAY = "2026-12-14";
const fresh = (over: Partial<PageForm> = {}): PageForm => ({ ...withTitle(pageDefaults({}, [GOOGLE]), "Intro call"), ...over });

describe("a new booking page", () => {
  it("arrives with the plan's defaults: 30 minutes on Google Meet, the job's hours, every 30, 15 free each side, 4 hours' notice, 30 days, 4 a day, change until 12 hours, books at once, no reminder", () => {
    const form = pageDefaults({}, [GOOGLE]);
    expect(form.lengths).toEqual([{ id: "30-min", minutes: 30, where: "meet", placeText: "", calls: "me", drive: true, questions: [] }]);
    expect(form.hours).toBe("saved");
    expect(form.rules).toMatchObject({ before: 15, after: 15, startEvery: 30, notice: 240, horizonDays: 30, perDay: 4, tentativeBusy: true, allDayBusy: false, busySectors: [] });
    expect(form.mode).toBe("instant");
    expect(form.changeUntil).toBe(720);
    expect(form.remind).toBeNull();
    expect(form.calendar).toBe(targetKey(GOOGLE.target));
    // Books at once: the address is confirmed by default.
    expect(pageConfirms(form)).toBe(true);
    expect(pageConfirms({ ...form, mode: "ask" })).toBe(false);
  });

  it("starts on Outlook with I will say later, and takes his last choices for the job", () => {
    const form = pageDefaults({ minutes: 60, mode: "ask", changeUntil: -1, remind: 1440, calendar: targetKey(OUTLOOK.target) }, [GOOGLE, OUTLOOK]);
    expect(form.lengths[0]).toMatchObject({ id: "60-min", minutes: 60, where: "later" });
    expect(form.mode).toBe("ask");
    expect(form.changeUntil).toBeNull();
    expect(form.remind).toBe(1440);
  });

  it("writes its address from the title until he types one", () => {
    const named = withTitle(pageDefaults({}, [GOOGLE]), "Coaching: Consult & Review");
    expect(named.slug).toBe("coaching-consult-review");
    const own = withTitle({ ...named, slug: "coaching", slugSet: true }, "Something else");
    expect(own.slug).toBe("coaching");
  });

  it("gives each length its own id in its address", () => {
    expect(lengthId(30, [])).toBe("30-min");
    expect(lengthId(30, ["30-min"])).toBe("30-min-2");
    expect(newLength(45, ["30-min"], []).where).toBe("later");
  });
});

describe("the rules a page is held to", () => {
  it("asks only a title and an address before a draft is saved", () => {
    expect(checkPage(fresh({ title: "", slug: "" }), TODAY, false)).toEqual({ title: "Give it a title", slug: "Give it an address" });
    expect(checkPage(fresh({ slug: "-bad-" }), TODAY, false).slug).toBe("Letters, numbers and dashes only, starting and ending with a letter or number");
  });

  it("says what is wrong beside each field before Publish", () => {
    expect(checkPage(fresh(), TODAY, true)).toEqual({});
    expect(checkPage(fresh({ lengths: [] }), TODAY, true)).toEqual({ lengths: "Offer at least one length" });
    expect(checkPage(fresh({ lengths: [{ ...fresh().lengths[0]!, where: "place", placeText: " " }] }), TODAY, true)).toEqual({ lengths: "Say where each in-person length meets" });
    expect(checkPage(fresh({ ends: "2026-12-01" }), TODAY, true)).toEqual({ ends: "Pick today or a later day" });
    expect(checkPage(fresh({ hours: [[], [], [], [], [], [], []] }), TODAY, true)).toEqual({ hours: "Open at least one day" });
  });

  it("holds a week of hours to spans that end after they start and never overlap", () => {
    const day = (from: number, to: number) => [{ from, to }];
    expect(hoursFault([[], day(540, 1020), [], [], [], [], []])).toBeNull();
    expect(hoursFault([[], day(1020, 540), [], [], [], [], []])).toBe("End each day's hours after they start");
    expect(hoursFault([[], [{ from: 540, to: 720 }, { from: 700, to: 900 }], [], [], [], [], []])).toBe("A day's hours overlap");
    expect(hoursFault([[]])).toBe("Give each day of the week");
  });
});

describe("what the page maker saves", () => {
  it("is the whole page, with no key left undefined, drive kept for an in-person length", () => {
    const form = fresh({ lengths: [{ ...fresh().lengths[0]!, id: "60-min", minutes: 60, where: "place", placeText: "Room 204", drive: true }], remind: 60, ends: "2026-12-31", maxBookings: 20 });
    const input = pageInputOf(form, "America/Chicago", [GOOGLE]);
    expect(Object.values(input).includes(undefined)).toBe(false);
    expect(input).toMatchObject({ slug: "intro-call", title: "Intro call", mode: "instant", change: { allowed: true, untilMinutes: 720 }, remind: 60, confirmEmail: true, target: GOOGLE.target, limits: { maxBookings: 20 } });
    expect(input.types).toEqual([{ id: "60-min", minutes: 60, place: { kind: "place", text: "Room 204", drive: true }, questions: [] }]);
    expect(input.rules.travel).toBe(true);
    expect(input.limits.endsAt).toBe(new Date("2026-12-31T23:59:59").getTime());
    // No change allowed, no reminder, no cap: nothing of them is sent.
    const plain = pageInputOf(fresh({ changeUntil: null }), "UTC", [GOOGLE]);
    expect(plain.change).toEqual({ allowed: false, untilMinutes: 0 });
    expect("remind" in plain).toBe(false);
    expect(plain.limits).toEqual({});
    expect(plain.rules.travel).toBe(false);
  });

  it("reads a saved page back into its form", () => {
    const form = pageFormOf(PAGE);
    expect(form.lengths.map((l) => `${l.id} ${l.where}`)).toEqual(["15-min meet", "30-min meet", "60-min place"]);
    expect(form.lengths[2]).toMatchObject({ placeText: "Room 204, Esports Center", drive: true });
    expect(form.changeUntil).toBe(720);
    expect(form.slugSet).toBe(true);
    expect(pageInputOf(form, PAGE.zone, [GOOGLE]).types).toEqual(PAGE.types);
  });
});

describe("a length's name in Share", () => {
  const at = (minutes: number, where: "meet" | "place" | "later" = "meet", placeText = "") => ({ ...newLength(minutes, [], ["meet"]), where, placeText });
  it.each([
    ["minutes alone while no two share them", [at(15), at(30), at(60)], ["15 min", "30 min", "1 hour"]],
    ["the longest and shortest the tools take", [at(5), at(480)], ["5 min", "8 hours"]],
    ["a length not a whole hour", [at(30), at(60), at(90)], ["30 min", "1 hour", "1 h 30 min"]],
    ["two of one length by their places", [at(30, "meet"), at(30, "place", "Room 204")], ["30 min, Google Meet", "30 min, Room 204"]],
    ["two alike by their number in the maker's order", [at(30), at(30, "place", "Room 204"), at(30)], ["30 min, Google Meet (1)", "30 min, Room 204", "30 min, Google Meet (2)"]],
    [
      "a place that ends in a number, by every length's own number",
      [at(30, "place", "Room 204"), at(30, "place", "Room 204"), at(30, "place", "Room 204 (1)"), at(60)],
      ["30 min (1), Room 204", "30 min (2), Room 204", "30 min (3), Room 204 (1)", "1 hour"],
    ],
    ["a place left empty as the maker says it", [at(45, "place", ""), at(45, "later")], ["45 min, In person", "45 min, Place to follow"]],
  ])("names %s", (_, lengths, names) => {
    const got = lengthNames(lengths);
    expect(got).toEqual(names);
    expect(new Set(got).size).toBe(got.length);
  });

  it.each([
    ["5 min", true],
    ["45 min", true],
    ["1 hour", true],
    ["2 hours", true],
    ["8 hours", true],
    ["1 h 30 min", false],
    ["2 h 5 min", false],
    ["30 min, Google Meet", false],
  ])("fits the name column: %s %s", (name, fits) => {
    expect(nameFitsColumn(name)).toBe(fits);
  });
});
