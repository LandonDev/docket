import { TooltipProvider } from "../components/ui/tooltip";
import { AwayRowView } from "./AwayRow";
import { Settings } from "./icons";
import { RailRow } from "./RailRow";

/** The rail foot's last two rows at the rail's default width (200px), for
 *  `bun run ui:preview src/renderer/src/chrome/AwayRow.preview.tsx#AwayFootPreview`. */
export function AwayFootPreview({ all = false, some = false, at = 0 }: { all?: boolean; some?: boolean; at?: number }) {
  const away = all || some ? [{ key: "job:sample", label: "Atlas" }] : [];
  return (
    <TooltipProvider>
      <div className="flex w-[200px] flex-col border-t border-border bg-sidebar p-2">
        <AwayRowView view={{ all, any: all || some, at, away }} onToggle={() => {}} />
        <RailRow icon={Settings} label="Settings" />
      </div>
    </TooltipProvider>
  );
}
