import { clockTime } from "./duration";

const dayClocks = new Map<string, Intl.DateTimeFormat>();

/** A clock time past today: the weekday within six days ("Thu 9:00 AM"),
 *  the date from a week out ("Nov 12, 9:00 AM"), so a weekday never names
 *  today's. The day is the local calendar's; `locale` for a test. */
export function dayClockTime(ts: number, now: number, locale?: string): string {
  const days = Math.round((startOfDay(ts) - startOfDay(now)) / 86_400_000);
  const shape = days >= 7 ? "date" : "weekday";
  const key = `${shape}|${locale ?? ""}`;
  let clock = dayClocks.get(key);
  if (!clock) {
    clock = new Intl.DateTimeFormat(locale, shape === "date" ? { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true } : { weekday: "short", hour: "numeric", minute: "2-digit", hour12: true });
    dayClocks.set(key, clock);
  }
  return clock.format(ts);
}

function startOfDay(ts: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * When a limit resets, as a line says it: "4:15 PM" inside today, "Thu
 * 9:00 AM" past it, in the reader's own zone and clock. The Accounts page's
 * "Resets …" and the limits strip's "until …" are this one reading.
 */
export function resetClock(resetsAt: number, now: number, locale?: string): string {
  return startOfDay(resetsAt) === startOfDay(now) ? clockTime(resetsAt, locale) : dayClockTime(resetsAt, now, locale);
}
