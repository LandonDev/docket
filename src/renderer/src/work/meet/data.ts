import { useEffect, useMemo, useState } from "react";
import { makeFunctionReference } from "convex/server";
import type { SectorKey } from "@shared/work";
import { listOf, type BookingRow, type DayHours, type MeetList, type PageDoc, type PageInput, type PollDoc, type PollInput, type PollReport, type Rules, type Target } from "@shared/work/meet";
import { MeetRequestSchemas, type MeetByPerson, type MeetOrigin } from "@shared/contract-work-meet";
import { registry } from "../../lib/connection";
import { saveDownload } from "../../lib/native";
import { openWorkView } from "../../lib/workSwitch";
import { workErrorWords } from "../../lib/workErrorWords";
import { loadToast } from "../../components/ui/toaster";
import { tellAdded, type AddedWords, type OpWatcher } from "../agenda/added";
import { writeMail } from "../mail/mailto";
import type { DirectoryPerson } from "../people/model";
import { sessionWords, useLifeosQuery, type LifeosQuery, type LifeosSession } from "../shell/lifeos";

/**
 * The one seam between meeting pickers' screens and the rest of the world (docs/agents/work-meet.md "Docket's
 * screens"): LifeOS's `meet:*` functions on the workspace's own sector session, as People and New event read and
 * write it, and the few things only a host answers. Nothing else in work/meet talks to LifeOS or a host. Reads are
 * Convex subscriptions, so a write by anyone (this window, a thread, a visitor's answer) lands without a re-read.
 * Tests and previews stand a `FakeConvex` behind the session and answer the host from fixtures.
 */

// ── reads ──────────────────────────────────────────────────────────────

/** A job's polls and pages, always whole: a stray answer reads as an empty list (`listOf`). */
export function useMeetList(lifeos: LifeosSession, sector: SectorKey): LifeosQuery<MeetList> {
  const read = useLifeosQuery<MeetList>(lifeos, "meet:list", { sector });
  const value = read.status === "ready" ? read.value : undefined;
  const list = useMemo(() => listOf(value), [value]);
  return read.status === "ready" ? { ...read, value: list } : read;
}
export const usePoll = (lifeos: LifeosSession, id: string): LifeosQuery<PollDoc | null> => useLifeosQuery<PollDoc | null>(lifeos, "meet:poll", { id });
export const useReport = (lifeos: LifeosSession, id: string): LifeosQuery<PollReport | null> => useLifeosQuery<PollReport | null>(lifeos, "meet:report", { id });
export const usePeople = (lifeos: LifeosSession, sector: SectorKey): LifeosQuery<DirectoryPerson[]> => useLifeosQuery<DirectoryPerson[]>(lifeos, "people:directory", { sector });
export const usePage = (lifeos: LifeosSession, id: string): LifeosQuery<PageDoc | null> => useLifeosQuery<PageDoc | null>(lifeos, "meet:page", { id });
export const useBookings = (lifeos: LifeosSession, pageId: string): LifeosQuery<BookingRow[]> => useLifeosQuery<BookingRow[]>(lifeos, "meet:bookings", { pageId });
export const useBooking = (lifeos: LifeosSession, id: string): LifeosQuery<BookingRow | null> => useLifeosQuery<BookingRow | null>(lifeos, "meet:booking", { id });
/** The job's saved open hours (seven days, Sunday first) and its default rules; LifeOS's defaults while unset. */
/** What wants him now, for Today and the tells (`meet:attention {}`): Today reads it on its one session for every job. */
export const ATTENTION = "meet:attention";

export const useHours = (lifeos: LifeosSession, sector: SectorKey): LifeosQuery<{ hours: DayHours[]; rules: Rules }> => useLifeosQuery<{ hours: DayHours[]; rules: Rules }>(lifeos, "meet:hours", { sector });

