import { useLayoutEffect, useState } from "react";
import { clockIn, dateIn, dateWords, dayIn, spanIn, type BookingRow, type PageDoc } from "@shared/work/meet";
import { DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { Field } from "../../chrome/DialogField";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { ChoiceSelect } from "../../components/choice-select";
import { Region } from "../../components/bones";
import { Button } from "../../components/ui/button";
import type { LifeosSession } from "../shell/lifeos";
import { meetErrorWords, meetRefusal, meetWrites, useSlots } from "./data";

/**
 * Move (docs/agents/work-meet.md "A booking"): Pick's shape over the page's open starts for the booking's length
 * (`meet:slots` with the booking's own time set aside), four weeks of them. The title is the new time, so he reads it
 * before his press; under the fields, who the move tells. LifeOS's refusals are said in place: `taken` with the next
 * open times as presses (Move stays off while the refused time is the one chosen), `wait` while the calendar writes
 * the meeting this moment, a wait said in amber rather than a fault.
 */

const DAY = 86_400_000;
/** How far ahead Move offers: four weeks, inside the 31 days `meet:slots` reads at once. */
const AHEAD = 28 * DAY;

type Fault = { words: string; next: number[]; wait?: boolean; refused?: number } | null;

export function MoveDialog({ lifeos, booking, page, onClose }: { lifeos: LifeosSession; booking: BookingRow; page: PageDoc; onClose: () => void }) {
  const [pending, setPending] = useState(false);
  const [title, setTitle] = useState("Move the booking");
  const zone = page.zone;
  return (
    <Modal onClose={onClose} busy={pending} title={title} description={`From ${dayIn(booking.start, zone)}, ${spanIn(booking.start, booking.end, zone)}`} size="sm" data-meet-move="">
      <Body lifeos={lifeos} booking={booking} page={page} onClose={onClose} pending={pending} setPending={setPending} onWhen={setTitle} />
    </Modal>
  );
}

/** What the move tells the person who booked: the calendar's update, or nothing for an address never confirmed. */
export function moveTold(b: Pick<BookingRow, "who" | "state">): string {
  const name = b.who.name || b.who.email || "They";
  if (b.state === "asked") return "It stays a request until you answer it.";
  if (b.who.invited) return `The calendar's update tells ${name}.`;
  if (!b.who.confirmed) return `${name} is not told: their address is not confirmed.`;
  return `${name} is not told: they are not on the invitation.`;
}

function Body({ lifeos, booking: b, page, onClose, pending, setPending, onWhen }: { lifeos: LifeosSession; booking: BookingRow; page: PageDoc; onClose: () => void; pending: boolean; setPending: (p: boolean) => void; onWhen: (when: string) => void }) {
  const close = useModalClose();
  const zone = page.zone;
  // One read of four weeks from when the dialog opened: the args stay the same object's values while it is open.
  const [from] = useState(() => Math.ceil(Date.now() / 60_000) * 60_000);
  const read = useSlots(lifeos, { pageId: page._id, typeId: b.typeId, from, to: from + AHEAD, booking: b._id });
  const loaded = read.status === "ready" ? read.value : null;
  const minutes = loaded?.minutes ?? b.minutes;
  const [picked, setPicked] = useState<number | null>(null);
  // A next time LifeOS offered after a refusal stands in the lists even if the read has not caught up with it.
  const open = (loaded?.slots ?? []).filter((s) => s !== b.start);
  const slots = picked !== null && !open.includes(picked) ? [...open, picked].sort((x, y) => x - y) : open;
  const [fault, setFault] = useState<Fault>(null);
  // The starts LifeOS refused as taken: Move stays off while one of them is the time chosen.
  const [gone, setGone] = useState<readonly number[]>([]);
  const start = picked ?? slots[0] ?? null;
  const day = start === null ? null : dateIn(start, zone);
  const days = [...new Set(slots.map((s) => dateIn(s, zone)))];
  const onDay = slots.filter((s) => dateIn(s, zone) === day);
  const when = start === null ? "Move the booking" : `${dayIn(start, zone)}, ${spanIn(start, start + minutes * 60_000, zone)}`;
  useLayoutEffect(() => onWhen(when), [when, onWhen]);

  const move = (): void => {
    if (start === null) return;
    setPending(true);
    setFault(null);
    meetWrites(lifeos)
      .moveBooking(b._id, start)
      .then(
        () => {
          setPending(false);
          if (close) close(onClose);
          else onClose();
        },
        (err: unknown) => {
          setPending(false);
          const said = faultOf(err, start, zone);
          if (said.refused !== undefined) setGone((g) => [...g, start]);
          setFault(said);
        },
      );
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        move();
      }}
    >
      <ModalBody>
        <Region loading={read.status === "loading"} label="Reading the open times" bones={() => <Fields days={["2026-12-17"]} day="2026-12-17" starts={[0]} start={0} zone="UTC" />}>
          {read.status === "failed" ? (
            <ErrorLine error={meetErrorWords(read.error, "LifeOS did not read the open times")} />
          ) : !slots.length ? (
            <p data-move-none className="text-[13px] leading-5 text-muted-foreground">
              No open times in the next four weeks.
            </p>
          ) : (
            <Fields
              days={days}
              day={day ?? ""}
              starts={onDay}
              start={start ?? 0}
              zone={zone}
              onDay={(d) => {
                setFault(null);
                setPicked(slots.find((s) => dateIn(s, zone) === d && !gone.includes(s)) ?? null);
              }}
              onStart={(s) => {
                setFault(null);
                setPicked(s);
              }}
            />
          )}
        </Region>
        {/* Who a move tells, only while there is a time to move to. */}
        {slots.length ? (
          <p data-move-told className="text-xs text-muted-foreground">
            {moveTold(b)}
          </p>
        ) : null}
        {fault ? (
          <div data-move-fault className="flex flex-col gap-2">
            {fault.wait ? <p className="text-xs text-warning">{fault.words}</p> : <ErrorLine error={fault.words} />}
            {fault.next.length ? (
              <div className="flex flex-wrap gap-1.5" aria-label="Next open times" role="group">
                {fault.next.map((n) => (
                  <Button
                    key={n}
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={() => {
                      setFault(null);
                      setPicked(n);
                    }}
                  >
                    {oneDay(fault.next, zone) ? clockIn(n, zone) : `${dayIn(n, zone)}, ${clockIn(n, zone)}`}
                  </Button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel="Move" pending={pending} disabled={start === null || read.status !== "ready" || gone.includes(start ?? NaN)} />
    </form>
  );
}

/** The day and the start, two selects in Pick's shape; the bones draw the same with a sample. */
function Fields({ days, day, starts, start, zone, onDay, onStart }: { days: string[]; day: string; starts: number[]; start: number; zone: string; onDay?: (day: string) => void; onStart?: (start: number) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Day">
        <ChoiceSelect label="Day" className="w-full" value={day} options={days.map((d) => ({ value: d, label: dateWords(d) }))} onChange={(d) => onDay?.(d)} />
      </Field>
      <Field label="Starts">
        <ChoiceSelect label="Starts" className="w-full" value={String(start)} options={starts.map((s) => ({ value: String(s), label: clockIn(s, zone) }))} onChange={(s) => onStart?.(Number(s))} />
      </Field>
    </div>
  );
}

/** Whether the next open times all fall on one day: then the line names it once and the presses say times alone. */
const oneDay = (next: readonly number[], zone: string): boolean => next.length > 1 && next.every((n) => dateIn(n, zone) === dateIn(next[0]!, zone));

/** LifeOS's refusal of a move in his words: `taken` with the next open times, `wait` while the calendar writes. */
export function faultOf(err: unknown, start: number, zone: string): NonNullable<Fault> {
  const refusal = meetRefusal(err);
  if (refusal?.code === "taken") {
    const next = refusal.next.slice(0, 3);
    const on = oneDay(next, zone) ? ` on ${dayIn(next[0]!, zone)}` : "";
    return { words: `${clockIn(start, zone)} is no longer open. The next open times${on}:`, next, refused: start };
  }
  if (refusal?.code === "wait") return { words: "The calendar is writing this meeting right now. Try again in a minute.", next: [], wait: true };
  return { words: meetErrorWords(err, "LifeOS did not move the booking"), next: [] };
}
