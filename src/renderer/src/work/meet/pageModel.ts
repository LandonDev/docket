import { dateIn, minutesWords, SLUG, slugOf, type DayHours, type Gate, type PageDoc, type PageInput, type PageMode, type PageType, type Place, type Rules, type Target } from "@shared/work/meet";
import type { MeetSector } from "@shared/work/meet";
import type { Calendar } from "./data";
import { endOfDay, fitWhere, targetKey, type Where } from "./model";

/**
 * A booking page's form as he fills it (docs/agents/work-meet.md "The page maker"), and what it turns into. Pure, for
 * its tests: the defaults (the plan's "For the owner" 9), the rules a field is held to, the page LifeOS saves.
 */

export interface LengthForm {
  /** the length's id in its address (`/b/<slug>/<id>`) */
  id: string;
  minutes: number;
  where: Where;
  placeText: string;
  calls: "me" | "them";
  /** in person: leave time to drive between meetings */
  drive: boolean;
  questions: PageType["questions"];
}

export interface PageForm {
  title: string;
  slug: string;
  /** he typed the address himself: the title no longer writes it */
  slugSet: boolean;
  note: string;
  lengths: LengthForm[];
  /** the job's saved hours, or this page's own */
  hours: "saved" | DayHours[];
  rules: Rules;
  mode: PageMode;
  /** minutes before the start a visitor may still change or cancel; null: never */
  changeUntil: number | null;
  /** minutes before the start a reminder goes; null: none */
  remind: number | null;
  /** the last day it takes bookings, "" for none */
  ends: string;
  /** bookings in all, null for no cap */
  maxBookings: number | null;
  calendar: string;
  gate: Gate;
  /** his own choice of the code; null follows the default */
  confirm: boolean | null;
}

/** The plan's defaults for a page: 15 free before and after, every 30, 4 hours' notice, 30 days ahead, 4 a day. */
export const PAGE_RULES: Rules = { before: 15, after: 15, startEvery: 30, notice: 240, horizonDays: 30, perDay: 4, tentativeBusy: true, allDayBusy: false, travel: true, busySectors: [] };

/** A length's id from its minutes, unique among the page's ("30-min", "30-min-2"). */
export function lengthId(minutes: number, taken: readonly string[]): string {
  const base = `${minutes}-min`;
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) if (!taken.includes(`${base}-${n}`)) return `${base}-${n}`;
}

/** A new length: the meeting's place where the calendar makes a video link, else "I will say later". */
export function newLength(minutes: number, taken: readonly string[], video: readonly string[]): LengthForm {
  return { id: lengthId(minutes, taken), minutes, where: fitWhere("meet", video), placeText: "", calls: "me", drive: true, questions: [] };
}

/** What the page maker keeps of his last page in a job, flat. */
export interface PageKept {
  minutes?: number;
  mode?: string;
  changeUntil?: number;
  remind?: number;
  calendar?: string;
  email?: string;
}
export const PAGE_KEPT_SHAPE = { minutes: "number", mode: "string", changeUntil: "number", remind: "number", calendar: "string", email: "string" } as const;

export function pageKeptOf(form: PageForm): PageKept {
  return { minutes: form.lengths[0]?.minutes, mode: form.mode, changeUntil: form.changeUntil ?? -1, remind: form.remind ?? -1, calendar: form.calendar, email: form.gate.email };
}

/** A new page as it arrives: one 30-minute length, the job's saved hours, the plan's rules, books at once, change until 12 hours before, no reminder; his last choices laid over. */
export function pageDefaults(kept: PageKept, calendars: readonly Calendar[], rules: Rules = PAGE_RULES): PageForm {
  const main = calendars.find((c) => c.main) ?? calendars[0];
  const calendar = calendars.some((c) => targetKey(c.target) === kept.calendar) ? kept.calendar! : targetKey(main?.target);
  const video = calendars.find((c) => targetKey(c.target) === calendar)?.video ?? [];
  const minutes = kept.minutes && kept.minutes >= 5 && kept.minutes <= 480 ? kept.minutes : 30;
  return {
    title: "",
    slug: "",
    slugSet: false,
    note: "",
    lengths: [newLength(minutes, [], video)],
    hours: "saved",
    rules: { ...rules },
    mode: kept.mode === "ask" ? "ask" : "instant",
    changeUntil: kept.changeUntil === -1 ? null : kept.changeUntil !== undefined && kept.changeUntil >= 0 ? kept.changeUntil : 720,
    remind: kept.remind !== undefined && kept.remind > 0 ? kept.remind : null,
    ends: "",
    maxBookings: null,
    calendar,
    gate: { email: kept.email === "optional" ? "optional" : "required", domains: [], questions: [] },
    confirm: null,
  };
}

