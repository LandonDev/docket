import { useEffect, useState } from "react";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/cn";
import type { WorkspaceIdentity } from "../../identity";
import { fixtureHost, type Moment } from "./fixtures";
import type { JudgeProps } from "./Judge";
import { ModelsView, type View } from "./Models";
import { rank, type Part } from "./judgeKeys";
import { answerWith, changeJudgment, judgeOf, useModelTests } from "./store";

/** The made-up workspaces the fixtures name. */
export const PREVIEW_IDENTITY = {
  boxHost: null,
  groups: new Map([
    ["code:shop", { kind: "code", key: "code:shop", label: "Seed shop", copies: [] }],
    ["code:smp", { kind: "code", key: "code:smp", label: "Orchard SMP", copies: [] }],
    ["code:museum", { kind: "code", key: "code:museum", label: "Museum", copies: [] }],
    ["job:garden", { kind: "job", key: "job:garden", label: "Garden club", copies: [], home: null }],
  ]),
  wireHost: (host: string) => host,
} as unknown as WorkspaceIdentity;

function Live({ view, at, editing, picked, settings }: { view?: View; at?: JudgeProps["initial"]; editing?: "new"; picked?: readonly string[]; settings?: boolean }) {
  const data = useModelTests();
  return <ModelsView data={data} identity={PREVIEW_IDENTITY} close={() => {}} initial={view} initialAt={at} initialEditing={editing} initialPicked={picked} initialSettings={settings} />;
}

/**
 * The Models page on the made-up host, at one moment: an empty suite, twelve
 * tests to judge, a tie, a model that did not finish, a test ready to reveal,
 * a test revealed (with `record`, a letter's record open), a run at work, a run that waits for a computer (`away`),
 * a run of one test, a save the host refused. `editing: "new"` opens the test dialog, with `fenced` his default
 * for a new test on; `settings` opens the header's settings; `picked` ticks tests under the run sheet; `part` shows the test
 * whose results made pages and files. `bun run ui:preview src/renderer/src/oneDocket/features/modelTests/Models.preview.tsx#ModelsPreview --props '{"moment":"tie"}'`
 */
export function ModelsPreview({
  moment = "twelve",
  view,
  letter,
  open,
  editing,
  picked,
  fenced,
  settings,
  record,
  part,
}: {
  moment?: Moment;
  view?: View;
  letter?: string;
  open?: boolean;
  editing?: "new";
  /** Tests ticked on the Tests view, with the run sheet open. */
  picked?: readonly string[];
  /** His default for a new test: the dialog opens with Fence attempts on. */
  fenced?: boolean;
  /** The header's settings open. */
  settings?: boolean;
  /** The revealed test's record open, on the letter in front. */
  record?: boolean;
  /** The auction test in front (its results made pages and files), on this part. */
  part?: Part;
}) {
  useState(() => answerWith(fixtureHost(moment, fenced ? { fenced: true } : {})));
  // A save the host refuses: one press once the test is read, so the pane shows what he sees.
  useEffect(() => {
    if (moment !== "refused") return;
    const timer = setInterval(() => {
      if (!judgeOf("run1", "pricing")) return;
      clearInterval(timer);
      void changeJudgment("run1", "pricing", (j) => rank(j, "B", 3));
    }, 10);
    return () => clearInterval(timer);
  }, [moment]);
  const run = moment === "running" || moment === "away" || moment === "onetest";
  const at = part ? { taskId: "auction", letter: letter ?? "A", open, part } : moment === "twelve" ? { taskId: "pricing", letter: letter ?? "C", open } : moment === "empty" || run ? undefined : { taskId: "pricing", letter: letter ?? (moment === "failed" ? "B" : "C"), open, record };
  return (
    <TooltipProvider>
      {/* A still page cannot place a popover: the one the header's gear opens is set where the app puts it, under the gear at the header's end. */}
      <div
        data-preview-stage
        className={cn(
          "relative grid h-[844px] w-full grid-rows-[0_1fr_0] overflow-hidden bg-background text-foreground sm:h-[860px]",
          settings ? "[&>.preview-portal]:absolute! [&>.preview-portal]:end-3! [&>.preview-portal]:top-10! [&>.preview-portal]:z-30 [&>.preview-portal]:m-0!" : null,
        )}
      >
        <Live view={moment === "revealed" ? "judged" : run ? (view ?? "running") : view} at={at} editing={editing} picked={picked} settings={settings} />
      </div>
    </TooltipProvider>
  );
}
