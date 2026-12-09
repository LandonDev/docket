// A9 (closing lines): a turn's closing row.
import type { HandoffHandler, SecondOpinionHandler } from "./types";
import { Check, Copy, FilePlusCorner } from "../../chrome/icons";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { HandoffButton, SecondOpinionButton } from "../../chrome/SecondOpinionButton";
import { Collapsible, CollapsibleContent } from "../../components/ui/collapsible";
import { STATUS_OWN_WIDTH, STATUS_WORD, StatusMark, statusToneClass } from "../../components/ui/status";
import { reveal } from "../../components/ui/reveal";
import { MorphText } from "../../motion/MorphText";
import { cn } from "../../lib/cn";
import { COPIED_MS, copyText } from "../../lib/clipboard";
import { playCue } from "../../lib/sounds";
import { type TurnInfo } from "../transcriptRows";
import { type Block, type HarnessId } from "../../lib/session";
import { bareAgentId, busyLine, waitSubject } from "@server/shared/watch";
import { lineFact } from "@shared/runWords";
import { lineOpens } from "../../lib/activity";
import { splitMore } from "../../lib/lineMore";
import { Button } from "../../components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../../components/ui/tooltip";
import { isTurnHeld, isTurnPaused, turnElapsed, useClock } from "../../lib/turnClock";
import { duration, minuteAge, sinceWords } from "../../lib/duration";
import { threadStatus, withoutHostClock } from "../../lib/threadStripModel";
import { useTurnState, type TurnSession } from "../turnState";
import { usePaneVisible } from "../../hooks/paneVisibility";
import { storeTitleOf, threadMentionsToTitles, useTitlesOf } from "../../lib/threadMentions";
import { openWaitOf, waitIds } from "../agentSteps";
import { awaitsUser, needsApproval, turnCopyText } from "../transcriptActivity";
import { turnEndsStopped } from "../../lib/turnOutcome";
import { SwapIcon } from "../../motion/IconSwap";
import { IconAction, useArmOnIntent } from "./IconAction";
import { SendMessageButton } from "./MessageMenu";
import type { ForwardSource } from "../../lib/sendToThreadPort";
import { useTranscriptSession } from "../transcriptSession";
import { spanWords } from "./thinking";
import { useTurnRevealing } from "../revealDrain";
import { LINE, TurnLine } from "./WorkingLine";

/** A turn's closing row: the working line while the turn is live
 *  (`TurnLine`, which says an open wait as "Waiting on <title>": folded away
 *  while the turn is paused and while a step waits on the person, whose card
 *  says so, and back in the same element after), which becomes its duration
 *  line once it is over ("Worked" until the duration lands; "Stopped" the
 *  moment the person stops it, before the host settles the turn: the stopped
 *  error row draws nothing, open or settled); the live state while it runs or waits where no timer
 *  sits above a composer (`liveState`, the fleet's agent detail); and a
 *  watching line under the last settled turn while the thread watches, on
 *  every surface; `onOpenActivity` makes that line open the Activity
 *  section. */
