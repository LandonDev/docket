import ICAL from "ical.js";
import type { MailInvite } from "work-kit/mail";
import { instantIn } from "@shared/work/meet";

// Outlook also sends Windows zone names. Never guess the viewer's zone for an unknown TZID.
const WINDOWS = new Map([
  ["Eastern Standard Time", "America/New_York"],
  ["Central Standard Time", "America/Chicago"],
  ["Mountain Standard Time", "America/Denver"],
  ["US Mountain Standard Time", "America/Phoenix"],
  ["Pacific Standard Time", "America/Los_Angeles"],
  ["GMT Standard Time", "Europe/London"],
  ["W. Europe Standard Time", "Europe/Berlin"],
]);

function when(prop: ICAL.Property) {
  const value = prop.getFirstValue();
  // ICAL normalizes out-of-range dates. Reject those instead of displaying a different day.
  if (!(value instanceof ICAL.Time) || value.toString() !== prop.toJSON()[3]) throw new Error("Invalid event time");
  const { year, month, day, hour, minute, second, isDate } = value;
  const zone = prop.getFirstParameter("tzid");
  // Resolve names with Intl. Never expand recurrence rules supplied by an email.
  const at = value.zone === ICAL.Timezone.utcTimezone ? Date.UTC(year, month - 1, day, hour, minute, second)
    : !isDate && zone ? instantIn(value.toString().slice(0, 10), hour * 60 + minute, WINDOWS.get(zone) ?? zone) + second * 1000
    : new Date(year, month - 1, day, hour, minute, second).getTime();
  return { at, allDay: isDate };
}

/** Read a single event, never granting the file an Agenda id or permission to RSVP. */
export function calendarInvite(body: string): MailInvite | undefined {
  try {
    const calendar = new ICAL.Component(ICAL.parse(body.trim()));
    if (calendar.name !== "vcalendar") return;
    const events = calendar.getAllSubcomponents("vevent");
    const event = events[0];
    if (events.length !== 1 || !event) return;
    const get = (name: string) => {
      const value = event.getFirstPropertyValue(name);
      return typeof value === "string" ? value.trim().slice(0, 300) : undefined;
    };
    const method = String(calendar.getFirstPropertyValue("method") ?? "REQUEST").trim().toUpperCase();
    if (!["REQUEST", "PUBLISH", "REPLY", "CANCEL"].includes(method)) return;
    const from = event.getFirstProperty("dtstart");
    if (!from) return;
    const { at: start, allDay } = when(from);
    const until = event.getFirstProperty("dtend");
    let end: number | undefined;
    if (until) {
      const to = when(until);
      if (to.allDay !== allDay) return;
      end = to.at;
    } else {
      const duration = event.getFirstPropertyValue("duration");
      if (duration instanceof ICAL.Duration) {
        const seconds = duration.toSeconds();
        if (allDay) {
          if (seconds % 86400) return;
          const date = new Date(start);
          end = date.setDate(date.getDate() + seconds / 86400);
        } else end = start + seconds * 1000;
      }
    }
    if (!Number.isFinite(start) || (end !== undefined && (end < start || !Number.isFinite(new Date(end).getTime())))) return;
    const address = get("organizer")?.replace(/^mailto:/i, "");
    const name = event.getFirstProperty("organizer")?.getFirstParameter("cn")?.trim().slice(0, 300);
    return {
      method: method === "CANCEL" || get("status")?.toUpperCase() === "CANCELLED" ? "cancel" : method === "REPLY" ? "reply" : "request",
      title: get("summary") || "(no title)",
      start, end, allDay,
      place: get("location"),
      organizer: address?.includes("@") ? { address, name } : undefined,
    };
  } catch {
    // An unreadable calendar remains an ordinary attachment.
    return;
  }
}
