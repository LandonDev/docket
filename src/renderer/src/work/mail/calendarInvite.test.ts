import { describe, expect, it } from "vitest";
import { calendarInvite } from "./calendarInvite";

const event = (lines: string, method = "REQUEST") =>
  ["BEGIN:VCALENDAR", method && "METHOD:" + method, "BEGIN:VEVENT", "UID:test", lines, "END:VEVENT", "END:VCALENDAR"].filter(Boolean).join("\r\n");

describe("A calendar attached without an event", () => {
  it("reads folded and escaped text, an organizer and UTC times", () => {
    expect(calendarInvite(event([
      "SUMMARY:Design\\, research and",
      "  planning",
      "LOCATION:Meeting room\\, floor 2",
      'ORGANIZER;CN="Lee, Pat":mailto:pat@example.com',
      "DTSTART:20261218T150000Z",
      "DTEND:20261218T153000Z",
    ].join("\r\n")))).toEqual({
      method: "request", title: "Design, research and planning", place: "Meeting room, floor 2",
      organizer: { name: "Lee, Pat", address: "pat@example.com" },
      start: Date.UTC(2026, 11, 18, 15), end: Date.UTC(2026, 11, 18, 15, 30), allDay: false,
    });
  });

  it.each(["America/New_York", "Eastern Standard Time"])("uses the offset on that day in %s", (zone) => {
    const invite = calendarInvite(event(`DTSTART;TZID="${zone}":20260718T090000\r\nDURATION:PT45M`));
    expect(invite?.start).toBe(Date.UTC(2026, 6, 18, 13));
    expect(invite?.end).toBe(Date.UTC(2026, 6, 18, 13, 45));
  });

  it("keeps local dates and the exclusive end of an all-day event even without METHOD", () => {
    expect(calendarInvite(event("DTSTART;VALUE=DATE:20260308\r\nDTEND;VALUE=DATE:20260310", ""))).toMatchObject({
      start: new Date(2026, 2, 8).getTime(), end: new Date(2026, 2, 10).getTime(), allDay: true,
    });
  });

  it("does not turn cancellations and replies into invitations", () => {
    const time = "DTSTART:20261215T103000";
    expect(calendarInvite(event(time, "CANCEL"))).toMatchObject({ method: "cancel", start: new Date(2026, 11, 15, 10, 30).getTime() });
    expect(calendarInvite(event(time + "\r\nSTATUS:CANCELLED", "PUBLISH"))?.method).toBe("cancel");
    expect(calendarInvite(event(time, "REPLY"))?.method).toBe("reply");
  });

  it.each(["not a calendar", event("SUMMARY:Missing start"), event("DTSTART:20260230T120000Z"),
    event("DTSTART;TZID=Unknown/City:20261215T123000"), event("DTSTART:20261215T120000Z\r\nDTEND:20261215T110000Z"),
    event("DTSTART:20261215T120000Z\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART:20261216T120000Z"),
  ])("leaves an unreadable or multi-event file alone (%#)", (body) => {
    expect(calendarInvite(body)).toBeUndefined();
  });
});
