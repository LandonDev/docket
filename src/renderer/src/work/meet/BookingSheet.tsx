import { useState, type ReactNode } from "react";
import { bookingStands, calendarWords, bookingWords, clockIn, dayIn, sheetWords, spanIn, type BookingRow, type PageDoc } from "@shared/work/meet";
import { confirmAction, DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { useClosingDialog } from "../../chrome/Modal";
import { BusyLabel, Button } from "../../components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "../../components/ui/sheet";
import { cn } from "../../lib/cn";
import { openUrl } from "../../lib/native";
import { openWorkView } from "../../lib/workSwitch";
import type { LifeosSession } from "../shell/lifeos";
import { LIVE, meetErrorWords, meetWrites } from "./data";
import { MoveDialog } from "./MoveDialog";
import { minutesWords } from "./pageModel";

/**
 * A booking (docs/agents/work-meet.md "A booking"; plan section 13): when, where (the meeting's link once the calendar
 * made it), who (an unconfirmed address read as "says they are …", with Invite and Link), what they answered as plain
 * text, the contact it matched or did not, the calendar's state with its way out, and their answer to the invitation.
 * Every state has words; none is a bare badge. A visitor's words are shown as text, never as anything that runs.
 */

type Press = "approve" | "decline" | "invite" | "link" | "join" | "retry" | "keep";

const FIELD_WORDS: Record<string, string> = { name: "Name", phone: "Phone", organisation: "Organization", role: "Role" };
const ATTENDEE_WORDS: Record<NonNullable<BookingRow["attendee"]>, string> = { accepted: "They accepted the invitation", declined: "They declined the invitation", tentative: "They said maybe to the invitation", needsAction: "They have not answered the invitation" };

export function placeWords(b: Pick<BookingRow, "place" | "join" | "calendar" | "state">): string {
  const p = b.place;
  const name = p.kind === "video" && p.video === "meet" ? "Google Meet" : "Teams meeting";
  // A meeting that no longer stands has no link to wait for: its place alone.
  if (p.kind === "video") return b.join || !bookingStands(b) ? name : b.calendar === "written" ? "The link will follow" : `A ${p.video === "meet" ? "Google Meet" : "Teams"} link, made with the meeting`;
  if (p.kind === "place") return p.text;
  if (p.kind === "phone") return p.calls === "me" ? "A phone call: you call them" : "A phone call: they call you";
  return "Where to follow";
}

/** Who a cancel tells: an invited guest gets the calendar's own cancellation; an address never confirmed hears nothing. */
export function cancelTold(b: Pick<BookingRow, "who">): string {
  const name = b.who.name || b.who.email || "They";
  if (b.who.invited) return `${name} gets the calendar's cancellation.`;
  if (!b.who.confirmed) return `${name} is not told: their address is not confirmed.`;
  return `${name} is not told: they are not on the invitation.`;
}

/**
 * What Cancel booking takes away and who hears of it. A meeting on his calendar comes off it, and an invited guest gets
 * the calendar's cancellation; one that never reached the calendar is a held time let go (LifeOS drops the write that
 * waited), so the calendar tells no one.
 */
export function cancelWords(b: Pick<BookingRow, "who" | "calendar">): string {
  if (b.calendar === "written" || b.calendar === "clash") return `The meeting comes off your calendar. ${cancelTold(b)}`;
  return `This releases the held time. ${b.who.name || b.who.email || "They"} gets no calendar notice.`;
}

/** Cancel booking's confirm: what goes and who is told, then LifeOS's cancel inside it (a refusal is its red line). */
function confirmCancel(b: BookingRow, cancel: () => Promise<unknown>): Promise<boolean> {
  return confirmAction({
    title: b.who.name ? `Cancel ${b.who.name}'s booking?` : "Cancel this booking?",
    body: cancelWords(b),
    action: "Cancel booking",
    // Beside Cancel booking, a plain Cancel would read as the same step.
    keep: "Keep booking",
    danger: true,
    run: async () => {
      await cancel();
    },
  });
}

export function BookingSheet({ booking, page, workspaceId, lifeos, env, onClose }: { booking: BookingRow; page: PageDoc; workspaceId: string; lifeos: LifeosSession; env: string; onClose: () => void }) {
  const [pending, setPending] = useState<Press | null>(null);
  const { root, closeThen } = useClosingDialog(onClose, pending !== null);
  return (
    <Sheet {...root}>
      <SheetContent side="right" showCloseButton={pending === null} aria-busy={pending ? true : undefined} data-meet-booking={booking._id}>
        <Body booking={booking} page={page} workspaceId={workspaceId} lifeos={lifeos} env={env} pending={pending} setPending={setPending} close={() => closeThen(onClose)} />
      </SheetContent>
    </Sheet>
  );
}

/** A part of the sheet: its 12px medium muted name over what it says. */
function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Body({ booking: b, page, workspaceId, lifeos, pending, setPending, close }: { booking: BookingRow; page: PageDoc; workspaceId: string; lifeos: LifeosSession; env: string; pending: Press | null; setPending: (p: Press | null) => void; close: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const writes = meetWrites(lifeos);
  const zone = page.zone;
  const run = (press: Press, work: () => Promise<unknown>, failed: string, done?: () => void): void => {
    setPending(press);
    setError(null);
    work().then(
      () => {
        setPending(null);
        done?.();
      },
      (err: unknown) => {
        setPending(null);
        setError(meetErrorWords(err, failed));
      },
    );
  };
  const questions = [...page.gate.questions, ...(page.types.find((t) => t.id === b.typeId)?.questions ?? [])];
  const answered = Object.entries(b.answers).filter(([, text]) => text.trim());
  const labelOf = (id: string): string => questions.find((q) => q.id === id)?.label ?? id;
  const stands = b.state === "asked" || b.state === "booking" || b.state === "booked";
  const busy = pending !== null;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{b.who.name || b.who.email || "Someone"}</SheetTitle>
        <SheetDescription className="text-xs tabular-nums">
          {dayIn(b.start, zone)}, {spanIn(b.start, b.end, zone)}
        </SheetDescription>
      </SheetHeader>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div className="flex flex-col gap-6 px-5 pb-6">
          {/* A time the calendar does not hold yet never reads as plain Booked (`sheetWords`). */}
          <p data-booking-state className={cn("text-[13px] leading-5", b.state === "asked" || sheetWords(b) !== bookingWords(b) ? "text-warning" : "text-foreground")}>
            {sheetWords(b)}
            <span className="text-muted-foreground">, {minutesWords(b.minutes)}</span>
          </p>

          <Part title="Where">
            {b.place.kind === "video" && b.join ? (
              <div className="flex min-w-0 items-center gap-2">
                <span className="text-[13px] leading-5 text-foreground">{placeWords(b)}</span>
                <Button variant="link" size="xs" className="h-auto px-0 text-link" onClick={() => void openUrl(b.join!)}>
                  Join
                </Button>
              </div>
            ) : (
              <p className="text-[13px] leading-5 text-foreground">{placeWords(b)}</p>
            )}
          </Part>

          <Part title="Who">
            <p className="text-[13px] leading-5 text-foreground">
              {b.who.name}
              {b.who.email ? <span className="ms-1.5 text-muted-foreground">{b.who.confirmed ? b.who.email : `says they are ${b.who.email}`}</span> : null}
            </p>
            {!b.who.confirmed && b.who.email ? (
              <div className="flex flex-wrap items-center gap-2">
                {/* Link counts the address as theirs; Invite adds it to the meeting. Both his press alone. */}
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => run("link", () => writes.linkBooking(b._id), "LifeOS did not link the address")}>
                  <BusyLabel busy={pending === "link"} label="Link" />
                </Button>
                {!b.who.invited && stands && b.state !== "asked" ? (
                  <Button variant="secondary" size="sm" disabled={busy} onClick={() => run("invite", () => writes.invite(b._id), "LifeOS did not invite them")}>
                    <BusyLabel busy={pending === "invite"} label="Invite" />
                  </Button>
                ) : null}
              </div>
            ) : null}
            {/* The line keeps its words whole; where the row is too narrow for both, the press goes under it, at the end,
                as the page's rows put theirs. */}
            {b.who.otherJob ? (
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                <p className="min-w-0 grow text-xs text-muted-foreground">Matches a contact in another job</p>
                <Button variant="ghost" size="xs" className="ms-auto" disabled={busy} onClick={() => run("join", () => writes.addToJob({ bookingId: b._id }), "LifeOS did not add them")}>
                  <BusyLabel busy={pending === "join"} label="Add to this job" />
                </Button>
              </div>
            ) : b.who.personId ? (
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                <p className="min-w-0 grow text-xs text-muted-foreground">A contact in this job</p>
                <Button variant="ghost" size="xs" className="ms-auto" onClick={() => openWorkView({ workspaceId, view: "people", person: b.who.personId! })}>
                  Open
                </Button>
              </div>
            ) : null}
            {b.differs?.length ? (
              <ul data-booking-differs className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                {b.differs.map((d) => (
                  <li key={d.field}>
                    {FIELD_WORDS[d.field] ?? d.field}: they typed <span className="text-foreground">{d.theirs}</span>, you hold <span className="text-foreground">{d.held}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </Part>

          {answered.length ? (
            <Part title="What they answered">
              <dl className="flex flex-col gap-1.5 text-[13px] leading-5">
                {answered.map(([id, text]) => (
                  <div key={id}>
                    <dt className="text-xs text-muted-foreground">{labelOf(id)}</dt>
                    <dd className="whitespace-pre-wrap text-foreground">{text}</dd>
                  </div>
                ))}
              </dl>
            </Part>
          ) : null}

          {stands ? (
            <Part title="Calendar">
              <p data-booking-calendar className={cn("text-[13px] leading-5", b.calendar === "failed" || b.calendar === "pending" || b.calendar === "clash" ? "text-warning" : "text-foreground")}>
                {calendarWords(b)}
              </p>
              {/* Their answer to the invitation is a fact of the calendar's: it stands above what he may do about it. */}
              {b.attendee ? <p className="text-xs text-muted-foreground">{ATTENDEE_WORDS[b.attendee]}</p> : null}
              {b.calendar === "failed" || b.calendar === "pending" ? (
                <div>
                  <Button variant="secondary" size="sm" disabled={busy} onClick={() => run("retry", () => writes.retry(b._id), "LifeOS did not try again")}>
                    <BusyLabel busy={pending === "retry"} label="Retry" />
                  </Button>
                </div>
              ) : b.calendar === "clash" ? (
                // Keep it settles the clash; the one way to cancel is the footer's Cancel booking, with its confirm.
                <div>
                  <Button variant="secondary" size="sm" disabled={busy} onClick={() => run("keep", () => writes.settleClash(b._id, true), "LifeOS did not keep it")}>
                    <BusyLabel busy={pending === "keep"} label="Keep it" />
                  </Button>
                </div>
              ) : null}
            </Part>
          ) : null}

          {b.history.length ? (
            <Part title="What happened">
              <ol className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                {b.history.map((h, k) => (
                  // Every event has its own time; the day stands in a column of its own, said only where it changes, so a
                  // day over the next line's time never reads as one stamp.
                  <li key={k} data-history className="flex gap-2">
                    <span className="w-20 shrink-0 tabular-nums">{k > 0 && dayIn(b.history[k - 1]!.at, zone) === dayIn(h.at, zone) ? "" : dayIn(h.at, zone)}</span>
                    <span className="w-16 shrink-0 tabular-nums">{clockIn(h.at, zone)}</span>
                    <span className="min-w-0">{h.what}</span>
                  </li>
                ))}
              </ol>
            </Part>
          ) : null}
          <ErrorLine error={error} />
        </div>
      </div>
      {b.state === "asked" ? (
        <DialogFooter
          start={
            <Button variant="ghost" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => run("decline", () => writes.decide(b._id, false), "LifeOS did not decline it", close)}>
              <BusyLabel busy={pending === "decline"} label="Decline" />
            </Button>
          }
          confirmLabel="Approve"
          pending={pending === "approve"}
          busy={busy && pending !== "approve"}
          onConfirm={() => run("approve", () => writes.decide(b._id, true), "LifeOS did not approve it")}
        />
      ) : stands && (LIVE.moveBooking || LIVE.cancelBooking) ? (
        <DialogFooter
          start={
            LIVE.cancelBooking ? (
              <Button variant="ghost" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => void confirmCancel(b, () => writes.cancelBooking(b._id))}>
                Cancel booking
              </Button>
            ) : undefined
          }
          confirmLabel="Done"
          onConfirm={close}
        >
          {LIVE.moveBooking ? (
            <Button variant="secondary" disabled={busy} onClick={() => setMoving(true)}>
              Move…
            </Button>
          ) : null}
        </DialogFooter>
      ) : null}
      {moving ? <MoveDialog lifeos={lifeos} booking={b} page={page} onClose={() => setMoving(false)} /> : null}
    </div>
  );
}
