import { clock, frameStart } from "@shared/mediaFrames";
import type { FrameTable, MediaNote } from "@shared/contract-work-media";
import { ROW_PRESS } from "../../components/ui/press";
import { Bones } from "../../components/bones";
import { Author, authorOf } from "./parts";

/**
 * The list under the frame (docs/DESIGN.md "Images and video"): comments
 * and chapters by time, rows of 32px or more on a 36/20/1fr grid. A click
 * goes to the note's frame; the row playing sits on `muted`. A press steps
 * every row's fill to foreground/12 at once, as every row's does (`ROW_PRESS`). An agent's note
 * waiting for the person carries the added tint, and the one the stepper is
 * on a hairline in the same hue.
 */
export function Notes({
  notes,
  table,
  current,
  playing,
  onPick,
}: {
  notes: MediaNote[];
  table: FrameTable | null;
  /** The note the stepper or a click is on. */
  current: string | null;
  /** The frame shown, for the row whose moment it is. */
  playing: number | null;
  onPick(note: MediaNote): void;
}) {
  if (notes.length === 0) return null;
  const start = table ? frameStart(table, 0) : 0;
  const at = (n: MediaNote): string | null => (table && n.anchor.frame !== undefined ? clock(frameStart(table, n.anchor.frame) - start) : null);
  const timed = table !== null;
  return (
    <div data-media-notes className="mt-2 flex min-w-0 flex-col gap-0.5 border-t border-border px-2 pt-2 pb-4">
      {notes.map((n) => {
        const waiting = n.state === "suggested";
        const on = current ? n.id === current : playing !== null && n.anchor.frame === playing;
        const who = authorOf(n);
        return (
          <button
            key={n.id}
            type="button"
            data-note={n.id}
            aria-current={on || undefined}
            onClick={() => onPick(n)}
            className={`grid w-full min-w-0 items-start gap-x-2 rounded-md px-2 py-1.5 text-start text-[13px] leading-5 text-foreground ${
              timed ? "grid-cols-[36px_20px_minmax(0,1fr)]" : "grid-cols-[20px_minmax(0,1fr)]"
            } ${waiting || on ? `${STEP_PRESS} ${waiting ? `bg-(--add-bg) ${on ? "shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--success)_50%,transparent)]" : ""}` : "bg-muted"}` : ROW_PRESS}`}
          >
            {timed ? <time className={`text-xs leading-5 tabular-nums ${on ? "text-foreground" : "text-muted-foreground"}`}>{at(n)}</time> : null}
            {/* A chapter has no author: its title takes the author's column too, so it starts 8px after its time. */}
            {n.kind === "chapter" ? null : <Author note={n} />}
            {/* A person's name stands on a line of its own over the words, so every comment's words start on the column's
                edge (docs/DESIGN.md "Grounded text"); an agent's note and a chapter are one line. */}
            <span className={`min-w-0 text-pretty ${n.kind === "chapter" ? "col-span-2" : ""}`}>
              {n.kind === "chapter" || who.agent ? null : <span data-note-author className="block font-medium text-muted-foreground">{who.name}</span>}
              <span data-note-body className={`block ${n.kind === "chapter" ? "font-medium" : ""} ${n.resolved ? "text-muted-foreground line-through decoration-muted-foreground/60" : ""}`}>
                {n.body}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** A row that keeps its own fill (waiting, or the one playing): no hover wash over it, and the same step on a press. */
const STEP_PRESS = "transition-[background-color] duration-(--dur-hover) ease-(--ease-out) active:bg-foreground/12 active:transition-none";

const SAMPLE_TABLE: FrameTable = { kind: "cfr", start: 0, rate: { num: 30, den: 1 }, count: 9000 };
const sampleNote = (id: string, frame: number, body: string): MediaNote => ({
  id,
  itemId: "sample:item",
  kind: "comment",
  anchor: { versionId: "sample:v1", frame },
  body,
  by: "owner",
  state: "kept",
  resolved: false,
  createdAt: 0,
  updatedAt: 0,
});
/** Three comments at their moments: the list's bones. */
const SAMPLE_NOTES: MediaNote[] = [
  sampleNote("sample:1", 120, "Hold on the logo a beat longer"),
  sampleNote("sample:2", 960, "Music comes in too early here"),
  sampleNote("sample:3", 2400, "Swap this shot for the wide one from the finals"),
];

/** The list under the frame while the host reads the file: its rows, drawn from a sample at rest. */
export function NotesBones() {
  return (
    <Bones label="">
      <Notes notes={SAMPLE_NOTES} table={SAMPLE_TABLE} current={null} playing={null} onPick={() => undefined} />
    </Bones>
  );
}