/**
 * LifeOS functions a control waits on (CONTRACT.md §4): a control that calls one is drawn only while its flag is true
 * here. All three are live since LifeOS's second backend pass (`meet:cancelBooking`, `meet:moveBooking`,
 * `meet:personalLink`); a flag stays so a call that is withdrawn again hides its control in one line.
 */
export const LIVE: Record<"cancelBooking" | "moveBooking" | "personalLink", boolean> = {
  cancelBooking: true,
  moveBooking: true,
  personalLink: true,
};

/**
 * A page's open starts for one length (`meet:slots`), by the visitor's own rule across every job; `booking` sets that
 * booking's own time and meeting aside (Move). At most 31 days a read.
 */
export const useSlots = (lifeos: LifeosSession, args: { pageId: string; typeId: string; from: number; to: number; booking?: string }): LifeosQuery<{ minutes: number; slots: number[] }> =>
  useLifeosQuery<{ minutes: number; slots: number[] }>(lifeos, "meet:slots", args);

/**
 * A calendar a poll or page of the job may write to (`meet:targets`): the job's Google calendars whose grant writes,
 * then its Outlook account on the `local` route; `main` marks the one to offer first, `video` the meeting links its
 * carrier makes with the meeting.
 */
export interface Calendar {
  id: string;
  label: string;
  target: Target;
  main?: true;
  video: ("meet" | "teams")[];
}
type TargetRow = Target & { label: string; main?: true; video: ("meet" | "teams")[] };
export function calendarsOf(rows: readonly TargetRow[]): Calendar[] {
  return rows.map(({ label, main, video, ...target }) => ({ id: `${target.route}|${target.account}|${target.calendarId ?? ""}`, label, target, ...(main ? { main } : {}), video }));
}
/** The job's calendars, main first; null while they are read, none when the read fails. */
export function useCalendars(lifeos: LifeosSession, sector: SectorKey): Calendar[] | null {
  const read = useLifeosQuery<{ targets: TargetRow[] }>(lifeos, "meet:targets", { sector });
  return useMemo(() => {
    if (read.status === "failed") return [];
    if (read.status !== "ready") return null;
    const all = calendarsOf(read.value.targets);
    return [...all.filter((c) => c.main), ...all.filter((c) => !c.main)];
  }, [read]);
}

// ── writes, each his own press ─────────────────────────────────────────

/**
 * LifeOS's refusal in his words: a `ConvexError` carries its sentence (or `{code, message}`) as its data; anything
 * else goes through Work's words, never LifeOS's raw text.
 */
export function meetErrorWords(error: unknown, fallback: string): string {
  const data = (error as { data?: unknown } | null)?.data;
  if (typeof data === "string" && data.trim()) return data;
  if (data && typeof data === "object" && typeof (data as { message?: unknown }).message === "string") return (data as { message: string }).message;
  return workErrorWords(error) || fallback;
}

/** A refusal LifeOS answered as a value (`{ok: false, code, message, next?}`), as `write` throws it; else null. */
export function meetRefusal(error: unknown): { code: string; message: string; next: number[] } | null {
  const data = (error as { data?: unknown } | null)?.data as { ok?: unknown; code?: unknown; message?: unknown; next?: unknown } | undefined;
  if (!data || typeof data !== "object" || data.ok !== false || typeof data.code !== "string") return null;
  const next = Array.isArray(data.next) ? data.next.filter((n): n is number => typeof n === "number") : [];
  return { code: data.code, message: typeof data.message === "string" ? data.message : "", next };
}

/** The code LifeOS refused with (`stale`, `shape`), or null. */
export const meetErrorCode = (error: unknown): string | null => {
  const data = (error as { data?: unknown } | null)?.data;
  return data && typeof data === "object" && typeof (data as { code?: unknown }).code === "string" ? (data as { code: string }).code : null;
};

