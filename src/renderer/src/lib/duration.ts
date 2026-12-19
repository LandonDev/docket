import { usePaneVisible } from "../hooks/paneVisibility";
import { useClock } from "./turnClock";

/** How long ago and how long, in the app's short form ("now", "5m", "1m 32s"), and the second hand that drives them. */

export function timeAgo(ts: number): string {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

/** A task's or a step's time shows once it says something: under this it
 *  is noise ("0s" for a step that was skipped at once). */
export const TIME_SHOWN_FROM_MS = 1500;

export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${s % 60 ? ` ${s % 60}s` : ""}`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h${m % 60 ? ` ${m % 60}m` : ""}`;
  const d = Math.floor(h / 24);
  return `${d}d${h % 24 ? ` ${h % 24}h` : ""}`;
}

/** An age in whole minutes, "<1m", "12m", "2h 14m": for text a half-minute
 *  clock refreshes (useSlowClock), which would jump a second hand 30s at a time. */
export function minuteAge(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60_000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
}

const clocks = new Map<string, Intl.DateTimeFormat>();

/** The app's one clock time, "2:02 PM": 12-hour on every locale, in the zone of the device it is read on (shared
 *  etaWords.ts `clockWords` says the same with its day); `locale` and `zone` for a test. Never a host's words or a
 *  24-hour form. */
export function clockTime(ts: number, locale?: string, zone?: string): string {
  const key = `${locale ?? ""}:${zone ?? ""}`;
  let clock = clocks.get(key);
  if (!clock) {
    clock = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", hour12: true, timeZone: zone });
    clocks.set(key, clock);
  }
  return clock.format(ts);
}

const dates = new Map<string, Intl.DateTimeFormat>();

/** The day an instant falls on in `zone` (the device's when absent), as a count of days. */
function dayNumber(t: number, zone?: string): number {
  const key = zone ?? "";
  let fmt = dates.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "numeric", day: "numeric", timeZone: zone });
    dates.set(key, fmt);
  }
  const p = Object.fromEntries(fmt.formatToParts(t).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year!, p.month! - 1, p.day!) / 86_400_000;
}

const days = new Map<string, Intl.DateTimeFormat>();

/** A clock time that names its day when that is not today in the zone it is read in: "2:02 PM" today, "Mon 2:02 PM"
 *  within the last six days, "Nov 3, 2:02 PM" before that. `now`, `locale` and `zone` for a test. */
export function dayTime(ts: number, now = Date.now(), locale?: string, zone?: string): string {
  const ago = dayNumber(now, zone) - dayNumber(ts, zone);
  if (ago === 0) return clockTime(ts, locale, zone);
  const near = ago > 0 && ago < 7;
  const key = `${locale ?? ""}:${zone ?? ""}:${near}`;
  let fmt = days.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, near ? { weekday: "short", timeZone: zone } : { month: "short", day: "numeric", timeZone: zone });
    days.set(key, fmt);
  }
  return near ? `${fmt.format(ts)} ${clockTime(ts, locale, zone)}` : `${fmt.format(ts)}, ${clockTime(ts, locale, zone)}`;
}

/** The day a thing ended, where a row has no room for the hour too: the clock today, "Sun" this week, "Dec 5" before. */
export function dayShort(ts: number, now = Date.now(), locale?: string, zone?: string): string {
  const whole = dayTime(ts, now, locale, zone);
  const ago = dayNumber(now, zone) - dayNumber(ts, zone);
  return ago === 0 ? whole : whole.slice(0, whole.length - clockTime(ts, locale, zone).length).replace(/,? $/, "");
}

/** When a thing still going began, on his clock: "Since 3:40 PM", "Since Mon 11:50 PM" (the watching line's hover). */
export const sinceWords = (ts: number, now = Date.now(), zone?: string): string => `Since ${dayTime(ts, now, undefined, zone)}`;

/** Epoch ms on the shared second hand while `active` and the pane is on screen; a still 0 otherwise. */
export function useNow(active: boolean): number {
  // Both hooks run every render: `active &&` would skip the second one.
  const visible = usePaneVisible();
  return useClock(active && visible);
}
