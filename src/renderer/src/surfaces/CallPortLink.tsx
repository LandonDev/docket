import { Button } from "../components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { openPort, useCallPortOpen } from "../lib/devPorts";
import { besideChunk } from "./chunks";
import { useTranscriptSession } from "./transcriptSession";

/**
 * A shell call that opened a dev server (docs/box.md "Dev servers on the
 * box"): its row ends with where it opens here. "Open on the Mac" for a box
 * thread's server forwarded to this Mac, "Open in browser" for one of this
 * Mac's own; the number after it is the one this Mac serves it on, so a
 * forward that moved past a taken port says which.
 */
export function CallPortLink({ callId }: { callId: string | undefined }) {
  const open = useCallPortOpen(callId);
  const threadId = useTranscriptSession();
  if (!open) return null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="xs"
            data-call-port={open.port}
            onClick={(e) => {
              e.stopPropagation();
              openPort(threadId ?? null, open);
            }}
            className="px-1 font-normal text-muted-foreground hover:text-foreground"
          />
        }
      >
        {open.label}
        <span className="tabular-nums text-muted-foreground">:{open.port}</span>
      </TooltipTrigger>
      <TooltipContent>
        {open.url}
        {open.movedFrom ? <span className="ml-2">{open.movedFrom} is taken here</span> : null}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * A Work tool call that opened an item in its thread's pane (surfaces/itemLink.ts): its row ends with Show, which shows
 * that same item again, its tab reopened if he closed it (docs/agents/work-canvas.md "Open beside chat"). The open is
 * the picker's chunk's, asked for on the press: a code thread's transcript never loads it.
 */
export function ItemLink({ itemId }: { itemId: string | null }) {
  const sessionId = useTranscriptSession();
  if (!itemId || !sessionId) return null;
  return (
    <Button
      variant="ghost"
      size="xs"
      data-item-link={itemId}
      onClick={(e) => {
        e.stopPropagation();
        void besideChunk.load().then((m) => {
          const at = m.besideAtOf(sessionId);
          if (at) void m.openBeside(at, { itemId }, "the item");
        });
      }}
      className="px-1 font-normal text-muted-foreground hover:text-foreground"
    >
      Show
    </Button>
  );
}
