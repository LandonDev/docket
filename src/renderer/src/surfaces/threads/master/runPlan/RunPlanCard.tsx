import { useCallback, useState } from "react";
import { ChevronRight } from "../../../../chrome/icons";
import { Region } from "../../../../components/bones";
import { BusyLabel, Button } from "../../../../components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger, DISCLOSURE_CHEVRON } from "../../../../components/ui/collapsible";
import { StatusMark } from "../../../../components/ui/status";
import { OVERFLOW_FADE_Y_EDGE, useOverflowEdges } from "../../../../hooks/useOverflowEdges";
import { cn } from "../../../../lib/cn";
import { setPlanOpen, usePlanOpen } from "../../../../lib/threads/planFold";
import { answerOf, fixtureFacts, largePlan, liveStates } from "./planFixture";
import { pastWords, planView, type PlanCardView, type PlanFacts } from "./planModel";
import { DoneLine, ModelWords, type RowPress } from "./PlanRow";
import { PlanSection, type Folds } from "./PlanSection";
import type { PlanStore } from "./usePlan";

/**
 * The run plan on a master's page (docs/agents/run-plan.md "The card"), a shared part, so Classic and One Docket draw
 * the same one; nothing here imports from oneDocket/. It presses nothing: he steers the plan by telling the master.
 *
 * Folded, it is one line: its name, how far it is, and one live fact (what needs him, else what runs). The line is the
 * same control in the same place when the plan is open, so opening and folding never moves it from under the pointer;
 * the plan opens beneath it: what runs now, what comes next and what it waits for, then the finished rounds as one
 * folded line. Whether it stands open is his one choice for every master (lib/threads/planFold.ts). Until he makes
 * it, a plan that waits for him stands open and any other is the line; after it nothing opens or folds one but him.
 */

const NONE: ReadonlySet<string> = new Set();

