import type { DigestLooks } from "@shared/looks";
import { cn } from "../../../lib/cn";
import { LOOK_OUTLINE, LookPicture } from "./LookPicture";

/**
 * A prototype's looks on its row of a master's board (the digest's `looks`,
 * boardDigest.ts): the newest round as small pictures, four at most. The
 * row's own line asks for the pick and names only the looks the strip leaves
 * out ("Pick a look, 3 more in the thread", rowBody.ts `pickWords`); this is what he sees
 * without opening the thread. Drawn by nothing but a board row; it takes no press of its own,
 * so the row's press opens the thread.
 */
export function LookStrip({ environmentId, looks, className }: { environmentId: string; looks: DigestLooks; className?: string }) {
  return (
    <div data-look-strip className={cn("flex min-w-0 items-center gap-1", className)}>
      {looks.thumbs.map((look) => (
        <span key={look.id} className={cn("block h-8 w-[3.25rem] shrink-0 overflow-hidden rounded-sm bg-(--stage)", LOOK_OUTLINE)}>
          {look.thumb ? <LookPicture environmentId={environmentId} look={{ title: look.title, thumb: look.thumb }} small /> : null}
        </span>
      ))}
    </div>
  );
}