export function TurnEnd({
  turn,
  cwd,
  harnessOf,
  turnState,
  liveState = true,
  onOpenActivity,
  onSaveNote,
  onSecondOpinion,
  onHandoff,
}: {
  turn: TurnInfo;
  cwd?: string;
  harnessOf: (turn: Block[]) => HarnessId | undefined;
  turnState: TurnSession | null;
  liveState?: boolean;
  onOpenActivity?: (to?: "agents") => boolean | void;
  onSaveNote?: (text: string) => void;
  onSecondOpinion?: SecondOpinionHandler;
  onHandoff?: HandoffHandler;
}) {
  const { settled, durationMs, isLast } = turn;
  // Paused, or queued before it ran: no working line, nothing reads as running.
  const paused = turnState ? isTurnHeld(turnState) : false;
  // A Stop closes the turn at once: the line says Stopped before the host settles it.
  const stopped = useMemo(
    () => turnEndsStopped(turnState ?? { blocks: turn.blocks, status: "idle", thread: undefined }, turn.blocks),
    [turnState, turn.blocks],
  );
  // Over on the host (settled, or stopped), but text of the turn still being
  // revealed: the working line keeps its mark until it is all shown, and
  // only then morphs into the closing line (revealDrain.ts).
  const over = settled || stopped || turn.blocks.some((b) => b.stopped);
  const draining = useTurnRevealing(turn.id) && over;
  // Held: paused, or a step waits on the person (its card says so). The line folds away and comes back.
  const held = !over && (paused || turn.blocks.some(awaitsUser));
  // Settled only: the live turn's harness is not known until it answers.
  const fromHarness = useMemo(
    () => (settled ? harnessOf(turn.blocks) : undefined),
    [settled, harnessOf, turn.blocks],
  );
  // An open wait is the turn's state, said on the working line, never a row of its own.
  const wait = settled || paused ? null : openWaitOf(turn.blocks);
  const ids = useMemo(() => (wait ? waitIds(wait) : NO_AGENTS), [wait]);
  const titleOf = useTitlesOf(useMemo(() => [...new Set(ids.flatMap((id) => [id, bareAgentId(id)]))], [ids]));
  const [armed, intent] = useArmOnIntent();
  // Over, with its duration still to land: "Worked", which the time fills in.
  const pending = settled && !stopped && durationMs == null;
  // Still busy under a settled turn: the thread's line below is its state, and "Worked for 4m" over "Running the
  // suite, 42m" would read as finished. The closing line is left out, so the thread's line stands in its place
  // right under the turn, and comes back with its words and its hover actions once the thread is at rest.
  const busyUnder = isLast && settled && !stopped && !!turnState && isWatching(turnState);
  const closes = !draining && (stopped || pending || (settled && durationMs != null));
  const output = settled && !pending ? threadMentionsToTitles(turnCopyText(turn.blocks), storeTitleOf) : "";
  const sessionId = useTranscriptSession();
  // The whole reply as Copy takes it, sent on to another thread: its last message's row is the reference.
  const sendSource = useCallback((): ForwardSource | null => {
    if (!sessionId || !output) return null;
    const seq = turn.blocks.findLast((b) => b.role === "assistant" && b.seq !== undefined)?.seq;
    return { sessionId, seq, text: turnCopyText(turn.blocks), wrote: "thread", whole: true };
  }, [sessionId, output, turn.blocks]);
  return (
    <>
      <TurnLine
        live={draining || (!over && !held)}
        held={held}
        draining={draining}
        turn={turn.blocks}
        activity={turnState?.activity}
        cwd={cwd}
        waitOn={wait ? waitSubject(ids, titleOf) : null}
        // The host's line only while its row is live: a settled row's is the closing line's.
        busy={turnState?.status === "running" || turnState?.status === "starting" ? turnState.busyWith : null}
        onOpenActivity={onOpenActivity}
        closing={
          closes && !busyUnder
            ? {
                words: <ClosingWords elapsedMs={durationMs ?? null} stopped={stopped} />,
                pending,
                intent,
                actions: (
                  <ClosingActions
                    armed={armed}
                    copyText={output}
                    onSaveNote={onSaveNote}
                    sendSource={sessionId ? sendSource : undefined}
                    fromHarness={fromHarness}
                    onSecondOpinion={onSecondOpinion ? (target, model) => onSecondOpinion(target, turn.blocks, model) : undefined}
                    onHandoff={onHandoff ? (target, model) => onHandoff(target, turn.blocks, model) : undefined}
                  />
                ),
              }
            : null
        }
      />
      {/* Kept folds: each opens and closes on .collapsible-auto, never mounting or unmounting a line on screen. */}
      {liveState && isLast ? (
        <KeptFold open={!settled}>
          <LiveTurnDuration turn={turn.blocks} active={!settled} />
        </KeptFold>
      ) : null}
      {isLast && turnState ? <WatchingFold session={turnState} watching={settled && isWatching(turnState)} onOpen={onOpenActivity ? () => void onOpenActivity() : undefined} /> : null}
    </>
  );
}

/**
 * The live state of the turn still in flight. Ticks on the shared clock
 * so only this row re-renders each second, never the transcript.
 */
export function LiveTurnDuration({ turn, active = true }: { turn: Block[]; active?: boolean }) {
  const session = useTurnState();
  const paused = session ? isTurnPaused(session) : false;
  // Queued before it ran: the word, no clock (the fleet's agent detail draws this row; a pane has the strip).
  const queued = session?.status === "queued";
  const shown = usePaneVisible();
  const now = useClock(active && !paused && !queued && shown);
  const elapsed = session ? turnElapsed(session, now) : null;
  const waiting = turn.some(
    (b) => needsApproval(b) || (b.question != null && b.question.answers === undefined),
  );
  return (
    <TurnDuration elapsedMs={elapsed} live waiting={waiting} paused={paused} queued={queued} />
  );
}

