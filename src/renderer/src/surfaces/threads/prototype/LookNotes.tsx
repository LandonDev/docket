import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { letterOf, type Look, type LookNote, type LookPoint, type ThreadLooks } from "@shared/looks";
import { MessageSquare, Target, X } from "../../../chrome/icons";
import { HeldTip } from "../../../components/heldTip";
import { Tip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { GroupInput, InputGroup } from "../../../components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import { reveal } from "../../../components/ui/reveal";
import { Toggle } from "../../../components/ui/toggle";
import { cn } from "../../../lib/cn";
import { noteLook, removeLookNote } from "../../../lib/looks";
import { actionFailed } from "../../../lib/threadActionToast";
import { earlierPicture, noteFacts, numberedNotes } from "./stageModel";

/**
 * His notes on one look (docs/LAYOUT.md "Prototype", "Notes"): each as a
 * line, the ones on a point led by the number its pin wears, and a field
 * that keeps a new one on Enter. A note is kept with the look at once and
 * reaches the thread when he sends his notes (the board's Send notes), so
 * he can write on four looks and send once. One not yet sent can be taken
 * back; a sent one stands.
 */

/** What a note is written against: the thread, and whether this window may write. */
export type NotesTarget = { environmentId: string; sessionId: string; may: boolean; held: string | null };

/** The view a note was made in, kept with it: a note on the phone size in dark says so. */
export type NoteView = { size?: string; theme?: string };

/** A point he has placed and not yet written on, with the view it was placed in: its note is of that size and theme, whatever he switches to before he writes. */
export type Pending = ({ point: LookPoint; rev?: string } & NoteView) | null;

/** What he has typed and not kept, by thread and look: a step to another look and back finds it, and Enter never keeps it on another look. */
const drafts = new Map<string, string>();
const draftKey = (target: NotesTarget, lookId: string): string => `${target.environmentId}\u0000${target.sessionId}\u0000${lookId}`;
/** Test seam. */
export function resetNoteDrafts(): void {
  drafts.clear();
}

/** The line over the field for a point placed and not yet written on: `At the button "Save", Phone, Dark`. */
function pendingWords(pending: NonNullable<Pending>, look: Look, view: NoteView | undefined): string {
  const otherView = pending.size && (pending.size !== view?.size || pending.theme !== view?.theme) ? [pending.size, pending.theme] : [];
  const line = [earlierPicture(pending, look) ? "earlier picture" : "", pending.point.what ? `at ${pending.point.what}` : "at this point", ...otherView].filter(Boolean).join(", ");
  return line[0].toUpperCase() + line.slice(1);
}

/** A pin's place over a frame, from a point's fractions. */
const pinAt = (point: LookPoint): CSSProperties => ({ left: `${point.x * 100}%`, top: `${point.y * 100}%` });

/** The pin a pointed note wears on its frame: its number in the accent, centred on the point. */
export function NotePin({ point, children, pending = false }: { point: LookPoint; children?: ReactNode; pending?: boolean }) {
  return (
    <span
      data-note-pin
      style={pinAt(point)}
      className={cn(
        "pointer-events-none absolute grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-accent text-[11px] font-medium text-accent-foreground tabular-nums shadow-overlay",
        pending && "outline outline-2 outline-offset-2 outline-accent",
      )}
    >
      {children}
    </span>
  );
}

export function LookNotes({
  doc,
  look,
  target,
  view,
  pending = null,
  onPending,
  onKept,
  pointing,
  onPointing,
  autoFocus = false,
  className,
}: {
  doc: ThreadLooks | undefined;
  look: Look;
  target: NotesTarget;
  view?: NoteView;
  /** A point placed on the frame, waiting for its words. */
  pending?: Pending;
  onPending?: (pending: Pending) => void;
  /** A pointed note was kept: the point it was written on, for the stage to let go of if it still holds that one. */
  onKept?: (point: NonNullable<Pending>) => void;
  /** Whether the next press on the frame places a point; absent where the place has no frame to point at. */
  pointing?: boolean;
  onPointing?: (on: boolean) => void;
  autoFocus?: boolean;
  className?: string;
}) {
  const key = draftKey(target, look.id);
  // The draft is this look's own: a view that shows another look reads that one's.
  const [draft, setDraft] = useState({ key, text: drafts.get(key) ?? "" });
  if (draft.key !== key) setDraft({ key, text: drafts.get(key) ?? "" });
  const text = draft.key === key ? draft.text : (drafts.get(key) ?? "");
  const setText = (next: string): void => {
    if (next) drafts.set(key, next);
    else drafts.delete(key);
    setDraft({ key, text: next });
  };
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const notes = numberedNotes(doc, look.id);
  const letter = letterOf(doc?.looks ?? [], look.id);

  // A point just placed takes the field: its words are what he writes next.
  useEffect(() => {
    if (pending) field.current?.focus();
  }, [pending]);

  const keep = (): void => {
    const words = text.trim();
    if (!words || busy) return;
    setBusy(true);
    // A pointed note is of the view its point was placed in.
    const placed = pending;
    const at = pending ?? view;
    void noteLook(target.environmentId, target.sessionId, look.id, { text: words, ...(pending ? { point: pending.point, ...(pending.rev ? { rev: pending.rev } : {}) } : {}), ...(at?.size ? { size: at.size } : {}), ...(at?.theme ? { theme: at.theme } : {}) })
      .then(() => {
        setText("");
        // Its own point alone: one he has placed since, on this look or another, stays.
        if (placed) onKept?.(placed);
      })
      .catch((err: unknown) => actionFailed("keep the note", look.title, err))
      .finally(() => setBusy(false));
  };
  const remove = (note: LookNote): void => {
    void removeLookNote(target.environmentId, target.sessionId, note.id).catch((err: unknown) => actionFailed("remove the note", look.title, err));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      keep();
    } else if (event.key === "Escape" && (pending || pointing)) {
      // Escape first lets go of the point; the board's own Escape is the next press.
      event.preventDefault();
      event.stopPropagation();
      onPending?.(null);
      onPointing?.(false);
    }
  };

  return (
    <div data-look-notes={look.id} className={cn("flex min-w-0 flex-col gap-2", className)}>
      {notes.length ? (
        <ul className="flex min-w-0 flex-col gap-1">
          {notes.map(({ note, number }) => (
            <li key={note.id} data-note={note.id} className="group/row flex min-w-0 items-start gap-2">
              <span className={cn("mt-0.5 grid size-4 shrink-0 place-items-center rounded-full text-[11px] font-medium tabular-nums", note.point ? "bg-accent text-accent-foreground" : "text-muted-foreground")}>
                {number}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px]/5 text-pretty break-words text-foreground">{note.text}</p>
                {noteFacts(note, look) ? <p className="text-xs/4 text-muted-foreground">{noteFacts(note, look)}</p> : null}
              </div>
              {target.may && note.sentAt === undefined ? (
                <span className={reveal("row")}>
                  <Tip label="Remove">
                    <Button variant="ghost" size="icon-xs" aria-label={`Remove note ${number}`} className="text-muted-foreground hover:text-foreground" onClick={() => remove(note)}>
                      <X />
                    </Button>
                  </Tip>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {target.may ? (
        <div className="flex min-w-0 flex-col gap-1">
          {pending ? (
            <p data-note-pending className="flex min-w-0 items-center gap-1 text-xs/4 text-muted-foreground">
              {/* Placed in another size or theme than the one on the stage now, or on the picture before the look was
                  pinned again: the line names the one it is of. */}
              <span className="min-w-0 truncate">{pendingWords(pending, look, view)}</span>
            </p>
          ) : null}
          <HeldTip held={target.held}>
            <InputGroup
              className="h-8"
              trailing={
                onPointing ? (
                  <Tip label={pointing ? "Press where the note goes" : "Note on a point"}>
                    <Toggle size="xs" aria-label="Note on a point" pressed={!!pointing} onPressedChange={onPointing} disabled={!!target.held}>
                      <Target />
                    </Toggle>
                  </Tip>
                ) : undefined
              }
            >
              <GroupInput
                ref={field}
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={onKeyDown}
                placeholder={`Note on ${letter || "this look"}`}
                aria-label={`Note on ${look.title}`}
                maxLength={2000}
                // Held while the note is kept, never off: the field keeps its focus for the next note.
                disabled={!!target.held}
                readOnly={busy}
                autoFocus={autoFocus}
              />
            </InputGroup>
          </HeldTip>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The notes of a look behind one glyph, for a place with no room to lay
 * them out (a tile, a compare column, a row of the Prototypes place): the
 * count beside the glyph once there are any, the notes and the field in a
 * popover. A key that may not write sees the glyph only while there are
 * notes to read.
 */
export function NotesPress({ doc, look, target, view }: { doc: ThreadLooks | undefined; look: Look; target: NotesTarget; view?: NoteView }) {
  const count = numberedNotes(doc, look.id).length;
  if (!target.may && count === 0) return null;
  const name = count === 0 ? `Note on ${look.title}` : `${count} note${count === 1 ? "" : "s"} on ${look.title}`;
  return (
    <Popover>
      <Tip label={count === 0 ? "Note" : count === 1 ? "1 note" : `${count} notes`}>
        <PopoverTrigger
          render={
            <Button variant="ghost" size={count ? "xs" : "icon-xs"} aria-label={name} className={cn("text-muted-foreground tabular-nums hover:text-foreground", count > 0 && "px-1")}>
              <MessageSquare />
              {count > 0 ? count : null}
            </Button>
          }
        />
      </Tip>
      <PopoverContent align="end" className="w-80">
        <LookNotes doc={doc} look={look} target={target} view={view} autoFocus />
      </PopoverContent>
    </Popover>
  );
}
