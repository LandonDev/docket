// UI-16: the live turn's one working line, and the closing line it becomes.
import { AnimatePresence } from "motion/react";
import { motion } from "@renderer/motion/lite";
import { useReducedMotion } from "../../lib/motion";
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronRight } from "../../chrome/icons";
import { Button } from "../../components/ui/button";
import { Collapsible, CollapsibleContent } from "../../components/ui/collapsible";
import { ReasoningColumn, ThoughtSeconds } from "../../components/ui/reasoning-steps";
import { WorkingMark } from "../../components/ui/working-mark";
import { WorkingText } from "../../components/ui/working-text";
import { DISCLOSURE_CHEVRON } from "../../components/ui/disclosure";
import { cn } from "../../lib/cn";
import { splitMore } from "../../lib/lineMore";
import { DUR, EASE_SWAP_CSS, FADE_OUT, SPRING_LAYOUT } from "../../lib/ease";
import { useHeldPhase, useHeldWord } from "../../lib/heldWord";
import type { Busy } from "@server/shared/events";
import { FRESH_MS, lineFact } from "@shared/runWords";
import { usePaneVisible } from "../../hooks/paneVisibility";
import { useSlowClock } from "../../lib/turnClock";
import type { Block } from "../../lib/session";
import { useLiveEdits, useSessionMetaValue } from "../../lib/tcserver/store";
import type { SessionMeta } from "../../lib/tcserver/types";
import { sourceOf, useLogFallback } from "../../lib/activity";
import type { TitleOf } from "../../lib/threadMentions";
import { MorphText } from "../../motion/MorphText";
import { useCountUp } from "../../motion/useCountUp";
import { isEditBlock } from "../editModel";
import { ToolDetails } from "../ToolDetails";
import { actionGroupOf } from "../transcriptActivity";
import { useTranscriptHost, useTranscriptSession } from "../transcriptSession";
import { useComputerRow } from "../../lib/computerSessions";
import { terminalChunk } from "../chunks";
import { SurfaceSkeleton } from "../SurfaceSkeleton";
import { actionOf } from "./actionModel";
import { BODY_FRAME } from "./ActionRow";
import { CommandCard } from "./CommandCard";
import { Counts } from "./Counts";
import { setOpenedLive } from "./workingOpen";
import { workingPhase, type WorkingPhase } from "./workingPhase";

/** A line of the transcript: 28px, 13px on 20px, muted. Its words, details,
 *  counts and times sit 4px apart; a glyph keeps 8px to the first word
 *  (StatusMark's own) and a chevron or the hover actions 8px after the last. */
export const LINE = "flex h-7 items-center gap-1 font-sans text-[13px] leading-5 tabular-nums text-muted-foreground";

const MARK_IN = { opacity: 0, transform: "scale(0.25)" };
const MARK_SHOWN = { opacity: 1, transform: "scale(1)", transition: SPRING_LAYOUT };
const MARK_OUT = { opacity: 0, transform: "scale(0.25)", transition: FADE_OUT.transition };

const samePhase = (a: WorkingPhase, b: WorkingPhase) =>
  a.key === b.key &&
  a.words === b.words &&
  a.call?.block === b.call?.block &&
  a.thought?.block === b.thought?.block;

/** The settled turn's closing line, as TurnEnd hands it over. `pending`: the
 *  turn is over but its duration has not landed ("Worked"): drawn only by a
 *  line that was live in this mount, which morphs into it and lets the time
 *  fill in under the same key; a line that mounts on it draws nothing yet. */
export type Closing = { words: ReactNode; actions: ReactNode; intent?: Record<string, unknown>; pending?: boolean };

/**
 * A turn's last line, one element from Send to the turn's end. While the
 * turn is live (`live`): the working mark in the glyph slot, then words that
 * morph with the work (`workingPhase`, each phase held 300 ms): Sending, the
 * host's words for the wait, Thinking (with the thought's seconds once it
 * has words, counting from its block's start, and its finished sentences
 * arriving in the reasoning column under the line, which folds away when
 * the thought ends), the running
 * call ("Reading format.ts", its live counts for an edit, a chevron that
 * opens a command's or a tool's body under the line), the mark alone while
 * prose streams. When the turn settles in front of the person the mark
 * leaves as an icon does, the words morph to the closing line ("Worked for
 * 2m 4s", or Stopped) and slide from the glyph slot to the prose edge, and
 * the closing line's hover actions mount. A line that mounts settled draws
 * the closing line at once.
 *
 * Once live in this mount the line is never unmounted and never keyed: while
 * the turn is `held` (paused, or a step waits on the person, whose card says
 * so) it folds closed on `.collapsible-auto` with its words as they were, and
 * a resume reopens the same element; a Stop morphs it to Stopped at once; a
 * turn over before its duration lands says "Worked" and the time fills in.
 * A line never live and with no closing draws nothing.
 */
