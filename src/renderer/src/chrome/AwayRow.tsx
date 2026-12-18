import { useEffect } from "react";
import { SWITCH_THUMB, SWITCH_TRACK } from "../components/ui/switch-track";
import { AWAY_SPACE_HELD } from "@server/shared/awayKinds";
import { awayView, setAway, startAway, toggleAway, useAway, type AwayView } from "../lib/away";
import { cn } from "../lib/cn";
import { clockTime } from "../lib/duration";
import { Moon } from "./icons";
import { RowsContextMenu, type MenuRow } from "./menuRows";
import { RailRow } from "./RailRow";

/** The switch's name and its tooltip's word; the row draws the short word, since the long one is cut at the rail's default width. */
export const AWAY_LABEL = "Away from computer";

/** The row's label: the short name, or "Some away" while only some workspaces are, when the track beside it reads off. Each fits the rail's default width whole. */
export function awayLabel({ any, all }: Pick<AwayView, "any" | "all">): string {
  return any && !all ? "Some away" : "Away";
}

/** Names as one phrase ("Atlas", "Atlas and Studio", "Atlas, Notes and Studio"). Its own: shared/addons.ts would bring zod into the first paint. */
const named = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** The row's hover line: since when while all are away, which ones while some are, and what the switch does while none is. */
export function awayTooltip({ all, at, away }: Pick<AwayView, "all" | "at" | "away">): string {
  if (all) return at > 0 ? `Away since ${clockTime(at)}` : "Away";
  if (away.length) return away.length > 3 ? `Away in ${away.length} workspaces` : `Away in ${named(away.map((space) => space.label))}`;
  return `${AWAY_LABEL}: when on, threads decide without asking you`;
}

/** The row's menu: the workspaces that are away, each ticked and pressed to turn that one off. While the host holds one-workspace presses each is shown not available, with the reason on hover: a row that would be refused is not offered. */
export function awayMenuRows({ away, held }: Pick<AwayView, "away" | "held">): MenuRow[] {
  return away.map((space) => ({ kind: "item", id: space.key, label: space.label, checked: true, ...(held ? { disabled: true, reason: AWAY_SPACE_HELD } : {}) }));
}

/** A pick from the row's menu: that workspace off, and no other. */
export function pickAway(key: string): void {
  void setAway({ space: { key, on: false } });
}

/**
 * The foot's Away switch: one row, a moon, the label and a still track at its end. It is every workspace at once:
 * on while all are away, and its press turns all on, or all off once they are. While only some are away it reads
 * "Some away" with the track off and the moon in the warning tone, and its context menu (right-click, the menu
 * key) lists the ones that are, each pressed to turn that one off. One workspace's own switch is in that
 * workspace's menu (chrome/awayRows.ts). The flip shows at once (lib/away.ts `setAway`) and rolls back with a
 * toast when the host refuses it.
 */
export function AwayRow() {
  const view = useAway();
  useEffect(() => startAway(), []);
  return (
    <RowsContextMenu label="Workspaces away" lazyMount disabled={!view.away.length} rowsFor={() => awayMenuRows(awayView())} onPick={(pick) => pickAway(pick)}>
      <div data-menu-id="away">
        <AwayRowView view={view} onToggle={toggleAway} />
      </div>
    </RowsContextMenu>
  );
}

/** The row as it draws, for a state: the store's (AwayRow) or a fixture's. */
export function AwayRowView({ view, onToggle }: { view: Pick<AwayView, "all" | "any" | "at" | "away">; onToggle: () => void }) {
  const on = view.all ? "true" : "false";
  return (
    <RailRow
      icon={Moon}
      label={awayLabel(view)}
      ariaLabel={AWAY_LABEL}
      checked={view.all}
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
