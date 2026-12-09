import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { DISCLOSURE_CHEVRON } from "../../components/ui/disclosure";
import { StatusMark } from "../../components/ui/status";
import { Check, ChevronRight, CircleAlert } from "../../chrome/icons";
import { deletesWord, type Deletes } from "@shared/work/deletes";
import { cn } from "../../lib/cn";
import { ItemInPlace } from "./HeldDetail";
import { deletedNames, KindGlyph, NAMES_FIRST, NAMES_WHOLE, rowWords } from "./parts";
import type { HostItem } from "./store";
import { itemKey, type RowResult } from "./waiting";
import { progressWords, useCarryProgress } from "./progress";

/**
 * The summary list (docs/DESIGN.md "The Outbox", "Ticks and the summary"):
 * one head sentence of everything a press does, then a row per item with its
 * tick, its kind's glyph, the act and what it is about, a side word, and a
 * chevron that opens the item in place (its sentence, its notes and the
 * thing itself, with no border around it). After the press each row shows
 * its own result as it lands, and the head says the sum.
 *
 * One part, drawn by the Outbox for his own ticks and by a thread's request
 * (its card and its detail): the caller owns the head's words, the ticks and
 * the verbs under it.
 */

export type SummaryRow = {
  item: HostItem;
  /** ticked: it is part of the press */
  on: boolean;
  /** a word at the row's end: "Open to send", "Changed since asked" */
  side?: string | null;
  /** its press's result, once pressed: the tick gives way to it */
  result?: RowResult;
  /** no tick of its own (it cannot be part of the press) */
  locked?: boolean;
  /** an empty tick he cannot take yet (a row changed since a thread asked: he opens it first) */
  pending?: boolean;
  /** the row's own action word, before the act, where it is not the act's (a request's "Discard") */
  doing?: string;
  /** what the chevron says it does, where it is more than opening ("Review the change") */
  openLabel?: string;
  /** what it deletes of his: the row says so in the destructive colour until its press's end replaces it */
  deletes?: Deletes | null;
};

