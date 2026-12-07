import { useState, type KeyboardEvent } from "react";
import { bookingWords, bookingStands, calendarWords, clockIn, dateIn, dateWords, dayIn, type BookingRow, type PageDoc } from "@shared/work/meet";
import { confirmAction } from "../../chrome/ConfirmDialog";
import { CopyPlus, MoreHorizontal, Pencil, Trash2 } from "../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { Region } from "../../components/bones";
import { BusyLabel, Button } from "../../components/ui/button";
import { ItemButton } from "../../components/ui/item";
import { ROW_HOLDS, ROW_OPEN, ROW_SHOWS } from "../../components/ui/press";
import { Switch } from "../../components/ui/switch";
import { cn } from "../../lib/cn";
import { EmptyState } from "../../surfaces/SurfaceSkeleton";
import { sayError } from "../canvas/frame";
import { Share } from "../icons";
import { moveBetweenRows } from "../rowKeys";
import { refreshLifeos } from "../shell/lifeos";
import { useMinute } from "../tasks/minute";
import type { WorkViewProps } from "../views/registry";
import { LIST_COLUMN, SECTION_HEADING } from "./bones";
import { BookingSheet, placeWords } from "./BookingSheet";
import { meetErrorWords, meetWrites, useBooking, useBookings, usePage } from "./data";
import { minutesWords } from "./pageModel";
import { openPageMaker, openShare, setPlace, useMeetPlace } from "./place";

/**
 * A booking page's own screen (docs/agents/work-meet.md "A page's screen"), a place within Scheduling as a poll's
 * report is: requests first, each with Approve and Decline; then what is booked, day by day; then what is over or
 * fell through. A row opens the booking's sheet. The header holds the page's one switch (taking bookings or paused),
 * Share and More.
 */


export function PageHead({ env, workspace, lifeos, id }: WorkViewProps & { id: string }) {
  const read = usePage(lifeos, id);
  const page = read.status === "ready" ? read.value : null;
  const [turning, setTurning] = useState(false);
  if (!page) return null;
  const writes = meetWrites(lifeos);
  const failed = (what: string) => (err: unknown) => sayError(new Error(meetErrorWords(err, what)), meetErrorWords(err, what), env);
  const rows: MenuRow[] = [
    { kind: "item", id: "edit", label: "Edit…", icon: Pencil },
    { kind: "item", id: "duplicate", label: "Duplicate", icon: CopyPlus },
    { kind: "sep" },
    { kind: "item", id: "delete", label: "Delete…", icon: Trash2, danger: true },
  ];
  const pick = (row: string): void => {
    if (row === "edit") return openPageMaker(workspace.id, id);
    if (row === "duplicate") return void writes.duplicatePage(id).then((made) => openPageMaker(workspace.id, made.id), failed("LifeOS did not copy the page"));
    if (row === "delete")
      void confirmAction({
        title: `Delete ${page.title}?`,
        body: "Its link stops opening. Meetings already booked stay on your calendar.",
        action: "Delete page",
        danger: true,
        run: async () => {
          await writes.removePage(id);
          setPlace(workspace.id, { page: null, booking: null });
        },
      });
  };
  const live = page.state === "live";
  return (
    <span className="flex min-w-0 items-center gap-1">
      {page.state === "draft" ? (
        <Button variant="ghost" size="sm" onClick={() => openPageMaker(workspace.id, id)}>
          Publish…
        </Button>
      ) : (
        <>
          {page.state === "ended" ? (
            <span className="me-2 text-xs text-muted-foreground">Ended</span>
          ) : (
            // The switch stops a live page taking bookings: it keeps its words at every width, and Share gives up its own.
            <label className="me-2 flex items-center gap-2 text-xs whitespace-nowrap text-muted-foreground">
              Taking bookings
              <Switch
                checked={live}
                disabled={turning}
                onCheckedChange={(on) => {
                  setTurning(true);
                  void writes
                    .setPageState(id, on ? "live" : "paused")
                    .catch(failed(on ? "LifeOS did not open the page again" : "LifeOS did not pause the page"))
                    .finally(() => setTurning(false));
                }}
              />
            </label>
          )}
          <Button variant="ghost" size="sm" aria-label="Share" className="@max-[32rem]/viewhead:px-2" onClick={() => openShare(workspace.id, { page: id })}>
            <Share />
            <span className="@max-[32rem]/viewhead:hidden">Share</span>
          </Button>
        </>
      )}
      <RowsMenu
        label="Booking page"
        align="end"
        rows={rows}
        onPick={pick}
        tip={{ label: "More" }}
        trigger={
          <Button variant="ghost" size="icon-sm" aria-label="More">
            <MoreHorizontal />
          </Button>
        }
      />
    </span>
  );
}

