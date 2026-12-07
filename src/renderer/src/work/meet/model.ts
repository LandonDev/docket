import type { Gate, GateEmail, Invitee, PollDoc, PollInput, PollMode, PollSlot, Target } from "@shared/work/meet";
import { addDate, dateIn, dateWords, daysBetween, minuteWords, spanOf, WEEKDAY_NAMES, weekdayOf } from "@shared/work/meet";
import type { Calendar } from "./data";

/**
 * The maker's form as he fills it, and what it turns into (docs/agents/work-meet.md "The maker"). Pure, so the
 * tests read it: the defaults a new poll arrives with, his last choices for the job laid over them, the rules a
 * field is held to, and the words an open poll's fixed shape is shown in.
 */

export type Where = "meet" | "teams" | "place" | "phone" | "later";

/**
 * A place the calendar can carry: a video link only where its carrier makes one (`Calendar.video`: Google makes Meet,
 * Outlook makes Teams). A link it cannot make becomes the one it can, else "I will say later"; any other place stands.
 */
export function fitWhere(where: Where, makes: readonly string[]): Where {
  if ((where !== "meet" && where !== "teams") || makes.includes(where)) return where;
  return makes.includes("meet") ? "meet" : makes.includes("teams") ? "teams" : "later";
}

export interface MakerForm {
  title: string;
  note: string;
  mode: PollMode;
  /** zone-less dates, in order */
  dates: string[];
  /** 0 = Sunday, in order */
  weekdays: number[];
  /** "09:00", as a time field holds it */
  from: string;
  to: string;
  slot: PollSlot;
  onlyFree: boolean;
  length: number;
  where: Where;
  placeText: string;
  calls: "me" | "them";
  /** the calendar's key (`targetKey`), "" for none */
  calendar: string;
  invitees: Invitee[];
  anyone: boolean;
  gate: Gate;
  /** his own choice of the code; null follows the default (`confirmOf`) */
  confirm: boolean | null;
  showNames: boolean;
  /** the day it closes, "" for never */
  closes: string;
  keepDays: number;
}

