import { useCallback, useState, type ReactNode } from "react";
import type { DocumentStatus } from "work-kit/editor";
import { Bone, Bones } from "../../components/bones";

/** A document's sample words, in the document's own type (work-kit's DOCUMENT_LADDER: an 18/26 title, 15/24 body):
 *  their lengths give the bones a title and paragraphs of ragged lengths. Nobody reads them. */
const SAMPLE_TITLE = "Notes from the planning call";
const SAMPLE_PARAGRAPHS = [
  "What we agreed on, who takes each part, and the dates we set for the first review of the draft.",
  "The venue holds two hundred, so the second day moves to the hall.",
  "Open questions are kept for next week, with the budget and the stream desk first among them, and the brackets after.",
  "Each team brings its own captain to the check-in.",
];

/**
 * A document's text while it comes: paragraphs in the editor's own type and rhythm (each block 2px in and 4px apart,
 * work-kit's styles.css), so the text lands on them. The editor draws it in its own place until its live copy is in
 * (`fallback`), here and on the guest's page.
 */
export function DocTextBones() {
  return (
    <Bones label="Loading">
      <div className="flex max-w-[672px] flex-col gap-1">
        {SAMPLE_PARAGRAPHS.map((words) => (
          <p key={words} className="py-0.5 text-[15px] leading-6 text-foreground">
            {words}
          </p>
        ))}
      </div>
    </Bones>
  );
}

/**
 * What a `DocumentEditor` is given so its live copy's wait is Skullet's and never work-kit's own bars: `bones` (the
 * text's own, `DocTextBones` for a document) stand in its place until its text is in (`fallback`). Trouble before any
 * copy came (the host away) hands the place back to work-kit's read-only view under its one line, for good: `troubled`.
 * lib/bonesGuard.test.ts holds every `DocumentEditor` in the app and on the guest's page to it.
 */
export function useTextBones(bones: ReactNode, onStatus?: (status: DocumentStatus | null) => void) {
  const [troubled, setTroubled] = useState(false);
  const statusOf = useCallback(
    (status: DocumentStatus | null) => {
      if (status) setTroubled(true);
      onStatus?.(status);
    },
    [onStatus],
  );
  return { troubled, editor: { onStatus: statusOf, ...(troubled ? {} : { fallback: bones }) } };
}

/**
 * A document's bones in its column (a 52px gutter, a 672px text column, and the margin's 296px beside it where the
 * pane holds comments: `margin`, else read off an `@container/item` round it), centred as the document is: a title, then its first paragraphs. A `title` known at
 * once (the item's name, a fetch's progress) is drawn as it is, outside the bones (docs/agents/loading-bones.md rule
 * 3); without one the bones draw a title's line too.
 */
export function ItemBones({ title, margin }: { title?: ReactNode; margin?: boolean }) {
  return (
    <div data-item-bones className={`mx-auto flex flex-col gap-4 pl-[52px] ${margin === undefined ? "max-w-[724px] @min-[1104px]/item:max-w-[1020px] @min-[1104px]/item:pr-[296px]" : margin ? "max-w-[1020px] pr-[296px]" : "max-w-[724px]"}`}>
      {title}
      {title ? null : (
        <Bones label="">
          <p className="text-lg leading-[26px] font-semibold text-foreground">{SAMPLE_TITLE}</p>
        </Bones>
      )}
      <DocTextBones />
    </div>
  );
}

/**
 * A loading item, in a document's shape and at the document's scroller's insets (and its margin from the same width,
 * `MARGIN_FROM`, read off the pane), so the document's own bones take its place without moving.
 */
export function ItemSkeleton() {
  return (
    <div className="@container/item">
      <div data-canvas-skeleton className="px-6 pt-8">
        <ItemBones />
      </div>
    </div>
  );
}

/**
 * A document's format row while it comes, for one he may edit: work-kit's 36px row, its hairline drawn, its controls in
 * bones from their own words (undo and redo, the style, the font, the size's field, the marks). The editor draws the
 * row's frame before its controls are ready: these stand over it until the text is in.
 */
export function FormatRowBones() {
  return (
    <div data-guest-row-bones className="flex h-9 w-full flex-none items-center border-b border-border bg-background px-3">
      <Bones label="" inline>
        <span className="flex items-center gap-3 text-[13px]">
          <Bone className="size-4 rounded-sm" />
          <Bone className="size-4 rounded-sm" />
          <span className="w-28">Normal text</span>
          <span className="w-24">Calibri</span>
          <Bone className="h-7 w-11 rounded-md" />
          <Bone className="size-4 rounded-sm" />
          <Bone className="size-4 rounded-sm" />
          <Bone className="size-4 rounded-sm" />
          <Bone className="size-4 rounded-sm" />
        </span>
      </Bones>
    </div>
  );
}
