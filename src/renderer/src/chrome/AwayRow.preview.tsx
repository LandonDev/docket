import { TooltipProvider } from "../components/ui/tooltip";
import { AwayRowView } from "./AwayRow";
import { Settings } from "./icons";
import { RailRow } from "./RailRow";

/** The rail foot's last two rows at the rail's default width (200px), with a workspace in front, for
 *  `bun run ui:preview src/renderer/src/chrome/AwayRow.preview.tsx#AwayFootPreview`. */
export function AwayFootPreview({ here = false, any = here, all = false, held = false, at = 0 }: { here?: boolean; any?: boolean; all?: boolean; held?: boolean; at?: number }) {
  return (
    <TooltipProvider>
      <div className="flex w-[200px] flex-col border-t border-border bg-sidebar p-2">
        <AwayRowView view={{ key: held ? null : "code:sample", label: "Atlas", here, any, all, at }} onToggle={() => {}} />
        <RailRow icon={Settings} label="Settings" />
      </div>
    </TooltipProvider>
  );
}
