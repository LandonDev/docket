// bun run ui:preview src/renderer/src/surfaces/threads/master/runPlan/RunPlanCard.preview.tsx#RunPlanStates --shot --fresh
// The run plan card (look A) in each state slice P2 draws: a 3-thread plan, the 86-thread plan the size of round
// seven with its groups shut and one open, a warning from the host, a refused press, Start pressed (a spinner in
// place), round 1 running, and the card folded to its line. Made-up names only.
import { TooltipProvider } from "../../../../components/ui/tooltip";
import { OPUS, answerOf, fixtureFacts, largePlan, liveStates, planThread, smallPlan } from "./planFixture";
import { planView, readAlone, type PlanView } from "./planModel";
import { PlanCard, PlanLine, type CardPresses } from "./RunPlanCard";
import { MOVED_WORDS } from "./usePlan";

/** The fold control, drawn as the page draws it (a press here does nothing). */
const fold = () => undefined;
const idle: CardPresses = { pressing: null, refused: null, press: () => undefined, held: null };

function Moment({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

const small = planView(answerOf(smallPlan()), fixtureFacts())!;
const large = planView(answerOf(largePlan(), { finish: "about 11:40 PM" }), fixtureFacts())!;
const warned = planView(
  answerOf(largePlan(), {
    finish: "about 11:40 PM",
    warnings: [{ id: "opus", title: "Opus 5.5 is at its limit until 7:10 PM", detail: "3 threads in round 1 wait for it." }],
  }),
  fixtureFacts(),
)!;
const live = largePlan(true);
const running = planView(answerOf(live, { finish: "about 11:40 PM" }), fixtureFacts({ stateOf: liveStates(live) }))!;
const settled = (() => {
  const plan = largePlan(true);
  plan.rounds[1]!.releasedAt = 3;
  return planView(answerOf(plan, { finish: "about 11:40 PM" }), fixtureFacts({ stateOf: liveStates(plan) }))!;
})();

/** After Start: the master added a thread to the running round on a model off his recipe, and he held round 3. */
const added = (() => {
  const plan = largePlan(true);
  plan.threads.push(planThread("late", "r1", "The trail picker, second pass", "implementation", { pick: OPUS }));
  plan.rounds[2]!.holdAt = 4;
  const alone = readAlone(plan, fixtureFacts().recipe);
  const view = {
    ...alone,
    rounds: alone.rounds.map((r) => (r.id === "r3" ? { ...r, state: "paused" as const } : r)),
    threads: alone.threads.map((t) => (t.id === "late" ? { ...t, notes: ["Your recipe: Fable 5.2 High 1M."] } : t)),
    waitLine: { title: "1 added thread waits for you" },
  };
  return planView(answerOf(plan, { view, finish: "about 11:40 PM" }), fixtureFacts({ stateOf: liveStates(plan) }))!;
})();

/** Before Start, one row runs off his ways: the note under its name. */
const offWays = (() => {
  const plan = smallPlan();
  const alone = readAlone(plan, fixtureFacts().recipe);
  const first = plan.threads[0]!.id;
  const view = { ...alone, threads: alone.threads.map((t) => (t.id === first ? { ...t, notes: ["Your bar: Opus 9."] } : t)) };
  return planView(answerOf(plan, { view }), fixtureFacts())!;
})();

/** One group opened, as a press on it would. */
function OpenGroup({ view }: { view: PlanView }) {
  return (
    <div
      ref={(node) => {
        const button = node?.querySelector<HTMLButtonElement>("[data-plan-group] button[aria-expanded='false']");
        if (node && button && !node.dataset.opened) {
          node.dataset.opened = "1";
          button.click();
        }
      }}
    >
      <PlanCard view={view} presses={idle} onFold={fold} />
    </div>
  );
}

/** Slices after P2: an addition after Start, a held round and its menu, a note against his ways, the folded wait line. */
export function RunPlanRounds() {
  return (
    <TooltipProvider>
      <div className="flex w-full max-w-[768px] flex-col gap-8 p-6">
        <Moment label="After Start: an addition waits under its round's counts, round 3 held">
          <PlanCard view={added} presses={idle} onFold={fold} />
        </Moment>
        <Moment label="Folded: what waits, in one line">
          <PlanLine view={added} presses={idle} onOpen={() => undefined} />
        </Moment>
        <Moment label="Before Start: a row off his ways">
          <PlanCard view={offWays} presses={idle} onFold={fold} />
        </Moment>
      </div>
    </TooltipProvider>
  );
}

export function RunPlanRoundsNarrow() {
  return (
    <TooltipProvider>
      <div className="flex w-full flex-col gap-8 p-4">
        <PlanCard view={added} presses={idle} onFold={fold} />
        <PlanLine view={added} presses={idle} onOpen={() => undefined} />
        <PlanCard view={offWays} presses={idle} onFold={fold} />
      </div>
    </TooltipProvider>
  );
}

export function RunPlanStates() {
  return (
    <TooltipProvider>
      <div className="flex w-full max-w-[768px] flex-col gap-8 p-6">
        <Moment label="3 threads in two rounds">
          <PlanCard view={small} presses={idle} onFold={fold} />
        </Moment>
        <Moment label="86 threads in three rounds, groups shut">
          <PlanCard view={large} presses={idle} onFold={fold} />
        </Moment>
        <Moment label="A group opened">
          <OpenGroup view={large} />
        </Moment>
        <Moment label="A warning from the host">
          <PlanCard view={warned} presses={idle} onFold={fold} />
        </Moment>
        <Moment label="Start pressed, the host answering">
          <PlanCard view={small} presses={{ ...idle, pressing: "Start" }} onFold={fold} />
        </Moment>
        <Moment label="The plan moved while he looked">
          <PlanCard view={small} presses={{ ...idle, refused: { words: MOVED_WORDS, moved: true } }} onFold={fold} />
        </Moment>
        <Moment label="Round 1 running, round 2 waits on his word">
          <PlanCard view={running} presses={idle} onFold={fold} />
        </Moment>
        <Moment label="Folded while it waits: Start stays on the line">
          <PlanLine view={large} presses={idle} onOpen={() => undefined} />
        </Moment>
        <Moment label="Folded once nothing waits">
          <PlanLine view={settled} presses={idle} onOpen={() => undefined} />
        </Moment>
      </div>
    </TooltipProvider>
  );
}

/** The same card in a narrow column: each row two lines. */
export function RunPlanNarrow() {
  return (
    <TooltipProvider>
      <div className="flex w-[390px] flex-col gap-8 p-4">
        <PlanCard view={large} presses={idle} onFold={fold} />
        <PlanCard view={small} presses={idle} onFold={fold} />
        <PlanCard view={running} presses={idle} onFold={fold} />
      </div>
    </TooltipProvider>
  );
}
