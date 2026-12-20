import { useId, type KeyboardEvent, type RefObject } from "react";
import type { AimTarget } from "@shared/aim";
import type { ProposedTarget } from "@shared/aimTarget";
import { AppWindow, Check, ChevronDown, Plus, X } from "../../../chrome/icons";
import { ErrorLine } from "../../../chrome/ConfirmDialog";
import { PickerFrame, PickerNote, pickerRowClass } from "../../../chrome/PickerDialog";
import { Loaded } from "../../../components/bones";
import { OVERFLOW_FADE_Y_EDGE, useOverflowEdges } from "../../../hooks/useOverflowEdges";
import { Button } from "../../../components/ui/button";
import { Separator } from "../../../components/ui/separator";
import { TypeGlyph } from "../../../surfaces/threads/TypeGlyph";
import type { ThreadType } from "../../../lib/tcserver/types";
import { refusedWords, targetWords, whatWords, whyWords, windowWords } from "./words";

/**
 * The marks sheet as data (docs/DESIGN.md "The marks sheet"; look B of
 * capture): a row per mark with what was under it and a line for his words,
 * then one row under a hairline with the close, where it goes, and Send. The
 * window is the surface: no card inside it, and nothing here moves when it
 * shows or hides. Stateless, for ui:preview and the tests; AimPage.tsx holds
 * the notes and the send.
 */

export interface SheetRow {
  n: number;
  what: string;
}

/** One row of the destination list, in the order drawn. */
export type ListRow = { target: ProposedTarget; id: string };

export interface SheetViewProps {
  /** `refused`: an aim he asked for could not start; the sheet says why and nothing else */
  phase: "aiming" | "ready" | "failed" | "refused";
  marks: readonly SheetRow[];
  notes: Readonly<Record<number, string>>;
  /** a take with no mark: the window whole, with one note */
  window?: { app: string; title: string };
  windowNote?: string;
  /** where it goes; null while this computer's answer is out */
  target: ProposedTarget | null;
  /** why the last send did not go, or what an aim was refused for */
  error?: string | null;
  refused?: string;
  /** a picture of more than one window, small: what goes, seen before it goes */
  picture?: string;
  /** his last click fell on a never-captured app */
  skipped?: string;
  /** false holds Send: nothing came back to send */
  sendable?: boolean;
  /** the list's most height, so the sheet never rises from under the pointer */
  listMax?: number;
  /** the destination list is open under the foot */
  listOpen: boolean;
  /** its rows: the leads, or what his words found */
  rows: readonly ListRow[];
  /** how many of `rows` lead before the recent ones begin; none while he searches */
  leads?: number;
  query: string;
  active: number;
  search: RefObject<HTMLInputElement | null>;
  /** the note fields by mark number (0 is the window's), for the page to focus */
  fields?: (n: number, el: HTMLTextAreaElement | null) => void;
  onNote(n: number, text: string): void;
  onNoteKey?(e: KeyboardEvent<HTMLTextAreaElement>): void;
  onSend(): void;
  onCancel(): void;
  onList(open: boolean): void;
  onQuery(query: string): void;
  onSearchKey(e: KeyboardEvent<HTMLInputElement>): void;
  onActive(index: number): void;
  onPick(target: AimTarget): void;
  onPane?(): void;
}

/** The list's own most height (eight 28px rows), and its least where the display's bottom is near. */
const LIST_MAX = 224;
const LIST_MIN = 84;

const SAMPLE_TARGET: ProposedTarget = { kind: "thread", environmentId: "", sessionId: "", title: "Harbor master" };

/** A target's glyph in a row's 16px slot: its thread type's, or the plus of a new one. */
function TargetGlyph({ target }: { target: AimTarget }) {
  return (
    <span className="grid size-4 shrink-0 place-items-center">
      {target.kind === "thread" ? <TypeGlyph type={(target.type ?? null) as ThreadType | null} className="size-3.5" /> : <Plus aria-hidden className="size-3.5 text-muted-foreground" />}
    </span>
  );
}

/** A note: one 22px line empty, growing with his words to five, then it scrolls. */
const NOTE = "field-sizing-content block max-h-[110px] min-h-[22px] w-full resize-none overflow-x-hidden overflow-y-auto bg-transparent text-sm leading-[22px] text-foreground outline-none placeholder:text-faint-foreground";
/** A row, as the look drew it: 16px in, the number's 20px column, 12px, then what it was over his words on one edge. */
const ROW = "grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 border-t border-border px-4 py-3 first:border-t-0";