async function write<T>(lifeos: LifeosSession, name: string, args: Record<string, unknown>): Promise<T> {
  if (!lifeos.client) throw new Error(sessionWords(lifeos));
  const answer = (await lifeos.client.mutation(makeFunctionReference<"mutation">(name), args)) as T | { ok: false; message: string } | null;
  // A refusal LifeOS answers as a value says its own sentence.
  if (answer && typeof answer === "object" && (answer as { ok?: unknown }).ok === false) throw Object.assign(new Error((answer as { message: string }).message), { data: answer });
  return answer as T;
}

export type PickArgs = { id: string; start: number; end: number; allDay?: boolean; attendees: string[]; video?: "meet" | "teams" };

/** His writes to a job's polls. Every one is a mutation of his own session (LifeOS refuses a thread's key). */
export function meetWrites(lifeos: LifeosSession) {
  return {
    savePoll: (args: { id?: string; sector: SectorKey; poll: PollInput }) => write<{ id: string; rev: number }>(lifeos, "meet:savePoll", args),
    publish: (args: { kind: "poll"; id: string; rev: number; publicId?: string }) => write<{ path: string }>(lifeos, "meet:publish", args),
    closePoll: (id: string) => write<{ ok: true }>(lifeos, "meet:closePoll", { id }),
    reopenPoll: (id: string, closesAt?: number) => write<{ ok: true }>(lifeos, "meet:reopenPoll", { id, ...(closesAt ? { closesAt } : {}) }),
    removePoll: (id: string) => write<{ ok: true }>(lifeos, "meet:removePoll", { id }),
    duplicate: (id: string) => write<{ id: string }>(lifeos, "meet:duplicate", { kind: "poll", id }),
    linkAnswer: (answerId: string) => write<{ ok: true }>(lifeos, "meet:linkAnswer", { answerId }),
    removeAnswer: (answerId: string) => write<{ ok: true }>(lifeos, "meet:removeAnswer", { answerId }),
    pick: (args: PickArgs) => write<{ opId?: string; eventId?: string }>(lifeos, "meet:pick", args),
    // Booking pages.
    savePage: (args: { id?: string; sector: SectorKey; page: PageInput }) => write<{ id: string; rev: number }>(lifeos, "meet:savePage", args),
    publishPage: (args: { id: string; rev: number }) => write<{ path: string }>(lifeos, "meet:publish", { kind: "page", ...args }),
    setPageState: (id: string, state: "live" | "paused") => write<{ ok: true }>(lifeos, "meet:setPageState", { id, state }),
    removePage: (id: string) => write<{ ok: true }>(lifeos, "meet:removePage", { id }),
    duplicatePage: (id: string) => write<{ id: string }>(lifeos, "meet:duplicate", { kind: "page", id }),
    saveHours: (sector: SectorKey, hours: DayHours[], rules: Rules) => write<{ ok: true }>(lifeos, "meet:saveHours", { sector, hours, rules }),
    decide: (id: string, approve: boolean) => write<{ ok: true }>(lifeos, "meet:decide", { id, approve }),
    invite: (id: string) => write<{ ok: true }>(lifeos, "meet:invite", { id }),
    linkBooking: (id: string) => write<{ ok: true }>(lifeos, "meet:linkBooking", { id }),
    retry: (id: string) => write<{ ok: true }>(lifeos, "meet:retry", { id }),
    settleClash: (id: string, keep: boolean) => write<{ ok: true }>(lifeos, "meet:settleClash", { id, keep }),
    /** His Add to this job on a booking or an answer whose address is a contact of another job. */
    addToJob: (row: { bookingId: string } | { answerId: string }) => write<{ personId?: string; none?: string }>(lifeos, "meetPeople:addToJob", row),
    // Behind `LIVE`: a control calls these only while its flag is on.
    cancelBooking: (id: string) => write<{ ok: true }>(lifeos, "meet:cancelBooking", { id }),
    /** Throws its refusal (`meetRefusal`): `taken` with the next three open starts, `wait` while the calendar writes the meeting. */
    moveBooking: (id: string, start: number) => write<{ ok: true }>(lifeos, "meet:moveBooking", { id, start }),
    personalLink: (pageId: string, personId: string, secret: string) => write<{ expiresAt: number }>(lifeos, "meet:personalLink", { pageId, personId, secret }),
  };
}
export type MeetWrites = ReturnType<typeof meetWrites>;