export function SummaryList({
  head,
  facts,
  lead,
  rows,
  onToggle,
  onOpen,
  host,
  actions,
}: {
  /** One sentence of what the press does, or what it did; null when the caller draws its own (a request's card). */
  head: string | null;
  /** A facts line over the head (a request's job, thread and time). */
  facts?: ReactNode;
  /** One line under the head (a request's "You asked: …"). */
  lead?: ReactNode;
  rows: readonly SummaryRow[];
  onToggle?: (item: HostItem, on: boolean) => void;
  /** A row opened in place (a request's changed row asks its host for a fresh receipt). */
  onOpen?: (item: HostItem) => void;
  /** The host's name, for an item's notes ("Takes the box's screen"). */
  host?: (item: HostItem) => string;
  /** A row's own presses, under it when it is open in place (a request's Send this or Discard). */
  actions?: (row: SummaryRow) => ReactNode;
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const flip = (key: string, item: HostItem) => {
    if (!open.has(key)) onOpen?.(item);
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  return (
    <div data-outbox-summary className="@container/summary flex flex-col">
      {facts}
      {head !== null ? (
        <h1 aria-live="polite" className={cn("text-base font-semibold leading-6 tracking-[-0.01em] text-balance", facts && "mt-1")}>
          {head}
        </h1>
      ) : null}
      {lead ? <div className="mt-2 text-[13px] leading-5 text-muted-foreground">{lead}</div> : null}
      <ul className={cn("flex flex-col", (head !== null || lead) && "mt-3")}>
        {rows.map((row) => {
          const key = itemKey(row.item);
          // A row that deletes several things says their count, and names each under it.
          const named = row.deletes ? deletedNames(row.item) : null;
          const { act, about } = named ? { act: named.act, about: null } : rowWords(row.item);
          const opened = open.has(key);
          const dim = !row.on && !row.result;
          return (
            <li key={key} data-summary-row={key} className="flex flex-col border-t border-border first:border-t-0">
              {/* The act keeps its line first: what it is about gives way, and the side word ends the line. Under 28rem the
                  side word stands under the act on the act's own left edge, on every row alike, never floating right under nothing. */}
              <div className="flex min-h-9 min-w-0 items-start gap-2 py-2 ps-0.5 text-[13px] leading-5">
                <span className="grid h-5 w-4 shrink-0 place-items-center">
                  <RowLead row={row} act={act} onToggle={onToggle} />
                </span>
                <span className="grid h-5 w-4 shrink-0 place-items-center">
                  <KindGlyph kind={row.item.kind} />
                </span>
                <span className="flex min-w-0 flex-1 flex-nowrap items-baseline gap-x-2 @max-[28rem]/summary:flex-wrap">
                  {/* A row that deletes wraps whole: the name of what it takes is never cut. */}
                  <span data-summary-act className={cn("min-w-0 max-w-full", row.deletes ? "break-words" : "truncate", dim && "text-muted-foreground")}>
                    {row.doing ? (
                      <>
                        {row.doing} <span className="text-muted-foreground">{act}</span>
                      </>
                    ) : (
                      act
                    )}
                  </span>
                  {about ? <span data-summary-about className="min-w-0 flex-1 basis-0 truncate text-muted-foreground @max-[28rem]/summary:hidden">{about}</span> : null}
                  <Side row={row} />
                </span>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={opened ? `Close ${act}` : `${row.openLabel ?? "Open"} ${act}`}
                  aria-expanded={opened}
                  className="-my-0.5 shrink-0 text-muted-foreground"
                  onClick={() => flip(key, row.item)}
                >
                  <ChevronRight className={cn(DISCLOSURE_CHEVRON, opened && "rotate-90")} />
                </Button>
              </div>
              {/* Opened in place, the item's own view lists its files: the names are said once. */}
              {named && !opened ? <DeletedNames names={named.names} dim={dim} /> : null}
              {opened ? (
                <div data-summary-open className="pt-1 pb-4 ps-12 @max-[28rem]/summary:ps-6">
                  <ItemInPlace item={row.item} host={host?.(row.item)} />
                  {actions?.(row) ? <div className="mt-3 flex flex-wrap items-center gap-2">{actions(row)}</div> : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Every thing a deleting row takes, by name, on the row's text column: all of them up to `NAMES_WHOLE`, else the
 * first `NAMES_FIRST` and the rest on his press. A name wraps whole, never cut: two files may differ only at the end.
 * A folder says so where files and folders mix: it goes with all it holds.
 */
function DeletedNames({ names, dim }: { names: readonly { name: string; folder: boolean }[]; dim: boolean }) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  // The press that opened the rest is gone with its button: the focus goes to the list it opened.
  useEffect(() => {
    if (all) list.current?.focus();
  }, [all]);
  const shown = all || names.length <= NAMES_WHOLE ? names : names.slice(0, NAMES_FIRST);
  const mixed = names.some((n) => n.folder) && names.some((n) => !n.folder);
  return (
    // On the act's own text edge (the tick, the glyph and their gaps: 50px), at every width.
    <div data-summary-names className="pb-2 ps-[50px] text-[13px] leading-5">
      <ul ref={list} tabIndex={-1} aria-label={`${names.length} things`} className={cn("flex flex-col outline-none", dim && "text-muted-foreground")}>
        {shown.map((n, i) => (
          <li key={`${i}:${n.name}`} className="flex min-w-0 items-baseline gap-2">
            <span className="min-w-0 break-words">{n.name}</span>
            {mixed && n.folder ? <span className="shrink-0 text-xs text-muted-foreground">folder</span> : null}
          </li>
        ))}
      </ul>
      {shown.length < names.length ? (
        <Button variant="ghost" size="xs" className="-ms-2 mt-1 text-muted-foreground" onClick={() => setAll(true)}>
          Show all {names.length}
        </Button>
      ) : null}
    </div>
  );
}

/** The row's first column: its tick, or once pressed the working mark, a check, or the red mark. */
function RowLead({ row, act, onToggle }: { row: SummaryRow; act: string; onToggle?: (item: HostItem, on: boolean) => void }) {
  if (row.result?.state === "working") return <StatusMark state="working" word={false} />;
  if (row.result?.state === "done") return <Check aria-label="Done" className="size-3.5 text-muted-foreground" />;
  if (row.result?.state === "failed") return <StatusMark state="failed" word={false} />;
  if (row.result?.state === "idle") return <StatusMark state="stopped" word={false} />;
  if (row.pending) return <Checkbox aria-label={`Include ${act}`} checked={false} disabled />;
  if (row.locked || !onToggle) return null;
  return <Checkbox aria-label={`Include ${act}`} checked={row.on} onCheckedChange={(on) => onToggle(row.item, on)} />;
}

/**
 * The row's end: its result's words ("Queued in LifeOS", the reason it did not go in red), else its own side word, led
 * by the delete mark ("Deletes", "Deletes for good") until the row's press settles.
 */
function Side({ row }: { row: SummaryRow }) {
  const result = row.result;
  // A row his press took that says how far it has got, while it goes.
  const going = useCarryProgress(row.item.environmentId, row.item.ref);
  const settled = !!result && result.state !== "working";
  const words = result && result.state !== "working" ? result.words : result?.state === "working" && going ? progressWords(going) : (row.side ?? null);
  const deletes = !settled && row.deletes ? row.deletes : null;
  if (!words && !deletes) return null;
  return (
    <span data-summary-end className="ms-auto flex max-w-full shrink-0 items-baseline gap-2 text-xs leading-5 @max-[28rem]/summary:ms-0 @max-[28rem]/summary:basis-full">
      {deletes ? (
        <span data-summary-deletes className="flex shrink-0 items-center gap-1 self-center text-destructive">
          <CircleAlert aria-hidden className="size-3" />
          {deletesWord(deletes)}
        </span>
      ) : null}
      {words ? <span data-summary-side className={cn("min-w-0 truncate tabular-nums", result?.state === "failed" ? "text-destructive" : "text-muted-foreground")}>{words}</span> : null}
    </span>
  );
}
