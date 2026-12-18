import { useEffect } from "react";
import { SWITCH_THUMB, SWITCH_TRACK } from "../components/ui/switch-track";
import { awayView, setAway, startAway, toggleAway, useAway, type AwayView } from "../lib/away";
import { cn } from "../lib/cn";
import { clockTime } from "../lib/duration";
import { Moon } from "./icons";
import { RowsContextMenu, type MenuRow } from "./menuRows";
import { RailRow } from "./RailRow";

/** The switch's name and its tooltip's word; the row draws the short word, since the long one is cut at the rail's default width. */
export const AWAY_LABEL = "Away from computer";

/** The row's label: the short name, and where Away is on when the track beside it cannot say (it speaks for the workspace in front alone). Each fits the rail's default width whole. */
export function awayLabel({ here, any, all }: Pick<AwayView, "here" | "any" | "all">): string {
  if (all) return "All away";
  if (any && !here) return "Others away";
  return "Away";
}

/** The row's hover line: the switch's whole name and what it does to the workspace in front while off, since when while on. */
export function awayTooltip({ key, label, here, at }: Pick<AwayView, "key" | "label" | "here" | "at">): string | undefined {
  if (!key) return label ? `${label} is out of reach` : undefined;
  return here && at > 0 ? `${label} away since ${clockTime(at)}` : `${AWAY_LABEL}: when on, threads in ${label} decide without asking you`;
}

/** The row's menu: every workspace at once, on or off. */
export function awayMenuRows({ any, all }: Pick<AwayView, "any" | "all">): MenuRow[] {
  return [
    { kind: "item", id: "all", label: "On in all workspaces", disabled: all },
    { kind: "item", id: "none", label: "Off in all workspaces", disabled: !any },
  ];
}

/** A pick from the row's menu, as the flip it asks for. */
export function pickAway(pick: string): void {
  if (pick === "all") void setAway({ all: true });
  else if (pick === "none") void setAway({ all: false });
}

/**
 * The foot's Away switch: one row, a moon, the label and a still track at its end. The press flips the workspace
 * in front (lib/awayPlace.ts) and the track is that workspace's; the label says when Away is on elsewhere or
 * everywhere; the context menu (right-click, the menu key) sets every workspace at once. A workspace whose key
 * the window cannot name yet holds the row. The flip shows at once (lib/away.ts `setAway`) and rolls back with a
 * toast when the host refuses it.
 */
export function AwayRow() {
  const view = useAway();
  useEffect(() => startAway(), []);
  return (
    <RowsContextMenu label={AWAY_LABEL} lazyMount rowsFor={() => awayMenuRows(awayView())} onPick={(pick) => pickAway(pick)}>
      <div data-menu-id="away">
        <AwayRowView view={view} onToggle={toggleAway} />
      </div>
    </RowsContextMenu>
  );
}

/** The row as it draws, for a state: the store's (AwayRow) or a fixture's. */
export function AwayRowView({ view, onToggle }: { view: AwayView; onToggle: () => void }) {
  const on = view.here ? "true" : "false";
  return (
    <RailRow
      icon={Moon}
      label={awayLabel(view)}
      ariaLabel={AWAY_LABEL}
      checked={view.here}
      disabled={!view.key}
      glyphClassName={view.any ? "text-warning" : undefined}
      className={view.any ? "text-foreground" : undefined}
      tooltip={awayTooltip(view)}
      onClick={onToggle}
      trailing={
        <span aria-hidden data-slot="away-track" data-on={on} className={cn(SWITCH_TRACK, "data-[on=true]:bg-warning")}>
          <span className={cn(SWITCH_THUMB, "group-data-[on=true]/switch:bg-background")} />
        </span>
      }
    />
  );
}
