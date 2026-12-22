import { useCallback, useState } from "react";
import { ChevronDown, ChevronUp } from "../../../../chrome/icons";
import { Region } from "../../../../components/bones";
import { HeldTip } from "../../../../components/heldTip";
import { Tip } from "../../../../components/tip";
import { Alert, AlertDescription, AlertTitle } from "../../../../components/ui/alert";
import { BusyLabel, Button } from "../../../../components/ui/button";
import { Collapsible, CollapsibleContent } from "../../../../components/ui/collapsible";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "../../../../components/ui/table";
import { OVERFLOW_FADE_Y_EDGE, useOverflowEdges } from "../../../../hooks/useOverflowEdges";
import { cn } from "../../../../lib/cn";
import { Facts } from "../../../settings/hosts/Facts";
import { answerOf, fixtureFacts, largePlan } from "./planFixture";
import { planView, type PlanFacts, type PlanView, type Press } from "./planModel";
import { RoundList, RoundRows, TallyMarks } from "./PlanRound";
import { ModelWords } from "./PlanRow";
import type { PlanStore } from "./usePlan";

/**
 * The run plan card (plans/r7-run-plan.md "Your side", look A of reports/r7-run-plan-card-looks.md): the plan a master
 * proposed, as one table of rounds, and the one press that is next. A shared part of the master's page, so Classic
 * and One Docket draw the same card; nothing here imports from oneDocket/.
 *
 * Its frame is the question card's (a 12px-round card on the page, "Run plan" over one line of facts), its body the
 * plan in look A's shape: columns Thread, Model, Review, Computer; a heading per round that says when it starts; a
 * round of more than eight threads as group rows that open; the end steps in the foot beside Start. Below 560px of
 * its own width the table becomes a list of two-line rows.
 *
 * The card folds to one line at any time; while something waits for his press that line keeps the press on its right
 * edge, so folding never hides Start. It opens while something waits and folds once nothing does; his own fold or
 * unfold holds while the plan's revision and the next press stay the same. A body taller than the card's cap scrolls inside it, its cut edge faded
 * (`OVERFLOW_FADE_Y_EDGE`), so a row under the foot reads as more.
 *
 * Slice P2 reads and starts. Its seams, drawn read-only where the look shows them: warnings (P5) are the host's
 * words above the plan; every value is words a picker replaces (P4); a started round is its counts (P6).
 */

/**
 * Below 560px the table's four columns do not fit the names: each row becomes two lines. Both shapes are in the card
 * and its own width (a container query) picks one, so the first paint is already the right one and nothing measures.
 */
const WIDE_ONLY = "@max-[560px]/plan:hidden";
const NARROW_ONLY = "@min-[560px]/plan:hidden";

