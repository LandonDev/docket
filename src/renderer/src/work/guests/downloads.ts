import { guestTableOf } from "@shared/work/guestRoles";
import { defaultDownloads, downloadKindOf, downloadsFor, type GuestDownload, type GuestItemKind } from "@shared/work/guestDownloads";
import type { GuestLinkRow, GuestSource } from "./api";

/**
 * The Share sheet's part of a link's downloads (docs/agents/work-guests.md "Downloads"): what an item downloads as,
 * and his last choice per kind. Its own file, read by the Share sheet's chunk alone, out of the first paint.
 */

/** What a link's item downloads as, by its source: a document's or a sheet's formats; null for a project's, which takes none. */
export const downloadKindOfSource = (source: GuestSource | GuestLinkRow["source"]): GuestItemKind | null => {
  const table = source.at === "file" ? guestTableOf(source) : source.table;
  return table ? downloadKindOf(table) : null;
};

const KEPT_DOWNLOADS = (kind: GuestItemKind): string => `tc-share-downloads:${kind}`;

/**
 * The formats a new link of this kind starts with in the Share sheet: his last choice for the kind, else every format.
 * A Purdue workspace's link starts with none whatever he chose before (Purdue's data), until he turns them on for it.
 */
export function keptDownloads(kind: GuestItemKind, purdue: boolean): GuestDownload[] {
  if (purdue) return defaultDownloads(kind, "purdue");
  try {
    const kept = localStorage.getItem(KEPT_DOWNLOADS(kind));
    if (kept !== null) return downloadsFor(kind, JSON.parse(kept) as string[]);
  } catch {
    // nothing kept, or a browser that keeps nothing
  }
  return defaultDownloads(kind, null);
}

/** His choice for a link of this kind, kept for the next; a Purdue workspace's is not taken as his choice for other jobs. */
export function keepDownloads(kind: GuestItemKind, downloads: readonly GuestDownload[], purdue: boolean): void {
  if (purdue) return;
  try {
    localStorage.setItem(KEPT_DOWNLOADS(kind), JSON.stringify(downloads));
  } catch {
    // private browsing: nothing is kept
  }
}
