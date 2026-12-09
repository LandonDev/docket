import { ChevronDown } from "../../../chrome/icons";
import { RowsMenu } from "../../../chrome/menuRows";
import { Tip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import type { BatchAction } from "../../../lib/threadBatch";
import { selectionMenuItems, selectionPick } from "./boardActions";
import { SELECTION_ACTIONS, selectedWords } from "./boardSelection";

/**
 * The bar over a selection on the board (docs/LAYOUT.md "Master",
 * "Selection"): the Files place's bar (work/files/Page.tsx `BulkBar`,
 * DESIGN.md), floating 12px over the list's foot, 40px, radius 12, the
 * popover's depth. How many are selected, the fleet switches over them
 * (Pause, Resume, Stop; lib/threadBatch.ts with the `threads` scope: the
 * same confirm and the same toast as on a project or a host), and Clear.
 * Archive done is not here (I R14-S1): it is the batch's whole-list act,
 * in Batch actions alone. A switch with nothing to act on rests. Under 30rem of list the
 * switches are one Actions menu between the count and Clear, so none is cut
 * off the bar's end. It arrives at once, as the Files bar does: a selection
 * made from the keyboard starts no motion. Nothing is drawn while nothing
 * is selected.
 */

const WORDS: Record<BatchAction, string> = { pause: "Pause", resume: "Resume", stop: "Stop", archiveDone: "Archive done" };

export function SelectionBar({
  count,
  counts,
  held = null,
  onAction,
  onClear,
}: {
  /** How many rows are selected. */
  count: number;
  /** How many of them each switch would reach on the hosts this window's key may operate. */
  counts: Record<BatchAction, number>;
  /** Every host of the selection is away: the switches are held, this their tooltip. */
  held?: string | null;
  onAction: (action: BatchAction) => void;
  onClear: () => void;
}) {
  return (
    <div data-selection-bar role="toolbar" aria-label={selectedWords(count)} className="@container/board-bulk pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center px-3">
      <div className="pointer-events-auto flex h-10 max-w-full items-center gap-1 rounded-xl bg-popover px-2 shadow-overlay ring-1 ring-border">
        <span className="px-2 text-[13px] font-medium whitespace-nowrap text-foreground tabular-nums" data-selected-count>
          {selectedWords(count)}
        </span>
        <span data-selection-verbs className="hidden items-center gap-1 @[30rem]/board-bulk:flex">
          {SELECTION_ACTIONS.map((action) => (
            // Held: the link's words are the tooltip, on a wrapper, since a disabled button takes no pointer.
            <Tip key={action} label={held ?? WORDS[action]} disabled={!held}>
              <span className="inline-flex">
                <Button variant="ghost" size="sm" disabled={counts[action] === 0 || !!held} onClick={() => onAction(action)} data-switch={action}>
                  {WORDS[action]}
                </Button>
              </span>
            </Tip>
          ))}
        </span>
        <span data-selection-menu className="inline-flex @[30rem]/board-bulk:hidden">
          <RowsMenu
            label="Actions"
            align="center"
            rows={() => selectionMenuItems(counts, held)}
            onPick={(id) => {
              const action = selectionPick(id);
              if (action) onAction(action);
            }}
            trigger={
              <Button variant="ghost" size="sm" className="gap-1">
                Actions
                <ChevronDown aria-hidden className="size-3 text-muted-foreground" />
              </Button>
            }
          />
        </span>
        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={onClear} data-clear>
          Clear
        </Button>
      </div>
    </div>
  );
}
