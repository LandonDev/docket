import { useCallback, useLayoutEffect, useState, type ReactNode } from "react";
import type { MenuRow } from "../../chrome/menuRows";
import { useTruncated } from "../../components/tip";
import { BusyLabel, Button } from "../../components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import type { SavedAction } from "../canvas/kind";
import { savedNeedsHim, savedWords, type HeaderLine } from "./fileText";

/**
 * The one line under a file's name that says what saved means now (docs/DESIGN.md "The Files place"). There is no
 * save press anywhere: the line is small and muted while all is well, and takes the foreground only when it needs
 * him (the file changed somewhere else, changes wait here). The folder in "Saved 1:52 PM in Events" is a press
 * that shows it.
 */
export function SaveLine({ line, where, onShowFolder }: { line: HeaderLine; where: string | null; onShowFolder?(): void }) {
  // A copy's line is the frame's own words (fileText.ts `copyLine`): it names the computer, and no folder of this one.
  const words = line.words ?? savedWords(line, where);
  const place = line.state === "saved" && line.words === undefined ? (line.where ?? where) : null;
  const needs = !!line.needs || savedNeedsHim(line);
  // "in Events" is the least fact: in a narrow header it goes whole, to a second line out of sight, before the time is
  // cut (docs/DESIGN.md "Spacing"). The time is never cut to a stub while the folder stands.
  const tail = place && words.endsWith(` in ${place}`) ? words.length - place.length - 4 : -1;
  const { ref, cut: truncated } = useTruncated(words);
  const [el, setEl] = useState<HTMLElement | null>(null);
  const wrapped = useWrapped(tail >= 0 ? el : null, words);
  // A folder press gone to the hidden line is out of the tab order: an unseen stop would scroll the line to it.
  const placeWords = place && onShowFolder ? <FolderLink place={place} onShow={onShowFolder} hidden={wrapped} /> : place;
  let text: ReactNode = words;
  if (tail >= 0) {
    text = (
      <span className="flex h-4 min-w-0 flex-wrap gap-y-4">
        <span className="min-w-0 truncate">{words.slice(0, tail)}</span>
        <span data-files-save-where className="shrink-0 whitespace-pre">
          {" in "}
          {placeWords}
        </span>
      </span>
    );
  } else if (place && onShowFolder && words.endsWith(place)) {
    text = (
      <>
        {words.slice(0, -place.length)}
        {placeWords}
      </>
    );
  }
  const lineRef = useCallback(
    (node: HTMLElement | null) => {
      ref(node);
      setEl(node);
    },
    [ref],
  );
  const cut = truncated || wrapped;
  // Cut in a narrow header, the whole line is in its tooltip: the line that needs him is never lost to an ellipsis.
  // Cut, it is a Tab stop too (the canvas's `CutDetail`), unless its folder is a press in sight: that stays the line's
  // one stop. A folder press gone to the hidden line leaves the stop to the line.
  const linked = !!(place && onShowFolder && words.endsWith(place));
  const own = !linked || wrapped;
  const p = (
    <p
      ref={lineRef}
      data-files-save-line={line.state}
      {...(needs ? { role: "status" } : {})}
      tabIndex={cut && own ? 0 : undefined}
      className={`focus-ring min-w-0 rounded-sm text-xs leading-4 ${tail >= 0 ? "overflow-hidden" : "truncate"} ${linked ? LINK_ROOM : ""} ${needs ? "text-foreground" : "text-muted-foreground"}`}
    >
      {text}
    </p>
  );
  if (!cut) return p;
  return (
    <Tooltip>
      <TooltipTrigger render={p} />
      <TooltipContent>
        <span className="min-w-0 break-words">{words}</span>
      </TooltipContent>
    </Tooltip>
  );
}

