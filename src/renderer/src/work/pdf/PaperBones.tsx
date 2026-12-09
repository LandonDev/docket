import type { ReactNode } from "react";
import { Bones } from "../../components/bones";

/** The faint fill of a thumbnail not yet drawn: the paper's ink at a low mix, over the whole small sheet. */
export const PAPER_FAINT = "bg-[color-mix(in_srgb,var(--paper-ink)_4%,transparent)]";

/*
 * A page's sample words: nobody reads them. Their lengths give a title and three paragraphs, whose last lines end
 * short, as `PageSkeleton` (PdfCanvas.tsx) draws a page at its own size. The type is set in `cqw`, a share of the
 * sheet's width, so a sheet of any size wraps them into the same lines.
 */
export const SAMPLE_PAGE_TITLE = "Summary of the season";
export const SAMPLE_PAGE = [
  "The first part covers what was planned for the spring term and what took place instead, with the dates moved, the rooms that changed hands and the costs that came in over the budget set in the autumn.",
  "The second part sets out who led each event, how many came to it and what they said about it afterwards, so the next term can keep what worked.",
  "The last part lists what is still open, who owns each item, and when each one is due back to the office.",
];
const SAMPLE_SLIDE = { title: "Quarterly review", subtitle: "Plans for spring" };
/** A title slide's words, tall in `cqw`: the title's line (6.4 × 1.1), the gap (2.4) and the subtitle's (4 × 1.1). */
/** A slide's usual proportion, where the caller does not know its own. */
const WIDE = 16 / 9;
const SLIDE_WORDS_CQW = 6.4 * 1.1 + 2.4 + 4 * 1.1;

/**
 * The bones of a sheet of paper not yet drawn, laid over the sheet at its own size and proportion, so the picture
 * takes their place without moving: a page's title and paragraphs (a PDF's page), or a slide's title and subtitle,
 * centred as a title slide is. Drawn by Skullet from sample words on the paper's own ground (docs/agents/loading-bones.md).
 */
export function PaperBones({ shape, aspect = WIDE, label = "" }: { shape: "page" | "slide"; /** A slide's width over its height. */ aspect?: number; /** what a reader hears while it waits, where the sheet is the whole wait */ label?: string }) {
  return (
    <Bones label={label} on="paper" className="absolute inset-0 @container">
      {shape === "slide" ? (
        // Centred by its top inset, worked from the sheet's proportion: Skullet measures a drawing in flow, as tall as its words.
        <div data-paper-bones="slide" className="flex w-full flex-col items-center gap-[2.4cqw] whitespace-nowrap text-(--paper-ink)" style={{ paddingTop: `${Math.max(0, (100 / aspect - SLIDE_WORDS_CQW) / 2)}cqw` }}>
          <p className="text-[6.4cqw] leading-[1.1] font-semibold">{SAMPLE_SLIDE.title}</p>
          <p className="text-[4cqw] leading-[1.1]">{SAMPLE_SLIDE.subtitle}</p>
        </div>
      ) : (
        <div data-paper-bones="page" className="flex w-full flex-col gap-[2.6cqw] px-[9%] pt-[9cqw] text-(--paper-ink)">
          <p className="self-center text-[3.3cqw] leading-[1.3] font-semibold">{SAMPLE_PAGE_TITLE}</p>
          {SAMPLE_PAGE.map((words) => (
            <p key={words} className="text-[2.6cqw] leading-[4.1cqw]">
              {words}
            </p>
          ))}
        </div>
      )}
    </Bones>
  );
}

/**
 * Loading: the page's own shape, on the paper's own side inset (layout.ts `sideInset`: 24px, 12px under 640px). The
 * sheet is paper from the first wait, in both themes, with the paper's bones (`PaperBones`), so it never turns from a
 * dark card to a white page as the page lands (docs/DESIGN.md "Loading and empty states"). A fetch's progress stands
 * in the first line's place, in the paper's own second ink.
 */
export function PageSkeleton({ progress = null }: { progress?: ReactNode }) {
  return (
    <div className="@container flex min-h-0 flex-1 bg-(--stage)">
      <div data-pdf-bones className="flex min-w-0 flex-1 justify-center px-6 pt-4 @max-[640px]:px-3">
        <div className="w-[440px] max-w-full self-start">
          <div data-pdf-bones-sheet className="relative aspect-[440/569] w-full bg-(--paper) outline-1 outline-(--image-outline)">
            <PaperBones shape="page" label="Loading" />
            {/* A file fetched from another computer: how much has come, in the first line's place. */}
            {progress ? <div className="relative px-[9%] pt-[4%] text-(--paper-ink-2) [&_.text-muted-foreground]:text-(--paper-ink-2)">{progress}</div> : null}
          </div>
        </div>
      </div>
    </div>
  );
}
