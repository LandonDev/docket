import { useMemo } from "react";
import type { SectorKey } from "@shared/work";
import { clockTime } from "../../lib/duration";
import type { AttentionRow } from "@shared/work/meet";
import { act, answerOf, useLifeosRows } from "../today/lifeos";
import { goTo } from "../today/open";
import { useStableRows } from "../today/stable";
import { comeBack, leave } from "../today/store";
import type { TodayAnswer, TodayEnv, TodayRow, TodaySection, TodaySource, TodayWorkspace } from "../today/types";
import type { LifeosSession } from "../shell/lifeos";
import { ATTENTION, meetWrites } from "./data";
import { placeFor, setPlace, type SchedulingTarget } from "./place";

/**
 * Scheduling on Today (docs/agents/work-today.md "Adding to Today"; docs/agents/work-meet.md "Today"): what of the
 * meeting pickers waits on his press, from LifeOS's own rows (`meet:attention`) on Today's one session: a booking
 * request (Approve, Decline, in place), a poll everyone has answered (its press opens the report to pick), and a
 * booking whose calendar write waits or was refused (Retry). Never a booked meeting: Meetings lists those. A row's
 * title is his own page's or poll's title, nothing a visitor typed; the time LifeOS words after it stands in Today's
 * time column, as every other row's does.
 */

const SECTION: TodaySection = { id: "meet", title: "Scheduling", order: 45, empty: "", fold: 5, lifeos: true, bones: "lines" };

/** The kinds Today lists, each with its second line. */
const SHOWN: Partial<Record<AttentionRow["kind"], string>> = {
  "booking.asked": "A request waits for you",
  "poll.complete": "Everyone has answered",
  "calendar.pending": "Not on the calendar yet",
};

export const attentionKey = (row: Pick<AttentionRow, "key">): string => `meet:${row.key}`;

/** What a row opens: a poll's report, or the booking on its page. */
function targetOfRow(row: AttentionRow): SchedulingTarget {
  if (row.ref.table === "meetPolls") return { poll: row.ref.id };
  if (row.ref.table === "meetBookings") return { booking: row.ref.id };
  return null;
}

