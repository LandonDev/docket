import { memo, useEffect, useState, type ReactNode } from "react";
import { BusyLabel, Button } from "@renderer/components/ui/button";
import { STATUS_WORD, StatusMark } from "@renderer/components/ui/status";
import { cn } from "@renderer/lib/cn";
import { usePaneVisible } from "../../hooks/paneVisibility";
import { pendingApprovalIndex, type Session } from "../../lib/session";
import { composerSlotOf, hasPendingQuestion, threadStatus } from "../../lib/threadStripModel";
import { turnElapsed, useClock } from "../../lib/turnClock";
import { isMasterThread } from "../../lib/masterThread";
import { useSessionMetasWhen } from "../../lib/tcserver/store";
import { duration } from "../../lib/duration";
import { COLUMN_MAX_CLASS } from "../transcriptOutlineModel";
import { DUR } from "../../lib/ease";
import { reducedMotion } from "../../lib/motion";
import { useLinkMay } from "../../lib/linkMayCore";
import { subagentPort } from "../../lib/subagentPort";
import { useAskNeed, useHoldsSend, useOwnNeed } from "../../lib/threads/agents";
import { ownAskWords } from "../../lib/threads/askNeed";
import { needLinePort, type LineNeed } from "../../lib/threads/needLinePort";
import { useHostHeld } from "../../lib/connection/degraded";
import { HeldTip } from "@renderer/components/heldTip";
import { threadFinishChunk, workHeadChunk } from "../chunks";
import { TruncateTip } from "@renderer/components/tip";
import { useOpenAgentDetail } from "../agentDetailContext";
import { goToFailure, goToQuestion } from "../transcript/goToCard";
import { NeedLine } from "./NeedLine";

/** The thread's finish after the turn's time, loaded with the first thread that works (surfaces/chunks.ts). It is
 *  an extra: while it loads, and if its chunk cannot load, the strip is its time and Stop alone. */
const StripFinish = threadFinishChunk.surface("StripFinish", null, () => null);
/** The same place once a batch thread is at rest: when it finished against what was first said (ThreadFinish.tsx `StripPast`). */
const StripPast = threadFinishChunk.surface("StripPast", null, () => null);
/** The waiting sends of a thread's tree, named with their one press (transcript/HeldNeed.tsx); it rides the head's chunk,
 *  asked for only while this thread's tree holds one (`useHoldsSend`, read in the main bundle), so a thread that holds
 *  none loads nothing of Work. */
const HeldNeed = workHeadChunk.surface("HeldNeed", null, () => null);
/** The sheet that press opens, held by the strip so a turn starting or ending under it leaves it open. */
const HeldNeedSheet = workHeadChunk.surface("HeldNeedSheet", null, () => null);

/** The longest a Stop spins when nothing settles it: past this, the control takes a click again. */
export const STOP_DEADLINE_MS = 10_000;

/** What the row draws; the slot keeps the last of these for its exit fade. */
type RowView = { slot: NonNullable<ReturnType<typeof composerSlotOf>>; state: string; status: ReturnType<typeof threadStatus>; elapsed: number; batchPaused: number };

function sameView(a: RowView | null, b: RowView): boolean {
  return (
    !!a &&
    a.slot === b.slot &&
    a.state === b.state &&
    a.status.state === b.status.state &&
    a.status.detail === b.status.detail &&
    a.status.tally === b.status.tally &&
    a.elapsed === b.elapsed &&
    a.batchPaused === b.batchPaused
  );
}


/**
 * The slot above the composer, permanently reserved at 28px so neither the
 * composer nor the transcript moves when a turn starts or ends
 * (`composerSlotOf`). While a turn is open (working, starting, waiting on the
 * person) it holds the stretch's elapsed time and Stop, nothing else: what
 * the thread does is the transcript's working line, and an approval or a
 * question is its card. After the time, once the thread's host can say it,
 * when its result is expected ("Done about 3:40 PM", ThreadFinish.tsx):
 * asked while the timer shows, never for a subagent, whose time is its
 * thread's, nor for a master, whose batch's finish is its board's head. A held thread keeps one quiet row with its word and
 * actions: paused with its frozen time, Stop and Continue (a master's says
 * "and 3 batch threads with it"), stopped (the harness behind the turn is
 * gone) with Resume, queued with the host's reason and Start now. Watching,
 * failed, done and idle leave the slot empty; a watching thread says so in
 * the transcript's closing line. Only opacity animates in and out (120ms).
 * One more thing the slot says, whatever else it holds: what the thread
 * waits on him for that has no card of its own in sight (`NeedLine`). An
 * agent of the thread that waits ("An agent has a question") comes first and
 * opens that agent; else the sends of the thread's tree that wait in the
 * Outbox ("2 mails to send"), which open the first to act on. With the slot
 * empty it is the slot's row with Open, in place of a rested batch thread's
 * past times; in a turn's row it is one quiet button before Stop, and under
 * 36rem the expected finish gives it the room. That is what the row's Needs
 * you means, and the agent's card or the head that lists the sends is a
 * scroll away.
 *
 * A layout whose rows say Needs you and may clear it (`needLinePort`) gets
 * the thread's own need here too, by its row's rule (`useOwnNeed`), before
 * an agent's or a send's: its question or approval ("It asked you a
 * question", Show, which goes to the card), its failed turn in the empty
 * slot ("Failed <the reason>", Show, which goes to the failure and its
 * Retry), and a stop, whose row already says Stopped with Resume. Each has
 * the layout's Clear in sight, one to a line, and it puts away what the
 * line names and nothing else: a need behind it shows next with its own.
 */