/** Whether a page confirms the address: his own choice, else on once it books at once or holds a domain. */
export function pageConfirms(form: Pick<PageForm, "confirm" | "gate" | "mode">): boolean {
  if (form.gate.email === "off") return false;
  return form.confirm ?? (form.mode === "instant" || form.gate.domains.length > 0);
}

const placeOf = (l: LengthForm): Place =>
  l.where === "meet" || l.where === "teams" ? { kind: "video", video: l.where } : l.where === "place" ? { kind: "place", text: l.placeText.trim(), ...(l.drive ? { drive: true } : {}) } : l.where === "phone" ? { kind: "phone", calls: l.calls } : { kind: "later" };

/** What LifeOS's `meet:savePage` takes, the whole page, with no key left undefined. */
export function pageInputOf(form: PageForm, zone: string, calendars: readonly Calendar[], target?: Target | null): PageInput {
  const note = form.note.trim();
  const chosen = target !== undefined ? target : (calendars.find((c) => targetKey(c.target) === form.calendar)?.target ?? null);
  const inPerson = form.lengths.some((l) => l.where === "place" && l.drive);
  return {
    slug: form.slug,
    title: form.title.trim(),
    ...(note ? { note } : {}),
    types: form.lengths.map((l) => ({ id: l.id, minutes: l.minutes, place: placeOf(l), questions: l.questions })),
    hours: form.hours,
    rules: { ...form.rules, travel: inPerson },
    mode: form.mode,
    change: { allowed: form.changeUntil !== null, untilMinutes: form.changeUntil ?? 0 },
    ...(form.remind ? { remind: form.remind } : {}),
    gate: { email: form.gate.email, domains: form.gate.email === "off" ? [] : form.gate.domains, questions: form.gate.questions },
    confirmEmail: pageConfirms(form),
    limits: { ...(form.ends ? { endsAt: endOfDay(form.ends) } : {}), ...(form.maxBookings ? { maxBookings: form.maxBookings } : {}) },
    target: chosen,
    zone,
  };
}

/** A page he made, as the form shows it again. */
/** A saved length as the maker edits it. */
export function lengthFormOf(t: PageDoc["types"][number]): LengthForm {
  return {
    id: t.id,
    minutes: t.minutes,
    where: t.place.kind === "video" ? t.place.video : t.place.kind,
    placeText: t.place.kind === "place" ? t.place.text : "",
    calls: t.place.kind === "phone" ? t.place.calls : "me",
    drive: t.place.kind === "place" ? !!t.place.drive : true,
    questions: t.questions.map((q) => ({ ...q })),
  };
}

export function pageFormOf(doc: PageDoc): PageForm {
  return {
    title: doc.title,
    slug: doc.slug,
    slugSet: true,
    note: doc.note ?? "",
    lengths: doc.types.map(lengthFormOf),
    hours: doc.hours === "saved" ? "saved" : doc.hours.map((d) => d.map((r) => ({ ...r }))),
    rules: { ...doc.rules, busySectors: [...doc.rules.busySectors] },
    mode: doc.mode,
    changeUntil: doc.change.allowed ? doc.change.untilMinutes : null,
    remind: doc.remind ?? null,
    ends: doc.limits.endsAt ? dateIn(doc.limits.endsAt, doc.zone) : "",
    maxBookings: doc.limits.maxBookings ?? null,
    calendar: targetKey(doc.target),
    gate: { email: doc.gate.email, domains: [...doc.gate.domains], questions: doc.gate.questions.map((q) => ({ ...q })) },
    confirm: doc.confirmEmail,
  };
}

/** The title writes the address until he types one himself. */
export const withTitle = (form: PageForm, title: string): PageForm => ({ ...form, title, ...(form.slugSet ? {} : { slug: slugOf(title) }) });

export type PageField = "title" | "slug" | "lengths" | "hours" | "ends";
export type PageErrors = Partial<Record<PageField, string>>;

/** A week of hours LifeOS takes: each range ends after it starts, inside one day, and ranges of a day do not overlap. */
export function hoursFault(hours: readonly DayHours[]): string | null {
  if (hours.length !== 7) return "Give each day of the week";
  for (const day of hours) {
    const sorted = [...day].sort((a, b) => a.from - b.from);
    for (const [k, r] of sorted.entries()) {
      if (!(r.to > r.from) || r.from < 0 || r.to > 1440) return "End each day's hours after they start";
      if (k > 0 && r.from < sorted[k - 1]!.to) return "A day's hours overlap";
    }
  }
  if (hours.every((d) => d.length === 0)) return "Open at least one day";
  return null;
}