/**
 * After a pick: one toast that follows LifeOS's calendar change as New event's does, in the words Pick made from the
 * same move and the same count of people invited as its line and press (`pickTold`): "Adding …" then "Added …",
 * "Sending invites: …" then "Invites sent: …", "Moving …" then "Moved …", or the provider's reason. A pick with no
 * change to follow (a test poll) says nothing. `wordsFor` gives the words by the kind of change LifeOS queued, a first
 * write or an update: the dialog's own words are its reading before the press, and the row is what was done.
 */
export function followPick(lifeos: LifeosSession, opId: string | undefined, title: string, words: AddedWords, load: () => Promise<Parameters<typeof tellAdded>[1]> = loadToast, wordsFor?: (kind: string | undefined) => AddedWords): void {
  const client = lifeos.client as unknown as OpWatcher | null;
  if (!opId || !client) return;
  void load().then((toast) => tellAdded(client, toast, { id: opId, title, invites: false, words, ...(wordsFor ? { wordsFor } : {}) }));
}

/**
 * Where a calendar change stands: not read yet (or none to read), waiting on the calendar, written, or refused with
 * its reason. `first` while it waits or is refused: the change is the meeting's first write, so nothing is on the
 * calendar yet; else it is a move of a meeting the calendar, and its guests, already hold. `sending` while the
 * calendar is writing it this minute: LifeOS refuses a pick then.
 */
export type OpStand = { status: "unread" | "done" } | { status: "waiting"; first: boolean; sending: boolean } | { status: "failed"; first: boolean; reason: string };
const UNREAD: OpStand = { status: "unread" };
const opGet = makeFunctionReference<"query">("calendarOps:get");

type OpRow = { status?: string; kind?: string; error?: string } | null | undefined;

function standOf(row: OpRow): OpStand {
  if (!row) return UNREAD;
  if (row.status === "done") return { status: "done" };
  const first = row.kind === "create";
  if (row.status === "failed") return { status: "failed", first, reason: row.error || "The calendar refused it." };
  return { status: "waiting", first, sending: row.status === "sending" };
}

const sameStand = (a: OpStand, b: OpStand): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The calendar change a pick made, as LifeOS's row says it stands now. A first write still waiting on the calendar,
 * or refused by it, is on no calendar yet, so the report says so and a move of it tells no one of a move. A move
 * still waiting, or refused, is of a meeting the calendar holds at its earlier time: the report says the move waits
 * or failed, never that the meeting is off the calendar. `unread` until LifeOS answers: nothing is said of the
 * calendar before it does.
 */
export function useOpStand(lifeos: LifeosSession, opId: string | undefined): OpStand {
  const client = lifeos.client as unknown as OpWatcher | null;
  const [read, setRead] = useState<{ id: string; stand: OpStand } | null>(null);
  useEffect(() => {
    if (!opId || !client) return;
    const watch = client.watchQuery(opGet, { id: opId });
    const take = (): void => {
      try {
        const stand = standOf(watch.localQueryResult() as OpRow);
        setRead((was) => (was?.id === opId && sameStand(was.stand, stand) ? was : { id: opId, stand }));
      } catch {
        // LifeOS refused the read: the last answer stands.
      }
    };
    const off = watch.onUpdate(take);
    take();
    return off;
  }, [opId, client]);
  return opId && read?.id === opId ? read.stand : UNREAD;
}

// ── the host ───────────────────────────────────────────────────────────

/** Whether this build's hosts offer Preview (`work.meet.preview`): until one does, the maker draws no Preview. */
export const PREVIEW_ON: boolean = MeetRequestSchemas.some((schema) => (schema.shape.method.value as string) === "work.meet.preview");

