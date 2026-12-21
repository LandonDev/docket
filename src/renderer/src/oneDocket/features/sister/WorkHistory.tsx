import type { SisterExchange, SisterStep } from "@shared/contract-sister";
import type { ThreadType } from "@shared/domain";
import { memo, useId, useRef, useState, type CSSProperties } from "react";
import { ChevronRight, Columns2, FileText, ListView, Search } from "../../../chrome/icons";
import { Button } from "../../../components/ui/button";
import { Collapsible, CollapsibleContent } from "../../../components/ui/collapsible";
import { DISCLOSURE_CHEVRON } from "../../../components/ui/disclosure";
import { StatusMark } from "../../../components/ui/status";
import { WorkingText } from "../../../components/ui/working-text";
import { cn } from "../../../lib/cn";
import { STAGGER } from "../../../lib/ease";
import { useFoldHold } from "../../../lib/foldHold";
import { useHeightGlide } from "../../../lib/heightGlide";
import { useClock } from "../../../lib/turnClock";
import { workOpenPort } from "../../../lib/workSwitch";
import { SwapIcon } from "../../../motion/IconSwap";
import { MorphText } from "../../../motion/MorphText";
import { GROUP_LINE } from "../../../surfaces/transcript/ActionGroup";
import { ActionLine } from "../../../surfaces/transcript/ActionLine";
import { GLYPH_SLOT, STEP_LINE } from "../../../surfaces/transcript/stepLine";
import { formatWorkingDuration } from "../../../surfaces/transcript/TurnEnd";
import { TypeGlyph } from "../../../surfaces/threads/TypeGlyph";

export const isLive = (e: SisterExchange): boolean => e.state === "queued" || e.state === "reading" || e.state === "answering";

/**
 * Her reads for one answer, as the host recorded them; a host older than steps gives her newest read alone, while
 * she reads.
 */
export function stepsOf(e: SisterExchange): SisterStep[] {
  if (e.steps) return e.steps;
  if (!e.reading || !isLive(e)) return [];
  return [{ id: "reading", kind: "other", name: e.reading.name, thread: null, since: e.reading.since, endedAt: null, found: null, failed: false }];
}

/** How long she worked on an answer, in ms: to now while she works, to her end once she ended; null when unknown. */
export function workedMs(e: SisterExchange, now: number): number | null {
  if (isLive(e)) return now ? Math.max(0, now - e.askedAt) : null;
  const end = e.endedAt ?? stepsOf(e).reduce<number | null>((at, s) => Math.max(at ?? 0, s.endedAt ?? s.since), null);
  return end === null ? null : Math.max(0, end - e.askedAt);
}

/** The line over her reads, in the words of a folded turn: "Working for 14s · 3 reads", then "Worked for …". */
export function historyWords(e: SisterExchange, now: number, steps: number, before = 0, live = isLive(e)): string {
  if (e.state === "queued") return "Waiting to start";
  const worked = formatWorkingDuration(workedMs(e, now), !live);
  const n = steps + before;
  return n ? `${worked} · ${n} ${n === 1 ? "read" : "reads"}` : worked;
}

/**
 * Her working history (docs/agents/sister.md "The face"): one quiet line, and under it each read she made as its own
 * row in the transcript's table, oldest first. A read lands as a new row and stays; the one in progress wears the
 * working mark and says it in the present ("Reading the board"), then settles in place ("Read the board"). While no
 * read runs (she is starting, or writing) the line itself shimmers, so one thing moves at a time.
 *
 * It opens on its own while she reads and folds to the line when her words begin (or she ends with none), FOLD_HOLD_MS
 * after her last read settled if that was only just now; he can open it again. The line itself keeps working until
 * her words are all on the page (`wordsLanding`). A failed answer keeps it open. His press decides it from then on. Mounted ended it is folded and
 * nothing moves; mounted at work it is open and nothing moves.
 */
