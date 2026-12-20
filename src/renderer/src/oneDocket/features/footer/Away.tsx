import { useEffect } from "react";
import { AWAY_LABEL, awayLabel, awayMenuRows, awayTooltip, pickAway } from "../../../chrome/AwayRow";
import { Moon } from "../../../chrome/icons";
import { RowsContextMenu } from "../../../chrome/menuRows";
import { Tip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { SWITCH_THUMB, SWITCH_TRACK } from "../../../components/ui/switch-track";
import { awayView, startAway, toggleAway, useAway, type AwayView } from "../../../lib/away";
import { cn } from "../../../lib/cn";

/**
 * Away on the status line: the foot's switch, cut to the line. Every workspace at once, as the rail's row is (its
 * label, tooltip and menu are that row's, chrome/AwayRow.tsx); right-click lists the ones that are away. A narrow
 * window keeps the moon alone.
 */
export function LineAway() {
  const view = useAway();
  useEffect(() => startAway(), []);
  return (
    <RowsContextMenu label="Workspaces away" lazyMount disabled={!view.away.length} rowsFor={() => awayMenuRows(awayView())} onPick={pickAway}>
      <div data-menu-id="away" className="flex shrink-0">
        <LineAwayView view={view} onToggle={toggleAway} />
      </div>
    </RowsContextMenu>
  );
}

/** The switch as it draws, for a state: the store's (LineAway) or a preview's. */
export function LineAwayView({ view, onToggle }: { view: Pick<AwayView, "all" | "any" | "at" | "away">; onToggle: () => void }) {
  const on = view.all ? "true" : "false";
  return (
    <Tip side="top" label={awayTooltip(view)}>
      <Button
        variant="ghost"
        size="xs"
        role="switch"
        aria-checked={view.all}
        aria-label={AWAY_LABEL}
        onClick={onToggle}
        className={cn("one-away gap-2 px-2 font-normal", view.any ? "text-foreground" : "text-muted-foreground")}
      >
        <Moon aria-hidden className={cn("size-3.5", view.any && "text-warning")} />
        <span className="one-away-word">{awayLabel(view)}</span>
        <span aria-hidden data-slot="away-track" data-on={on} className={cn(SWITCH_TRACK, "data-[on=true]:bg-warning")}>
          <span className={cn(SWITCH_THUMB, "group-data-[on=true]/switch:bg-background")} />
        </span>
      </Button>
    </Tip>
  );
}