/** What is wrong, by field, in his words; a draft needs a title and an address alone. */
export function checkPage(form: PageForm, today: string, publish: boolean): PageErrors {
  const errors: PageErrors = {};
  if (!form.title.trim()) errors.title = "Give it a title";
  if (!form.slug) errors.slug = "Give it an address";
  else if (!SLUG.test(form.slug)) errors.slug = "Letters, numbers and dashes only, starting and ending with a letter or number";
  if (!publish) return errors;
  if (!form.lengths.length) errors.lengths = "Offer at least one length";
  else if (form.lengths.some((l) => l.where === "place" && !l.placeText.trim())) errors.lengths = "Say where each in-person length meets";
  if (form.hours !== "saved") {
    const fault = hoursFault(form.hours);
    if (fault) errors.hours = fault;
  }
  if (form.ends && form.ends < today) errors.ends = "Pick today or a later day";
  return errors;
}

// ── the choices' words ────────────────────────────────────────────────

const choices = (values: readonly number[], words: (m: number) => string = minutesWords) => values.map((v) => ({ value: String(v), label: words(v) }));

export const BUFFER_CHOICES = choices([0, 5, 10, 15, 30, 45, 60]);
export const EVERY_CHOICES = choices([15, 20, 30, 45, 60]);
export const NOTICE_CHOICES = choices([0, 60, 120, 240, 720, 1440, 2880, 10080], (m) => (m === 0 ? "None" : minutesWords(m)));
export const AHEAD_CHOICES = choices([7, 14, 30, 60, 90], (d) => `${d} days`);
export const PER_DAY_CHOICES = [{ value: "0", label: "No limit" }, ...[1, 2, 3, 4, 6, 8].map((n) => ({ value: String(n), label: String(n) }))];
export const CHANGE_CHOICES = [{ value: "-1", label: "Not at all" }, ...choices([60, 240, 720, 1440, 2880], (m) => `${minutesWords(m)} before`)];
export const REMIND_CHOICES = [{ value: "0", label: "No reminder" }, ...choices([60, 1440], (m) => `${minutesWords(m)} before`)];
export const CAP_CHOICES = [{ value: "0", label: "No limit" }, ...[5, 10, 20, 50, 100].map((n) => ({ value: String(n), label: String(n) }))];
export const LENGTH_MINUTES = [15, 20, 30, 45, 60, 90, 120];
export { minutesWords };

/** Where a length meets, as the maker's line says it: "Google Meet", "Room 204", "Phone call, you call them". */
function whereWords(l: LengthForm): string {
  return l.where === "meet" ? "Google Meet" : l.where === "teams" ? "Teams meeting" : l.where === "place" ? l.placeText.trim() || "In person" : l.where === "phone" ? (l.calls === "me" ? "Phone call, you call them" : "Phone call, they call you") : "Place to follow";
}

/** "30 min, Google Meet": a length's line. */
export function lengthLine(l: LengthForm): string {
  return `${minutesWords(l.minutes)}, ${whereWords(l)}`;
}

/**
 * Each length's name in Share, never two alike, for its row and its Copy press: its minutes alone ("30 min"), or with
 * its place in the maker's words when another length has the same minutes ("30 min, Google Meet"). Two that still
 * read alike take their number in the maker's order ("30 min, Google Meet (2)"). A place that itself ends in a number
 * could still tie ("Room 204 (1)"): then every length of those minutes leads with its own number ("30 min (3), Room
 * 204 (1)").
 */
export function lengthNames(lengths: readonly LengthForm[]): string[] {
  const base = lengths.map((l) => (lengths.some((o) => o !== l && o.minutes === l.minutes) ? lengthLine(l) : minutesWords(l.minutes)));
  const numbered = base.map((name, i) => (base.filter((n) => n === name).length < 2 ? name : `${name} (${base.slice(0, i + 1).filter((n) => n === name).length})`));
  const tied = new Set(lengths.filter((_, i) => numbered.indexOf(numbered[i]!) !== i).map((l) => l.minutes));
  return lengths.map((l, i) => (tied.has(l.minutes) ? `${minutesWords(l.minutes)} (${lengths.slice(0, i + 1).filter((o) => o.minutes === l.minutes).length}), ${whereWords(l)}` : numbered[i]!));
}

/** Whether a length's name fits Share's 48px name column at 12px: "45 min", "1 hour", "8 hours"; "1 h 30 min" and a name with its place do not. */
export const nameFitsColumn = (name: string): boolean => name.length <= 7 && /^\d+ (min|hours?)$/.test(name);

/** The sectors as LifeOS names them, for "Busy when". */
export const SECTORS: readonly MeetSector[] = ["cosmic", "hypixel", "purdue", "ref", "unify", "life"];