export function WorkHistory({ exchange: e, wordsLanding = false }: { exchange: SisterExchange; /** She has ended and her words are still landing on the page: the line keeps working, its time stopped at her end. */ wordsLanding?: boolean }) {
  const atWork = isLive(e);
  const live = atWork || wordsLanding;
  const steps = stepsOf(e);
  const before = e.stepsBefore ?? 0;
  const now = useClock(atWork);
  const [saved, setSaved] = useState<boolean | null>(null);
  // Her reads are her work: they stand open while she has no word yet, and once her words begin the work has moved
  // on and they fold, as a thread's working group folds when its prose begins, so her answer stands right under his
  // question and is seen from its first word. A read that is running, or ended a beat ago (the fold's hold, so its
  // settle is seen), keeps them open: one she starts after her first words opens them again for as long as it runs.
  const wordless = atWork && e.state !== "answering" && !e.answer;
  const held = useFoldHold(atWork && steps.some((s) => s.endedAt === null)) || wordless;
  const auto = saved === null;
  const open = steps.length > 0 && (auto ? held || e.state === "failed" : saved);
  const running = live && steps.some((s) => s.endedAt === null);
  const panelId = useId();

  // Rows he has seen: those drawn at mount, and every row when he opens it by hand. Any other row landed while it
  // was open and rises in, STAGGER.stepMs after the one before it in its batch, the fourth and later together.
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set(steps.map((s) => s.id)));
  const [stagger, setStagger] = useState<ReadonlyMap<string, number>>(() => new Map(steps.map((s) => [s.id, 0])));
  const landing = steps.filter((s) => !stagger.has(s.id));
  if (landing.length > 0) {
    const next = new Map(stagger);
    landing.forEach((s, i) => next.set(s.id, Math.min(i, STAGGER.max)));
    setStagger(next);
  }
  const toggle = () => {
    if (!open) setSeen(new Set(steps.map((s) => s.id)));
    setSaved(!open);
  };

  // With no read, the line alone: it shimmers while she works and stays, still, once she ends, so her words never jump.
  if (e.state === "queued" || steps.length === 0) {
    // An ended answer with no read and no end on record (an older host's) has nothing to say: a bare "Worked" is not drawn.
    if (!live && workedMs(e, now) === null) return null;
    const words = historyWords(e, now, 0, 0, live);
    return (
      <p data-history-line className={STILL_LINE}>
        <MorphText state={live ? "live" : "settled"} className="min-w-0">
          {live ? <WorkingText words={words}>{words}</WorkingText> : words}
        </MorphText>
      </p>
    );
  }

  const words = historyWords(e, now, steps.length, before, live);
  const phrase = live && !running ? <WorkingText words={words}>{words}</WorkingText> : words;
  return (
    <div data-work-history className="flex min-w-0 flex-col">
      <Button variant="ghost" data-history-line aria-expanded={open} aria-controls={panelId} onClick={toggle} className={GROUP_LINE}>
        {/* Changes tense in place when she ends; a count or a second that grows under one tense draws at once. */}
        <MorphText state={live ? "live" : "settled"} className="min-w-0">
          {phrase}
        </MorphText>
        <ChevronRight aria-hidden className={cn("ms-1 size-3 shrink-0", DISCLOSURE_CHEVRON, open && "rotate-90")} />
      </Button>
      <Collapsible open={open}>
        <CollapsibleContent id={panelId} className={auto ? "collapsible-auto" : undefined}>
          <StepTable steps={steps} before={before} live={live} seen={seen} stagger={stagger} open={open} hold={`${open}|${saved}`} />
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

/** The no-read line: the disclosure line's place and words, still, since nothing opens under it. */
const STILL_LINE = "flex h-7 min-w-0 items-center text-[13px] leading-5 text-muted-foreground";

/**
 * The transcript's table (stepLine.ts): a hairline frame with a 12px radius drawn over the rows' edges, 32px rows with
 * a rule between two. Its own part, so the glide's observer meets the table the moment it is drawn: a question asked
 * now draws it at her first read, not at mount.
 */
function StepTable({
  steps,
  before,
  live,
  seen,
  stagger,
  open,
  hold,
}: {
  steps: SisterStep[];
  before: number;
  live: boolean;
  seen: ReadonlySet<string>;
  stagger: ReadonlyMap<string, number>;
  open: boolean;
  hold: string;
}) {
  // The open table glides to its new height as a row lands; a fold or his press has motion of its own.
  const tableRef = useRef<HTMLDivElement>(null);
  useHeightGlide(tableRef, steps.map((s) => s.id).join("|"), { enabled: open, curve: "layout", hold });
  return (
    <div ref={tableRef} data-table="" className="relative flex min-w-0 flex-col overflow-clip rounded-xl">
      {/* A read that lands while she works is said once, in its own words; its settling is not. */}
      <ol data-history-rows aria-live={live ? "polite" : undefined} aria-relevant="additions" className="flex min-w-0 flex-col divide-y divide-border">
        {/* The line counts every read; the host keeps the newest SISTER_STEPS_MAX, and this row stands for the rest. */}
        {before > 0 ? (
          <li data-steps-before className={cn(STEP_LINE, "text-muted-foreground")}>
            <span className={GLYPH_SLOT} />
            {before} earlier {before === 1 ? "read" : "reads"}
          </li>
        ) : null}
        {steps.map((s) => (
          <li
            key={s.id}
            data-step={s.id}
            className={seen.has(s.id) ? "min-w-0" : "step-land min-w-0"}
            style={seen.has(s.id) ? undefined : ({ "--stagger": stagger.get(s.id) ?? 0 } as CSSProperties)}
          >
            <StepRow step={s} live={live} />
          </li>
        ))}
      </ol>
      <span aria-hidden className="pointer-events-none absolute inset-0 rounded-xl border border-border" />
    </div>
  );
}

const PRESENT: Record<SisterStep["kind"], string> = { board: "Reading", log: "Reading", thread: "Reading", find: "Searching for", other: "Reading" };
const PAST: Record<SisterStep["kind"], string> = { board: "Read", log: "Read", thread: "Read", find: "Searched for", other: "Read" };
const CUT: Record<SisterStep["kind"], string> = { board: "Stopped reading", log: "Stopped reading", thread: "Stopped reading", find: "Stopped searching for", other: "Stopped reading" };
const ICON = { board: Columns2, log: ListView, find: Search, other: FileText } as const;

/** What a search found, after its words: "found in 2 threads", "nothing found". */
const foundWords = (n: number): string => (n === 0 ? "nothing found" : `found in ${n} ${n === 1 ? "thread" : "threads"}`);

/** Two reads draw the same: a push that changes none of a row's facts draws that row again not at all. */
const sameStep = (a: SisterStep, b: SisterStep): boolean =>
  a.id === b.id && a.kind === b.kind && a.name === b.name && a.endedAt === b.endedAt && a.found === b.found && a.failed === b.failed && a.around === b.around && a.cut === b.cut && a.thread?.id === b.thread?.id && a.thread?.type === b.thread?.type;

/** One read: the transcript's step line (ActionLine), its glyph the working mark while it runs. A thread's title opens it. */
export const StepRow = memo(
  function StepRow({ step: s, live }: { step: SisterStep; live: boolean }) {
    const running = live && s.endedAt === null;
    const verb = running ? PRESENT[s.kind] : s.failed ? "Could not read" : s.cut ? CUT[s.kind] : PAST[s.kind];
    const thread = s.kind === "thread" && s.thread && !s.failed && !s.cut && !s.thread.id.includes(":") ? s.thread : null;
    return (
      <ActionLine
        glyph={<StepGlyph step={s} running={running} />}
        verb={verb}
        object={s.name}
        title={s.name}
        label={`${verb} ${s.name}`}
        tally={s.kind === "find" && s.found !== null && s.endedAt !== null ? foundWords(s.found) : s.around ? "around a match" : undefined}
        onObject={thread ? () => workOpenPort.get()?.(thread.id) : undefined}
        objectLabel={thread ? `Open ${s.name}` : undefined}
      />
    );
  },
  (a, b) => a.live === b.live && sameStep(a.step, b.step),
);

/** The row's one 14px glyph (ToolGlyph's order): the working mark while it runs, the failed or stopped mark, else its kind's icon. */
function StepGlyph({ step: s, running }: { step: SisterStep; running: boolean }) {
  const face = running ? "working" : s.failed ? "failed" : s.cut ? "stopped" : "icon";
  const Icon = s.kind === "thread" ? null : ICON[s.kind];
  return (
    <span className={GLYPH_SLOT} data-glyph>
      <SwapIcon state={face}>
        {face === "working" ? (
          <StatusMark state="working" word={false} />
        ) : face === "failed" || face === "stopped" ? (
          <StatusMark state={face} word={false} />
        ) : Icon ? (
          <Icon className="size-3.5" />
        ) : (
          <TypeGlyph type={(s.thread?.type ?? null) as ThreadType | null} className="size-3.5" />
        )}
      </SwapIcon>
    </span>
  );
}
