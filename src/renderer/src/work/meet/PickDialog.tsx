import { useLayoutEffect, useState } from "react";
import { allDayPick, clockIn, dateIn, dateWords, dayIn, instantIn, setPick, spanIn, type PollReport, type Ranked } from "@shared/work/meet";
import { DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { Field, FieldRow } from "../../chrome/DialogField";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { ChoiceSelect } from "../../components/choice-select";
import { Checkbox } from "../../components/ui/checkbox";
import { Switch } from "../../components/ui/switch";
import { TimeField } from "../../components/ui/time-field";
import { cn } from "../../lib/cn";
import type { LifeosSession } from "../shell/lifeos";
import { addedWords, type AddedWords } from "../agenda/added";
import { followPick, meetErrorWords, meetWrites, useOpStand } from "./data";
import { minutesOf } from "./model";
import { datesOfWeekday, PERSON_WORDS, pickTicks, startsIn, type Person } from "./report";

/**
 * Pick (docs/agents/work-meet.md "Pick"): the time, a start when the run is longer than the meeting, who is invited
 * (ticked by the plan's rule, `pickTicks`), and the invitation as it will go, then Send invites, his press, which
 * makes the meeting in the job's calendar and closes the poll (`meet:pick`). A days poll asks when it starts and may
 * be all day on Google; a weekly poll asks the first date and makes one meeting. A second pick moves the meeting.
 */

const words = (minute: number): string => clockIn(Date.UTC(2026, 0, 1, 0, minute), "UTC");

/**
 * What a first pick does, said twice from one count of the people it invites: the dialog's line and its button. No one
 * to invite (none ticked, or no answer with an address) means no invitation goes: the meeting is his calendar's alone.
 * It closes the poll only while it is open: one already closed is not closed again.
 */
export function pickWords(invited: number, open = true): { line: string; press: string } {
  const closes = open ? " and closes the poll" : "";
  return invited ? { line: `Sends the invitation${closes}`, press: "Send invites" } : { line: `Adds the meeting to your calendar${closes}`, press: "Add to calendar" };
}

/**
 * What a move says, as a booking's Move does: where the meeting is now under the title, and who the calendar tells on
 * one line over the footer. It tells everyone the move invites, and everyone it takes off the meeting (`dropped`:
 * people the saved meeting invited whose tick he cleared), so a move that clears every tick is not a quiet one.
 * `unwritten`: the calendar has not made the meeting yet (its write waits, or was refused), so LifeOS changes that
 * write where it waits: no one hears of a move, and the first invitation goes out with the new time and guests.
 * `closes`: the poll is open again, and a move closes it as a first pick does.
 */
export function moveWords(from: string, invited: number, dropped: number, at: { unwritten?: boolean; closes?: boolean } = {}): { line: string; told: string; press: string } {
  const told = at.unwritten
    ? invited
      ? "Not on the calendar yet. Invites will use this time."
      : "Not on the calendar yet. No one is invited."
    : invited
      ? dropped
        ? `The calendar's update tells everyone invited, and ${removedWords(dropped)}.`
        : "The calendar's update tells everyone invited."
      : dropped
        ? `The calendar tells ${removedWords(dropped)}.`
        : "No one is invited, so no one is told.";
  return { line: `From ${from}`, told: at.closes ? `${told} The poll closes again.` : told, press: "Move the meeting" };
}

/** "the guest you removed", "the 3 guests you removed". */
const removedWords = (dropped: number): string => (dropped === 1 ? "the guest you removed" : `the ${dropped} guests you removed`);

/**
 * The toast after the press, from the same move and counts as the dialog's words: a move says Moving and Moved, never
 * Adding; people invited hear of it, and so do those taken off it; none means the calendar alone. The calendar is
 * named as the calendar, whichever it is. A meeting made without the link its poll asked for says so.
 */
export function pickTold(moving: boolean, invited: number, title: string, dropped = 0): AddedWords {
  if (!moving) return { ...addedWords(title, invited > 0), queuedNote: "It shows on Agenda once the calendar has it.", refused: "The calendar refused it.", noLink: "The calendar made it without a meeting link." };
  const removedAre = dropped === 1 ? "The guest you removed is" : `The ${dropped} guests you removed are`;
  const done = invited ? (dropped ? `Moved ${title}. Everyone invited and ${removedWords(dropped)} are told.` : `Moved ${title}. Everyone invited is told.`) : dropped ? `Moved ${title}. ${removedAre} told.` : `Moved ${title}`;
  return {
    waiting: `Moving ${title}`,
    done,
    failed: `${title} was not moved`,
    queued: `The move of ${title} is queued in LifeOS`,
    queuedNote: "It moves on Agenda once the calendar has it.",
    refused: "The calendar refused it.",
  };
}

/** Words kept on one line ("Tue, Dec 15", "11:30 AM to 12:00 PM", "all day"): a narrow title breaks between the day and the span, never inside either. */
const whole = (words: string): string => words.replace(/ /g, "\u00a0");

export function PickDialog({ env, lifeos, report, people, run, onClose }: { env: string; lifeos: LifeosSession; report: PollReport; people: readonly Person[]; run: Ranked; onClose: () => void }) {
  const [pending, setPending] = useState(false);
  // The title is the meeting's time, and the line what the press does, as the choices inside make them.
  const [title, setTitle] = useState("Pick a time");
  const [line, setLine] = useState("");
  return (
    <Modal onClose={onClose} busy={pending} title={title} description={line || undefined} size="sm" data-meet-pick="">
      <Body env={env} lifeos={lifeos} report={report} people={people} run={run} onClose={onClose} pending={pending} setPending={setPending} onWhen={setTitle} onLine={setLine} />
    </Modal>
  );
}

function Body({ lifeos, report, people, run, onClose, pending, setPending, onWhen, onLine }: { env: string; lifeos: LifeosSession; report: PollReport; people: readonly Person[]; run: Ranked; onClose: () => void; pending: boolean; setPending: (p: boolean) => void; onWhen: (when: string) => void; onLine: (line: string) => void }) {
  const close = useModalClose();
  const { poll } = report;
  const zone = poll.zone;
  const cells = run.cells.map((i) => report.cells[i]!).filter(Boolean);
  const google = poll.target?.route === "google";
  const today = dateIn(Date.now(), zone);

  // Where the meeting can start: a cell's start in a times poll; a weekly poll's minutes; a days poll's dates.
  const starts = poll.mode === "times" ? startsIn(run, report) : [];
  const minutes = poll.mode === "weekly" ? cells.map((c) => c.minute ?? 0).filter((m) => m + poll.length <= (cells.at(-1)?.minute ?? 0) + poll.slot) : [];
  // A weekly poll's one meeting: the next dates of its weekday, today while any of its starts is still ahead, and on
  // each date the starts still ahead (every one of them, on any day but today).
  const minutesOn = (d: string): number[] => minutes.filter((m) => instantIn(d, m, zone) > Date.now());
  const weekly = poll.mode === "weekly" ? datesOfWeekday(cells[0]?.weekday ?? 1, today, 9).filter((d) => minutesOn(d).length).slice(0, 8) : [];
  const dates = poll.mode === "days" ? cells.map((c) => c.date!).filter(Boolean) : weekly;
  // A move opens on the first time that is not the meeting's own: the saved span again would move nothing.
  const saved = setPick(poll);
  const isSaved = (from: number): boolean => !!saved && from === saved.start && from + poll.length * 60_000 === saved.end;
  const firstStart = starts.find((s) => !isSaved(s)) ?? starts[0];
  const firstDay = poll.mode === "weekly" ? (dates.flatMap((d) => minutesOn(d).map((m) => ({ d, m }))).find(({ d, m }) => !isSaved(instantIn(d, m, zone))) ?? { d: dates[0], m: minutes[0] }) : null;
  const [start, setStart] = useState(String(firstStart ?? cells[0]?.start ?? 0));
  const [minuteChosen, setMinute] = useState(String(firstDay?.m ?? minutes[0] ?? cells[0]?.minute ?? 540));
  const [date, setDate] = useState(firstDay?.d ?? dates[0] ?? "");
  // The starts the day chosen still offers; a start chosen for another day that this one no longer has gives way to its first.
  const offered = poll.mode === "weekly" && minutesOn(date).length ? minutesOn(date) : minutes;
  const minute = offered.includes(Number(minuteChosen)) ? minuteChosen : String(offered[0] ?? minuteChosen);
  const [time, setTime] = useState(poll.mode === "days" && dates[0] && isSaved(instantIn(dates[0], 540, zone)) ? "10:00" : "09:00");
  const [allDay, setAllDay] = useState(false);
  // His own ticks, kept by person; everyone else's tick is the default for the time chosen (`states`, below).
  const [mine, setMine] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [error, setError] = useState<string | null>(null);

  // The meeting's span, as the dialog's choices make it.
  let from: number;
  let to: number;
  if (poll.mode === "times") {
    from = Number(start);
    to = from + poll.length * 60_000;
  } else if (poll.mode === "weekly") {
    from = instantIn(date, Number(minute), zone);
    to = from + poll.length * 60_000;
  } else if (allDay) {
    from = instantIn(date, 0, zone);
    to = instantIn(date, 1440, zone);
  } else {
    from = instantIn(date, minutesOf(time), zone);
    to = from + poll.length * 60_000;
  }
  const when = poll.mode === "days" && allDay ? `${whole(dateWords(date))}, ${whole("all day")}` : `${whole(dayIn(from, zone))}, ${whole(spanIn(from, to, zone))}`;
  // Each person's state beside their name speaks for the meeting as chosen (the title's time), never the whole best
  // time around it: the cells the chosen start covers, a weekly poll's minutes, a days poll's day.
  const chosen = run.cells.filter((i) => {
    const c = report.cells[i];
    if (!c) return false;
    if (poll.mode === "times") return c.start !== undefined && c.start >= from && c.start < to;
    if (poll.mode === "weekly") return c.minute !== undefined && c.minute >= Number(minute) && c.minute < Number(minute) + poll.length;
    return c.date === date;
  });
  const states = pickTicks(people, chosen.length ? chosen : run.cells);
  // A tick he made stands; any other follows the same cells as the state beside the name, so a must-attend person free
  // at the start chosen starts ticked, and one who can't then starts unticked.
  // A poll that made its meeting moves it, reopened or not: LifeOS keeps the meeting it made.
  const moving = !!saved;
  // Where the meeting's last calendar change stands. Its first write, still waiting or refused, means the calendar
  // has not made it: LifeOS changes that write where it waits, and no one hears of a move. A move still waiting or
  // refused is of a meeting the guests already hold: it stays a move, in its words and its toast.
  const op = useOpStand(lifeos, saved?.opId);
  // While the calendar is writing it, LifeOS refuses a pick: the press is off, and the line says to wait.
  const sending = op.status === "waiting" && op.sending;
  const unsettled = (op.status === "waiting" && !op.sending) || op.status === "failed";
  const unwritten = unsettled && op.first;
  // A move keeps who the meeting already invites, as it was saved: no one is dropped or added because the new time
  // suits them less or more. The state beside each name still says how the new time suits them.
  const invitedBefore = saved?.attendees ? new Set(saved.attendees.map((a) => a.toLowerCase())) : null;
  const byDefault = (p: Person): boolean => (invitedBefore ? !!p.email && invitedBefore.has(p.email.toLowerCase()) && !!states.get(p.key)?.proven : (states.get(p.key)?.ticked ?? false));
  const ticked = (p: Person): boolean => mine.get(p.key) ?? byDefault(p);
  const attendees = people.filter((p) => ticked(p) && p.email).map((p) => p.email!.toLowerCase());
  const noCalendar = !poll.target;
  const passed = from < Date.now();
  // The time chosen is the meeting's own: a move there would move nothing, yet tell everyone invited. A change the
  // calendar has not carried out never put the meeting at that time, so choosing it again sends it once more.
  const same = !!saved && !unsettled && from === saved.start && to === saved.end;
  useLayoutEffect(() => onWhen(when), [when, onWhen]);
  // Who the saved meeting invites and this one does not: the calendar tells them they are off it.
  const dropped = (saved?.attendees ?? []).filter((a) => !attendees.includes(a.toLowerCase())).length;
  const move = saved ? moveWords(allDayPick(poll.mode, saved) ? `${dateWords(dateIn(saved.start, zone))}, all day` : `${dayIn(saved.start, zone)}, ${spanIn(saved.start, saved.end, zone)}`, attendees.length, dropped, { unwritten, closes: poll.state === "open" }) : null;
  // The press of a meeting not on the calendar yet is a first pick's, as its toast is: the invitation goes out now.
  const said = move ? (unwritten ? { ...move, press: pickWords(attendees.length).press } : move) : pickWords(attendees.length, poll.state === "open");
  // With no calendar nothing can be added or moved: the dialog says why, under the people, and its line says nothing.
  // On the meeting's own time the title already says where it is: the line under it would say it again.
  const line = noCalendar || same ? "" : said.line;
  useLayoutEffect(() => onLine(line), [line, onLine]);

  const send = (): void => {
    setPending(true);
    setError(null);
    meetWrites(lifeos)
      .pick({ id: poll._id, start: from, end: to, ...(allDay ? { allDay: true } : {}), attendees, ...(poll.place.kind === "video" ? { video: poll.place.video } : {}) })
      .then(
        (made) => {
          setPending(false);
          followPick(lifeos, made.opId, poll.title, pickTold(moving && !unwritten, attendees.length, poll.title, dropped), undefined, (kind) => pickTold(kind !== "create", attendees.length, poll.title, dropped));
          if (close) close(onClose);
          else onClose();
        },
        (err: unknown) => {
          setPending(false);
          setError(meetErrorWords(err, moving ? "LifeOS did not move the meeting" : "LifeOS did not make the meeting"));
        },
      );
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!noCalendar && !passed && !same && !sending) send();
      }}
    >
      <ModalBody>
        {poll.mode === "times" && starts.length > 1 ? (
          <Field label="Starts">
            <ChoiceSelect label="Starts" className="w-40" value={start} options={starts.map((s) => ({ value: String(s), label: clockIn(s, zone) }))} onChange={setStart} />
          </Field>
        ) : null}
        {poll.mode === "weekly" ? (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Day">
              <ChoiceSelect label="Day" className="w-full" value={date} options={dates.map((d) => ({ value: d, label: dateWords(d) }))} onChange={setDate} />
            </Field>
            {minutes.length > 1 ? (
              <Field label="Starts">
                <ChoiceSelect label="Starts" className="w-full" value={minute} options={offered.map((m) => ({ value: String(m), label: words(m) }))} onChange={setMinute} />
              </Field>
            ) : null}
          </div>
        ) : null}
        {poll.mode === "days" ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              {dates.length > 1 ? (
                <Field label="Day">
                  <ChoiceSelect label="Day" className="w-full" value={date} options={dates.map((d) => ({ value: d, label: dateWords(d) }))} onChange={setDate} />
                </Field>
              ) : null}
              {allDay ? null : (
                <Field label="Starts">
                  <TimeField required value={time} onChange={setTime} />
                </Field>
              )}
            </div>
            {google ? (
              <FieldRow label="All day">
                <Switch checked={allDay} onCheckedChange={setAllDay} />
              </FieldRow>
            ) : null}
          </>
        ) : null}
        <section aria-labelledby="pick-invite">
          <h3 id="pick-invite" className="mb-1 text-xs font-medium text-muted-foreground">
            Invite
          </h3>
          <div className="-mx-2 flex flex-col">
            {people.map((p) => {
              const state = states.get(p.key)!;
              const lost = p.must && state.at === "cant";
              // An address not confirmed is never invited: the claim stands whole on a line under the name, as the report says it.
              const claim = p.email && !state.proven ? `says they are ${p.email}` : null;
              const reason = !p.email ? "Gave no address" : null;
              return (
                <label key={p.key} data-invite={p.email ?? p.key} className={cn("flex min-h-8 min-w-0 gap-2.5 rounded-md px-2 text-[13px]", claim ? "items-start py-1.5" : "items-center", reason || claim ? "text-muted-foreground" : "text-foreground hover:bg-foreground/5")}>
                  <Checkbox className={claim ? "mt-0.5" : undefined} checked={ticked(p)} disabled={!!(reason || claim)} aria-label={p.name} onCheckedChange={(on) => setMine((t) => new Map(t).set(p.key, !!on))} />
                  {claim ? (
                    <span className="flex min-w-0 flex-col leading-5">
                      <span className="min-w-0 truncate">{p.name}</span>
                      <span className="text-xs [overflow-wrap:anywhere]">{claim}</span>
                    </span>
                  ) : (
                    <>
                      <span className="min-w-0 truncate">{p.name}</span>
                      <span className={cn("ms-auto shrink-0 text-xs", lost ? "text-warning" : "text-muted-foreground")}>{reason ?? `${PERSON_WORDS[state.at]}${lost ? ", must attend" : ""}`}</span>
                    </>
                  )}
                </label>
              );
            })}
          </div>
        </section>
        {/* The invitation as a first pick sends it. A move changes the meeting's time and guests alone, so it shows none. */}
        {moving ? null : <Invitation report={report} />}
        {/* Who a move tells, as a booking's Move says it; on the meeting's own time, why the press is off: no fault of his, so no red. */}
        {/* Nothing is promised of who hears until LifeOS has said where the meeting's last calendar change stands. */}
        {move && !noCalendar && !passed && op.status !== "unread" ? (
          <p data-pick-told className="text-xs text-pretty text-muted-foreground">
            {sending ? "The calendar is writing it now. Move it in a minute." : same ? "The meeting is already at this time." : move.told}
          </p>
        ) : null}
        {noCalendar ? <ErrorLine error="This poll has no calendar to write to. Give it one in Edit." /> : passed ? <ErrorLine error="That time has passed. Pick a later one." /> : <ErrorLine error={error} />}
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel={said.press} pending={pending} disabled={noCalendar || passed || same || sending} />
    </form>
  );
}

