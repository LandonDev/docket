import { Button } from "../../components/ui/button";
import { Kbd } from "../../components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { ChevronLeft } from "../../chrome/icons";

/**
 * The two controls a subagent's view adds (docs/agents/work-subagent-file.md "The view"). Back is a 24px ghost glyph:
 * in the column's head, or leading the tab row while the conversation is folded or lies over the file. A press passes
 * `false` (the swap fades); Enter or Space on it passes `true` (the swap is at once).
 */
export function WatchBack({ onBack, className = "" }: { onBack: (byKey: boolean) => void; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant="ghost" size="icon-xs" data-watch-back aria-label="Back to the thread" className={`shrink-0 text-muted-foreground hover:text-foreground ${className}`} onClick={(event) => onBack(event.detail === 0)} />}
      >
        <ChevronLeft />
      </TooltipTrigger>
      <TooltipContent>
        Back to the thread <Kbd size="sm">Esc</Kbd>
      </TooltipContent>
    </Tooltip>
  );
}

/** Follow, at the tab row's end while he has left it: drawn as the Computer section's Go live, a tab stop, no entrance. */
export function FollowButton({ onFollow }: { onFollow: (byKey: boolean) => void }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="xs" data-slot="follow" className="shrink-0 text-muted-foreground hover:text-foreground" onClick={(event) => onFollow(event.detail === 0)} />}>Follow</TooltipTrigger>
      <TooltipContent>Show where the agent is working</TooltipContent>
    </Tooltip>
  );
}
