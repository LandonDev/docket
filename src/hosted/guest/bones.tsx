import { createElement } from "react";
import { Bone, Bones } from "@renderer/components/bones";
import { Button } from "@renderer/components/ui/button";
import { Download as DownloadGlyph, Doc } from "@renderer/work/icons";
import { DocTextBones, FormatRowBones } from "@renderer/work/canvas/ItemBones";
import { SheetBones } from "@renderer/work/sheets/bones";

/**
 * The guest's page while it loads (docs/agents/loading-bones.md "The guest's page"): its own line and its own body,
 * drawn from a sample by Skullet, in the places the link's page lands. Which body, and which parts of the line, the
 * page's marks on `<html>` say (`marksOf`): the browser's memory of the link sets them before the first paint
 * (public/scheme.js), the link's answer once it comes (GuestApp). So one drawing serves the HTML's own first paint
 * (index.html holds it, rendered from this file: firstPaint.dom.test.tsx), the wait for the link, the wait for the
 * editor's code and the wait for a document's live copy, and none of them moves a pixel when the next one comes.
 */

/** What the page knows of a link before it opens: from this browser's memory of it, or from the link's answer. */
export interface Marks {
  kind?: "doc" | "sheet" | "project" | undefined;
  role?: "view" | "comment" | "edit" | undefined;
  /** the link allows a download of some format */
  download?: boolean | undefined;
  /** the document has no comments for the page to reach (`Opened.comments` false) */
  noComments?: boolean | undefined;
  /** the phone's frame: no line of the page's own */
  bare?: boolean | undefined;
  /** the link has opened: the page's own line is drawn, and the HTML's bones show it through (guest.css) */
  opened?: boolean | undefined;
}

/** The marks as `<html>` attributes. public/scheme.js writes the same ones from the browser's memory (scheme.test.ts). */
export function marksOf(m: Marks): Record<string, string | null> {
  return {
    "data-guest-kind": m.kind ?? null,
    "data-guest-role": m.role ?? null,
    "data-guest-download": m.download ? "" : null,
    "data-guest-margin": m.role === "view" || m.noComments ? "none" : null,
    "data-guest-chrome": m.bare ? "none" : null,
    "data-guest-opened": m.opened ? "" : null,
  };
}

/** Sets the page's marks on `<html>`. */
export function markPage(m: Marks, root: HTMLElement = document.documentElement): void {
  for (const [name, value] of Object.entries(marksOf(m))) {
    if (value === null) root.removeAttribute(name);
    else root.setAttribute(name, value);
  }
}

/** The line's words while the link opens: a title's length, a name, the access line. Nobody reads them. */
const SAMPLE = { title: "Spring league schedule", owner: "Sample Owner", can: "Can edit", until: "until Dec 17" };

/** The page's own line in bones: the glyph, a title, whose it is, what the link lets this person do, Download where it may, their face. */
export function HeaderBones() {
  return (
    <header data-guest-header-bones className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4 text-[13px]">
      <Bones label="" className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-muted-foreground">{createElement(Doc, { className: "size-3.5" })}</span>
          <span className="min-w-0 truncate text-sm font-semibold">{SAMPLE.title}</span>
          <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{SAMPLE.owner}</span>
          <span className="ms-auto flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
            <span className="hidden sm:inline">{SAMPLE.can}</span>
            <span className="hidden tabular-nums sm:inline">{SAMPLE.until}</span>
            {/* Download's own press, at rest: drawn only where the link allows one (guest.css reads the mark). */}
            <span data-guest-bones-download className="contents">
              <Button variant="ghost" size="xs" tabIndex={-1} className="text-muted-foreground">
                <DownloadGlyph />
                <span className="hidden sm:inline">Download</span>
              </Button>
            </span>
            <Bone className="size-5 rounded-full" />
          </span>
        </span>
      </Bones>
    </header>
  );
}

/**
 * A document's text while it comes: its paragraphs at the page's own measure, in the column the editor lays out (a
 * margin beside it for comments where the link has them and the window is wide: guest.css), under the format row's
 * place for an Edit link (guest.css again).
 */
export function DocBodyBones() {
  return (
    <div data-guest-doc-bones className="flex flex-col">
      <FormatRowBones />
      <div className="mx-auto w-full max-w-(--doc-column) min-w-0 px-4 pt-6 pb-10 sm:px-8">
        <div className="pr-(--doc-margin)">
          <DocTextBones />
        </div>
      </div>
    </div>
  );
}

/**
 * The whole page while it opens: its line (none in the phone's frame) and the body of the link's kind, a document's
 * or a sheet's; a project draws its own once its code is in. The HTML's first paint is this, unchanged.
 */
export function GuestPageBones() {
  return (
    <div data-guest-page-bones className="flex h-dvh flex-col bg-background text-foreground">
      <HeaderBones />
      <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <GuestBodyBones />
      </main>
    </div>
  );
}

/** The body of the link's kind (guest.css shows the one the page's marks name): a document's, or a sheet's with its format row for an Edit link. */
export function GuestBodyBones() {
  return (
    <>
      <div data-guest-bones-of="doc" className="flex min-h-0 flex-1 flex-col">
        <DocBodyBones />
      </div>
      <div data-guest-bones-of="sheet" className="flex min-h-0 flex-1 flex-col">
        <SheetBones row />
      </div>
    </>
  );
}
