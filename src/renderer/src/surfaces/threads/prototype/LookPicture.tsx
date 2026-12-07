import type { Look } from "@shared/looks";
import { Bone } from "../../../components/bones";
import { cn } from "../../../lib/cn";
import { useLookImage } from "../../../lib/looks";

/** A picture's edge (docs/DESIGN.md "Colour": `image-outline`, never themed). */
export const LOOK_OUTLINE = "outline outline-1 -outline-offset-1 outline-image-outline";

/**
 * One look's picture in the box its caller gives it: the small copy first,
 * the picture itself over it once it has crossed the link, whole and never
 * cropped (a look is judged by all of it). While it is on its way the box
 * is one bone; a look that only runs live, or whose picture is gone, says
 * so in one muted line. `small` draws the small copy alone (a strip, a
 * board row).
 */
export function LookPicture({
  environmentId,
  look,
  small = false,
  onSize,
  className,
}: {
  environmentId: string;
  look: Pick<Look, "title" | "picture" | "thumb" | "url">;
  small?: boolean;
  /** The picture's own size once it is drawn, for a frame that takes its shape and the host could not say it. */
  onSize?: (width: number, height: number) => void;
  className?: string;
}) {
  const path = small ? (look.thumb ?? look.picture) : look.picture;
  const image = useLookImage(environmentId, path, small ? undefined : look.thumb);
  if (image.src) {
    return (
      <img
        src={image.src}
        alt={look.title}
        draggable={false}
        onLoad={onSize ? (event) => onSize(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight) : undefined}
        className={cn("block size-full object-contain", className)}
      />
    );
  }
  if (image.state === "loading") return <Bone width="100%" height="100%" className={className} />;
  // No picture to draw: the look runs live only, or its file is gone with the thread's attachments.
  return small ? null : (
    <span className={cn("grid size-full place-items-center px-3 text-center text-xs text-muted-foreground", className)}>
      {look.picture ? "Picture unavailable" : "Runs live"}
    </span>
  );
}