/** The working line while the turn waits on its agents, re-worded as their titles land. */
function isWatching(session: TurnSession): boolean {
  return threadStatus({ status: session.status, background: session.background, activity: session.activity }).state === "watching";
}

/** The watching line in a kept fold under the last settled turn: it opens and
 *  closes on .collapsible-auto as the thread starts and stops watching, and
 *  its clocks run only while it is open. */
function WatchingFold({ session, watching, onOpen }: { session: TurnSession; watching: boolean; onOpen?: () => void }) {
  return (
    <KeptFold open={watching}>
      <WatchingTail session={session} active={watching} onOpen={onOpen} />
    </KeptFold>
  );
}

/** A line that comes and goes under the turn: nothing until it first opens
 *  (history draws none), then one fold for the rest of the mount, opening and
 *  closing on .collapsible-auto, so the line on screen is never unmounted and
 *  mounted again. */
function KeptFold({ open, children }: { open: boolean; children: ReactNode }) {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  if (!opened) return null;
  return (
    <Collapsible open={open}>
      <CollapsibleContent keepMounted className="collapsible-auto">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** The line of a thread busy with its turn settled: the host's line (`busyWith`); for a settled parent whose
 *  subagents still work, and against an older host, the same words made here with the titles this window knows. */
function WatchingTail({ session, active, onOpen }: { session: TurnSession; active: boolean; onOpen?: () => void }) {
  const titleOf = useTitlesOf(session.background?.agents ?? NO_AGENTS);
  const host = session.status === "watching" ? session.busyWith : null;
  // A host one version back said its step's start as a clock in its own zone: its words alone. A start is the line's
  // own instant or none, never the wider watch's (a step's line is not the watch's), so no fallback to watchingSince.
  const busy = host ? { ...host, line: withoutHostClock(host.line) } : busyLine(session.background, titleOf);
  const since = active ? (busy.since ?? null) : null;
  const to = lineOpens(session);
  const opens = to.pick ? "its output" : to.section === "agents" ? "its subagents" : "Activity";
  return <WatchingLine line={busy.line} since={since} life={active ? busy : undefined} notStarted={active && busy.notStarted} onOpen={onOpen} opens={opens} />;
}

const NO_AGENTS: string[] = [];

/**
 * A settled turn's thread still busy with its background work or its
 * subagents: what it runs or waits on as one line, its lead in the word's
 * place ("Running" then "the commit-tier gate and 2 more", never
 * "Watching"), how long (seconds for the first minute, whole minutes after,
 * each turned on its second by the one-second clock; one element per
 * transcript, gated on the pane being shown), then one fact of whether it is
 * alive (`lineFact`). Amber only when something may be wrong: the fact that
 * it has gone quiet past what is normal for it (", no output for 11m"), or
 * the lead itself when its command never started. The Activity section has the list
 * and the output, which the line opens when given `onOpen`.
 */
export function WatchingLine({
  line,
  since,
  life,
  notStarted = false,
  onOpen,
  opens = "Activity",
}: {
  /** What the thread runs or waits on, lead first (shared/watch.ts `busyLine`). */
  line: string;
  since: number | null;
  /** What the host has seen of the thing the line names (`busyWith`): the line's one fact after its age says whether
   *  it is alive ("428 of 1471", "last output 4m ago"), in amber only when it has gone quiet ("no output for 11m"). */
  life?: Parameters<typeof lineFact>[0];
  notStarted?: boolean;
  onOpen?: () => void;
  /** What the press opens, for its accessible name: "its output", "its subagents", "Activity". */
  opens?: string;
}) {
  const shown = usePaneVisible();
  const now = useClock(since != null && shown);
  const aged = since != null && now > 0;
  const fact = aged ? lineFact(life, now) : null;
  // The start on his clock: the line's tooltip and its accessible description, on the button where the line is one,
  // so a key and a screen reader reach it as the pointer does.
  const started = aged ? sinceWords(since, now) : null;
  const startedId = useId();
  // The count of the rest never shrinks: a long line cuts what it names first, so "and 2 more" is never "and …".
  const { head, more } = splitMore(line);
  const age = aged ? (now - since < 60_000 ? duration(Math.max(0, now - since)) : minuteAge(now - since)) : null;
  const body = (
    <>
      {/* The line and the age are two facts of one style: a comma parts them, as Facts does
          ("Running the commit-tier gate, 22m"). */}
      <StatusMark
        state="watching"
        detail={head}
        wordClassName={notStarted ? "text-warning" : undefined}
        // One sentence said alone, as the board and the Agents panel say it: no column parts its lead from what it runs.
        className={cn("min-w-0 text-[13px]", STATUS_OWN_WIDTH, onOpen && WATCH_LIFT, aged && !more && "[&_[data-slot=status-detail]]:after:content-[',']")}
      />
      {more ? (
        <span data-slot="status-more" className={cn("shrink-0", aged && "after:content-[',']")}>
          {more}
        </span>
      ) : null}
      {aged ? (
        <span aria-hidden className="shrink-0">
          {/* Seconds for the first minute, whole minutes after: a second hand on a long wait is motion that says
              nothing, and it ticks whether or not the work is alive. With no button its hover says the start. */}
          {onOpen ? (
            <span data-slot="line-age">{age}</span>
          ) : (
            <Tooltip>
              <TooltipTrigger render={<span data-slot="line-age" />}>{age}</TooltipTrigger>
              <TooltipContent>{started}</TooltipContent>
            </Tooltip>
          )}
          {fact ? <span data-slot={fact.warn ? "quiet-fact" : "life-fact"} className={fact.warn ? "text-warning" : undefined}>, {fact.text}</span> : null}
        </span>
      ) : null}
    </>
  );
  const said = fact ? `${line}, ${fact.text}` : line;
  const describedBy = started ? startedId : undefined;
  return (
    <>
      <div role="status" aria-label={said} aria-describedby={onOpen ? undefined : describedBy} className={LINE}>
        {onOpen ? (
          // One trigger whether or not a start is known yet, so the button is never remounted under the keyboard.
          <Tooltip disabled={!started}>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={onOpen}
                  aria-label={`${said}, open ${opens}`}
                  aria-describedby={describedBy}
                  className="-ml-2 min-w-0 shrink gap-1 text-[13px] font-normal text-muted-foreground transition-none hover:bg-transparent hover:text-foreground focus-visible:text-foreground active:bg-transparent"
                />
              }
            >
              {body}
            </TooltipTrigger>
            <TooltipContent>{started}</TooltipContent>
          </Tooltip>
        ) : (
          body
        )}
      </div>
      {/* Hidden and outside the live region, so it is never read out at a tick; a description by reference is read all
          the same. */}
      {started ? <span id={startedId} hidden>{started}</span> : null}
    </>
  );
}

/** The Watching line as a button: hover and keyboard focus lift the mark, its
 *  detail and the age to foreground at once, with no fill, as every
 *  transcript line lifts (StatusMark sets its own muted tones). */
const WATCH_LIFT =
  "group-hover/button:text-foreground group-hover/button:*:text-foreground group-focus-visible/button:text-foreground group-focus-visible/button:*:text-foreground";

/**
 * A turn's closing line. Settled: "Worked for 2m 4s", or "Stopped" for a
 * turn the person stopped, then copy, save as note, hand off and second
 * opinion, shown on the line's hover or keyboard focus. Live: the state in
 * StatusMark's words, with the time where it means something.
 */
export function TurnDuration({
  elapsedMs,
  live = false,
  done = false,
  stopped = false,
  waiting = false,
  paused = false,
  queued = false,
  copyText: output,
  onSaveNote,
  fromHarness,
  onSecondOpinion,
  onHandoff,
}: {
  elapsedMs: number | null;
  live?: boolean;
  done?: boolean;
  /** Settled on the person's Stop: the line says so instead of the time. */
  stopped?: boolean;
  waiting?: boolean;
  /** Frozen mid-turn: the elapsed time holds. */
  paused?: boolean;
  /** Waiting for its turn to start: the word alone. */
  queued?: boolean;
  copyText?: string;
  onSaveNote?: (text: string) => void;
  fromHarness?: HarnessId;
  onSecondOpinion?: (harness: HarnessId, model: string) => void;
  onHandoff?: (harness: HarnessId, model: string) => void;
}) {
  const [armed, intent] = useArmOnIntent();
  if (done) {
    return (
      <div className={cn(LINE, "group/turnend")} {...intent}>
        <ClosingWords elapsedMs={elapsedMs} stopped={stopped} />
        <ClosingActions
          armed={armed}
          copyText={output}
          onSaveNote={onSaveNote}
          fromHarness={fromHarness}
          onSecondOpinion={onSecondOpinion}
          onHandoff={onHandoff}
        />
      </div>
    );
  }
  const state = queued ? "queued" : paused ? "paused" : waiting ? "waiting" : "working";
  // One line through every state: the glyph cross-fades in its box, the word morphs.
  return (
    <div role={live ? "status" : undefined} aria-label={STATUS_WORD[state]} className={LINE}>
      {/* Under the working line, which holds the one moving mark: working is the still dot. */}
      <StatusMark state={state} word={false} still className="me-1" />
      <MorphText state={state}>
        <span className={cn("font-medium", statusToneClass(state))}>{STATUS_WORD[state]}</span>
      </MorphText>
      {state === "working" && elapsedMs != null ? <span aria-hidden>{spanWords(elapsedMs)}</span> : null}
      {state === "paused" && elapsedMs != null ? <span aria-hidden>worked {spanWords(elapsedMs)}</span> : null}
    </div>
  );
}

/** The closing line's words: "Worked for 2m 4s", or Stopped. */
function ClosingWords({ elapsedMs, stopped }: { elapsedMs: number | null; stopped: boolean }) {
  return stopped ? <StatusMark state="stopped" className="text-[13px] font-normal" /> : <span>{formatWorkingDuration(elapsedMs, true)}</span>;
}

/** Copy, save as note, send to another thread, hand off and second opinion, shown on the line's hover or keyboard focus. */
function ClosingActions({
  armed,
  copyText: output,
  onSaveNote,
  sendSource,
  fromHarness,
  onSecondOpinion,
  onHandoff,
}: {
  armed: boolean;
  copyText?: string;
  onSaveNote?: (text: string) => void;
  /** The reply as a message for another thread (Send to thread…, Report to Docket…); absent outside a thread. */
  sendSource?: () => ForwardSource | null;
  fromHarness?: HarnessId;
  onSecondOpinion?: (harness: HarnessId, model: string) => void;
  onHandoff?: (harness: HarnessId, model: string) => void;
}) {
  return (
    <span className={`ms-1 flex items-center ${reveal("turnend")} has-aria-expanded:opacity-100`}>
      {/* One provider: moving to a neighbour moves the label instead of waiting again. */}
      <TooltipProvider>
        {output ? <CopyTurnButton text={output} armed={armed} /> : null}
        {output && onSaveNote ? <SaveNoteButton text={output} onSave={onSaveNote} armed={armed} /> : null}
        {output && sendSource ? <SendMessageButton source={sendSource} armed={armed} /> : null}
        {fromHarness && onHandoff ? <HandoffButton from={fromHarness} onPick={onHandoff} armed={armed} /> : null}
        {fromHarness && onSecondOpinion ? <SecondOpinionButton from={fromHarness} onPick={onSecondOpinion} armed={armed} /> : null}
      </TooltipProvider>
    </span>
  );
}

export function CopyTurnButton({ text, armed }: { text: string; armed?: boolean }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    setCopied(false);
    return () => {
      if (timer.current != null) window.clearTimeout(timer.current);
    };
  }, [text]);

  return (
    <IconAction
      label={copied ? "Copied" : "Copy response"}
      armed={armed}
      onClick={() => {
        playCue("copy");
        void copyText(text).then(
          () => {
            setCopied(true);
            if (timer.current != null) window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
          },
          () => {},
        );
      }}
    >
      <SwapIcon swapped={copied} from={<Copy className="size-3.5" />} to={<Check className="size-3.5" />} />
    </IconAction>
  );
}

export function SaveNoteButton({
  text,
  onSave,
  armed,
}: {
  text: string;
  onSave: (text: string) => void;
  armed?: boolean;
}) {
  const [saved, setSaved] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    setSaved(false);
    return () => {
      if (timer.current != null) window.clearTimeout(timer.current);
    };
  }, [text]);

  return (
    <IconAction
      label={saved ? "Saved to Notes" : "Save as note"}
      armed={armed}
      onClick={() => {
        playCue("copy");
        onSave(text);
        setSaved(true);
        if (timer.current != null) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setSaved(false), COPIED_MS);
      }}
    >
      <SwapIcon swapped={saved} from={<FilePlusCorner className="size-3.5" />} to={<Check className="size-3.5" />} />
    </IconAction>
  );
}

/** "Worked for 2m 4s" once done, "Working for 12s" while it runs. */
export function formatWorkingDuration(elapsedMs: number | null, done = false): string {
  if (elapsedMs == null) return done ? "Worked" : "Working…";
  return `${done ? "Worked" : "Working"} for ${spanWords(elapsedMs)}`;
}