export const WorkingStrip = memo(function WorkingStrip({
  session,
  onStop,
  onResume,
  onStart,
  onOpenSession,
  bare = false,
}: {
  session: Session;
  /** A promise settles the Stop's busy state; without one it ends when the slot changes or at `STOP_DEADLINE_MS`. */
  onStop: () => Promise<void> | void;
  onResume: () => Promise<void> | void;
  /** Start a queued thread now (session.start); absent, the row only says Queued. */
  onStart?: () => Promise<void> | void;
  /** Open an agent's own thread: where the need's press goes when no view places the agent itself. */
  onOpenSession?: (sessionId: string) => void;
  /** The thread shows no rows: a failed turn has no card up the transcript, so its line carries no Show. */
  bare?: boolean;
}) {
  const raw = session.status ?? (session.busy ? "running" : "idle");
  // A busy session whose row has not caught up still works, a send just
  // made over a failure or a stop included (its click stamped sentAt).
  const status =
    session.busy &&
    (raw === "idle" || raw === "done" || ((raw === "error" || raw === "stopped") && session.sentAt != null))
      ? "running"
      : raw;
  const shownStatus = threadStatus({
    status,
    // A paused subagent pauses the root's row, as on its chip; Continue resumes the tree.
    // A subagent carries its root's flags too, and keeps its own row.
    treeHasPaused: !session.parentId && session.treeHasPaused,
    treeCanContinue: !session.parentId && session.treeCanContinue,
    activity: session.activity,
    statusDetail: session.statusDetail,
    tasks: session.tasks,
    background: session.background,
    busyWith: session.busyWith,
    // Why the turn failed, for the need line: a failed state draws no row of its own here.
    failure: session.failure?.summary,
  });
  const { state } = shownStatus;
  const slot = composerSlotOf(state);
  const visible = slot !== null;
  // A paused master pauses its batch: the row says how many threads hold with it.
  const batchPaused = useBatchPaused(session.id, state === "paused" && isMasterThread(session));

  const shown = usePaneVisible();
  // The shared second hand, only while the timer shows and the pane is on
  // screen; a parked pane reads 0 and catches up on its first visible tick.
  const now = useClock(slot === "timer" && shown);
  // When the thread's result is expected, from its host, while its timer shows and its host is in reach; a
  // subagent's too, in its own view. A master's own turn is not its batch: the board's head says when the batch
  // is done, and its strip says no second time.
  const timed = slot === "timer" && shown && !isMasterThread(session) && state === "working";
  const elapsed =
    state === "paused" || state === "stopped"
      ? Math.max(0, session.frozenActiveElapsed ?? 0)
      : slot === "timer" && now > 0
        ? (turnElapsed({ ...session, status }, now) ?? 0)
        : 0;

  // Every press here goes to the host (session.interrupt, .resume, .start, all `operate`): a key that may not use them
  // gets none, and while the host is away they are held, the link's words their tooltip (DESIGN "Loading and empty states").
  const may = useLinkMay(session.environmentId ?? "", "session.interrupt");
  const held = useHostHeld(session.environmentId);

  const [resumeBusy, setResumeBusy] = useState(false);
  const resume = (): void => {
    if (resumeBusy) return;
    setResumeBusy(true);
    Promise.resolve(onResume()).finally(() => setResumeBusy(false));
  };
  const [startBusy, setStartBusy] = useState(false);
  const start = (): void => {
    if (startBusy || !onStart) return;
    setStartBusy(true);
    Promise.resolve(onStart()).finally(() => setStartBusy(false));
  };
  // Stop spins while its work runs: until its request settles, the row leaves
  // its slot (the timer, or Paused) or the deadline passes, whichever is first,
  // so a Stop the host never acts on is never a spinner for good.
  const [stopping, setStopping] = useState(false);
  const [stoppingSlot, setStoppingSlot] = useState(slot);
  if (stoppingSlot !== slot) {
    setStoppingSlot(slot);
    if (stopping) setStopping(false);
  }
  useEffect(() => {
    if (!stopping) return;
    const timer = setTimeout(() => setStopping(false), STOP_DEADLINE_MS);
    return () => clearTimeout(timer);
  }, [stopping]);
  const stopTurn = (): void => {
    if (stopping) return;
    setStopping(true);
    const done = (): void => setStopping(false);
    onStop()?.then(done, done);
  };

  // When the slot empties, the outgoing row stays for --dur-fast and fades
  // (inert, so nothing in it takes a click on its way out); under reduced
  // motion it goes at once. The reserved 28px never changes.
  const live: RowView | null = slot ? { slot, state, status: shownStatus, elapsed, batchPaused } : null;
  const [last, setLast] = useState<RowView | null>(live);
  const [leaving, setLeaving] = useState<RowView | null>(null);
  if (live) {
    if (!sameView(last, live)) setLast(live);
    if (leaving) setLeaving(null);
  } else if (last) {
    setLast(null);
    if (!reducedMotion()) setLeaving(last);
  }
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => setLeaving(null), DUR.fast * 1000);
    return () => clearTimeout(timer);
  }, [leaving]);
  const view = live ?? leaving;
  // A batch thread at rest: its finish and how its expected times went stand where its finish stood while it
  // worked. Asked of its host only then, and only for a thread of a batch (a subagent's time is its thread's).
  const rested = !view && shown && !session.parentId && !!session.masterId && !session.busy && (status === "idle" || status === "done");
  // What the thread waits on him for, said in the slot whatever it holds: an agent's ask first, else its tree's
  // waiting sends. A code thread may hold an act too, so the gate is whether its tree wrote a waiting item, never its scope.
  const ask = useAskNeed(shown ? session.id : null);
  const sends = useHoldsSend(shown ? session.id : null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const openDetail = useOpenAgentDetail();
  const Clear = needLinePort.adds?.Clear;
  const named = !!needLinePort.adds;
  // The thread's own need by its row's rule, named only while the strip draws that state: the record can run a
  // push ahead of it (a send made over a failure reads running here at once).
  const ownNeed = useOwnNeed(shown ? session.id : null);
  const own = ownNeed === "asks" ? (state === "waiting" ? ownNeed : null) : ownNeed === state ? ownNeed : null;
  const mine: readonly LineNeed[] = own ? [{ sessionId: session.id }] : [];
  // A stop's row is the strip's own (Stopped, Resume), so its Clear joins whatever else the line names.
  const also = own === "stopped" ? mine : [];
  // Which card it waits on, read from the transcript: the record of a wait often names neither.
  const card = own !== "asks" ? null : hasPendingQuestion(session.blocks) ? "question" : pendingApprovalIndex(session.blocks) >= 0 ? "approval" : null;
  const clearOf = (lines: readonly LineNeed[]): ReactNode =>
    Clear && lines.length > 0 ? <Clear needs={lines} title={session.title || "this thread"} /> : undefined;
  const need = (turn: boolean): ReactNode =>
    own === "asks" ? (
      <NeedLine
        tone="asks"
        words={ownAskWords(session, card)}
        label="Show what it waits on"
        press="Show"
        onOpen={goToQuestion}
        turn={turn}
        named={named}
        axis={ON_PLUS_AXIS}
        clear={clearOf(mine)}
      />
    ) : own === "failed" ? (
      turn ? null : (
        <NeedLine
          tone="ended"
          words={shownStatus.detail ?? ""}
          label="Show the failure"
          press="Show"
          onOpen={bare ? undefined : goToFailure}
          named={named}
          axis={ON_PLUS_AXIS}
          clear={clearOf(mine)}
        />
      )
    ) : ask ? (
      <NeedLine
        tone="asks"
        words={ask.words}
        label="Open the agent that waits"
        onOpen={() => subagentPort.openChild(ask.ids[0], openDetail ?? onOpenSession)}
        turn={turn}
        named={named}
        axis={ON_PLUS_AXIS}
        clear={clearOf([...also, ...ask.ids.map((sessionId) => ({ sessionId }))])}
      />
    ) : sends ? (
      <HeldNeed sessionId={session.id} axis={ON_PLUS_AXIS} turn={turn} onOpen={setOpenKey} also={also} />
    ) : (
      clearOf(also)
    );
  const needs = (own === "failed" || !!ask || sends) && !view;

  // The running time starts on a held row's word column (`HELD_WORD`), so a pause or a continue never moves it,
  // and stands in a column of its own (`TIME_COLUMN`), so what follows it starts on one edge whatever the time reads.
  const time = (ms: number) => (
    <span role="timer" className={STRIP_TIME}>
      {duration(ms)}
    </span>
  );
  const row = ((): ReactNode => {
    if (!view) return null;
    const { slot, state, status: shownStatus, elapsed, batchPaused } = view;
    if (slot === "timer") {
      return (
        <>
          {elapsed >= 1000 ? time(elapsed) : null}
          {elapsed >= 1000 && timed ? (
            <span className={FINISH_YIELDS}>
              <StripFinish persistent={session.harness === "codex" && session.modelSettings.effort === "persistent"} closed={!!session.tasks?.total && session.tasks.done === session.tasks.total} sessionId={session.id} environmentId={session.environmentId} on={!held} tally={shownStatus.tally ?? ""} now={now} />
            </span>
          ) : null}
          <Actions need={need(true)}>
            {may ? (
              <HeldTip held={held}>
                <Button variant="ghost" size="xs" onClick={stopTurn} disabled={stopping || !!held}>
                  <BusyLabel busy={stopping} label="Stop" align="end" />
                </Button>
              </HeldTip>
            ) : null}
          </Actions>
        </>
      );
    }
    // A held row's frozen time is one more fact of its detail: "Stopped The harness is gone, 1m 35s".
    const heldMark = (status: typeof shownStatus) => (
      // A frozen time with no words before it is never cut ("Paused 4m 12s"): the actions are the row's to give.
      <StatusMark
        state={status.state}
        // From 26rem the word stands in the strip's column, so a held row's detail and a working row's finish keep one
        // edge as the strip changes state; narrower, the room goes to why it stopped ("The harness is gone").
        className={cn(ON_PLUS_AXIS, WIDE_COLUMN, !status.detail && !status.tally && "[&>[data-slot=status-detail]]:shrink-0")}
        detail={heldDetail(status, elapsed)}
      />
    );
    switch (state) {
      case "paused":
        return (
          <>
            {heldMark(
              batchPaused > 0
                ? { ...shownStatus, detail: `and ${batchPaused} batch thread${batchPaused === 1 ? "" : "s"} with it` }
                : shownStatus,
            )}
            <Actions need={need(true)}>
              {may ? (
                <>
                  <HeldTip held={held}>
                    <Button variant="ghost" size="xs" onClick={stopTurn} disabled={stopping || !!held}>
                      <BusyLabel busy={stopping} label="Stop" />
                    </Button>
                  </HeldTip>
                  <HeldTip held={held}>
                    <Button variant="secondary" size="xs" onClick={resume} disabled={resumeBusy || !!held}>
                      <BusyLabel busy={resumeBusy} label="Continue" busyLabel="Continuing…" />
                    </Button>
                  </HeldTip>
                </>
              ) : null}
            </Actions>
          </>
        );
      case "stopped":
        return (
          <>
            {heldMark(shownStatus)}
            <Actions need={need(true)}>
              {may ? (
                <HeldTip held={held}>
                  <Button variant="secondary" size="xs" onClick={resume} disabled={resumeBusy || !!held}>
                    <BusyLabel busy={resumeBusy} label="Resume" busyLabel="Resuming…" />
                  </Button>
                </HeldTip>
              ) : null}
            </Actions>
          </>
        );
      case "queued":
        return (
          <>
            {heldMark(shownStatus)}
            <Actions need={need(true)}>
              {onStart && may ? (
                <HeldTip held={held}>
                  <Button variant="secondary" size="xs" onClick={start} disabled={startBusy || !!held}>
                    <BusyLabel busy={startBusy} label="Start now" busyLabel="Starting…" />
                  </Button>
                </HeldTip>
              ) : null}
            </Actions>
          </>
        );
      default:
        return null;
    }
  })();

  return (
    <div className={cn("@container/working relative mx-auto h-7 w-full shrink-0", COLUMN_MAX_CLASS)}>
      {/* A screen reader hears the state change, never the second hand. */}
      <span className="sr-only" aria-live="polite">
        {visible ? STATUS_WORD[state] : ""}
      </span>
      {/* Over the emptied row (unseen and inert then), so a turn's row still fades in and out under it. */}
      {rested || needs ? (
        <div className="group/rest absolute inset-0 flex items-center border-x border-transparent px-1.5 text-xs" data-strip-past={rested ? "" : undefined}>
          {/* One row, one thing: what he is waited on for is said in place of how the times went. */}
          {rested ? (
            <span className="contents group-has-[[data-need]]/rest:hidden">
              <StripPast sessionId={session.id} environmentId={session.environmentId} on={!held} />
            </span>
          ) : null}
          {needs ? need(false) : null}
        </div>
      ) : null}
      {sends ? <HeldNeedSheet sessionId={session.id} openKey={openKey} onClose={() => setOpenKey(null)} /> : null}
      <div
        inert={!visible}
        data-leaving={!visible && leaving ? "" : undefined}
        className={cn(
          // The box's and the queue's 1px side borders, unseen, so the glyph sits on `+`'s axis.
          "group/turn flex h-full items-center gap-1 border-x border-transparent px-1.5 text-xs transition-opacity duration-(--dur-fast) ease-(--ease-out) motion-reduce:transition-none",
          visible ? "opacity-100" : "opacity-0",
        )}
      >
        {row}
      </div>
    </div>
  );
});