/** The invitation as it will go: his title and note, where it is, and the calendar it is made on. */
function Invitation({ report }: { report: PollReport }) {
  const { poll } = report;
  const place = poll.place;
  // The link the pick makes: Google Meet on a Google calendar. No Outlook carrier makes a Teams link yet (docs/agents/
  // work-office.md "A Teams meeting"), so a Teams meeting is made without one and the invitation promises none.
  const where = place.kind === "video" ? (place.video === "teams" ? "A Teams meeting, made without a link" : "A Google Meet link, made with the meeting") : place.kind === "place" ? place.text : place.kind === "phone" ? (place.calls === "me" ? "A phone call: you call them" : "A phone call: they call you") : "Where to follow";
  return (
    <div data-invitation className="rounded-lg bg-card px-3 py-2.5 text-[13px] leading-5">
      <p className="font-medium text-foreground">{poll.title}</p>
      {/* His note goes out whole: every word and line break of it, read here before it is sent. */}
      {poll.note ? <p data-invitation-note className="text-muted-foreground whitespace-pre-line [overflow-wrap:anywhere]">{poll.note}</p> : null}
      <p className="mt-1.5 text-xs text-muted-foreground">
        {where}
        {poll.target ? `, on ${poll.target.account}` : ""}
      </p>
    </div>
  );
}