export function PageScreen(props: WorkViewProps & { id: string }) {
  const [round, setRound] = useState(0);
  return <PageRead key={round} {...props} again={() => setRound((n) => n + 1)} />;
}

function PageRead({ env, workspace, lifeos, id, again }: WorkViewProps & { id: string; again: () => void }) {
  const page = usePage(lifeos, id);
  const bookings = useBookings(lifeos, id);
  const [retrying, setRetrying] = useState(false);
  const failure = lifeos.client ? (page.status === "failed" ? page.error : bookings.status === "failed" ? bookings.error : null) : null;
  const doc = page.status === "ready" ? page.value : undefined;
  const rows = bookings.status === "ready" ? bookings.value : undefined;
  return (
    <Region loading={failure === null && (doc === undefined || (doc !== null && rows === undefined))} label="Loading the page's bookings" bones={() => <BookingsDrawing />}>
      {failure !== null ? (
        <EmptyState
          title="The bookings did not load"
          line={meetErrorWords(failure, "LifeOS did not answer")}
          action={{
            label: "Retry",
            busy: retrying,
            onClick: () => {
              setRetrying(true);
              void refreshLifeos(env)
                .catch(() => undefined)
                .finally(() => {
                  setRetrying(false);
                  again();
                });
            },
          }}
        />
      ) : doc === null ? (
        <EmptyState title="This page is gone" action={{ label: "Back to Scheduling", onClick: () => setPlace(workspace.id, { page: null, booking: null }) }} />
      ) : doc && rows ? (
        <Bookings env={env} workspaceId={workspace.id} lifeos={lifeos} page={doc} rows={rows} />
      ) : null}
    </Region>
  );
}

/** ↑ ↓ from booking to booking across the sections. */
const rowKeys = (e: KeyboardEvent<HTMLElement>): void => void moveBetweenRows(e, "[data-booking-row]", "[data-row-open]");

