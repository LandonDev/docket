import { useState, type ReactNode } from "react";
import { bookingStands, calendarWords, bookingWords, dayIn, spanIn, type BookingRow, type PageDoc } from "@shared/work/meet";
import { DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { useClosingDialog } from "../../chrome/Modal";
import { BusyLabel, Button } from "../../components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "../../components/ui/sheet";
import { cn } from "../../lib/cn";
import { openUrl } from "../../lib/native";
import { openWorkView } from "../../lib/workSwitch";
import type { LifeosSession } from "../shell/lifeos";
import { LIVE, meetErrorWords, meetWrites } from "./data";
import { minutesWords } from "./pageModel";

/**
 * A booking (docs/agents/work-meet.md "A booking"; plan section 13): when, where (the meeting's link once the calendar
 * made it), who (an unconfirmed address read as "says they are …", with Invite and Link), what they answered as plain
 * text, the contact it matched or did not, the calendar's state with its way out, and their answer to the invitation.
 * Every state has words; none is a bare badge. A visitor's words are shown as text, never as anything that runs.
 */

type Press = "approve" | "decline" | "invite" | "link" | "join" | "retry" | "keep" | "drop";

const FIELD_WORDS: Record<string, string> = { name: "Name", phone: "Phone", organisation: "Organisation", role: "Role" };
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
          <p data-booking-state className={cn("text-[13px] leading-5", b.state === "asked" ? "text-warning" : "text-foreground")}>
            {bookingWords(b)}
            <span className="text-muted-foreground">, {minutesWords(b.minutes)}</span>
          </p>

          <Part title="Where">
            {b.place.kind === "video" && b.join ? (
              <div className="flex min-w-0 items-center gap-2">
                <span className="text-[13px] leading-5 text-foreground">{placeWords(b)}</span>
                <Button variant="link" size="xs" className="h-auto px-0" onClick={() => void openUrl(b.join!)}>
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
            {b.who.otherJob ? (
              <div className="flex min-w-0 items-center gap-2">
                <p className="min-w-0 flex-1 text-xs text-muted-foreground">Matches a contact in another job</p>
                <Button variant="ghost" size="xs" disabled={busy} onClick={() => run("join", () => writes.addToJob({ bookingId: b._id }), "LifeOS did not add them")}>
                  <BusyLabel busy={pending === "join"} label="Add to this job" />
                </Button>
              </div>
            ) : b.who.personId ? (
              <div className="flex min-w-0 items-center gap-2">
                <p className="min-w-0 flex-1 text-xs text-muted-foreground">A contact in this job</p>
                <Button variant="ghost" size="xs" onClick={() => openWorkView({ workspaceId, view: "people", person: b.who.personId! })}>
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
              {b.calendar === "failed" || b.calendar === "pending" ? (
                <div>
                  <Button variant="secondary" size="sm" disabled={busy} onClick={() => run("retry", () => writes.retry(b._id), "LifeOS did not try again")}>
                    <BusyLabel busy={pending === "retry"} label="Retry" />
                  </Button>
                </div>
              ) : b.calendar === "clash" ? (
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" disabled={busy} onClick={() => run("keep", () => writes.settleClash(b._id, true), "LifeOS did not keep it")}>
                    <BusyLabel busy={pending === "keep"} label="Keep it" />
                  </Button>
                  <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => run("drop", () => writes.settleClash(b._id, false), "LifeOS did not cancel it")}>
                    <BusyLabel busy={pending === "drop"} label="Cancel the booking" />
                  </Button>
                </div>
              ) : null}
              {b.attendee ? <p className="text-xs text-muted-foreground">{ATTENDEE_WORDS[b.attendee]}</p> : null}
            </Part>
          ) : null}

          {b.history.length ? (
            <Part title="What happened">
              <ol className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                {b.history.map((h, k) => (
                  <li key={k} className="flex gap-2">
                    <span className="w-28 shrink-0 tabular-nums">{dayIn(h.at, zone)}</span>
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
              <Button variant="ghost" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => run("drop", () => writes.cancelBooking(b._id), "LifeOS did not cancel it", close)}>
                <BusyLabel busy={pending === "drop"} label="Cancel booking" />
              </Button>
            ) : undefined
          }
          confirmLabel="Done"
          onConfirm={close}
        />
      ) : null}
    </div>
  );
}
