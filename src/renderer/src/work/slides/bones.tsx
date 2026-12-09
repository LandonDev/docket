import type { ReactNode } from "react";
import { Bone, Bones } from "../../components/bones";
import { PaperBones } from "../pdf/PaperBones";

/*
 * A deck's bones, apart from its body (SlidesCanvas.tsx) so the pane draws them while the deck's code is still on its
 * way (canvas.ts `bones`): the body's own wait is the same drawing, so nothing moves when the code lands.
 */

/** A deck while it opens: the format row's first controls, the slides' numbers, and the first slide's notes. */
const SAMPLE_DECK = {
  row: ["Aptos", "18"],
  slides: ["1", "2", "3", "4", "5", "6", "7"],
  notes: ["Open with the season so far, then the two numbers the board asked about.", "Leave the schedule for questions."],
} as const;

/**
 * Loading, in the body's shape: the strip beside the stage, or under it in a canvas under 400px (`NARROW`), as the
 * body lays it out; for a file, which he can most often edit, the format row's 36px over them, so nothing drops when
 * the deck lands. The frames (the row's hairline, the strip's band, the stage band) are known at once and stand as
 * they are; Skullet draws what is in them from `SAMPLE_DECK`, the stage's slide on paper, as it waits once the deck is in.
 */
export function DeckSkeleton({ row, progress = null }: { row: boolean; progress?: ReactNode }) {
  return (
    <div data-slides-skeleton role="status" aria-busy="true" aria-label="Loading" className="@container flex min-h-0 flex-1 flex-col">
      {row ? (
        <div data-slides-skeleton-row className="flex h-9 shrink-0 items-center border-b border-border px-3">
          <Bones label="">
            <div className="flex items-center gap-2 text-xs">
              {SAMPLE_DECK.row.map((control) => (
                <span key={control} className="px-1.5">
                  {control}
                </span>
              ))}
              <Bone className="size-4 rounded-sm" />
              <Bone className="size-4 rounded-sm" />
            </div>
          </Bones>
        </div>
      ) : null}
      <div className="flex min-h-0 min-w-0 flex-1 @max-[400px]:flex-col-reverse">
        <div className="flex w-[140px] shrink-0 flex-col overflow-hidden border-e border-border bg-sidebar pt-2 pr-2 pl-1 @max-[400px]:w-auto @max-[400px]:border-e-0 @max-[400px]:border-t @max-[400px]:p-2">
          <Bones label="">
            <div className="flex flex-col @max-[400px]:flex-row @max-[400px]:gap-1">
              {SAMPLE_DECK.slides.map((number) => (
                <div key={number} className="flex shrink-0 items-start gap-1 py-[3px] @max-[400px]:py-0">
                  <span className="w-5 shrink-0 pt-1 text-end text-xs leading-4 tabular-nums @max-[400px]:hidden">{number}</span>
                  <Bone className="m-[3px] aspect-video w-24 rounded-md" />
                </div>
              ))}
            </div>
          </Bones>
        </div>
        <div className="flex min-w-0 flex-1 flex-col [container-type:size]">
          {/* On the stage band at the size Fit gives the loaded slide (`stageWidth`: the room, short enough for the notes), so nothing moves when the deck lands. */}
          <div data-slides-skeleton-stage className="relative flex justify-center bg-(--slide-stage) px-4 pt-4 pb-(--slide-stage-inset)">
            {/* On paper from the first frame, as the stage's own wait (Picture.tsx) and the PDF's page are: the ground never turns grey → white → slide. */}
            <div data-slides-skeleton-slide className="relative aspect-video w-[min(calc(100cqw-32px),max(200px,calc((100cqh-150px)*16/9)))] rounded-[3px] bg-(--paper) outline-1 -outline-offset-1 outline-(--image-outline)">
              <PaperBones shape="slide" />
            </div>
            {/* A deck fetched from another computer: how much has come, over the slide it will draw. */}
            {progress ? <div className="absolute inset-x-0 top-1/2 flex -translate-y-1/2 justify-center px-8">{progress}</div> : null}
          </div>
          {/* The notes block as the loaded slide draws it: its heading, known at once, over the sample's lines. */}
          <Bones label="">
            <div className="flex flex-col px-5 pt-4">
              <div skullet-own="" className="text-xs font-medium text-muted-foreground">
                Notes
              </div>
              <div className="mt-1 max-w-[70ch] text-sm leading-[22px]">
                {SAMPLE_DECK.notes.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
            </div>
          </Bones>
        </div>
      </div>
    </div>
  );
}