/** How many of a master's batch threads are paused with it; the metas are
 *  read only while the master is paused. */
function useBatchPaused(masterId: string, on: boolean): number {
  const metas = useSessionMetasWhen(on);
  if (!on) return 0;
  return metas.filter((m) => m.masterId === masterId && !m.archived && !m.parentId && (m.status === "paused" || m.treeHasPaused)).length;
}

/** A held row's detail with its frozen time after it, one comma run with the tally: never facts parted by space.
 *  A narrow row cuts the words, never the time: it keeps its place after them ("Stopped The harness is…, 1m 35s"). */
export function heldDetail(status: Pick<RowView["status"], "detail" | "tally">, elapsed: number): ReactNode {
  const facts = [status.detail, status.tally].filter((f): f is string => !!f);
  const time = elapsed > 0 ? duration(elapsed) : null;
  // Cut in a narrow strip, the reason is whole on hover, with a frozen time after it or with none.
  if (!time)
    return facts.length ? (
      <TruncateTip text={facts.join(", ")}>
        <span data-held-detail className="block max-w-full min-w-0 truncate">{facts.join(", ")}</span>
      </TruncateTip>
    ) : null;
  if (facts.length === 0) return time;
  return (
    <span data-held-detail className="inline-flex max-w-full min-w-0 align-bottom">
      {/* Cut in a narrow strip, the reason is whole on hover. */}
      <TruncateTip text={facts.join(", ")}>
        <span className="min-w-0 truncate">{facts.join(", ")},</span>
      </TruncateTip>
      <span className="ms-1 shrink-0">{time}</span>
    </span>
  );
}