/** The phase while the turn is over but its text still reveals: the mark alone, as under streaming prose. */
const DRAINING: WorkingPhase = { key: "writing", words: "" };

export function TurnLine({
  live,
  held = false,
  draining = false,
  turn,
  activity,
  cwd,
  titleOf,
  waitOn,
  busy,
  onOpenActivity,
  closing,
}: {
  live: boolean;
  /** Paused, or a step waits on the person: the line folds away, its words kept. */
  held?: boolean;
  /** Over on the host, its text still revealing: the mark alone until it is all shown. */
  draining?: boolean;
  turn: Block[];
  activity?: string | null;
  cwd?: string;
  titleOf?: TitleOf;
  waitOn?: string | null;
  /** The host's one line while the turn is held by one thing (`busyWith`): a landing's stage, a long command by its
   *  label and since when it has been quiet, a command that never started. */
  busy?: Busy | null;
  /** Opens the item the host's line names in the Activity section, where its live output is; false when the panel
   *  has no room, and the line then opens in place. */
  onOpenActivity?: (to?: "agents") => boolean | void;
  closing: Closing | null;
}) {
  const reduce = useReducedMotion() === true;
  const sessionId = useTranscriptSession() ?? "";
  // The host words a running computer call with its element book; a hold with the scheduler's line.
  const running = useComputerRow(useTranscriptHost() ?? "", sessionId)?.running;
  const computerWords = running?.words;
  const computerHeld = running?.held === true;
  const busyLine = busy?.line;
  const busyItem = busy?.item;
  const busyUnstarted = busy?.notStarted === true;
  const next = useMemo(
    () =>
      draining
        ? DRAINING
        : workingPhase(turn, activity, { cwd, titleOf, waitOn, computer: computerWords ? { words: computerWords, held: computerHeld } : null, busy: busyLine ? { line: busyLine, item: busyItem, notStarted: busyUnstarted } : null }),
    [draining, turn, activity, cwd, titleOf, waitOn, computerWords, computerHeld, busyLine, busyItem, busyUnstarted],
  );
  const phase = useHeldPhase(next, samePhase);
  // Live once in this mount: the line stays, and a pending closing ("Worked") is drawn.
  const [everLive, setEverLive] = useState(live);
  if (live && !everLive) setEverLive(true);
  const shownClosing = closing && (!closing.pending || everLive) ? closing : null;
  // Still saying the phase: live, or held with its words as they were.
  const phased = live || (held && !shownClosing);
  // The closing waits for the phase on screen to have shown its 300 ms, as a
  // new phase would: a turn that ends inside the hold never cuts it short.
  // Until then the line stays as it was, mark and words.
  const closedShown = useHeldWord(phased ? phase.key : "closed") === "closed" && !phased;
  const ending = !phased && !closedShown && everLive;
  const saying = phased || ending;

  const call = live || ending ? phase.call : undefined;
  // The thought under the line: its column stays mounted with the last
  // thought's text while it folds away, so the close is a fold, not a cut.
  const thought = live ? phase.thought?.block : undefined;
  const [keptThought, setKeptThought] = useState<Block | null>(null);
  if (thought && thought !== keptThought) setKeptThought(thought);
  const thoughtOpen = !held && !!thought;
  const action = call ? actionOf(call.block, cwd, null, true) : undefined;
  // A command or a tool opens its body under the line; an edit ticks its counts instead.
  const hasBody = action?.opens === "command" || action?.opens === "details";
  const [openId, setOpenId] = useState<string | null>(null);
  const bodyOpen = hasBody && !!call && openId === call.block.id;

  // One running edit ticks its counts on the line, as its row did.
  const edit = call && isEditBlock(call.block) ? call.block : undefined;
  const liveEdits = useLiveEdits(edit ? sessionId : "");
  const counts = edit ? actionGroupOf([edit], { cwd, live: true, liveEdits }) : undefined;
  const adds = useCountUp(counts?.adds ?? 0, !!edit);
  const dels = useCountUp(counts?.dels ?? 0, !!edit);

  // The settle the person watched: the words slide home from the glyph slot.
  const closed = closedShown;
  const [wasClosed, setWasClosed] = useState(closed);
  const [slide, setSlide] = useState(false);
  if (wasClosed !== closed) {
    setWasClosed(closed);
    setSlide(!wasClosed && closed && everLive && !reduce);
  }
  const words = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = words.current;
    if (!slide || !el || typeof el.animate !== "function") return undefined;
    const animation = el.animate([{ transform: "translateX(22px)" }, { transform: "translateX(0px)" }], {
      duration: DUR.base * 1000,
      easing: EASE_SWAP_CSS,
    });
    animation.onfinish = () => setSlide(false);
    return () => animation.cancel();
  }, [slide]);

  if (!everLive && !shownClosing) return null;

  // The command is a row in Activity (the host's line names it): the line opens its live output there, which shows
  // the command too, in place of the body under the line.
  const named = !!call && !!busyItem && busyItem === `call:${call.block.tool?.callId ?? ""}`;
  const followed = named && !!onOpenActivity;
  // A turn held by a wait on its subagents: the line opens them (the Agents section), as the closing line does
  // once the turn has settled.
  const toAgents = live && phase.key === "wait" && !!onOpenActivity;
  const toggle = () => {
    if (toAgents) return void onOpenActivity?.("agents");
    if (!call) return;
    if (followed && !bodyOpen && onOpenActivity?.() !== false) return;
    const open = !bodyOpen;
    setOpenId(open ? call.block.id : null);
    setOpenedLive(call.block.id, open);
  };

  return (
    <Collapsible open={!held && (live || !!shownClosing)} data-slot="turn-line" className="flex min-w-0 flex-col">
      <CollapsibleContent keepMounted className="collapsible-auto">
      <div
        role={live || ending ? "status" : undefined}
        aria-label={live || ending ? phase.spoken ?? (phase.words || "Working") : undefined}
        className={cn(LINE, "group/turnend relative min-w-0")}
        {...(saying ? undefined : closing?.intent)}
      >
        {hasBody || toAgents ? (
          <Button
            variant="ghost"
            aria-label={toAgents ? `${phase.words}, open its subagents` : followed ? `${phase.words}, open its output` : phase.words}
            aria-expanded={toAgents || (followed && !bodyOpen) ? undefined : bodyOpen}
            onClick={toggle}
            className="absolute inset-0 h-auto rounded-md hover:bg-transparent active:bg-transparent aria-expanded:bg-transparent"
          />
        ) : null}
        <AnimatePresence initial={false}>
          {live || ending ? (
            <motion.span key="mark" className="pointer-events-none absolute inset-y-0 left-0 flex items-center" initial={reduce ? { opacity: 0 } : MARK_IN} animate={reduce ? { opacity: 1 } : MARK_SHOWN} exit={reduce ? FADE_OUT : MARK_OUT}>
              <WorkingMark />
            </motion.span>
          ) : null}
        </AnimatePresence>
        <div ref={words} data-turn-words className={cn("flex min-w-0 items-center gap-1", (hasBody || toAgents) && "pointer-events-none", saying && "pl-5.5")}>
          {/* A call's counts and chevron are its words': they leave and arrive with them. */}
          <MorphText state={saying ? phase.key : "closed"} className="min-w-0">
            {saying ? (
              <span className="flex min-w-0 items-center gap-1">
                <PhaseWords phase={phase} live={live} />
                {live && busy && phase.said ? <LifeFact busy={busy} /> : null}
                {edit && (adds || dels) ? <Counts added={adds} removed={dels} /> : null}
                {hasBody || toAgents ? (
                  <ChevronRight
                    aria-hidden
                    className={cn(
                      "ms-1 size-3 shrink-0 group-hover/turnend:text-foreground",
                      DISCLOSURE_CHEVRON,
                      bodyOpen && "rotate-90",
                    )}
                  />
                ) : null}
              </span>
            ) : (
              shownClosing?.words
            )}
          </MorphText>
          {saying ? null : shownClosing?.actions}
        </div>
      </div>
      </CollapsibleContent>
      {keptThought ? (
        <Collapsible open={thoughtOpen}>
          <CollapsibleContent keepMounted className="collapsible-auto">
            <div data-slot="turn-thought" className="pt-1 pb-2 pl-5.5">
              <ReasoningColumn text={keptThought.text} live={thoughtOpen} />
            </div>
          </CollapsibleContent>
        </Collapsible>
      ) : null}
      {hasBody && call && action ? (
        <Collapsible open={bodyOpen}>
          <CollapsibleContent>
            <div className="pb-2">
              <div data-row-body className={BODY_FRAME}>
                {action.opens === "command" ? <CommandCard block={call.block} failed={false} /> : <ToolDetails block={call.block} />}
                {/* Where no panel can show it (a narrow row, a bare view), the command the host's line names prints
                    here, under itself: the same console Activity has, its command said once, by the card. */}
                {named && busyItem && action.opens === "command" ? <LiveOutput sessionId={sessionId} taskId={busyItem} callId={call.block.tool?.callId} /> : null}
              </div>
            </div>
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </Collapsible>
  );
}

/** The output console, in the terminal's chunk, loaded when a command's body under the line first opens on it. */
const RunConsole = terminalChunk.surface("RunConsole", <SurfaceSkeleton kind="terminal" label="Loading the output" />);

/** A running command's live output in its body under the line, across the card's width under one hairline. */
function LiveOutput({ sessionId, taskId, callId }: { sessionId: string; taskId: string; callId?: string }) {
  const shown = usePaneVisible();
  // The place Activity would open first (`sourceOf` on the host's `opens`): the log the command writes to while it
  // is there and may be read, else its own output, read with no index.
  const taskOf = (meta: SessionMeta) => {
    const tasks = meta.background?.tasks ?? [];
    return tasks.find((t) => t.id === taskId) ?? (callId ? tasks.find((t) => t.callId === callId) : undefined);
  };
  const opens = useSessionMetaValue(sessionId, (meta) => {
    const task = taskOf(meta);
    const place = task ? sourceOf(task, undefined) : null;
    return place && !place.own ? place.index : null;
  });
  // What the line above says of the item (`lineFact`): its last output as a time, of a source, unless it says a count
  // in its place. The console dates the log only where the line does not date that same log at that time, and
  // names it only where the line's words do not.
  const now = useSlowClock(shown);
  const at = useSessionMetaValue(sessionId, (meta) => taskOf(meta)?.life?.lastOutputAt ?? null) ?? undefined;
  // A count stands in the line's time while output is fresh (`lineFact`): no time is said there then.
  const counts = useSessionMetaValue(sessionId, (meta) => {
    const life = taskOf(meta)?.life;
    return !!life?.count && !life.watches && life.quietSince === undefined;
  });
  const dated = at !== undefined && !(counts && now - at < FRESH_MS) ? at : undefined;
  const datedFrom = useSessionMetaValue(sessionId, (meta) => taskOf(meta)?.life?.lastFrom ?? null) ?? undefined;
  const lineWords = useSessionMetaValue(sessionId, (meta) => meta.busyWith?.line ?? null) ?? undefined;
  // The host read its own output in place of that log: its own output stands in until the host's word moves or a
  // read of the log answers again, as in Activity.
  const index = opens ?? undefined;
  const { standIn, fall } = useLogFallback({ sessionId, taskId, item: taskId, opens: opens ?? null, index, active: shown });
  const source = standIn ? undefined : index;
  return (
    <div data-slot="live-output" className="-mx-3 mt-3 -mb-3 flex h-60 min-w-0 flex-col border-t border-border">
      {/* One console per place: another starts clean. */}
      {/* No tab here: the console names the log it reads. */}
      <RunConsole key={source ?? "own"} source={{ sessionId, taskId, ...(source === undefined ? {} : { source }) }} active={shown} onOwn={fall} named lineWords={lineWords} dated={dated} datedFrom={datedFrom} />
    </div>
  );
}

/** The line's one fact of the command it names (`lineFact`): whether it is alive (", 428 of 1471", ", last output 4m
 *  ago"), muted, and in amber only when it has gone quiet past what is normal for it (", no output for 11m"). Whole
 *  minutes on the half-minute clock. */
function LifeFact({ busy }: { busy: Busy }) {
  const shown = usePaneVisible();
  const now = useSlowClock(shown);
  const fact = lineFact(busy, now);
  return fact ? (
    <span data-slot={fact.warn ? "quiet-fact" : "life-fact"} className={cn("-ms-1 shrink-0", fact.warn ? "text-warning" : "text-muted-foreground")}>
      , {fact.text}
    </span>
  ) : null;
}

/** The phase's words in the shimmer: one call's (or the wait's) verb muted
 *  and object in foreground; a thought's Thinking with its block's seconds
 *  after it, outside the shimmer, so the tick re-runs nothing. */
function PhaseWords({ phase, live }: { phase: WorkingPhase; live: boolean }) {
  if (!phase.words) return null;
  if (phase.thought) {
    const { block } = phase.thought;
    return (
      <>
        <WorkingText>{phase.words}</WorkingText>
        <ThoughtSeconds startedAt={block.startedAt ?? block.ts} live={live} />
      </>
    );
  }
  const told = phase.call ?? phase.wait;
  if (told) {
    // The count of the rest ("and 2 more") stands after the shimmer and never shrinks: a long line cuts what it names.
    const split = splitMore(told.object ?? "");
    const more = split.more && phase.words.endsWith(` ${split.more}`) ? split.more : null;
    const object = more ? split.head : told.object;
    return (
      <>
        <WorkingText words={more ? phase.words.slice(0, -(more.length + 1)) : phase.words}>
          {phase.alarm ? <span className="text-warning">{told.verb}</span> : told.verb}
          {object ? (
            <>
              {" "}
              <span className="text-foreground">{object}</span>
            </>
          ) : null}
        </WorkingText>
        {more ? (
          <span data-slot="status-more" className="shrink-0 text-foreground">
            {more}
          </span>
        ) : null}
      </>
    );
  }
  return <WorkingText>{phase.words}</WorkingText>;
}
