// bun run ui:preview src/renderer/src/oneDocket/features/master/RunPlanSlot.preview.tsx#RunPlanOnMasterPage --shot --fresh --shot-widths 1440,390
// The run plan card where One Docket's master page draws it: in the page's slot under the board's head, over the
// board's list and its work log (faces.tsx `RunPlanSlot`, filled by `bindRunPlan`). The page's frame, the slot and the
// card are the real ones; the board is its own preview (master/board.preview.tsx), the plan the 86-thread fixture.
import { TooltipProvider } from "../../../components/ui/tooltip";
import { masterFacesPort } from "../../../lib/threads/masterFacesPort";
import { useSplit } from "../../../surfaces/threads/SplitShell";
import { BoardColumn } from "../../../surfaces/threads/master/board.preview";
import { FIXTURE_BOARD } from "../../../surfaces/threads/master/boardFixture";
import { answerOf, fixtureFacts, largePlan } from "../../../surfaces/threads/master/runPlan/planFixture";
import { planView } from "../../../surfaces/threads/master/runPlan/planModel";
import { PlanCard } from "../../../surfaces/threads/master/runPlan/RunPlanCard";
import { bindMasterPage, bindRunPlan } from "./faces";
import { MasterPage } from "./MasterPage";

const noop = () => undefined;
const view = planView(answerOf(largePlan(), { finish: "about 11:40 PM" }), fixtureFacts())!;

/** The card as a live page draws it while the plan waits for Start: open, its fold control in the corner. */
function StaticCard() {
  return <PlanCard view={view} presses={{ pressing: null, refused: null, press: noop, held: null }} onFold={noop} />;
}

bindMasterPage(MasterPage);
bindRunPlan(StaticCard);

export function RunPlanOnMasterPage() {
  const split = useSplit(64);
  const Slot = masterFacesPort.faces!.RunPlan;
  return (
    <TooltipProvider>
      <div ref={split.rootRef} className="flex h-[900px] w-full bg-background">
        <MasterPage
          masterId="m1"
          environmentId="local"
          workspaceId="w1"
          title="iOS batch 2"
          actions={null}
          held={null}
          split={split}
          foot={() => null}
          board={<BoardColumn board={FIXTURE_BOARD} slot={<Slot masterId="m1" environmentId="local" />} />}
          transcript={null}
          toTranscript={0}
          onCovered={noop}
        />
      </div>
    </TooltipProvider>
  );
}