function useFolds(): Folds {
  const [open, setOpen] = useState<ReadonlySet<string>>(NONE);
  const toggle = useCallback(
    (key: string) =>
      setOpen((was) => {
        const next = new Set(was);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    [],
  );
  return { open, toggle };
}

/** The one live fact of the line: a state and what it is about, the name cut before the count of the others. */
function LiveFact({ live }: { live: NonNullable<PlanCardView["live"]> }) {
  return (
    <span className="flex min-w-0 items-baseline gap-1 text-xs" data-plan-live>
      <StatusMark state={live.mark.state} word={live.mark.word} still detail={live.about} className="min-w-0" />
      {live.more ? <span className="shrink-0 text-muted-foreground tabular-nums">and {live.more} more</span> : null}
    </span>
  );
}

/** The plan's line, folded or open. Open, it keeps only what needs him: the rest is in the rows under it. */
export function PlanLine({ view, open, held }: { view: PlanCardView; open: boolean; held: string | null }) {
  return (
    <CollapsibleTrigger
      data-plan-line
      render={<Button variant="ghost" size="sm" className="w-full min-w-0 justify-start gap-2 px-1 text-[13px] font-normal aria-expanded:bg-transparent aria-expanded:hover:bg-foreground/5" />}
    >
      <ChevronRight aria-hidden className={cn("size-3 shrink-0 text-muted-foreground", DISCLOSURE_CHEVRON, open && "rotate-90")} />
      <span className="shrink-0 font-medium">Run plan</span>
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
        {view.done} of {view.total} done
      </span>
      {/* A master's computer out of reach: what it last said is no fact of now. */}
      {held ? <span className="min-w-0 truncate text-xs text-muted-foreground">{held}</span> : view.live && (!open || view.waitLine) ? <LiveFact live={view.live} /> : null}
    </CollapsibleTrigger>
  );
}

/** The open plan under its line. */
export function PlanBody({ view, onPress, className }: { view: PlanCardView; onPress: RowPress; className?: string }) {
  const edges = useOverflowEdges<HTMLDivElement>("y", { content: true });
  const folds = useFolds();
  const alone = view.now.length + view.next.length === 0;
  const past = view.past.reduce((n, one) => n + one.rows.length, 0);
  const pastOpen = alone || folds.open.has("past");
  return (
    <div data-run-plan className={cn("@container/plan mt-1 mb-2 overflow-hidden rounded-xl border border-border bg-card text-card-foreground", className)}>
      <div ref={edges} className={cn("max-h-[max(8rem,min(32rem,calc(100vh-30rem)))] overflow-x-hidden overflow-y-auto", OVERFLOW_FADE_Y_EDGE)}>
        {view.note ? <p className="border-b border-border px-3 py-2 text-[13px] leading-5 text-pretty text-muted-foreground">{view.note}</p> : null}
        {view.now.map((one) => (
          <PlanSection key={one.id} section={one} folds={folds} onPress={onPress} />
        ))}
        {view.next.map((one) => (
          <PlanSection key={one.id} section={one} folds={folds} onPress={onPress} />
        ))}
        {view.past.length && !alone ? (
          <div className="border-b border-border p-1 last:border-b-0">
            <DoneLine words={`${pastWords(view.past)} done`} count={past} open={pastOpen} onToggle={() => folds.toggle("past")} />
          </div>
        ) : null}
        {pastOpen ? view.past.map((one) => <PlanSection key={one.id} section={one} folds={folds} onPress={onPress} quiet={!alone} />) : null}
        {view.ifLimited ? (
          <p data-plan-if-limited className="flex flex-wrap items-center gap-x-1.5 px-3 py-2 text-xs text-muted-foreground">
            If a model is out <ModelWords pick={view.ifLimited} />
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** The plan as one piece: its line, and under it the plan while it stands open. */
export function PlanFold({ view, open, held, onOpen, onPress }: { view: PlanCardView; open: boolean; held: string | null; onOpen: (open: boolean) => void; onPress: RowPress }) {
  return (
    <Collapsible open={open} onOpenChange={onOpen}>
      <PlanLine view={view} open={open} held={held} />
      <CollapsibleContent className="[transition-duration:var(--dur-base)]">
        <PlanBody view={view} onPress={onPress} />
      </CollapsibleContent>
    </Collapsible>
  );
}

const NOTHING = () => undefined;
/** The sample the bones are drawn from: a plan at work, as the line or as it stands open. */
const SAMPLE = (() => {
  const plan = largePlan(true);
  return planView(answerOf(plan), fixtureFacts({ stateOf: liveStates(plan) }))!;
})();

/**
 * The threads that keep their place though they are done: those seen at work since the plan was opened. A row that
 * finishes in front of him changes its mark and moves nothing.
 */
function useKept(liveIds: readonly string[], open: boolean): ReadonlySet<string> {
  const [kept, setKept] = useState<ReadonlySet<string>>(NONE);
  if (!open && kept.size) setKept(NONE);
  const fresh = open ? liveIds.filter((id) => !kept.has(id)) : [];
  if (fresh.length) setKept(new Set([...kept, ...fresh]));
  return kept;
}

export function RunPlanCard({ store, facts, held, expected, onPress, className }: { store: PlanStore; facts: PlanFacts; held: string | null; expected?: boolean; onPress: RowPress; className?: string }) {
  const choice = usePlanOpen();
  const live = planView(store.answer, facts);
  const open = choice ?? !!live?.waitLine;
  const kept = useKept(live?.liveIds ?? [], open && !!live);
  const view = kept.size ? planView(store.answer, facts, kept) : live;
  if (!view) {
    // A plan known to be there that could not be read says so once, with the way to ask again.
    if (expected && store.read === "failed")
      return (
        <div role="alert" className={cn("flex h-7 items-center gap-2 ps-2 text-xs text-muted-foreground", className)}>
          <span className="min-w-0 flex-1 truncate">{held ?? "Couldn't load the run plan"}</span>
          {held ? null : (
            <Button variant="ghost" size="xs" className="shrink-0 aria-disabled:opacity-50" disabled={store.retrying} focusableWhenDisabled onClick={store.retry}>
              <BusyLabel busy={store.retrying} label="Try again" align="end" />
            </Button>
          )}
        </div>
      );
    if (!expected || store.read !== "loading") return null;
    // Drawn as it will stand: the line's bones where he keeps the plan folded.
    return (
      <Region loading label="Loading the run plan" bones={<PlanFold view={SAMPLE} open={choice === true} held={null} onOpen={NOTHING} onPress={NOTHING} />}>
        {null}
      </Region>
    );
  }
  return (
    <div className={className}>
      <PlanFold view={view} open={open} held={held} onOpen={setPlanOpen} onPress={onPress} />
    </div>
  );
}
