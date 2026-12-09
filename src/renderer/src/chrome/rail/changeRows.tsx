import { cn } from "@renderer/lib/cn";
import { Counts as DiffCounts } from "../../surfaces/transcript/Counts";
import { basename } from "../../lib/fs";

/* The pieces of a changed-file row the Changes section's two groups share
   (ChangesPanel's index rows, ChangesAgainst's rows against a target). */

/** `+n −n` in the diff colours; New for a file git has not seen, Deleted for one that is gone. */
export function Counts({ status, additions, deletions, className }: { status?: string; additions: number; deletions: number; className?: string }) {
  if (status === "untracked" || status === "added") return <span data-slot="counts" className={cn("font-sans text-muted-foreground", className)}>New</span>;
  if (status === "deleted") return <span data-slot="counts" className={cn("font-sans text-muted-foreground", className)}>Deleted</span>;
  return <DiffCounts added={additions} removed={deletions} className={cn("font-sans", className)} />;
}

/**
 * What tells a file apart from the other files of its list that share its name: the shortest part of its folder,
 * from either end, that none of them has at that end ("main" for src/main against src/renderer, "server" for
 * server/build/libs against proxy/build/libs). The end is tried first, at each length, as `workspaceHint` reads a
 * workspace. A file with no twin, or at the top of the checkout, gets none.
 */
export function folderHints(paths: readonly string[]): Map<string, string> {
  const folder = (path: string) => path.split("/").filter(Boolean).slice(0, -1);
  const byName = new Map<string, string[]>();
  for (const path of new Set(paths)) {
    const name = basename(path);
    byName.set(name, [...(byName.get(name) ?? []), path]);
  }
  const hints = new Map<string, string>();
  for (const twins of byName.values()) {
    if (twins.length < 2) continue;
    for (const path of twins) {
      const own = folder(path);
      const others = twins.filter((p) => p !== path).map(folder);
      const parts = (dirs: string[], n: number, end: boolean) => (end ? dirs.slice(-n) : dirs.slice(0, n)).join("/");
      for (let n = 1; n <= own.length; n++) {
        const end = parts(own, n, true);
        const start = parts(own, n, false);
        const hint = others.every((o) => parts(o, n, true) !== end) ? end : others.every((o) => parts(o, n, false) !== start) ? start : n === own.length ? end : null;
        if (hint !== null) {
          hints.set(path, hint);
          break;
        }
      }
    }
  }
  return hints;
}

/** A file's name alone; its place is the open control's name and tooltip, never on the row (DESIGN
 *  "Grounded text": no smaller face trails the name). Where two rows of one list share the name, the
 *  `hint` from `folderHints` follows it in the row's own 13px, muted, and gives way first. */
export function FileName({ relative, muted, hint }: { relative: string; muted?: boolean; hint?: string }) {
  return (
    <span className="flex h-5 min-w-0 items-baseline gap-1 text-[13px] leading-5">
      <span className={cn("min-w-0 truncate", muted ? "text-muted-foreground" : "text-foreground")}>{basename(relative)}</span>
      {hint ? (
        <span data-slot="file-folder" className="min-w-0 shrink-[1000] truncate text-muted-foreground">
          {hint}
        </span>
      ) : null}
    </span>
  );
}