type Ways = {
  workspaceOf(sector: SectorKey): TodayWorkspace | null;
  open(workspace: TodayWorkspace, target: SchedulingTarget): void;
  decide(row: AttentionRow, approve: boolean): Promise<void>;
  retry(row: AttentionRow): Promise<void>;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The time LifeOS words after a title ("Intro call, Tue, Dec 8, 2:00 PM"), its `timeIn`. */
const TITLE_TIME = /, (?:Sun|Mon|Tue|Wed|Thu|Fri|Sat), ([A-Z][a-z]{2}) (\d{1,2}), (\d{1,2}):(\d{2})[\s\u202f]([AP])M$/;

/**
 * A title and the time worded after it, apart: the wall-clock time read back in the year nearest `now`. A title with
 * no such time is kept whole.
 */
export function titleTime(title: string, now: number): { title: string; at: number | null } {
  const m = TITLE_TIME.exec(title);
  const month = m ? MONTHS.indexOf(m[1]!) : -1;
  if (!m || month < 0) return { title, at: null };
  const hour = (Number(m[3]) % 12) + (m[5] === "P" ? 12 : 0);
  const year = new Date(now).getFullYear();
  const near = [year - 1, year, year + 1].map((y) => new Date(y, month, Number(m[2]), hour, Number(m[4])).getTime());
  const at = near.reduce((a, b) => (Math.abs(b - now) < Math.abs(a - now) ? b : a));
  return { title: title.slice(0, m.index), at };
}

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short" });
const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/**
 * A time short enough for Today's 80px time column: "2:00 PM" on `now`'s day, "Tue 2:00 PM" within a week either
 * way, else "Dec 22".
 */
export function shortWhen(at: number, now: number): string {
  const day = (t: number): number => new Date(t).setHours(0, 0, 0, 0);
  const apart = Math.round((day(at) - day(now)) / 86_400_000);
  if (apart === 0) return clockTime(at);
  if (Math.abs(apart) < 7) return `${WEEKDAY.format(at)} ${clockTime(at)}`;
  return MONTH_DAY.format(at);
}

/**
 * The time a row's verbs act on, in full for beside them: the clock on `now`'s day, "Tue 2:00 PM" within a week either
 * way, else "Dec 22, 2:00 PM", the date with its clock, so two requests on one far date still read apart.
 */
export function actsOnWords(at: number, now: number): string {
  const near = shortWhen(at, now);
  return /\d:\d\d/.test(near) ? near : `${near}, ${clockTime(at)}`;
}

/** LifeOS's rows as Today's: the kinds above alone, of a sector with a job; a request by the time it asks for. */
export function attentionRows(rows: readonly AttentionRow[], ways: Ways, now = Date.now()): TodayRow[] {
  return rows.flatMap((row): TodayRow[] => {
    const detail = SHOWN[row.kind];
    const workspace = detail ? ways.workspaceOf(row.sector) : null;
    if (!detail || !workspace) return [];
    const target = targetOfRow(row);
    // A booking's time goes to the time column (a request's own instant where LifeOS gives it); a poll's is its last answer.
    const split = titleTime(row.title, now);
    const meetingAt = row.kind === "booking.asked" ? (row.by ?? split.at) : split.at;
    const when = row.kind === "poll.complete" ? shortWhen(row.at, now) : meetingAt !== null ? shortWhen(meetingAt, now) : undefined;
    return [
      {
        key: attentionKey(row),
        section: SECTION.id,
        sector: row.sector,
        title: split.title,
        detail,
        ...(when ? { when } : {}),
        // A request's verbs and a waiting write's Retry act on its time: it stays readable, in full, while they show.
        ...(meetingAt !== null && (row.kind === "booking.asked" || row.kind === "calendar.pending") ? { actsOn: actsOnWords(meetingAt, now) } : {}),
        // Requests lead, by the meeting each asks for, soonest first: a row with no `at` keeps LifeOS's order after them.
        ...(row.kind === "booking.asked" ? { at: row.by ?? row.at } : {}),
        workspace: { environmentId: workspace.environmentId, workspaceId: workspace.workspaceId },
        open: () => ways.open(workspace, target),
        ...(row.kind === "booking.asked"
          ? {
              // Approve ends on the row's edge, where the page and the booking's sheet put it.
              acts: [
                { label: "Decline", run: () => ways.decide(row, false) },
                { label: "Approve", run: () => ways.decide(row, true) },
              ],
            }
          : row.kind === "calendar.pending"
            ? { acts: [{ label: "Retry", run: () => ways.retry(row) }] }
            : {}),
      },
    ];
  });
}

const pick = (value: AttentionRow[]): AttentionRow[] => (Array.isArray(value) ? value : []);
const idOf = (row: AttentionRow): string => row.key;
const NO_ARGS = {};
const NONE: readonly TodayRow[] = [];

/** His press on a row, written through the session that read its sector; a request his press settled leaves the page. */
export function waysOf(workspaceOf: Ways["workspaceOf"], sessionOf: (sector: SectorKey) => LifeosSession): Ways {
  return {
    workspaceOf,
    open: (workspace, target) => {
      setPlace(workspace.workspaceId, placeFor(target));
      goTo(workspace, { view: "scheduling" });
    },
    decide: async (row, approve) => {
      const key = attentionKey(row);
      leave(key);
      try {
        await act({ run: () => meetWrites(sessionOf(row.sector)).decide(row.ref.id, approve), message: approve ? "Approved" : "Declined", failed: approve ? "approve it" : "decline it" });
      } catch (error) {
        comeBack(key);
        throw error;
      }
    },
    retry: async (row) => {
      await act({ run: () => meetWrites(sessionOf(row.sector)).retry(row.ref.id), message: "Trying the calendar again", failed: "try again" });
    },
  };
}

function useAttention(env: TodayEnv): TodayAnswer {
  const read = useLifeosRows<AttentionRow[], AttentionRow>(env, ATTENTION, NO_ARGS, pick, idOf);
  const lifeos = env.lifeos;
  const found = read.rows;
  const sessionOf = read.sessionOf;
  const workspaceOf = env.workspaceOf;
  const ways = useMemo(() => waysOf(workspaceOf, sessionOf), [workspaceOf, sessionOf]);
  const built = useMemo(() => found && attentionRows(found, ways), [found, ways]);
  const rows = useStableRows(built ?? NONE, ways);
  return useMemo(() => answerOf(read, built && rows, lifeos, "polls and bookings", undefined, (sector) => workspaceOf(sector)?.name), [read, built, rows, lifeos, workspaceOf]);
}

export const source: TodaySource = { id: "meet", section: SECTION, use: useAttention };
