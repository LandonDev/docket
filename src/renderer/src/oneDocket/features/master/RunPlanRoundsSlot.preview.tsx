// bun run ui:preview src/renderer/src/oneDocket/features/master/RunPlanRoundsSlot.preview.tsx#RoundsOnMasterPage --shot --fresh --shot-widths 1440,390
// The run plan after his Start, where One Docket's master page draws it (the slot under the board's head): what the
// master added and changed waits under its rounds, round 3 is held, the foot's Start names what it starts. Made-up plan.
import { TooltipProvider } from "../../../components/ui/tooltip";
import { masterFacesPort } from "../../../lib/threads/masterFacesPort";
import { useSplit } from "../../../surfaces/threads/SplitShell";
import { BoardColumn } from "../../../surfaces/threads/master/board.preview";
import { FIXTURE_BOARD } from "../../../surfaces/threads/master/boardFixture";
import { PlanCard } from "../../../surfaces/threads/master/runPlan/RunPlanCard";
import { added } from "../../../surfaces/threads/master/runPlan/RunPlanCard.preview";
import { bindMasterPage, bindRunPlan } from "./faces";
import { MasterPage } from "./MasterPage";

const noop = () => undefined;

function AfterStart() {
  return <PlanCard view={added} presses={{ pressing: null, refused: null, press: noop, held: null }} onFold={noop} />;
}

bindMasterPage(MasterPage);
bindRunPlan(AfterStart);

export function RoundsOnMasterPage() {
  const split = useSplit(64);
  const Slot = masterFacesPort.faces!.RunPlan;
  return (
    <TooltipProvider>
      <div ref={split.rootRef} className="flex h-[1000px] w-full bg-background">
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