/** The real page in test mode, for his Preview: a two-hour address the host makes. */
export async function previewAddress(environmentId: string, workspaceId: string, kind: "poll" | "page", id: string): Promise<string> {
  const answer = await registry.linkOf(environmentId).request<{ url: string }>("work.meet.preview", { workspaceId, kind, id });
  return answer.url;
}

/** One host's answer: its origin or none, or no answer at all (unlinked, down, or refusing). */
const asked = async (environmentId: string): Promise<{ answered: true; origin: string | null } | { answered: false }> => {
  try {
    return { answered: true, origin: (await registry.linkOf(environmentId).request<MeetOrigin>("work.meet.origin", {})).origin ?? null };
  } catch {
    return { answered: false };
  }
};

/**
 * Where the public pages are served: the workspace's host's own setting, else the first other host that has one
 * (the box serves the pages; a Mac's job shares its address). With none found, `unchecked` says a host did not
 * answer, so "not set up" is never said of an address no one could ask about.
 */
export async function findOrigin(environmentId: string): Promise<{ origin: string | null; unchecked: boolean }> {
  let unchecked = false;
  for (const id of [environmentId, ...registry.environments().map((e) => e.id).filter((id) => id !== environmentId)]) {
    const answer = await asked(id);
    if (!answer.answered) unchecked = true;
    else if (answer.origin) return { origin: answer.origin, unchecked: false };
  }
  return { origin: null, unchecked };
}

/** The public origin as a read: undefined while the hosts are asked, then the origin or null; `unchecked` when a host did not answer and none was found; `again` asks every host anew. */
export function useMeetOriginRead(environmentId: string): { origin: string | null | undefined; unchecked: boolean; again: () => void } {
  const [found, setFound] = useState<{ env: string; round: number; origin: string | null; unchecked: boolean } | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    void findOrigin(environmentId).then((answer) => live && setFound({ env: environmentId, round, ...answer }));
    return () => {
      live = false;
    };
  }, [environmentId, round]);
  const now = found?.env === environmentId && found.round === round ? found : null;
  return { origin: now ? now.origin : undefined, unchecked: now?.unchecked ?? false, again: () => setRound((n) => n + 1) };
}

/** The public origin as a read: undefined while the hosts are asked, then the origin or null (none found, for whatever reason). */
export function useMeetOrigin(environmentId: string): string | null | undefined {
  return useMeetOriginRead(environmentId).origin;
}

/** A table written into this computer's Downloads under `name` (a name already there gets a number); answers the name it took. */
export async function saveCsv(name: string, text: string): Promise<string> {
  const saved = await saveDownload(name, new TextEncoder().encode(text));
  return saved.split(/[\\/]/).pop() || name;
}

// ── mail, held ─────────────────────────────────────────────────────────

/**
 * A mail to the people asked, as a draft in the job's own Mail: the composer opens filled, from the job's account,
 * and nothing goes until his Send there, held as every mail is. This press sends nothing.
 */
export function draftMail(workspaceId: string, draft: { to: string[]; subject: string; body: string }): void {
  openWorkView({ workspaceId, view: "mail" });
  writeMail({ to: draft.to, cc: [], bcc: [], subject: draft.subject, body: draft.body }, workspaceId);
}

const NO_MEETINGS: MeetByPerson = { bookings: [], polls: [] };

/**
 * A person's meetings set up through this job (`work.meet.byPerson`, the People page's last section): their bookings
 * and the polls they answered, by their confirmed addresses, titles and times alone. A host that cannot answer lists
 * none, as Answered does.
 */
export async function readMeetings(environmentId: string, workspaceId: string, emails: readonly string[]): Promise<MeetByPerson> {
  if (!emails.length) return NO_MEETINGS;
  try {
    const got = await registry.linkOf(environmentId).request<MeetByPerson>("work.meet.byPerson", { workspaceId, emails: emails.slice(0, 50) });
    return { bookings: Array.isArray(got?.bookings) ? got.bookings : [], polls: Array.isArray(got?.polls) ? got.polls : [] };
  } catch {
    return NO_MEETINGS;
  }
}
