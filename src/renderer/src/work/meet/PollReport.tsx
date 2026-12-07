import { useMemo, useRef, useState, type ReactNode } from "react";
import { allDayPick, clockIn, closesWords, dayIn, minutesWords, pollAddress, setPick, zoneWords, type AnswerRow, type PollDoc, type PollReport as Report, type Ranked } from "@shared/work/meet";
import { confirmAction } from "../../chrome/ConfirmDialog";
import { Copy, CopyPlus, MoreHorizontal, Pencil, Star, Trash2 } from "../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { Bone, Region } from "../../components/bones";
import { Tip } from "../../components/tip";
import { BusyLabel, Button } from "../../components/ui/button";
import { ItemButton } from "../../components/ui/item";
import { ROW_CONTROLS, ROW_HOLDS, ROW_OPEN, ROW_SHOWS } from "../../components/ui/press";
import { reveal } from "../../components/ui/reveal";
import { loadToast } from "../../components/ui/toaster";
import { cn } from "../../lib/cn";
import { EmptyState } from "../../surfaces/SurfaceSkeleton";
import { sayError } from "../canvas/frame";
import { Download, Share } from "../icons";
import { Face } from "../mail/face";
import { refreshLifeos } from "../shell/lifeos";
import type { WorkViewProps } from "../views/registry";
import { SECTION_HEADING } from "./bones";
import { followPick, draftMail, meetErrorWords, meetWrites, saveCsv, useMeetOrigin, useOpStand, usePoll, useReport } from "./data";
import { HeatGrid, type GridLight } from "./HeatGrid";
import { PickDialog, pickTold } from "./PickDialog";
import { openMaker, openShare, setPlace } from "./place";
import { answerAt, answerName, cellWords, csvOf, fileNameOf, fitsWords, gridOf, meetingRun, namesLine, offersMove, peopleOf, PERSON_WORDS, runAhead, runWords, tableOf, tsvOf, type Person } from "./report";
import { useMinute } from "../tasks/minute";

/**
 * A poll's report (docs/agents/work-meet.md "The report"; prototype report.html, "Best times first"): the best times
 * at the left, each with who it fits and, in amber, a must-attend person it loses, the first one's Pick the page's
 * one primary press; the people asked under them with where each stands at the time picked; the heat grid at the
 * right as the evidence, his own busy time hatched. A time or a person pressed lights on the grid. More holds Edit,
 * Copy as a table, Export CSV, Close or Reopen, Duplicate and Delete.
 */

const BEST_SHOWN = 5;

/** What the header says of where the poll stands, one fact: when it closes, that it closed, or the time picked. */
export function standWords(poll: Pick<PollDoc, "state" | "closesAt" | "picked" | "zone" | "mode">, now: number): string | null {
  if (poll.state === "picked" && poll.picked) return `Set for ${dayIn(poll.picked.start, poll.zone)}, ${allDayPick(poll.mode, poll.picked) ? "all day" : clockIn(poll.picked.start, poll.zone)}`;
  if (poll.state === "closed") return "Closed";
  if (poll.state === "open" && poll.closesAt) return `Closes ${closesWords(poll.closesAt, now, poll.zone)}`;
  return null;
}

