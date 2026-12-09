/**
 * Each editor's own shape while it loads (kind.ts `bones`, docs/agents/loading-bones.md "The editors"): the pane draws
 * it while the kind's code comes, while a fetched file's bytes come and while a read is asked again, so the body's own
 * first wait (the same drawing) follows it with nothing moving.
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { CanvasItem } from "@shared/work";
import { FetchState } from "./FetchState";
import { CANVAS } from "./registry";

afterEach(cleanup);

const item = (kind: CanvasItem["kind"], at: CanvasItem["source"]["at"] = "file") => ({ id: "sample:1", kind, title: "Budget", source: { at } }) as unknown as CanvasItem;

describe("an editor's bones", () => {
  it("are the sheet's grid, the deck's stage and strip, and the PDF's page, each drawn by Skullet", () => {
    const shapes = { sheet: "[data-sheet-bones]", slides: "[data-slides-skeleton]", pdf: "[data-pdf-bones]" } as const;
    for (const [kind, shape] of Object.entries(shapes)) {
      const { container } = render(<>{CANVAS[kind as keyof typeof shapes].bones!(item(kind as CanvasItem["kind"]))}</>);
      expect(container.querySelector(shape), kind).not.toBeNull();
      expect(container.querySelector("[skullet-loading]"), kind).not.toBeNull();
      expect(container.querySelector("[data-slot=skeleton], .animate-pulse"), kind).toBeNull();
      cleanup();
    }
  });

  it("hold the sheet's format row, and the deck's for a file he can edit", () => {
    const sheet = render(<>{CANVAS.sheet.bones!(null)}</>).container;
    expect(sheet.querySelector("[data-format-row-bone]")).not.toBeNull();
    cleanup();
    expect(render(<>{CANVAS.slides.bones!(item("slides", "file"))}</>).container.querySelector("[data-slides-skeleton-row]")).not.toBeNull();
    cleanup();
    expect(render(<>{CANVAS.slides.bones!(item("slides", "mail"))}</>).container.querySelector("[data-slides-skeleton-row]")).toBeNull();
  });

  it("wait the deck's slide on paper from the first frame, as the PDF's page and the stage's own wait do (R1-O4)", () => {
    const { container } = render(<>{CANVAS.slides.bones!(item("slides"))}</>);
    const slide = container.querySelector("[data-slides-skeleton-stage] [data-slides-skeleton-slide]")!;
    expect(slide.className.split(/\s+/)).toContain("bg-(--paper)");
    expect(slide.querySelector('[data-region][data-bones-on="paper"] [data-paper-bones="slide"]')).not.toBeNull();
    expect(container.querySelector('[data-slides-skeleton-stage] [data-bones-on="stage"]')).toBeNull();
  });

  it("are a document's where a kind has none of its own", () => {
    expect(CANVAS.document.bones).toBeUndefined();
  });
});

describe("a fetched file on its way", () => {
  const fetching = { phase: "fetching", received: 3 * 1024 * 1024, total: 10 * 1024 * 1024 } as const;

  it("draws its kind's bones, how much has come in the place the kind gives it", () => {
    const { container } = render(<FetchState fetch={fetching} kind="sheet" name="Budget.xlsx" onRetry={() => {}} bones={(progress) => CANVAS.sheet.bones!(null, progress)} />);
    expect(container.querySelector("[data-sheet-bones]")).not.toBeNull();
    // A sheet's: in its formula bar.
    const bar = container.querySelector("[data-fetch-progress]")!;
    expect(bar).not.toBeNull();
    expect(bar.closest("[skullet-loading]")).toBeNull();
    expect(container.querySelector('[aria-label="Getting Budget.xlsx"]')).not.toBeNull();
  });

  it("draws a document's, the progress its first line, where the kind has none", () => {
    const { container } = render(<FetchState fetch={fetching} kind="document" name="Notes.docx" onRetry={() => {}} />);
    expect(container.querySelector("[data-item-bones] [data-fetch-progress]")).not.toBeNull();
  });
});
