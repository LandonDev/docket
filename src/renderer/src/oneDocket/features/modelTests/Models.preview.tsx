import { useState } from "react";
import { TooltipProvider } from "../../../components/ui/tooltip";
import type { WorkspaceIdentity } from "../../identity";
import { fixtureHost, type Moment } from "./fixtures";
import { ModelsView, type View } from "./Models";
import { answerWith, useModelTests } from "./store";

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

function Live({ view, at, editing, picked }: { view?: View; at?: { taskId: string; letter: string; open?: boolean }; editing?: "new"; picked?: readonly string[] }) {
  const data = useModelTests();
  return <ModelsView data={data} identity={PREVIEW_IDENTITY} close={() => {}} initial={view} initialAt={at} initialEditing={editing} initialPicked={picked} />;
}

/**
 * The Models page on the made-up host, at one moment: an empty suite, twelve
 * tests to judge, a tie, a model that did not finish, a test ready to reveal,
 * a test revealed, a run at work. `bun run ui:preview src/renderer/src/oneDocket/features/modelTests/Models.preview.tsx#ModelsPreview --props '{"moment":"tie"}'`
 */
export function ModelsPreview({
  moment = "twelve",
  view,
  letter,
  open,
  editing,
  picked,
}: {
  moment?: Moment;
  view?: View;
  letter?: string;
  open?: boolean;
  editing?: "new";
  /** Tests ticked on the Tests view, with the run sheet open. */
  picked?: readonly string[];
}) {
  useState(() => answerWith(fixtureHost(moment)));
  const at = moment === "twelve" ? { taskId: "pricing", letter: letter ?? "C", open } : moment === "empty" || moment === "running" ? undefined : { taskId: "pricing", letter: letter ?? (moment === "failed" ? "B" : "C"), open };
  return (
    <TooltipProvider>
      <div data-preview-stage className="relative grid h-[844px] w-full grid-rows-[0_1fr_0] overflow-hidden bg-background text-foreground sm:h-[860px]">
        <Live view={moment === "revealed" ? "judged" : moment === "running" ? (view ?? "running") : view} at={at} editing={editing} picked={picked} />
      </div>
    </TooltipProvider>
  );
}
