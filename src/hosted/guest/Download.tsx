import { useState } from "react";
import { DOWNLOAD_NAMES, DOWNLOADS_OF, type GuestDownload } from "@shared/work/guestDownloads";
import { BusyLabel, Button } from "@renderer/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@renderer/components/ui/dropdown-menu";
import { StatusMark } from "@renderer/components/ui/status";
import { X } from "@renderer/chrome/icons";
import { Download as DownloadGlyph } from "@renderer/work/icons";
import { DownloadFailed, OpenFailed, type Session } from "./session";

/**
 * Download on the guest's page (docs/agents/work-guests.md "Downloads"): a ghost verb in the page's line, drawn only
 * where the link allows a format, its menu the formats the link allows for the item's kind. The host makes the file
 * from the item as it stands; meanwhile the glyph is the spinner in its place. A refusal is said in the page's own
 * line under the header (`DownloadFailed` words), and a link the host says is gone ends the page.
 */

/** A row's words: the format by its name, with the extension a file manager will show. */
export const formatLabel = (f: GuestDownload, kind: "doc" | "sheet"): string => (f === "csv" && kind === "sheet" ? "CSV of this sheet" : f === "pdf" ? "PDF" : `${DOWNLOAD_NAMES[f]} (.${f})`);

/** Hands a file to the browser to save, under its name. */
export function saveFile(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
  // Long enough for the browser to have taken the bytes.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function DownloadButton({
  session,
  kind,
  allowed,
  sheet,
  onFailed,
  onOff,
  onGone,
}: {
  session: Session;
  kind: "doc" | "sheet";
  allowed: readonly GuestDownload[];
  /** the sheet the page shows, for a CSV */
  sheet?: () => string | null;
  /** a refusal in the host's words; null as a new try starts */
  onFailed(words: string | null): void;
  /** the link no longer allows downloads: the control goes */
  onOff(): void;
  onGone(): void;
}) {
  const [busy, setBusy] = useState(false);
  const formats = DOWNLOADS_OF[kind].filter((f) => allowed.includes(f));
  if (!formats.length) return null;
  const pick = async (format: GuestDownload): Promise<void> => {
    if (busy) return;
    setBusy(true);
    onFailed(null);
    try {
      const { name, blob } = await session.download(format, (format === "csv" && sheet?.()) || undefined);
      saveFile(name, blob);
    } catch (err) {
      if (err instanceof OpenFailed && err.why === "gone") return onGone();
      if (err instanceof DownloadFailed && err.off) onOff();
      onFailed(err instanceof Error && err.message ? err.message : "The file could not be made right now. Try again in a minute.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button data-guest-download="" variant="ghost" size="xs" aria-busy={busy || undefined} aria-label={busy ? "Preparing the download" : "Download"} className="text-muted-foreground" />}
      >
        {/* The spinner takes the glyph's place while the host makes the file, so the button keeps its width. */}
        {busy ? <BusyLabel busy label="" /> : <DownloadGlyph />}
        <span className="hidden sm:inline">Download</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        {formats.map((f) => (
          <DropdownMenuItem key={f} data-download-format={f} disabled={busy} onClick={() => void pick(f)}>
            {formatLabel(f, kind)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A download the host refused: the page's own line under the header, the failed mark and why, until it is closed or the next try. */
export function DownloadLine({ words, onClose }: { words: string; onClose(): void }) {
  return (
    <div role="alert" data-download-failed="" className="flex min-h-8 min-w-0 shrink-0 items-center gap-2 border-b border-border px-3 py-1 text-[13px] leading-5">
      <StatusMark state="failed" word="Download failed" detail={words} className="min-w-0 flex-1" />
      <Button variant="ghost" size="icon-xs" aria-label="Close" className="text-muted-foreground" onClick={onClose}>
        <X />
      </Button>
    </div>
  );
}