export function SheetView(p: SheetViewProps) {
  const listId = useId();
  const marksEdges = useOverflowEdges<HTMLOListElement>("y");
  if (p.phase === "refused") {
    const said = refusedWords(p.refused ?? "");
    return (
      <div data-aim-sheet className="flex flex-col bg-popover text-popover-foreground">
        <p role="alert" className="px-4 py-3 text-[13px] leading-5 text-foreground">
          {said.line}
        </p>
        <div className="flex h-12 items-center border-t border-border ps-3 pe-4">
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={p.onCancel}>
            <X />
          </Button>
          <span className="flex-1" />
          {said.pane && p.onPane ? (
            <Button variant="secondary" size="sm" onClick={p.onPane}>
              {said.pane}
            </Button>
          ) : null}
        </div>
      </div>
    );
  }
  const off = p.target === null;
  return (
    <div data-aim-sheet className="flex flex-col bg-popover text-popover-foreground">
      {/* Past four marks the rows scroll; the foot stays where it is. */}
      <ol ref={marksEdges} aria-label="Marks" className={`flex max-h-[17rem] flex-col overflow-x-hidden overflow-y-auto ${OVERFLOW_FADE_Y_EDGE}`}>
        {p.window ? (
          <li className={ROW}>
            <span className="grid size-5 place-items-center">
              <AppWindow aria-hidden className="size-4 text-muted-foreground" />
            </span>
            <div className="min-w-0">
              {/* the window's text goes with its picture, so the row says so */}
              <p className="truncate text-xs leading-5 text-muted-foreground">{windowWords(p.window)} · with its text</p>
              <textarea ref={(el) => p.fields?.(0, el)} aria-label="Note" placeholder="Describe…" rows={1} value={p.windowNote ?? ""} onChange={(e) => p.onNote(0, e.target.value)} onKeyDown={p.onNoteKey} className={NOTE} />
            </div>
          </li>
        ) : null}
        {p.marks.map((m) => (
          <li key={m.n} data-mark={m.n} className={ROW}>
            {/* The mark's number as the screen draws it. */}
            <span aria-hidden className="grid size-5 place-items-center rounded-full bg-mark text-[11px] font-medium tabular-nums text-mark-foreground ring-2 ring-mark-foreground">
              {m.n}
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs leading-5 text-muted-foreground">{whatWords(m.what)}</p>
              <textarea ref={(el) => p.fields?.(m.n, el)} aria-label={`Note for mark ${m.n}`} placeholder="Describe…" rows={1} value={p.notes[m.n] ?? ""} onChange={(e) => p.onNote(m.n, e.target.value)} onKeyDown={p.onNoteKey} className={NOTE} />
            </div>
          </li>
        ))}
      </ol>
      {p.picture ? (
        <div className="border-t border-border p-4">
          <img src={p.picture} alt="What goes" className="block max-h-40 w-full rounded-md object-contain outline outline-1 -outline-offset-1 outline-border" />
        </div>
      ) : null}
      {p.skipped ? (
        <p className={`ps-12 pe-4 text-xs leading-5 text-muted-foreground ${p.marks.length || p.window ? "pb-3" : "py-3"}`}>{p.skipped} is never captured</p>
      ) : null}
      {p.error ? (
        <div role="alert" className="ps-12 pe-4 pb-3">
          <ErrorLine error={p.error} />
        </div>
      ) : null}
      {/* One 48px row. The close is centred under the numbers, the destination's glyph starts on the notes' edge, and Send ends on the rows' edge. */}
      <div data-aim-foot className="flex h-12 shrink-0 items-center gap-1 border-t border-border ps-3 pe-4">
        <Button variant="ghost" size="icon-sm" aria-label="Cancel" onClick={p.onCancel}>
          <X />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Send to"
          aria-haspopup="listbox"
          aria-expanded={p.listOpen}
          aria-controls={p.listOpen ? listId : undefined}
          disabled={off}
          onClick={() => p.onList(!p.listOpen)}
          className="min-w-0 shrink justify-start gap-2 ps-1 pe-2 font-normal"
        >
          <Loaded data={p.target} sample={SAMPLE_TARGET} inline label="Where it goes">
            {(target) => (
              <span className="flex min-w-0 items-center gap-2">
                <TargetGlyph target={target} />
                <span className="min-w-0 truncate">{targetWords(target)}</span>
              </span>
            )}
          </Loaded>
          <ChevronDown aria-hidden className="size-3 shrink-0 text-muted-foreground" />
        </Button>
        <span className="min-w-2 flex-1" />
        <Button size="sm" disabled={off || p.sendable === false} onClick={p.onSend}>
          Send
        </Button>
      </div>
      {p.listOpen ? (
        <div data-aim-list className="border-t border-border p-1">
          <PickerFrame label="Find a thread" search={p.search} query={p.query} onQuery={p.onQuery} onSearchKey={p.onSearchKey} listId={listId} activeId={p.rows[p.active]?.id ?? null}>
            <div id={listId} role="listbox" aria-label="Send to" className="flex flex-col overflow-x-hidden overflow-y-auto" style={{ maxHeight: Math.max(LIST_MIN, Math.min(LIST_MAX, p.listMax ?? LIST_MAX)) }}>
              {p.rows.length === 0 ? <PickerNote>No thread by that name</PickerNote> : null}
              {p.rows.map((row, i) => {
                const why = whyWords(row.target.why);
                const chosen = p.target !== null && sameRow(row.target, p.target);
                return (
                  <div key={row.id}>
                    {p.leads !== undefined && i === p.leads && row.target.kind === "thread" ? <p className="px-3 pt-2 pb-1 text-[11px] font-medium text-muted-foreground">Recent</p> : null}
                    {/* the new ones part from the threads by a hairline */}
                    {row.target.kind !== "thread" && i > 0 && p.rows[i - 1]!.target.kind === "thread" ? <Separator className="my-1" /> : null}
                    <div id={row.id} role="option" aria-selected={chosen} className={pickerRowClass(i === p.active)} onMouseMove={() => p.onActive(i)} onClick={() => p.onPick(row.target)}>
                      <TargetGlyph target={row.target} />
                      <span className="min-w-0 flex-1 truncate">{targetWords(row.target)}</span>
                      {why ? <span className="shrink-0 text-xs text-muted-foreground">{why}</span> : null}
                      {chosen ? <Check aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /> : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </PickerFrame>
        </div>
      ) : null}
    </div>
  );
}

function sameRow(a: AimTarget, b: AimTarget): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "thread" && b.kind === "thread") return a.environmentId === b.environmentId && a.sessionId === b.sessionId;
  if (a.kind === "new-thread" && b.kind === "new-thread") return a.workspaceId === b.workspaceId;
  return true;
}
