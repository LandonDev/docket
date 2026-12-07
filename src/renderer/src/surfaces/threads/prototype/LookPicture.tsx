import type { Look } from "@shared/looks";
import { Bone } from "../../../components/bones";
import { cn } from "../../../lib/cn";
import { useLookImage, type LookImage } from "../../../lib/looks";

/** A picture's edge (docs/DESIGN.md "Colour": `image-outline`, never themed). */
export const LOOK_OUTLINE = "outline outline-1 -outline-offset-1 outline-image-outline";

/**
 * One look's picture in the box its caller gives it: the small copy first,
 * the picture itself over it once it has crossed the link, whole and never
 * cropped (a look is judged by all of it). While it is on its way the box
 * is one bone; a picture that is gone, or that came as no picture, says so
 * in one muted line. `small` draws the small copy alone (a strip, a board
 * row). A caller that needs the read's outcome too (a press that opens the
 * picture) reads it itself and passes it as `image`.
 */
export function LookPicture({
  environmentId,
  look,
  small = false,
  onSize,
  className,
}: {
  environmentId: string;
  look: Pick<Look, "title" | "picture" | "thumb">;
  small?: boolean;
  /** The picture's own size once it is drawn, for a frame that takes its shape and the host could not say it. */
  onSize?: (width: number, height: number) => void;
  className?: string;
}) {
  const path = small ? (look.thumb ?? look.picture) : look.picture;
  const image = useLookImage(environmentId, path, small ? undefined : look.thumb);
  return <LookImageBox image={image} title={look.title} small={small} onSize={onSize} className={className} />;
}

/** A read picture, drawn (`useLookImage`). */
export function LookImageBox({
  image,
  title,
  small = false,
  onSize,
  className,
}: {
  image: LookImage;
  title: string;
  small?: boolean;
  onSize?: (width: number, height: number) => void;
  className?: string;
}) {
  if (image.src) {
    return (
      <img
        src={image.src}
        alt={title}
        draggable={false}
        onLoad={onSize ? (event) => onSize(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight) : undefined}
        onError={image.fail}
        className={cn("block size-full object-contain", className)}
      />
    );
  }
  if (image.state === "loading") return <Bone width="100%" height="100%" className={className} />;
  // No picture to draw: its file is gone with the thread's attachments, or it was no picture.
  return small ? null : <span className={cn("grid size-full place-items-center px-3 text-center text-xs text-muted-foreground", className)}>Picture unavailable</span>;
}
