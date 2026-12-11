import type { ThreadEta } from "@server/shared/contract-eta";
import { HostGlyph } from "../../../chrome/HostGlyph";
import { TruncateTip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { StatusMark } from "../../../components/ui/status";
import type { SessionMeta } from "../../../lib/tcserver/types";
import type { AgentStatus } from "../../../lib/threads/agents";
import { threadFinishChunk } from "../../chunks";
import { AGENT_GLYPHS } from "../threadTypes";
import { ModelLine } from "../ModelMark";
import { AgentNumbersLine } from "./rowBits";
import type { NumberPart } from "./useFleetModel";

/** The agent's finish after its status word, in the chunk the strip's finish is in (ThreadFinish.tsx `DetailFinish`):
 *  an extra, so while it loads the header says its word alone. */
const DetailFinish = threadFinishChunk.surface("DetailFinish", null, () => null);

/** The header: the role glyph and title (its whole on hover while cut), the status as on the row but in
 *  full (working says the word on a still dot, its phase is the transcript's; after the word, when its result is
 *  expected and how far through it is, as a thread's strip says them: "Done about 3:40 PM, 62%"),
 *  and the numbers line led by the host, model, effort and branch. */
export function AgentDetailHeader({
  meta,
  status,
  parts,
  branch = null,
  eta = null,
  onOpen,
}: {
  meta: Pick<SessionMeta, "title" | "agentType" | "environmentId" | "provider" | "model" | "reasoning">;
  status: AgentStatus;
  parts: NumberPart[];
  /** The agent's checkout when it differs from the parent's. */
  branch?: string | null;
  /** Its host's time for it while it works (lib/threadEta.ts `useThreadEta`); null with none. */
  eta?: ThreadEta | null;
  onOpen?: () => void;
}) {
  const Glyph = AGENT_GLYPHS[meta.agentType];
  const title = meta.title || "Subagent";
  return (
    <div className="flex shrink-0 items-start gap-3 py-4 pr-12 pl-5">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-w-0 items-center gap-2">
          {Glyph ? <Glyph className="size-4 shrink-0 text-muted-foreground" /> : null}
          {/* Cut by the sheet's width, the whole name is on hover, as on the agent's row. */}
          <TruncateTip text={title}>
            <h2 className="truncate text-base font-semibold leading-6 tracking-[-0.01em] text-foreground">{title}</h2>
          </TruncateTip>
        </div>
        {/* Working is the word alone on a still dot: the transcript's working line holds the one moving mark and the phase. */}
        <StatusMark
          state={status.state}
          still={status.state === "working"}
          detail={status.state === "working" ? (eta ? <DetailFinish eta={eta} /> : undefined) : status.detail}
          // A long question wraps: the glyph keeps to its first 16px line, beside the word.
          className="mt-0.5 items-start [&_[data-slot=status-detail]]:whitespace-normal [&_[data-slot=status-word]]:whitespace-normal [&>[data-slot=status-glyph]]:mt-px [&>[data-slot=status-glyph]]:self-start"
        />
        <AgentNumbersLine
          className="mt-1"
          lead={[<HostGlyph key="host" environmentId={meta.environmentId} />, branch]}
          facts={[<ModelLine key="model" meta={meta} />]}
          parts={parts}
        />
      </div>
      {onOpen ? (
        <Button variant="ghost" size="sm" onClick={onOpen}>
          Open
        </Button>
      ) : null}
    </div>
  );
}