/** A held row's glyph sits in the `+` button's 28px box, so it centres on
 *  `+`'s axis under the box; the word follows it 8px after that box. */
export const ON_PLUS_AXIS = "*:data-[slot=status-glyph]:w-7";
/** Where a held row's word starts: past the 28px glyph box and the mark's 8px. */
const HELD_WORD = "pl-9";
/** A held row in a strip of 26rem or more: the status word in its 76px column and the detail 8px after it (`STATUS_COLUMN`'s two rules, under the strip's container). */
const WIDE_COLUMN = "@min-[26rem]/working:[&>[data-slot=status-word]]:min-w-[4.75rem] @min-[26rem]/working:[&>[data-slot=status-detail]]:ms-0";
/** The turn’s time as a column (at narrow widths it takes only the space it needs): the word column's 36px and 72px, room for the longest time it reads short of a day ("59m 59s", "23h 59m"), so the finish after it stands on one edge in every strip, and on the edge a held row's detail keeps after its word's column (28px glyph box, 8px, the 76px word column, 8px). A longer one grows it. */
const TIME_COLUMN = "min-w-[6.75rem] @max-[26rem]/working:min-w-0";
/** The turn's time in the strip: muted tabular figures on the word column, in its own column. */
export const STRIP_TIME = cn("shrink-0 tabular-nums text-muted-foreground", HELD_WORD, TIME_COLUMN);

/** The expected finish in a turn's row: under 36rem it gives its room to a need that shares the row (`data-need`). */
export const FINISH_YIELDS = "contents group-has-[[data-need]]/turn:@max-[36rem]/working:hidden";

/** The row's actions, at its end, the thread's need before them: its words are cut before a press ever is. */
function Actions({ need, children }: { need?: ReactNode; children: ReactNode }) {
  if (!need && !children) return null;
  return (
    <span className="ml-auto flex min-w-0 items-center gap-1">
      {need}
      {children}
    </span>
  );
}