/** Whether a line's last part went to its second line, out of sight: measured on mount, on new words and on resize. */
function useWrapped(el: HTMLElement | null, words: string): boolean {
  const [wrapped, setWrapped] = useState(false);
  useLayoutEffect(() => {
    if (!el) {
      setWrapped(false);
      return;
    }
    const measure = (): void => setWrapped(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el, words]);
  return wrapped;
}

/** Room inside a line's clip for its folder press's 24px: 2px over the line and 6px under it, taken back so nothing moves. */
export const LINK_ROOM = "-mt-0.5 pt-0.5 -mb-1.5 pb-1.5";

/**
 * The folder a file's line names, as a press that shows it ("Saved 1:52 PM in Events", "In Events"): 24px to hit over
 * its 16px line, reaching 2px up and 6px down, short of the name's own press above it. Its line takes `LINK_ROOM`.
 */
export function FolderLink({ place, onShow, hidden = false }: { place: string; onShow(): void; /** out of sight on its line's hidden second line: no Tab stop */ hidden?: boolean }) {
  return (
    <Button variant="link" data-files-folder-link tabIndex={hidden ? -1 : undefined} className="relative h-auto min-w-0 rounded-sm p-0 text-xs leading-4 font-normal text-muted-foreground after:absolute after:inset-x-0 after:-top-0.5 after:-bottom-1.5 after:content-[''] hover:text-foreground" onClick={onShow}>
      {place}
    </Button>
  );
}

/** Narrower than this, a file's header keeps the line's first press alone; the rest are rows of ⋯ (`tuckedRows`). */
export const HEAD_NARROW = 480;
/** Narrower than this, a file's header draws the line's first two presses; a third and a fourth are rows of ⋯. */
export const HEAD_WIDE = 840;

/** How many of the line's presses a file's header of this width draws; ⋯ holds the rest. */
export const drawnAt = (width: number): number => (width < HEAD_NARROW ? 1 : width < HEAD_WIDE ? 2 : Infinity);

/**
 * The line's presses, at the header's end before the file's menu, the first the one he most likely wants. In a file's
 * header (`tuck`) under 480px all but the first are drawn in ⋯ instead, and under 840px all but the first two, so the
 * name and the line keep room to be read. Anywhere else (a side file's bar, the Files place's Beside seat) there is no
 * ⋯ to hold them, so all are always drawn: a conflict's Keep Both is never hidden where Reload alone would drop his
 * edits. A press whose label cannot say what it does to his words and to theirs says it in its tip (`hint`).
 */
export function SaveActions({ actions, busy, onRun, tuck = false }: { actions: readonly SavedAction[]; busy: string | null; onRun(action: SavedAction): void; /** true only in a file's header, whose ⋯ holds what is not drawn (`tuckedRows`) */ tuck?: boolean }) {
  return (
    <>
      {actions.map((action, index) => {
        const press = (
          <Button key={action.id} variant={index === 0 ? "secondary" : "ghost"} size="xs" className={index === 0 || !tuck ? "shrink-0" : index === 1 ? "hidden shrink-0 @[480px]/file-head:inline-flex" : "hidden shrink-0 @[840px]/file-head:inline-flex"} disabled={busy !== null} onClick={() => onRun(action)}>
            <BusyLabel busy={busy === action.id} label={action.label} />
          </Button>
        );
        return action.hint ? (
          <Tooltip key={action.id}>
            <TooltipTrigger render={press} />
            <TooltipContent>{action.hint}</TooltipContent>
          </Tooltip>
        ) : (
          press
        );
      })}
    </>
  );
}

/** The id of the ⋯ row that stands for the line's second press in a narrow header; a later press's row is `tuckedId`. */
export const TUCKED = "save-line:second";
const tuckedId = (index: number): string => (index === 1 ? TUCKED : `save-line:${index}`);

/** The line's press a ⋯ row stands for, if it is one. */
export const tuckedAction = (id: string, actions: readonly SavedAction[] | undefined): SavedAction | undefined => actions?.find((_, index) => index > 0 && tuckedId(index) === id);

/** The file's menu with the line's presses the header does not draw (`drawn` of them are) first, in their order. */
export function tuckedRows(rows: readonly MenuRow[], actions: readonly SavedAction[] | undefined, drawn: number, busy: string | null): MenuRow[] {
  const tucked = (actions ?? []).flatMap((action, index): MenuRow[] => (index >= drawn ? [{ kind: "item", id: tuckedId(index), label: action.label, disabled: busy !== null }] : []));
  return tucked.length ? [...tucked, { kind: "sep" }, ...rows] : [...rows];
}