function useFolds(): { open: ReadonlySet<string>; toggle: (key: string) => void } {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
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

type Folds = ReturnType<typeof useFolds>;

function PlanTable({ view, folds, presses }: { view: PlanView; folds: Folds; presses: CardPresses }) {
  return (
    <Table className="table-fixed">
      <colgroup>
        <col />
        <col className="w-48" />
        <col className="w-28" />
        <col className="w-36" />
      </colgroup>
      <TableHeader>
        <TableRow>
          <TableHead className="pr-2 pl-4 first:pl-4">Thread</TableHead>
          <TableHead className="px-2">Model</TableHead>
          <TableHead className="px-2">Review</TableHead>
          <TableHead className="pr-4 pl-2 last:pr-4">Computer</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {view.rounds.map((round) => (
          <RoundRows key={round.id} round={round} headed={view.headed} folds={folds} presses={presses} />
        ))}
      </TableBody>
    </Table>
  );
}

function PlanList({ view, folds, presses }: { view: PlanView; folds: Folds; presses: CardPresses }) {
  return (
    <div className="flex flex-col border-t border-border">
      {view.rounds.map((round) => (
        <RoundList key={round.id} round={round} headed={view.headed} folds={folds} presses={presses} />
      ))}
    </div>
  );
}

/** What is wrong before Start, in the host's words (slice P5 fills it and adds each one's fix). None blocks Start. */
function Warnings({ view }: { view: PlanView }) {
  if (view.warnings.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 px-4 pb-3">
      {view.warnings.map((warning) => (
        <Alert key={warning.id} variant="warning">
          <AlertTitle>{warning.title}</AlertTitle>
          {warning.detail ? <AlertDescription>{warning.detail}</AlertDescription> : null}
        </Alert>
      ))}
    </div>
  );
}

export type CardPresses = Pick<PlanStore, "pressing" | "refused" | "press"> & {
  /** Why no press can go now (the host away, a key that may not), as a tooltip on the held press; null when one can. */
  held: string | null;
};

/** The foot: what happens at the end on the left, the press that is next on the right. */
function Foot({ view, presses }: { view: PlanView; presses: CardPresses }) {
  const { refused } = presses;
  return (
    <footer className="flex flex-col gap-2 border-t border-border px-4 py-2.5">
      {refused ? (
        // A moved plan is a look again, said in the plain ink; a refusal is a fault, in the error's.
        <p role={refused.moved ? "status" : "alert"} className={cn("text-[13px] leading-5", refused.moved ? "text-foreground" : "text-destructive")}>
          {refused.words}
        </p>
      ) : null}
      <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2">
        <span className="flex min-w-0 flex-col gap-1 text-xs">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="shrink-0 font-medium text-muted-foreground">At the end</span>
            {view.end.length ? <Facts className="text-muted-foreground" parts={view.end} /> : <span className="text-muted-foreground">Nothing</span>}
          </span>
          {view.ifLimited ? (
            // He approves it with Start: a thread whose model is out on every account starts on this one, with no press.
            <span data-plan-if-limited className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0 font-medium text-muted-foreground">If a model is out</span>
              <span className="min-w-0 text-muted-foreground">
                <ModelWords pick={view.ifLimited} />
              </span>
            </span>
          ) : null}
        </span>
        <Presses view={view} presses={presses} className="ms-auto" />
      </div>
    </footer>
  );
}

/** The press that is next and, while several rounds wait, the first round alone beside it. */
function Presses({ view, presses, lone, className }: { view: PlanView; presses: CardPresses; lone?: boolean; className?: string }) {
  const { pressing, press, held } = presses;
  if (!view.press) return null;
  const go = (next: Press) => () => press(next);
  return (
    <span className={cn("flex shrink-0 items-center gap-2", className)}>
      {view.roundOnly && !lone ? (
        <HeldTip held={held}>
          <Button variant="secondary" size="sm" disabled={!!held || !!pressing} onClick={go(view.roundOnly)}>
            <BusyLabel busy={pressing === view.roundOnly.label} label={view.roundOnly.label} />
          </Button>
        </HeldTip>
      ) : null}
      <HeldTip held={held}>
        <Button size="sm" disabled={!!held || !!pressing} onClick={go(view.press)} data-plan-start>
          <BusyLabel busy={pressing === view.press.label} label={view.press.label} />
        </Button>
      </HeldTip>
    </span>
  );
}

/**
 * The card folded: one line, a press on it opens the card. It names where the plan is: what waits for him ("86 threads,
 * 3 rounds"), or after Start the round it is in, its counts and how far the whole plan is. While something waits for
 * his press, that press stays on the line's right edge (the first round alone stays in the open card).
 */
export function PlanLine({ view, presses, onOpen, className }: { view: PlanView; presses: CardPresses; onOpen: () => void; className?: string }) {
  // Folded, a plan that waits for the batch above says that; its size moves to the facts that go first on a narrow line.
  const after = view.above ? view.facts.slice(0, view.headed ? undefined : 1) : view.facts.slice(1).filter((fact) => fact !== view.waitLine);
  const rest = view.tally ? [view.done, ...after].filter(Boolean).join(", ") : after.join(", ");
  // Something waits for him after Start (an addition, a change, a round on his word): the line says that, in the
  // host's own words, in the place of the counts; Start stays on its right edge.
  const waits = view.started && view.waitLine;
  return (
    <div data-plan-line className={cn("flex h-10 w-full min-w-0 items-center gap-2 rounded-lg border border-border bg-card pe-1.5", className)}>
      <Button variant="ghost" onClick={onOpen} aria-label="Open the run plan" aria-expanded={false} className="h-full min-w-0 flex-1 justify-start gap-3 rounded-e-none ps-3 text-xs font-normal">
        <span className={cn("shrink-0 text-[13px] font-medium", waits && "max-[520px]:hidden")}>{view.tally ? view.facts[0] : "Run plan"}</span>
        {waits ? <span className="min-w-0 truncate" data-plan-waits>{view.waitLine}</span> : view.tally ? <TallyMarks tally={view.tally} className="flex-nowrap overflow-hidden" /> : <span className="min-w-0 truncate text-muted-foreground">{view.above ? "Starts with the batch above" : view.facts[0]}</span>}
        <span className="ms-auto shrink-0 text-muted-foreground tabular-nums max-[520px]:hidden">{rest}</span>
        <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground max-[520px]:ms-auto" />
      </Button>
      <Presses view={view} presses={presses} lone />
    </div>
  );
}

/** The card itself, for a view of the plan. `onFold` shows the fold control. */
export function PlanCard({ view, presses, onFold, className }: { view: PlanView; presses: CardPresses; onFold?: () => void; className?: string }) {
  const edges = useOverflowEdges<HTMLDivElement>("y", { content: true });
  // One set of folds for both shapes: a group opened in the table is open in the list when the column narrows.
  const folds = useFolds();
  return (
    <section aria-label="Run plan" data-run-plan className={cn("@container/plan flex max-h-[min(36rem,60vh)] w-full min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card text-[13px] text-card-foreground", className)}>
      <header className="flex shrink-0 items-start gap-2 px-4 pt-3.5 pb-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h3 className="text-[13px] leading-5 font-medium">Run plan</h3>
          <Facts className="text-xs leading-4 text-muted-foreground" parts={view.facts} />
          {view.started && view.waitLine ? (
            // The one thing he must act on: its own line, in the foreground's ink.
            <p data-plan-head-waits className="text-xs leading-4 text-foreground">
              {view.waitLine}
            </p>
          ) : null}
        </div>
        {onFold ? (
          <Tip label="Fold">
            <Button variant="ghost" size="icon-xs" aria-label="Fold the run plan" aria-expanded onClick={onFold} className="-me-1 text-muted-foreground">
              <ChevronUp />
            </Button>
          </Tip>
        ) : null}
      </header>
      <div ref={edges} className={cn("min-h-0 flex-1 overflow-x-hidden overflow-y-auto", OVERFLOW_FADE_Y_EDGE)}>
        <Warnings view={view} />
        {view.note ? <p className="px-4 pb-3 text-muted-foreground">{view.note}</p> : null}
        <div className={WIDE_ONLY}>
          <PlanTable view={view} folds={folds} presses={presses} />
        </div>
        <div className={NARROW_ONLY}>
          <PlanList view={view} folds={folds} presses={presses} />
        </div>
      </div>
      <Foot view={view} presses={presses} />
    </section>
  );
}

/** The sample the card's bones are drawn from: the plan of the size of round seven, shut. */
const SAMPLE = planView(answerOf(largePlan()), fixtureFacts())!;
const NO_PRESS: CardPresses = { pressing: null, refused: null, press: () => undefined, held: null };

/**
 * The card on a master's page: nothing while no plan is proposed. Open while something waits for his press, and
 * folded to its line once nothing does (it started, or begins once the batch above has); his own fold and unfold win until the next thing waits. `expected` draws
 * the card's bones while the first read is out, for a page that knows a plan is there (a press on "Proposed a plan");
 * elsewhere the card simply arrives, since most masters have none.
 */
export function RunPlanCard({ store, facts, held, expected, className }: { store: PlanStore; facts: PlanFacts; held: string | null; expected?: boolean; className?: string }) {
  const view = planView(store.answer, facts);
  const waits = !!view?.press;
  // His fold or unfold holds only while the plan he saw stands: the same revision (`rev`, which a start or a round let
  // go by its rule never moves) and the same next press. A change of the master's, or a new thing to press, opens the
  // card again, so a folded line never starts a plan he has not seen.
  const seen = `${view?.rev ?? ""}|${view?.press?.label ?? ""}`;
  const [mine, setMine] = useState<{ open: boolean; seen: string } | null>(null);
  // His fold holds while what waits stays the same; a new thing to press opens the card again.
  const open = mine && mine.seen === seen ? mine.open : waits || !(view?.started || view?.above);
  const presses: CardPresses = { pressing: store.pressing, refused: store.refused, press: store.press, held: held ?? (store.may ? null : "Start from your own computer") };
  if (!view) {
    // A plan known to be there that could not be read says so once, with the way to ask again.
    if (expected && store.read === "failed")
      return (
        <div role="alert" className={cn("flex h-6 items-center gap-2 text-xs text-muted-foreground", className)}>
          <span className="min-w-0 flex-1 truncate">Couldn't load the run plan</span>
          <Button variant="ghost" size="xs" className="-me-2 shrink-0 aria-disabled:opacity-50" disabled={store.retrying} focusableWhenDisabled onClick={store.retry}>
            <BusyLabel busy={store.retrying} label="Try again" align="end" />
          </Button>
        </div>
      );
    if (!expected || store.read !== "loading") return null;
    return (
      <Region loading label="Loading the run plan" bones={<PlanCard view={SAMPLE} presses={NO_PRESS} className={className} />}>
        {null}
      </Region>
    );
  }
  return (
    <Collapsible open={open} className={className}>
      {open ? null : <PlanLine view={view} presses={presses} onOpen={() => setMine({ open: true, seen })} />}
      <CollapsibleContent className="collapsible-auto">
        <PlanCard view={view} presses={presses} onFold={() => setMine({ open: false, seen })} />
      </CollapsibleContent>
    </Collapsible>
  );
}