export function Bookings({ env, workspaceId, lifeos, page, rows, now: given }: { env: string; workspaceId: string; lifeos: WorkViewProps["lifeos"]; page: PageDoc; rows: readonly BookingRow[]; now?: number }) {
  const minute = useMinute();
  const now = given ?? minute;
  const { booking } = useMeetPlace(workspaceId);
  const zone = page.zone;
  const requests = rows.filter((b) => b.state === "asked");
  const coming = rows.filter((b) => b.state !== "asked" && bookingStands(b) && b.end > now);
  const over = rows.filter((b) => !coming.includes(b) && !requests.includes(b)).sort((a, b) => b.start - a.start).slice(0, 10);
  const days = byDay(coming, zone);
  const open = booking ? rows.find((b) => b._id === booking) : undefined;
  const today = dateIn(now, zone);
  const dayHeading = (date: string): string => (date === today ? "Today" : dateWords(date));
  const press = (b: BookingRow) => setPlace(workspaceId, { booking: b._id });
  return (
    <>
      {!rows.length ? (
        // Its one verb, Publish… or Share, stands in the header: the empty page says only where it stands.
        <EmptyState title={page.state === "draft" ? "Not shared yet" : "No bookings yet"} />
      ) : (
        <div data-page-bookings={page._id} onKeyDown={rowKeys} className={cn("@container/bookings", LIST_COLUMN)}>
          {page.state === "paused" ? <p className="text-[13px] leading-5 text-muted-foreground">Paused: its link takes no bookings</p> : null}
          {requests.length ? (
            <section aria-labelledby="requests">
              <h2 id="requests" className={SECTION_HEADING}>
                {requests.length === 1 ? "1 request" : `${requests.length} requests`}
              </h2>
              <div role="list">
                {requests.map((b) => (
                  <BookingRowView key={b._id} booking={b} zone={zone} withDay lifeos={lifeos} env={env} onOpen={() => press(b)} />
                ))}
              </div>
            </section>
          ) : null}
          {days.map((d) => (
            <section key={d.date} aria-label={dayHeading(d.date)}>
              <h2 className={SECTION_HEADING}>{dayHeading(d.date)}</h2>
              <div role="list">
                {d.rows.map((b) => (
                  <BookingRowView key={b._id} booking={b} zone={zone} lifeos={lifeos} env={env} onOpen={() => press(b)} />
                ))}
              </div>
            </section>
          ))}
          {over.length ? (
            <section aria-labelledby="over">
              <h2 id="over" className={SECTION_HEADING}>
                Over or fell through
              </h2>
              <div role="list">
                {over.map((b) => (
                  <BookingRowView key={b._id} booking={b} zone={zone} withDay quiet lifeos={lifeos} env={env} onOpen={() => press(b)} />
                ))}
              </div>
            </section>
          ) : null}
        </div>
      )}
      {booking ? <OpenBooking id={booking} known={open} page={page} workspaceId={workspaceId} lifeos={lifeos} env={env} /> : null}
    </>
  );
}

/** The bookings to come, a run per day in the page's zone. */
function byDay(rows: readonly BookingRow[], zone: string): { date: string; rows: BookingRow[] }[] {
  const out: { date: string; rows: BookingRow[] }[] = [];
  for (const b of rows) {
    const date = dateIn(b.start, zone);
    const last = out.at(-1);
    if (last?.date === date) last.rows.push(b);
    else out.push({ date, rows: [b] });
  }
  return out;
}

/** The booking named by the place: from the page's rows, else its own read (a tell names a booking alone). */
function OpenBooking({ id, known, page, workspaceId, lifeos, env }: { id: string; known: BookingRow | undefined; page: PageDoc; workspaceId: string; lifeos: WorkViewProps["lifeos"]; env: string }) {
  const read = useBooking(lifeos, id);
  const booking = known ?? (read.status === "ready" ? read.value : null);
  if (!booking) return null;
  return <BookingSheet booking={booking} page={page} workspaceId={workspaceId} lifeos={lifeos} env={env} onClose={() => setPlace(workspaceId, { booking: null })} />;
}

/** What a row says on its line: the length and the place, or where it stands when that is the news. */
function lineOf(b: BookingRow): { text: string; warn: boolean } {
  if (b.state === "booked" && (b.calendar === "pending" || b.calendar === "failed" || b.calendar === "clash")) return { text: calendarWords(b), warn: true };
  if (b.state !== "booked") return { text: bookingWords(b), warn: b.state === "asked" };
  return { text: `${minutesWords(b.minutes)}, ${placeWords(b)}`, warn: false };
}

