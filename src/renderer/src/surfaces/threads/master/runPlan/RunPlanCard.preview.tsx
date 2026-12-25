// bun run ui:preview src/renderer/src/surfaces/threads/master/runPlan/RunPlanCard.preview.tsx#RunPlanStates --shot --fresh
// The run plan as its one line and open: a thread in every state, a plan that waits for his word, one that begins with
// the batch above, a long plan running, one that is done, a master that filed none, and a computer out of reach.
// Made-up names only.
import { TooltipProvider } from "../../../../components/ui/tooltip";
import { FABLE, answerOf, everyState, fixtureFacts, joinedThread, largePlan, liveStates, MARKS, oneRoundPlan, smallPlan } from "./planFixture";
import { planView, readAlone, type PlanCardView } from "./planModel";
import { PlanFold, RunPlanCard } from "./RunPlanCard";
import type { PlanStore } from "./usePlan";

const none = () => undefined;

function Moment({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

const Fold = ({ view, open = true, held = null }: { view: PlanCardView; open?: boolean; held?: string | null }) => <PlanFold view={view} open={open} held={held} onOpen={none} onPress={none} />;

const every = (() => {
  const { answer, facts } = everyState();
  return planView(answer, facts)!;
})();
const wait = (() => {
  const plan = smallPlan();
  const alone = readAlone(plan, fixtureFacts().recipe);
  return planView(answerOf(plan, { begins: "ask", view: { ...alone, waitLine: { title: "Tell the master to start its plan", detail: "3 threads wait" } } }), fixtureFacts())!;
})();
const above = planView(answerOf({ ...smallPlan(), itself: true }, { begins: "starter" }), fixtureFacts())!;
const live = largePlan(true);
const running = planView(answerOf(live), fixtureFacts({ stateOf: liveStates(live) }))!;
const over = (() => {
  const plan = oneRoundPlan();
  plan.rounds[0]!.releasedAt = 2;
  for (const t of plan.threads) t.runs = [{ sessionId: `s-${t.id}`, host: "box", at: 2, by: "host", pick: FABLE }];
  return planView(answerOf(plan), fixtureFacts({ stateOf: () => MARKS.landed }))!;
})();
const alone = planView(
  { plan: null, view: null, joined: [joinedThread("x1", null, "Faster first load"), joinedThread("x2", null, "Map tiles cache"), joinedThread("x3", null, "The share link", { status: "done", landed: true })] },
  fixtureFacts({ stateOf: ({ sessionId }) => (sessionId === "s-x3" ? MARKS.landed : MARKS.working) }),
)!;

export function RunPlanStates() {
  return (
    <TooltipProvider>
      <div className="flex w-full max-w-[1120px] flex-col gap-8 p-6">
        <Moment label="A thread in every state">
          <Fold view={every} />
        </Moment>
        <Moment label="It waits for his word">
          <Fold view={wait} />
        </Moment>
        <Moment label="It begins with the batch above">
          <Fold view={above} />
        </Moment>
        <Moment label="A long plan, round 1 running">
          <Fold view={running} />
        </Moment>
        <Moment label="All of it done">
          <Fold view={over} />
        </Moment>
        <Moment label="A master that filed none">
          <Fold view={alone} />
        </Moment>
      </div>
    </TooltipProvider>
  );
}

export function RunPlanLines() {
  return (
    <TooltipProvider>
      <div className="flex w-full max-w-[1120px] flex-col gap-3 p-6">
        <Fold view={every} open={false} />
        <Fold view={wait} open={false} />
        <Fold view={above} open={false} />
        <Fold view={alone} open={false} />
        <Fold view={over} open={false} />
        <Fold view={every} open={false} held="The box is offline" />
      </div>
    </TooltipProvider>
  );
}

const unread = (retrying: boolean): PlanStore => ({ answer: null, read: "failed", retry: none, retrying });

/** The line a failed read leaves where a plan is known to be there: at rest, and while his Try again is out. */
export function RunPlanFailedRead() {
  return (
    <TooltipProvider>
      <div className="flex w-full max-w-[768px] flex-col gap-4 p-6">
        <RunPlanCard store={unread(false)} facts={fixtureFacts()} held={null} expected onPress={none} />
        <RunPlanCard store={unread(true)} facts={fixtureFacts()} held={null} expected onPress={none} />
      </div>
    </TooltipProvider>
  );
}