/** The report's header verbs: where it stands, Share, and More. */
export function ReportHead({ env, workspace, lifeos, id }: WorkViewProps & { id: string }) {
  const read = usePoll(lifeos, id);
  const report = useReport(lifeos, id);
  const poll = read.status === "ready" ? read.value : null;
  if (!poll) return null;
  // A set meeting's own row says when it is set, so the header does not say it again; it says it only where the
  // report draws no such row (a meeting outside the poll's grid).
  const setRow = report.status === "ready" && !!report.value && !!meetingRun(report.value);
  const fact = poll.state === "picked" ? (report.status === "ready" && !setRow ? standWords(poll, Date.now()) : null) : standWords(poll, Date.now());
  const rows: MenuRow[] = [
    { kind: "item", id: "edit", label: "Edit…", icon: Pencil },
    { kind: "item", id: "copy", label: "Copy as a table", icon: Copy, disabled: report.status !== "ready" },
    { kind: "item", id: "csv", label: "Export CSV", icon: Download, disabled: report.status !== "ready" },
    { kind: "sep" },
    poll.state === "open" ? { kind: "item", id: "close", label: "Close the poll" } : { kind: "item", id: "reopen", label: "Reopen" },
    { kind: "item", id: "duplicate", label: "Duplicate", icon: CopyPlus },
    { kind: "sep" },
    { kind: "item", id: "delete", label: "Delete…", icon: Trash2, danger: true },
  ];
  const writes = meetWrites(lifeos);
  const failed = (what: string) => (err: unknown) => sayError(new Error(meetErrorWords(err, what)), meetErrorWords(err, what), env);
  const pick = (row: string): void => {
    const data = report.status === "ready" ? report.value : null;
    if (row === "edit") return openMaker(workspace.id, id);
    if (row === "copy" && data)
      return void navigator.clipboard.writeText(tsvOf(tableOf(data))).then(
        () => void loadToast().then((toast) => toast.success("Copied the table")),
        failed("Couldn't copy the table"),
      );
    if (row === "csv" && data)
      return void saveCsv(fileNameOf(poll.title), csvOf(tableOf(data))).then(
        (name) => void loadToast().then((toast) => toast.success(`Saved ${name} to Downloads`)),
        failed("Couldn't save the table"),
      );
    if (row === "close") return void writes.closePoll(id).catch(failed("LifeOS did not close the poll"));
    // A close day already gone would close it again at once: reopened, it runs a week more. One with none keeps none.
    if (row === "reopen") return void writes.reopenPoll(id, poll.closesAt && poll.closesAt <= Date.now() ? Date.now() + 7 * 86_400_000 : undefined).catch(failed("LifeOS did not reopen the poll"));
    if (row === "duplicate") return void writes.duplicate(id).then((made) => openMaker(workspace.id, made.id), failed("LifeOS did not copy the poll"));
    if (row === "delete")
      void confirmAction({
        title: `Delete ${poll.title}?`,
        body: "Its answers go with it, and its link stops opening.",
        action: "Delete poll",
        danger: true,
        run: async () => {
          await writes.removePoll(id);
          setPlace(workspace.id, { poll: null });
        },
      });
  };
  return (
    <span className="flex min-w-0 items-center gap-1">
      {fact ? <span className="me-2 hidden truncate text-xs whitespace-nowrap text-muted-foreground tabular-nums @min-[32rem]/viewhead:inline">{fact}</span> : null}
      {poll.publicId ? (
        <Button variant="ghost" size="sm" onClick={() => openShare(workspace.id, { poll: id })}>
          <Share />
          Share
        </Button>
      ) : null}
      <RowsMenu
        label="Poll"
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

export function PollReport(props: WorkViewProps & { id: string }) {
  const [round, setRound] = useState(0);
  return <ReportRead key={round} {...props} again={() => setRound((n) => n + 1)} />;
}

function ReportRead({ env, workspace, lifeos, id, again }: WorkViewProps & { id: string; again: () => void }) {
  const read = useReport(lifeos, id);
  const [retrying, setRetrying] = useState(false);
  const failed = lifeos.client && read.status === "failed" ? read.error : null;
  const report = read.status === "ready" ? read.value : undefined;
  return (
    <Region loading={failed === null && report === undefined} label="Loading the poll's answers" bones={() => <ReportDrawing />}>
      {failed !== null ? (
        <EmptyState
          title="The answers did not load"
          line={meetErrorWords(failed, "LifeOS did not answer")}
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
      ) : report === null ? (
        <EmptyState title="This poll is gone" action={{ label: "Back to Scheduling", onClick: () => setPlace(workspace.id, { poll: null }) }} />
      ) : report ? (
        <ReportBody env={env} workspaceId={workspace.id} lifeos={lifeos} report={report} />
      ) : null}
    </Region>
  );
}

/**
 * Best times, the grid and the people as three parts of one grid: in two columns from 760px (best times over the
 * people at the left, the grid down the right), one column under it, where the grid follows the best times it
 * evidences and the people come last.
 */
const COLUMNS = "mx-auto grid w-full max-w-[880px] grid-cols-1 items-start gap-x-8 gap-y-6 px-6 py-5 @[760px]/report:grid-cols-[300px_minmax(0,1fr)] @[760px]/report:grid-rows-[auto_1fr]";
const AT_LEFT_TOP = "min-w-0 @[760px]/report:col-start-1 @[760px]/report:row-start-1";
const AT_RIGHT = "min-w-0 @[760px]/report:col-start-2 @[760px]/report:row-start-1 @[760px]/report:row-span-2";
const AT_LEFT_BOTTOM = "flex min-w-0 flex-col gap-6 @[760px]/report:col-start-1 @[760px]/report:row-start-2";

export function ReportBody({ env, workspaceId, lifeos, report }: { env: string; workspaceId: string; lifeos: WorkViewProps["lifeos"]; report: Report }) {
  const { poll, answers } = report;
  const now = useMinute();
  // A time is offered as it stands now: what is left of it while the meeting still fits, and not at all once none does.
  // A row is known by LifeOS's own run, whatever is left of it, so the time he chose stays chosen as its start passes.
  const open = report.ranked.flatMap((r) => {
    const run = runAhead(r, report, now);
    return run ? [{ key: r.cells.join(","), run }] : [];
  });
  const best = open.slice(0, BEST_SHOWN);
  // The pick that stands, and where its last calendar change stands: a first write waiting or refused is on no
  // calendar yet; a move waiting or refused is of a meeting the calendar still holds at its earlier time.
  const saved = setPick(poll);
  const op = useOpStand(lifeos, saved?.opId);
  const setNote =
    op.status === "waiting"
      ? { words: op.sending ? "The calendar is writing it now" : op.first ? "Waiting for the calendar" : "The move is waiting for the calendar", failed: false }
      : op.status === "failed"
        ? { words: op.first ? `Not on the calendar: ${op.reason}` : `The calendar did not move it: ${op.reason}`, failed: true }
        : null;
  // A refused write is sent again as it was, the same time and the same guests, while its time is still ahead: a
  // report is never left with a refusal and no press. It is told as the change it is, a first write or a move.
  const [retrying, setRetrying] = useState(false);
  const retry =
    saved && op.status === "failed" && saved.start > now
      ? (): void => {
          const guests = saved.attendees ?? [];
          const first = op.first;
          setRetrying(true);
          meetWrites(lifeos)
            .pick({ id: poll._id, start: saved.start, end: saved.end, ...(saved.allDay ? { allDay: true } : {}), attendees: guests, ...(poll.place.kind === "video" ? { video: poll.place.video } : {}) })
            .then(
              (made) => followPick(lifeos, made.opId, poll.title, pickTold(!first, guests.length, poll.title), undefined, (kind) => pickTold(kind !== "create", guests.length, poll.title)),
              (err: unknown) => sayError(new Error(meetErrorWords(err, "LifeOS did not send it again")), meetErrorWords(err, "LifeOS did not send it again"), env),
            )
            .finally(() => setRetrying(false));
        }
      : null;
  // The time chosen is kept by its cells, so a new answer that ranks the list again never moves it under him.
  const [runKey, setRunKey] = useState<string | null>(null);
  const [person, setPerson] = useState<string | null>(null);
  const [pressed, setPressed] = useState<number | null>(null);
  const [picking, setPicking] = useState<Ranked | null>(null);
  const grid = useMemo(() => gridOf(report.cells, poll), [report.cells, poll]);
  const people = useMemo(() => peopleOf(report), [report]);
  // The meeting a pick made, read from its saved start and end: its own row first, saying Set, whether or not LifeOS
  // still ranks it. A best time stays a row of its own, with Move…, while it offers any span but the saved one (another
  // start that day, another hour of a whole day, another week); one that offers only the saved span is not drawn.
  const meeting = useMemo(() => meetingRun(report), [report]);
  const setRun = meeting?.run ?? null;
  const rows: { key: string; run: Ranked; set: boolean }[] = [...(setRun ? [{ key: "set", run: setRun, set: true }] : []), ...best.filter((r) => offersMove(r.run, report)).map((r) => ({ ...r, set: false }))];
  // The time the grid rings and Asked speaks for until he chooses one: the meeting's own once it is set, else the best.
  const current = rows.find((r) => r.key === runKey)?.run ?? setRun ?? best[0]?.run ?? null;
  const lit = person ? people.find((p) => p.key === person)?.answer : null;
  const light: GridLight = lit ? { kind: "person", answer: lit } : current && pressed === null ? { kind: "run", cells: current.cells } : null;
  // What the people's states speak for: the cell ringed on the grid while one is, else the best time chosen.
  const speaksFor = pressed !== null ? [pressed] : (current?.cells ?? null);
  const origin = useMeetOrigin(env);
  const address = origin ? pollAddress(origin, poll.publicId) : null;
  const waiting = people.filter((p) => p.asked && !p.answer);
  // A set meeting's own row says when it is set: the fact is not said again above it.
  const fact = meeting && poll.state === "picked" ? null : standWords(poll, now);
  const gridAt = useRef<HTMLElement>(null);
  // A person pressed lights the grid: in one column it stands above the people, so it is brought into view.
  const pressPerson = (key: string): void => {
    setPerson(person === key ? null : key);
    setPressed(null);
    if (person !== key) gridAt.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  };
  const answered = report.invitees.length - report.invitees.filter((p) => p.state === "no-answer").length;

  const nudge = (): void =>
    draftMail(workspaceId, {
      to: waiting.map((p) => p.email!).filter(Boolean),
      subject: `Reminder: ${poll.title}`,
      body: `When are you free for ${poll.title}? Mark the times that work for you:\n\n${address}${poll.closesAt && poll.state === "open" ? `\n\nIt closes ${closesWords(poll.closesAt, Date.now(), poll.zone)}.` : ""}`,
    });

  return (
    <div className="@container/report w-full">
      <div className={COLUMNS}>
        <section aria-labelledby="best-times" className={AT_LEFT_TOP}>
          {/* Under 32rem the header has no room for its one fact: it stands here, above what it is about. */}
          {fact ? <p data-report-fact className="mb-3 text-xs text-muted-foreground tabular-nums @[32rem]/report:hidden">{fact}</p> : null}
          {/* The meeting left his calendar: LifeOS closed the poll again, and the next pick makes a new meeting. */}
          {poll.picked && !saved ? (
            <p data-report-gone className="mb-3 text-xs text-pretty text-warning">
              The meeting is no longer on the calendar. Pick a time to make it again.
            </p>
          ) : null}
          <h2 id="best-times" className={SECTION_HEADING}>
            Best times
          </h2>
          {rows.length ? (
            <div role="list" className="-mx-2 flex flex-col gap-0.5">
              {rows.map((row, k) => (
                <BestRow key={row.key} run={row.run} words={row.set ? meeting! : undefined} first={k === 0 && !saved} set={row.set} note={row.set ? setNote : null} onRetry={row.set ? retry : null} retrying={retrying} moving={!!saved} report={report} current={!lit && pressed === null && row.run === current} onSelect={() => (setRunKey(row.key), setPerson(null), setPressed(null))} onPick={() => setPicking(row.run)} />
              ))}
            </div>
          ) : (
            <p className="text-[13px] leading-5 text-muted-foreground">{!answers.length ? "No answers yet" : report.ranked.length ? "Every time it offered has passed" : "No time fits the meeting yet"}</p>
          )}
        </section>
        <section aria-labelledby="by-time" className={AT_RIGHT} ref={gridAt}>
          {/* The grid's heading says whose answer it shows once a person is pressed: in one column the people stand
              below the grid, so the name must stand above it, with an address not confirmed under it. */}
          <div className="mb-1 flex min-h-6 flex-wrap items-baseline gap-x-2">
            <h2 id="by-time" data-grid-heading className="text-xs font-medium text-muted-foreground">
              {lit ? (
                <>
                  <span className="text-foreground">{lit.name}'s</span> answer
                </>
              ) : poll.mode === "days" ? (
                "Answers by day"
              ) : (
                "Answers by time"
              )}
            </h2>
            {/* A whole-days grid needs no words beside its heading: "Answers by day" over one row of dates says it. */}
            {poll.mode === "days" ? null : <span className="text-xs text-muted-foreground">{gridWords(poll)}</span>}
          </div>
          {lit && lit.email && !lit.confirmed ? <p data-grid-claim className="-mt-1 mb-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">says they are {lit.email}</p> : null}
          {/* Turning the page leaves a pressed cell behind: its ring, the line under the grid and Asked return to the best time. */}
          <HeatGrid report={report} grid={grid} light={light} pressed={pressed} onPress={(i) => (setPressed(pressed === i ? null : i), setPerson(null))} follow={current?.cells[0]} onPage={() => setPressed(null)} />
          <Said report={report} pressed={pressed} person={lit ?? null} />
        </section>
        <div className={AT_LEFT_BOTTOM}>
          {people.some((p) => p.asked) ? (
            <section aria-labelledby="asked">
              <div className="mb-1 flex h-6 items-center gap-2">
                <h2 id="asked" className="text-xs font-medium text-muted-foreground">
                  Asked
                </h2>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {answered} of {report.invitees.length} answered
                </span>
                {/* Nudge asks people to answer: only while the poll still takes answers. */}
                {poll.state === "open" && waiting.length && address ? (
                  <Tip label="A mail to those who have not answered, as a draft in Mail">
                    <Button variant="ghost" size="xs" className="ms-auto -me-2" onClick={nudge}>
                      Nudge {waiting.length}
                    </Button>
                  </Tip>
                ) : null}
              </div>
              <PersonRows people={people.filter((p) => p.asked)} at={speaksFor} pressed={person} onPress={pressPerson} lifeos={lifeos} env={env} />
            </section>
          ) : null}
          {people.some((p) => !p.asked) ? (
            <section aria-labelledby="also">
              <h2 id="also" className={SECTION_HEADING}>
                {people.some((p) => p.asked) ? "Also answered" : "Answered"}
              </h2>
              <PersonRows people={people.filter((p) => !p.asked)} at={speaksFor} pressed={person} onPress={pressPerson} lifeos={lifeos} env={env} />
            </section>
          ) : null}
        </div>
      </div>
      {picking ? <PickDialog env={env} lifeos={lifeos} report={report} people={people} run={picking} onClose={() => setPicking(null)} /> : null}
    </div>
  );
}

/** "Central Time, 30 min slots": the zone the grid's times are in, and its step. */
function gridWords(poll: Pick<PollDoc, "zone" | "slot">): string {
  return `${zoneWords(poll.zone)}, ${minutesWords(poll.slot)} slots`;
}


function BestRow({ run, words, first, set, note, onRetry, retrying, moving, report, current, onSelect, onPick }: { run: Ranked; /** the set meeting's own day and span, from its saved start and end */ words?: { day: string; span: string }; /** where the set meeting's calendar write stands, while it is not written */ note?: { words: string; failed: boolean } | null; /** sends a refused write again, while there is one to send */ onRetry?: (() => void) | null; retrying?: boolean; first: boolean; set: boolean; moving: boolean; report: Report; current: boolean; onSelect: () => void; onPick: () => void }) {
  const { day, span } = words ?? runWords(run, report);
  const { fits, lost, cant } = fitsWords(run, report.answers);
  return (
    <div role="listitem" data-best={run.cells[0]} className={cn("group/row rounded-md", ROW_HOLDS, current && "bg-muted hover:bg-muted")}>
      <ItemButton data-row-open aria-pressed={current} aria-label={`${day}, ${span}. ${fits}${lost ? `. ${lost}` : ""}${cant ? `. ${cant}` : ""}`} onClick={onSelect} className={ROW_OPEN} />
      <span className={cn("flex min-w-0 flex-col py-1.5 ps-2 pe-20", ROW_SHOWS)}>
        <span className="truncate text-[13px] leading-5 font-medium text-foreground tabular-nums">
          {day}
          <span className="ms-1.5 font-normal text-muted-foreground">{span}</span>
        </span>
        <span className="truncate text-xs text-muted-foreground">{fits}</span>
        {/* Who it loses wraps whole, never cut: a must-attend name is the line's point, a line of its own over the rest. */}
        {lost ? <span className="text-xs text-pretty text-warning">{lost}</span> : null}
        {cant ? <span className="text-xs text-pretty text-muted-foreground">{cant}</span> : null}
        {note ? <span data-best-note className={cn("text-xs text-pretty", note.failed ? "text-destructive" : "text-muted-foreground")}>{note.words}</span> : null}
      </span>
      {/* The first time's Pick is the page's one primary press; the others show on the row's hover or focus. Once a time
          is picked its row says Set, and every other row's press moves the meeting there. */}
      {set ? (
        <>
          <span data-best-set className="absolute end-3 top-2 flex h-8 items-center text-xs font-medium text-foreground">
            Set
          </span>
          {/* Beside the calendar's reason, on its line: the one press a refused write leaves him. */}
          {onRetry ? (
            <span className="absolute end-2 bottom-1.5">
              <Button size="xs" variant="secondary" disabled={retrying} onClick={onRetry}>
                <BusyLabel busy={!!retrying} label="Retry" />
              </Button>
            </span>
          ) : null}
        </>
      ) : (
        <span className={cn("absolute end-2 top-2", first ? null : reveal("row", { row: true }))}>
          <Button size="sm" variant={first ? "default" : "secondary"} aria-label={moving ? `Move the meeting to ${day}, ${span}` : `Pick ${day}, ${span}`} onClick={onPick}>
            {moving ? "Move…" : "Pick"}
          </Button>
        </span>
      )}
    </div>
  );
}

/** The people, each with their state at `at`: the pressed cell, or the best time chosen. */
function PersonRows({ people, at, pressed, onPress, lifeos, env }: { people: Person[]; at: readonly number[] | null; pressed: string | null; onPress: (key: string) => void; lifeos: WorkViewProps["lifeos"]; env: string }) {
  return (
    <div role="list" className="-mx-2 flex flex-col">
      {people.map((p) => (
        <PersonRow key={p.key} person={p} cells={at} pressed={pressed === p.key} onPress={() => onPress(p.key)} lifeos={lifeos} env={env} />
      ))}
    </div>
  );
}

function PersonRow({ person: p, cells, pressed, onPress, lifeos, env }: { person: Person; cells: readonly number[] | null; pressed: boolean; onPress: () => void; lifeos: WorkViewProps["lifeos"]; env: string }) {
  const [linking, setLinking] = useState(false);
  const unproven = !!p.answer && !p.answer.confirmed;
  const at = p.answer ? (cells ? PERSON_WORDS[answerAt(p.answer, cells)] : "Answered") : PERSON_WORDS["no-answer"];
  const face = <Face name={p.name} address={p.email} size="bar" />;
  const words = (
    <>
      <span className={cn("shrink-0 truncate", p.answer ? "text-foreground" : "text-muted-foreground")}>{p.name}</span>
      {p.must ? (
        <Tip label="Must attend">
          <Star aria-label="Must attend" className="size-3 shrink-0 fill-current text-muted-foreground" />
        </Tip>
      ) : null}
    </>
  );
  // An address not confirmed is the fact he judges before Link: a line of its own under the name, whole.
  const claim = unproven ? <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">says they are {p.answer!.email ?? "no one"}</span> : null;
  if (!p.answer)
    return (
      <div role="listitem" data-person={p.key} className="flex h-8 min-w-0 items-center gap-2 px-2 text-[13px]">
        <span className="opacity-60">{face}</span>
        {words}
        <span className="ms-auto shrink-0 text-xs text-muted-foreground">{at}</span>
      </div>
    );
  const link = (): void => {
    setLinking(true);
    meetWrites(lifeos)
      .linkAnswer(p.answer!._id)
      .catch((err: unknown) => sayError(new Error(meetErrorWords(err, "LifeOS did not link the answer")), meetErrorWords(err, "LifeOS did not link the answer"), env))
      .finally(() => setLinking(false));
  };
  return (
    <div role="listitem" data-person={p.key} className={cn("group/row flex min-h-8 min-w-0 gap-2 rounded-md px-2 text-[13px]", claim ? "items-start py-1.5" : "items-center", ROW_HOLDS, pressed && "bg-muted hover:bg-muted")}>
      <ItemButton data-row-open aria-pressed={pressed} aria-label={`${p.name}${unproven ? `, says they are ${p.answer.email ?? ""}` : ""}, ${at}`} onClick={onPress} className={ROW_OPEN} />
      <span className={cn("flex min-w-0 flex-1 items-center gap-2", claim && "items-start", ROW_SHOWS)}>
        {face}
        {claim ? (
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex min-w-0 items-center gap-2 leading-5">{words}</span>
            {claim}
          </span>
        ) : (
          words
        )}
      </span>
      {unproven && p.answer.email ? (
        <Tip label={`Count this answer as ${p.answer.email}`}>
          <Button variant="ghost" size="xs" className={cn("-me-1", ROW_CONTROLS)} disabled={linking} onClick={link}>
            <BusyLabel busy={linking} label="Link" />
          </Button>
        </Tip>
      ) : (
        <span className={cn("shrink-0 text-xs text-muted-foreground", ROW_SHOWS)}>{at}</span>
      )}
    </div>
  );
}

/** Under the grid, what a press names: a time's people by what they said, or a person and what they typed at the gate (text only). */
function Said({ report, pressed, person }: { report: Report; pressed: number | null; person: AnswerRow | null }) {
  let said: ReactNode = null;
  if (person) {
    // Who it is stands over the grid; under it, what they answered to his questions.
    const questions = report.poll.gate.questions.filter((q) => person.answers[q.id]);
    said = (
      <>
        {questions.map((q) => (
          <span key={q.id} className="block whitespace-pre-wrap">
            {q.label} <span className="text-foreground">{person.answers[q.id]}</span>
          </span>
        ))}
      </>
    );
  } else if (pressed !== null && report.cells[pressed]) {
    const free: string[] = [];
    const maybe: string[] = [];
    const cant: string[] = [];
    for (const a of report.answers) (a.cells[pressed] === "1" ? free : a.cells[pressed] === "2" ? maybe : cant).push(answerName(a));
    said = (
      <>
        {/* The time leads, its own name for the line, so the names after it read apart from it. */}
        <span className="font-medium text-foreground">{cellWords(report.cells[pressed]!, report.poll)}:</span>{" "}
        {free.length ? `${namesLine(free)} free.` : "No one free."}
        {/* "if needed" stays with the names it belongs to: no break inside it. */}
        {maybe.length ? ` ${namesLine(maybe)}\u00a0if\u00a0needed.` : ""}
        {cant.length ? ` ${namesLine(cant)} can't.` : ""}
        {report.busy[pressed] === "1" ? " You are busy." : ""}
      </>
    );
  }
  return (
    // Beside the people (two halves) it keeps its line, so a press never moves them; in one column, where the people
    // come after it, it takes no room while nothing is pressed, and the legend sits Asked's usual distance above them.
    <p data-said aria-live="polite" className={cn("text-[13px] leading-5 text-muted-foreground @[760px]/report:mt-3 @[760px]/report:min-h-5", said && "mt-3")}>
      {said}
    </p>
  );
}

/** The report's shape while it is read: three best times, the people, and a grid's frame. */
function ReportDrawing() {
  const rows = [
    ["Tue, Dec 15", "10:00 to 11:00 AM", "All 4 free"],
    ["Tue, Dec 15", "9:00 to 10:00 AM", "3 of 4 free, Priya if needed"],
    ["Thu, Dec 17", "2:00 to 4:00 PM", "3 of 4 free"],
  ];
  return (
    <div className="@container/report w-full">
      <div className={COLUMNS}>
        <div className="flex flex-col">
          <h2 className={SECTION_HEADING}>Best times</h2>
          {rows.map(([day, span, fits]) => (
            <div key={`${day}${span}`} className="flex flex-col py-1.5">
              <span className="text-[13px] leading-5 font-medium">
                {day} <span className="font-normal">{span}</span>
              </span>
              <span className="text-xs">{fits}</span>
            </div>
          ))}
        </div>
        <div className="flex flex-col">
          <h2 className={SECTION_HEADING}>Answers by time</h2>
          <Bone className="mt-10 h-72 w-full rounded-md" />
        </div>
      </div>
    </div>
  );
}

