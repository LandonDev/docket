// bun run ui:preview src/renderer/src/surfaces/threads/master/runPlan/RunPlanCard.preview.tsx#RunPlanStates --shot --fresh
// The run plan card (look A) in each state slice P2 draws: a 3-thread plan, the 86-thread plan the size of round
// seven with its groups shut and one open, a warning from the host, a refused press, Start pressed (a spinner in
// place), round 1 running, and the card folded to its line. Made-up names only.
import { TooltipProvider } from "../../../../components/ui/tooltip";
import { waysNotes } from "@server/shared/runPlan";
import type { RolePick } from "@server/shared/standingRules";
import type { PlanReview } from "./planWire";
import { ASTRA, FABLE, OPUS, answerOf, fixtureFacts, largePlan, liveStates, oneRoundPlan, planThread, smallPlan } from "./planFixture";
import { SendButton } from "../../../../chrome/ComposerBar";
import { planView, readAlone, type PlanView } from "./planModel";
import { PlanCard, PlanLine, RunPlanCard, type CardPresses } from "./RunPlanCard";
import { MOVED_WORDS, type PlanStore } from "./usePlan";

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
/** One that begins once the batch above its master has: nothing of it waits for him. */
const aboveAnswer = (plan: ReturnType<typeof smallPlan>) => {
  const filed = { ...plan, itself: true as const };
  const read = readAlone(filed, {});
  return planView(answerOf(filed, { begins: "starter", view: { ...read, toApprove: 0, rounds: read.rounds.map((r) => ({ ...r, toApprove: 0 })) } }), fixtureFacts())!;
};
const above = aboveAnswer(smallPlan());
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

/** His ways as the host words them (`waysNotes`), for a thread of the preview: the pictures prove the rule. */
const notesOf = (pick: RolePick | null, own: boolean, review: PlanReview, kind: string): string[] => {
  const facts = fixtureFacts();
  return waysNotes(pick, own ? FABLE : null, own, review, facts.review, kind === "implementation");
};

/**
 * After Start: the master added a thread to the running round on a model off his recipe and changed a round-3 build's
 * model; round 3 is held; the plan names a fallback model. The foot's Start names what it starts.
 */
export const added = (() => {
  const plan = largePlan(true);
  plan.threads.push(planThread("late", "r1", "The trail picker, second pass", "implementation", { pick: OPUS }));
  const moved = plan.threads.find((t) => t.round === "r3")!;
  moved.changed = { by: "master", at: 5, fields: ["pick", "computer", "brief"], was: { pick: FABLE, computer: "box" } };
  moved.computer = "mac";
  moved.pick = ASTRA;
  plan.rounds[2]!.holdAt = 4;
  plan.ifLimited = OPUS;
  const alone = readAlone(plan, fixtureFacts().recipe);
  const view = {
    ...alone,
    rounds: alone.rounds.map((r) => (r.id === "r3" ? { ...r, state: "paused" as const } : r)),
    threads: alone.threads.map((t) =>
      t.id === "late"
        ? { ...t, notes: notesOf(OPUS, true, { mode: "rules" }, "implementation") }
        : t.id === moved.id
          ? { ...t, state: "changed" as const, pick: ASTRA }
          : t,
    ),
    waitLine: { title: "1 added thread and 1 changed thread wait for you" },
  };
  return planView(answerOf(plan, { view, finish: "about 11:40 PM" }), fixtureFacts({ stateOf: liveStates(plan) }))!;
})();

/** Before Start, rows off his ways: a build under his bar with no review, a model off his recipe. */
const offWays = (() => {
  const plan = smallPlan();
  const build = plan.threads.find((t) => t.threadType === "implementation")!;
  build.review = { mode: "none" };
  build.pick = { provider: "claude", model: "claude-opus-5-5", reasoning: "medium" };
  const alone = readAlone(plan, fixtureFacts().recipe);
  const view = {
    ...alone,
    threads: alone.threads.map((t) => {
      const thread = plan.threads.find((x) => x.id === t.id)!;
      const notes = notesOf(t.pick, !!thread.pick, thread.review ?? { mode: "rules" }, thread.threadType);
      return notes.length ? { ...t, notes } : t;
    }),
  };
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
        <Moment label="After Start: an addition and a change wait under their rounds, round 3 held, a fallback model in the foot">
          <PlanCard view={added} presses={idle} onFold={fold} />
        </Moment>
        <Moment label="Folded: what waits, in one line">
          <PlanLine view={added} presses={idle} onOpen={() => undefined} />
        </Moment>
        <Moment label="Before Start: a row off his ways">
          <PlanCard view={offWays} presses={idle} onFold={fold} />
        </Moment>
        <Moment label="A master's composer while his words carry a go: Send says Send and start the plan on its face, then is busy until the host answers">
          <span className="flex items-center gap-3">
            <SendButton intent="send" disabled={false} words="Send and start the plan" onSubmit={() => undefined} onPause={() => undefined} />
            <SendButton intent="send" disabled busy words="Send and start the plan" onSubmit={() => undefined} onPause={() => undefined} />
          </span>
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

const unread = (retrying: boolean): PlanStore => ({ answer: null, read: "failed", retry: () => undefined, retrying, pressing: null, refused: null, press: () => undefined, may: true });

/** The line a failed read leaves where the host said a plan is there: at rest, and while his Try again is out. */
export function RunPlanFailedRead() {
  return (
    <TooltipProvider>
      <div className="flex w-full max-w-[768px] flex-col gap-8 p-6">
        <Moment label="The plan could not be read">
          <RunPlanCard store={unread(false)} facts={fixtureFacts()} held={null} expected />
        </Moment>
        <Moment label="Try again pressed: the line stays until the answer replaces it">
          <RunPlanCard store={unread(true)} facts={fixtureFacts()} held={null} expected />
        </Moment>
      </div>
    </TooltipProvider>
  );
}

/** A plan that begins once the batch above its master has: folded as it stands, and opened. */
export function RunPlanAbove() {
  return (
    <TooltipProvider>
      <div className="flex w-full max-w-[768px] flex-col gap-8 p-6">
        <PlanLine view={above} presses={idle} onOpen={() => undefined} />
        <PlanCard view={above} presses={idle} onFold={fold} />
        <PlanCard view={aboveAnswer(oneRoundPlan())} presses={idle} onFold={fold} />
      </div>
    </TooltipProvider>
  );
}
