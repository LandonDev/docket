import { useState } from "react";
import { PageReader, PageThumb, showPage } from "./page";

/** The page reader open on one page: `--props '{"pageId":"…"}'`. The frame's src is the stored page's usual URL. The stage is
 * the window, so the dialog sits at its real width and height. */
export function PageReaderPreview({ pageId = "page", title = "Build times" }: { pageId?: string; title?: string }) {
  useState(() => showPage({ environmentId: "local", sessionId: "preview", pageId, title, made: "Release notes, 8:20 AM", kit: false }));
  return (
    <div data-preview-stage="" className="h-screen w-screen bg-background">
      <PageReader />
    </div>
  );
}

/** Tiles as Resources draws them (Resources.tsx `Picture`): one per page id, at a tile's width. */
export function PageTilesPreview({ pageIds = ["page"], width = 280 }: { pageIds?: string[]; width?: number }) {
  return (
    <div className="flex flex-wrap gap-4 p-6">
      {pageIds.map((pageId) => (
        <div key={pageId} style={{ width }} className="pointer-events-none relative aspect-[16/10] overflow-hidden rounded-lg bg-(--stage) outline-1 -outline-offset-1 outline-(--image-outline)">
          <PageThumb environmentId="local" sessionId="preview" pageId={pageId} title={pageId} width={width} />
        </div>
      ))}
    </div>
  );
}
