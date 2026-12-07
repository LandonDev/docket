// @vitest-environment jsdom
/**
 * A meeting a booking or a poll's pick made names who booked, or whom the pick invited, first on its List row's With
 * line, a matched contact opening their page, and offers its link as Join under the start (LifeOS `meet:ofEvents`).
 * Every person and address is a stand-in.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workTestClock } from "../testClock";

const now = workTestClock();
const lifeos = vi.hoisted(() => ({ asked: [] as { name: string; args: unknown }[], meetings: [] as unknown[] }));
vi.mock("../shell/lifeos", async (original) => ({
  ...(await original<object>()),
  useLifeosQuery: (_session: unknown, name: string, args: unknown) => {
    lifeos.asked.push({ name, args });
    if (name === "people:directory") return { status: "ready", value: [{ _id: "p_tom", name: "Tom Beck", emails: ["tom@school.edu"] }] };
    if (name === "meet:ofEvents") return { status: "ready", value: lifeos.meetings };
    return { status: "loading" };
  },
}));
const opened = vi.hoisted(() => [] as string[]);
vi.mock("../../lib/native", async (original) => ({ ...(await original<object>()), openUrl: (url: string) => (opened.push(url), Promise.resolve()) }));
vi.mock("convex/react", async (original) => ({ ...(await original<object>()), ConvexProvider: ({ children }: { children: unknown }) => children }));
const events = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock("../tasks/client", async (original) => ({ ...(await original<object>()), viewsClients: () => ({ agenda: { useEvents: () => events.rows } }) }));
vi.mock("../tasks/kept", () => ({ keptAgenda: (client: unknown) => client }));

const { View } = await import("./AgendaView");
const { resetAgendaPlace } = await import("./place");
const { openWorkView, workViewNow } = await import("../../lib/workSwitch");

beforeEach(() => {
  vi.useFakeTimers({ now, toFake: ["Date"] });
  localStorage.clear();
  lifeos.asked.length = 0;
  opened.length = 0;
  resetAgendaPlace();
});
afterEach(() => {
  cleanup();
  openWorkView(null);
  resetAgendaPlace();
  vi.useRealTimers();
});

const props = { env: "box", workspace: { id: "ws", environmentId: "box" }, sector: "purdue", lifeos: { client: {}, state: "connected" }, startThread: () => {} } as never;
const TEAMS = "https://teams.microsoft.com/l/meetup-join/stand-in";
const event = (attendees: { address: string }[] = []) => ({ _id: "ev1", title: "Office hours", sector: "purdue", startsAt: now + 3_600_000, allDay: false, attendees, meet: { kind: "booking", id: "b1" } });
const booking = (patch: Record<string, unknown> = {}) => ({
  eventId: "ev1",
  kind: "booking",
  id: "b1",
  title: "Office hours",
  who: { name: "Ana Ruiz", email: "ana@example.com", confirmed: false },
  answers: [],
  place: { kind: "video", video: "teams" },
  join: TEAMS,
  joinKind: "teams",
  written: true,
  stands: true,
  ...patch,
});

describe("Agenda's booked meetings", () => {
  it("reads the list's meetings for its sector and names the booker first, before the sector's people", async () => {
    events.rows = [event([{ address: "tom@school.edu" }])];
    lifeos.meetings = [booking()];
    render(<View {...props} />);
    await act(async () => {});
    const asked = lifeos.asked.find((a) => a.name === "meet:ofEvents");
    expect(asked?.args).toMatchObject({ sector: "purdue" });
    expect(screen.getByText(/^With/).textContent).toBe("With Ana Ruiz, Tom Beck");
    // A booker no contact matched is their name alone.
    expect(screen.queryByRole("button", { name: "Ana Ruiz" })).toBeNull();
  });

  it("opens a matched booker's page, and names them once", async () => {
    events.rows = [event([{ address: "tom@school.edu" }])];
    lifeos.meetings = [booking({ who: { name: "Tom Beck", email: "tom@school.edu", confirmed: true, personId: "p_tom" } })];
    render(<View {...props} />);
    await act(async () => {});
    expect(screen.getByText(/^With/).textContent).toBe("With Tom Beck");
    fireEvent.click(screen.getByRole("button", { name: "Tom Beck" }));
    expect(workViewNow()).toEqual({ workspaceId: "ws", view: "people", person: "p_tom" });
  });

  it("joins the meeting from under its start, the press named for the link's kind", async () => {
    events.rows = [event()];
    lifeos.meetings = [booking()];
    render(<View {...props} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Join Teams meeting" }));
    expect(opened).toEqual([TEAMS]);
  });

  it("offers no Join while the link is still to come, and names a pick's invited people", async () => {
    events.rows = [event()];
    lifeos.meetings = [
      booking({
        kind: "poll",
        who: undefined,
        people: [
          { name: "Pat Lee", email: "pat@example.com", confirmed: true },
          { name: "Sam Ortiz", email: "sam@example.com", confirmed: true },
        ],
        join: undefined,
        joinKind: undefined,
      }),
    ];
    render(<View {...props} />);
    await act(async () => {});
    expect(screen.queryByRole("button", { name: /^Join/ })).toBeNull();
    expect(screen.getByText(/^With/).textContent).toBe("With Pat Lee, Sam Ortiz");
  });
});
