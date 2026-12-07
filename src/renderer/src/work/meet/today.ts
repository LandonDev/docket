import { useMemo } from "react";
import type { SectorKey } from "@shared/work";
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
 * title is his own page's or poll's title and a time, as LifeOS words it; nothing a visitor typed is on the page.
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

/** LifeOS's rows as Today's: the kinds above alone, of a sector with a job; a request by the time it asks for. */
export function attentionRows(rows: readonly AttentionRow[], ways: Ways): TodayRow[] {
  return rows.flatMap((row): TodayRow[] => {
    const detail = SHOWN[row.kind];
    const workspace = detail ? ways.workspaceOf(row.sector) : null;
    if (!detail || !workspace) return [];
    const target = targetOfRow(row);
    return [
      {
        key: attentionKey(row),
        section: SECTION.id,
        sector: row.sector,
        title: row.title,
        detail,
        // Requests lead, by the meeting each asks for, soonest first: a row with no `at` keeps LifeOS's order after them.
        ...(row.kind === "booking.asked" ? { at: row.by ?? row.at } : {}),
        workspace: { environmentId: workspace.environmentId, workspaceId: workspace.workspaceId },
        open: () => ways.open(workspace, target),
        ...(row.kind === "booking.asked"
          ? {
              acts: [
                { label: "Approve", run: () => ways.decide(row, true) },
                { label: "Decline", run: () => ways.decide(row, false) },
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