function BookingRowView({ booking: b, zone, withDay, quiet, lifeos, env, onOpen }: { booking: BookingRow; zone: string; withDay?: boolean; quiet?: boolean; lifeos: WorkViewProps["lifeos"]; env: string; onOpen: () => void }) {
  const [deciding, setDeciding] = useState<"approve" | "decline" | "retry" | null>(null);
  const line = lineOf(b);
  const who = b.who.name || b.who.email || "Someone";
  const time = clockIn(b.start, zone);
  const when = withDay ? `${dayIn(b.start, zone)}, ${time}` : time;
  const decide = (approve: boolean): void => {
    setDeciding(approve ? "approve" : "decline");
    void meetWrites(lifeos)
      .decide(b._id, approve)
      .catch((err: unknown) => sayError(new Error(meetErrorWords(err, "LifeOS did not answer the request")), meetErrorWords(err, "LifeOS did not answer the request"), env))
      .finally(() => setDeciding(null));
  };
  // A calendar write that waits or was refused is the row's news: Retry stands beside it, as in the booking's sheet.
  const stuck = bookingStands(b) && b.state !== "asked" && (b.calendar === "pending" || b.calendar === "failed");
  const retry = (): void => {
    setDeciding("retry");
    void meetWrites(lifeos)
      .retry(b._id)
      .catch((err: unknown) => sayError(new Error(meetErrorWords(err, "LifeOS did not try again")), meetErrorWords(err, "LifeOS did not try again"), env))
      .finally(() => setDeciding(null));
  };
  return (
    // A request's two presses go under its words once the row is too narrow for both.
    <div role="listitem" data-booking-row={b._id} className={cn("group/row -mx-2 flex min-h-11 min-w-0 flex-wrap items-start gap-x-3 gap-y-1 rounded-md px-2 py-1.5", ROW_HOLDS)}>
      <ItemButton data-row-open aria-label={`${who}, ${when}. ${line.text}`} onClick={onOpen} className={ROW_OPEN} />
      {/* A row away from its day's heading says its day over its time, the two lines beside the name's two. */}
      <span className={cn("flex w-28 shrink-0 flex-col text-xs leading-5 text-muted-foreground tabular-nums @max-[26rem]/bookings:w-20", ROW_SHOWS)}>
        {withDay ? <span>{dayIn(b.start, zone)}</span> : null}
        <span>{time}</span>
      </span>
      <span className={cn("flex min-w-0 flex-1 basis-40 flex-col", ROW_SHOWS)}>
        <span className={cn("truncate text-[13px] leading-5", quiet ? "text-muted-foreground" : "text-foreground")}>{who}</span>
        {/* The claim and the line are what he acts on: they wrap rather than cut. */}
        {!b.who.confirmed && b.who.email ? <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">says they are {b.who.email}</span> : null}
        <span className={cn("line-clamp-2 text-xs text-pretty", line.warn ? "text-warning" : "text-muted-foreground")}>{line.text}</span>
      </span>
      {b.state === "asked" ? (
        <span className="relative ms-auto flex shrink-0 items-center gap-1">
          <Button variant="ghost" size="sm" disabled={deciding !== null} onClick={() => decide(false)}>
            <BusyLabel busy={deciding === "decline"} label="Decline" />
          </Button>
          <Button variant="secondary" size="sm" disabled={deciding !== null} onClick={() => decide(true)}>
            <BusyLabel busy={deciding === "approve"} label="Approve" />
          </Button>
        </span>
      ) : stuck ? (
        <span className="relative ms-auto flex shrink-0 items-center">
          <Button variant="ghost" size="sm" disabled={deciding !== null} onClick={retry}>
            <BusyLabel busy={deciding === "retry"} label="Retry" />
          </Button>
        </span>
      ) : null}
    </div>
  );
}

/** The bookings' shape while they are read. */
function BookingsDrawing() {
  const rows = [
    ["10:00 AM", "Sam Ortiz", "30 min, Google Meet"],
    ["2:30 PM", "Dana Lee", "60 min, Room 204"],
    ["4:00 PM", "Priya Raman", "30 min, Google Meet"],
  ];
  return (
    <div className={LIST_COLUMN}>
      <section>
        <h2 className={SECTION_HEADING}>Today</h2>
        {rows.map(([when, who, line]) => (
          <div key={who} data-bone-row className="-mx-2 flex min-h-11 items-start gap-3 px-2 py-1.5">
            <span className="w-28 shrink-0 text-xs leading-5 tabular-nums">{when}</span>
            <span className="flex flex-col">
              <span className="text-[13px] leading-5">{who}</span>
              <span className="text-xs">{line}</span>
            </span>
          </div>
        ))}
      </section>
    </div>
  );
}