export const SLOTS: readonly { value: `${PollSlot}`; label: string }[] = [
  { value: "15", label: "15 min" },
  { value: "30", label: "30 min" },
  { value: "60", label: "1 hour" },
];
export const LENGTHS: readonly number[] = [15, 30, 45, 60, 90, 120];
export const lengthWords = (minutes: number): string => (minutes < 60 ? `${minutes} min` : minutes % 60 === 0 ? `${minutes / 60} hour${minutes === 60 ? "" : "s"}` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`);
export const KEEP_DAYS: readonly number[] = [7, 14, 30, 60, 90];
/** At most this many days in one poll, and this many cells (LifeOS's own caps: MAX_POLL_DATES, MAX_CELLS). */
export const MAX_DATES = 60;
export const MAX_CELLS = 2000;

/** A calendar target as one string, for a select's value. */
export const targetKey = (target: Target | null | undefined): string => (target ? `${target.route}|${target.account}|${target.calendarId ?? ""}` : "");

export const minutesOf = (time: string): number => {
  const [h, m] = time.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
export const timeOf = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** Whether the code is asked: his own choice, else on when the gate holds the address to a domain or the poll names people asked. */
export function confirmOf(form: Pick<MakerForm, "confirm" | "gate" | "invitees">): boolean {
  if (form.gate.email === "off") return false;
  return form.confirm ?? (form.gate.domains.length > 0 || form.invitees.length > 0);
}

// ── his last choices for the job ──────────────────────────────────────

/** What the maker keeps of his last poll in a job (in the workspace's own record, lib/workReturn.ts): flat, so each field is read by its type. */
export interface MakerKept {
  mode?: string;
  from?: string;
  to?: string;
  slot?: number;
  onlyFree?: boolean;
  length?: number;
  where?: string;
  calls?: string;
  calendar?: string;
  email?: string;
  showNames?: boolean;
  keepDays?: number;
  closeDays?: number;
}
export const MAKER_KEPT_SHAPE = { mode: "string", from: "string", to: "string", slot: "number", onlyFree: "boolean", length: "number", where: "string", calls: "string", calendar: "string", email: "string", showNames: "boolean", keepDays: "number", closeDays: "number" } as const;

export function keptOf(form: MakerForm, today: string): MakerKept {
  return {
    mode: form.mode,
    from: form.from,
    to: form.to,
    slot: form.slot,
    onlyFree: form.onlyFree,
    length: form.length,
    where: form.where,
    calls: form.calls,
    calendar: form.calendar,
    email: form.gate.email,
    showNames: form.showNames,
    keepDays: form.keepDays,
    ...(form.closes ? { closeDays: Math.max(1, daysBetween(today, form.closes)) } : {}),
  };
}

/** The next `count` weekdays (Monday to Friday) from the day after `today`. */
export function nextWeekdays(today: string, count = 5): string[] {
  const out: string[] = [];
  for (let day = addDate(today, 1); out.length < count; day = addDate(day, 1)) if (weekdayOf(day) % 6 !== 0) out.push(day);
  return out;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const pickOf = <T extends string>(value: string | undefined, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);

/**
 * A new poll as it arrives: 30-minute slots on the next five weekdays from 9 to 5, only his free time, a Google
 * Meet link when the job has a Google calendar, closing in a week, answers kept 30 days; then his last choices for
 * the job laid over each of those.
 */
export function makerDefaults(today: string, kept: MakerKept, calendars: readonly Calendar[]): MakerForm {
  const main = calendars.find((c) => c.main) ?? calendars[0];
  const calendar = calendars.some((c) => targetKey(c.target) === kept.calendar) ? kept.calendar! : targetKey(main?.target);
  const video = calendars.find((c) => targetKey(c.target) === calendar)?.video ?? [];
  const where = pickOf<Where>(kept.where, ["meet", "teams", "place", "phone", "later"], fitWhere("meet", video));
  return {
    title: "",
    note: "",
    mode: pickOf<PollMode>(kept.mode, ["times", "days", "weekly"], "times"),
    dates: nextWeekdays(today),
    weekdays: [1, 2, 3, 4, 5],
    from: kept.from && TIME.test(kept.from) ? kept.from : "09:00",
    to: kept.to && TIME.test(kept.to) ? kept.to : "17:00",
    slot: kept.slot === 15 || kept.slot === 60 ? kept.slot : 30,
    onlyFree: kept.onlyFree ?? true,
    length: kept.length && LENGTHS.includes(kept.length) ? kept.length : 30,
    // A video link is made with the meeting only where the calendar's carrier makes one.
    where: fitWhere(where, video),
    placeText: "",
    calls: kept.calls === "them" ? "them" : "me",
    calendar,
    invitees: [],
    anyone: true,
    gate: { email: pickOf<GateEmail>(kept.email, ["required", "optional", "off"], "required"), domains: [], questions: [] },
    confirm: null,
    showNames: kept.showNames ?? true,
    closes: addDate(today, kept.closeDays && kept.closeDays > 0 && kept.closeDays <= 90 ? kept.closeDays : 7),
    keepDays: kept.keepDays && KEEP_DAYS.includes(kept.keepDays) ? kept.keepDays : 30,
  };
}

/** A draft's days that have passed fall away when he opens it again (a copy of an old poll's among them). */
export const withoutPast = (form: MakerForm, today: string): MakerForm => ({ ...form, dates: form.dates.filter((d) => d >= today) });

/** A poll he made, as the form shows it again. */
export function formOf(doc: PollDoc): MakerForm {
  const place = doc.place;
  return {
    title: doc.title,
    note: doc.note ?? "",
    mode: doc.mode,
    dates: [...(doc.dates ?? [])].sort(),
    weekdays: [...(doc.weekdays ?? [])].sort((a, b) => a - b),
    from: timeOf(doc.window?.from ?? 540),
    to: timeOf(doc.window?.to ?? 1020),
    slot: doc.slot,
    onlyFree: doc.onlyFree,
    length: doc.length,
    where: place.kind === "video" ? place.video : place.kind,
    placeText: place.kind === "place" ? place.text : "",
    calls: place.kind === "phone" ? place.calls : "me",
    calendar: targetKey(doc.target),
    invitees: doc.invitees.map((p) => ({ ...p })),
    anyone: doc.anyone,
    gate: { email: doc.gate.email, domains: [...doc.gate.domains], questions: doc.gate.questions.map((q) => ({ ...q })) },
    confirm: doc.confirmEmail,
    showNames: doc.showNames,
    closes: doc.closesAt ? dateIn(doc.closesAt, doc.zone) : "",
    keepDays: doc.keepDays,
  };
}

/** The last instant of a day on this computer's clock (his own): a poll closes as that day ends. */
export const endOfDay = (date: string): number => new Date(`${date}T23:59:59`).getTime();

/** What LifeOS's `meet:savePoll` takes, with no key left undefined. */
export function pollInputOf(form: MakerForm, zone: string, calendars: readonly Calendar[], target?: Target | null): PollInput {
  const note = form.note.trim();
  const confirm = confirmOf(form);
  const chosen = target !== undefined ? target : (calendars.find((c) => targetKey(c.target) === form.calendar)?.target ?? null);
  return {
    title: form.title.trim(),
    ...(note ? { note } : {}),
    mode: form.mode,
    ...(form.mode === "weekly" ? { weekdays: [...form.weekdays].sort((a, b) => a - b) } : { dates: [...form.dates].sort() }),
    ...(form.mode === "days" ? {} : { window: { from: minutesOf(form.from), to: minutesOf(form.to) } }),
    slot: form.slot,
    length: form.length,
    zone,
    place: form.where === "meet" || form.where === "teams" ? { kind: "video", video: form.where } : form.where === "place" ? { kind: "place", text: form.placeText.trim() } : form.where === "phone" ? { kind: "phone", calls: form.calls } : { kind: "later" },
    gate: { email: form.gate.email, domains: form.gate.email === "off" ? [] : form.gate.domains, questions: form.gate.questions },
    confirmEmail: confirm,
    onlyFree: form.mode === "days" ? false : form.onlyFree,
    showNames: form.showNames,
    anyone: form.anyone,
    invitees: form.invitees,
    target: chosen,
    ...(form.closes ? { closesAt: endOfDay(form.closes) } : {}),
    keepDays: form.keepDays,
  };
}

// ── the rules a field is held to ──────────────────────────────────────

export type MakerField = "title" | "days" | "window" | "place" | "people" | "email" | "domains" | "closes";
export type MakerErrors = Partial<Record<MakerField, string>>;

const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const ADDRESS = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
export const isAddress = (text: string): boolean => ADDRESS.test(text.trim());

/** "purdue.edu, @cosmicgames.com" as the gate holds it: lower case, no @, each once. */
export const domainsOf = (text: string): string[] => [...new Set(text.split(/[\s,;]+/).map((d) => d.trim().toLowerCase().replace(/^@/, "")).filter(Boolean))];

/** How many cells the poll offers: a day by the window's slots, or a day each. */
export function cellCount(form: Pick<MakerForm, "mode" | "dates" | "weekdays" | "from" | "to" | "slot">): number {
  const days = form.mode === "weekly" ? form.weekdays.length : form.dates.length;
  if (form.mode === "days") return days;
  return days * Math.max(0, Math.floor((minutesOf(form.to) - minutesOf(form.from)) / form.slot));
}

/**
 * What is wrong, by field, in his words. A draft needs only its title; Publish holds the poll to the rest. A day
 * that has passed is never offered by the month, so only the close date is held to today.
 */
export function checkForm(form: MakerForm, today: string, publish: boolean): MakerErrors {
  const errors: MakerErrors = {};
  if (!form.title.trim()) errors.title = "Give it a title";
  if (!publish) return errors;
  if (form.mode === "weekly" ? form.weekdays.length === 0 : form.dates.length === 0) errors.days = form.mode === "weekly" ? "Pick at least one day of the week" : "Pick at least one day";
  else if (form.mode !== "weekly" && form.dates.length > MAX_DATES) errors.days = `Pick ${MAX_DATES} days at most`;
  else if (form.mode !== "weekly" && form.dates.some((d) => d < today)) errors.days = "A day picked has passed";
  if (form.mode !== "days") {
    const span = minutesOf(form.to) - minutesOf(form.from);
    if (span <= 0) errors.window = "End after it starts";
    else if (span < form.slot) errors.window = "Make the hours at least one slot long";
    else if (span < form.length) errors.window = "The hours are shorter than the meeting";
  }
  if (!errors.days && !errors.window && cellCount(form) > MAX_CELLS) errors.days = "Offer fewer days or shorter hours";
  if (form.where === "place" && !form.placeText.trim()) errors.place = "Say where";
  if (!form.anyone && form.invitees.length === 0) errors.people = "Ask someone, or let anyone with the link answer";
  // The people asked are known by their address: with none asked for, no answer is ever theirs, and with Anyone off no
  // one at all may answer.
  else if (form.gate.email === "off" && (form.invitees.length > 0 || !form.anyone)) errors.email = "Ask for their address: the people asked are known by it";
  const wrong = form.gate.email === "off" ? undefined : form.gate.domains.find((d) => !DOMAIN.test(d));
  if (wrong) errors.domains = `${wrong} is not a domain, like example.com`;
  if (form.closes && form.closes < today) errors.closes = "Pick today or a later day";
  return errors;
}

// ── an open poll's fixed shape, in words ──────────────────────────────

const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const monthDay = (date: string): string => MONTH_DAY.format(Date.parse(`${date}T12:00:00Z`));

/** "Dec 14 to 18, Dec 21": the dates as runs of days in a row. */
export function datesSummary(dates: readonly string[]): string {
  const sorted = [...dates].sort();
  const runs: [string, string][] = [];
  for (const date of sorted) {
    const last = runs.at(-1);
    if (last && daysBetween(last[1], date) === 1) last[1] = date;
    else runs.push([date, date]);
  }
  return runs
    .map(([a, b]) => {
      if (a === b) return monthDay(a);
      const sameMonth = a.slice(0, 7) === b.slice(0, 7);
      return `${monthDay(a)} to ${sameMonth ? Number(b.slice(8)) : monthDay(b)}`;
    })
    .join(", ");
}

/** "Mondays and Wednesdays", "Weekdays", "Every day". */
export function weekdaysSummary(days: readonly number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (sorted.length === 7) return "Every day";
  if (sorted.join() === "1,2,3,4,5") return "Weekdays";
  const names = sorted.map((d) => `${WEEKDAY_NAMES[d]}s`);
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The days and the hours of a poll, as one line each: what an open poll keeps fixed. */
export function shapeLines(form: Pick<MakerForm, "mode" | "dates" | "weekdays" | "from" | "to" | "slot">): { days: string; hours: string } {
  const days = form.mode === "weekly" ? weekdaysSummary(form.weekdays) : datesSummary(form.dates);
  if (form.mode === "days") return { days, hours: "Whole days, no times" };
  const slot = SLOTS.find((s) => s.value === String(form.slot))?.label ?? `${form.slot} min`;
  return { days, hours: `${spanOf(minuteWords(minutesOf(form.from)), minuteWords(minutesOf(form.to)))}, ${slot} slots` };
}

// ── the month he drags across ─────────────────────────────────────────

/** A month's days in weeks from Sunday, with null before the 1st and after the last. */
export function monthWeeks(month: string): (string | null)[][] {
  const first = `${month}-01`;
  const lead = weekdayOf(first);
  const days: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let day = first; day.slice(0, 7) === month; day = addDate(day, 1)) days.push(day);
  while (days.length % 7) days.push(null);
  return Array.from({ length: days.length / 7 }, (_, w) => days.slice(w * 7, w * 7 + 7));
}

/** The month `delta` months from `month` ("2026-12" → "2027-01"). */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const at = new Date(Date.UTC(y!, m! - 1 + delta, 1));
  return at.toISOString().slice(0, 7);
}

const MONTH_WORDS = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
export const monthWords = (month: string): string => MONTH_WORDS.format(Date.parse(`${month}-15T12:00:00Z`));

/** A date's name for a reader: "Monday, December 14". */
export const dayName = (date: string): string => new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(Date.parse(`${date}T12:00:00Z`));

export { dateWords };
