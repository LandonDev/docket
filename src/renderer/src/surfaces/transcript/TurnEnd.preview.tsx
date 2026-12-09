// bun run ui:preview src/renderer/src/surfaces/transcript/TurnEnd.preview.tsx#PendingTurnEnd
// PendingTurnEnd captures the just-settled line before its time arrives. The transition is DOM-tested.
// bun run ui:preview src/renderer/src/surfaces/transcript/TurnEnd.preview.tsx#GateLine: a master's watching line,
// its age, and its start on his clock on hover (run with TZ set to read it as a given zone).
import { useEffect, useState } from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, tooltipChunk, warmTooltips } from "../../components/ui/tooltip";
import { sinceWords } from "../../lib/duration";
import type { Block } from "../../lib/session";
import { TurnEnd, WatchingLine } from "./TurnEnd";

const user: Block = { id: "preview-pending-user", role: "user", text: "Check the cache" };
const response: Block = { id: "preview-pending-response", role: "assistant", text: "The cache selects the most recent page." };

export function PendingTurnEnd() {
  const [settled, setSettled] = useState(false);
  useEffect(() => setSettled(true), []);
  return <TurnEnd
    turn={{ id: user.id, index: 0, isLast: true, settled, blocks: [user, response], userBlock: user, durationMs: undefined, startedAt: undefined }}
    liveState={false} turnState={null} harnessOf={() => "claude"}
  />;
}

export function GateLine({ line = "Gate running", agoMs = 22 * 60_000, hovered = false }: { line?: string; agoMs?: number; hovered?: boolean }) {
  const [since] = useState(() => Date.now() - agoMs);
  // The real tooltip, warm before the line mounts, as after his first hover in the app.
  const [warm, setWarm] = useState(false);
  useEffect(() => void tooltipChunk.load().then(() => (warmTooltips(), setWarm(true))), []);
  return warm ? (
    <TooltipProvider>
      <div className="pt-10">
        {hovered ? (
          // The line's hover held open for the picture: the same tooltip and words a pointer or a key on it brings.
          <Tooltip open>
            <TooltipTrigger render={<div className="w-fit" />}>
              <WatchingLine line={line} since={since} onOpen={() => {}} />
            </TooltipTrigger>
            <TooltipContent side="top" align="end">{sinceWords(since)}</TooltipContent>
          </Tooltip>
        ) : (
          <WatchingLine line={line} since={since} onOpen={() => {}} />
        )}
      </div>
    </TooltipProvider>
  ) : null;
}
