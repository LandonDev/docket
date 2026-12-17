/**
 * Where Screens puts its stage and its list (docs/DESIGN.md "Computers"):
 * one computer has the stage, the list sits beside it on the right, or under
 * it when the page is narrow (the strip's old names, its widths unchanged). Pure, so the page and its test read the same numbers.
 * Sizes are CSS pixels.
 */

export interface Size {
  width: number;
  height: number;
}

/** The page's inset on every side. */
export const STAGE_INSET = 16;
/** Between the stage and the strip. */
export const STAGE_GAP = 16;
/** The strip's tiles are this wide, and no wider. */
export const STRIP_MIN = 176;
export const STRIP_MAX = 240;
/** Under this width the strip goes under the stage. */
export const STRIP_BELOW = 640;

export interface StageLayout {
  /** the room the stage's picture may fill, before its own shape is known */
  room: Size;
  /** where the other computers sit; `none` when the stage is alone */
  strip: "side" | "below" | "none";
  /** a strip tile's width on the side; under the stage the tiles share its width */
  stripWidth: number;
}

/**
 * The page's room for its computers (`page`, the area under the header, which is the stage's bar), and how many there
 * are. The picture has all of it, 16px in: no caption row takes a share.
 */
export function stageLayout(page: Size, count: number): StageLayout {
  const inner = { width: Math.max(0, page.width - STAGE_INSET * 2), height: Math.max(0, page.height - STAGE_INSET * 2) };
  if (count <= 1) return { room: inner, strip: "none", stripWidth: 0 };
  if (page.width < STRIP_BELOW) return { room: inner, strip: "below", stripWidth: 0 };
  const stripWidth = Math.round(Math.min(STRIP_MAX, Math.max(STRIP_MIN, inner.width * 0.18)));
  return { room: { width: Math.max(0, inner.width - stripWidth - STAGE_GAP), height: inner.height }, strip: "side", stripWidth };
}

/** A room with no width or height is not measured yet: the stage's picture takes the page's width, never a fit to nothing. */
export const roomKnown = (room: Size): boolean => room.width > 0 && room.height > 0;

/**
 * What a picture shows: a whole computer's screen (the Windows VM, a `vm:`
 * source) or one window (a Mac's, a PC's, the box's browser page).
 */
export type PictureKind = "screen" | "window";

export const pictureKind = (computer: string): PictureKind => (computer.startsWith("vm:") || computer.startsWith("screen:") ? "screen" : "window");

/** The least of its width a picture keeps when it is drawn at a whole scale of its stream's pixels. */
export const SNAP_KEEPS = 0.8;

/**
 * A picture's size in its room: its shape, as large as the room allows both
 * ways. `frame` is in the stream's pixels; `dpr` the screen's. Before the
 * frame is known the picture takes 16:10 at the room's size.
 *
 * A whole computer's screen fills its room: it is the computer, and full
 * screen is that screen on his. A window's picture is never drawn past twice
 * the stream's own pixels, so a small window stays small instead of turning
 * to blur, and grown past the stream's own pixels it is drawn at a whole
 * number of screen pixels to each of the stream's (1:1, 2:1) when that costs
 * at most a fifth of its width: a 1280 by 800 window in a room 1400 wide on a
 * 1x screen is drawn 1280 wide and sharp, not 1400 and soft.
 */
export function fitStage(room: Size, frame: Size | null, dpr: number, kind: PictureKind = "window"): Size {
  const shape = frame && frame.width > 0 && frame.height > 0 ? frame : { width: 16, height: 10 };
  const ratio = Math.max(1, dpr);
  let width = Math.min(room.width, (room.height * shape.width) / shape.height);
  if (frame && kind === "window") {
    width = Math.min(width, (frame.width / ratio) * 2);
    const scale = (width * ratio) / frame.width;
    const whole = Math.floor(scale + 1e-6);
    if (scale > 1 && whole >= 1 && whole / scale >= SNAP_KEEPS) width = (whole * frame.width) / ratio;
  }
  width = Math.max(0, Math.floor(width));
  return { width, height: Math.floor((width * shape.height) / shape.width) };
}

/**
 * Whether a picture `width` CSS pixels wide is drawn at a whole number of
 * screen pixels to each of the stream's, two or more (2:1, 3:1): then its
 * canvas is `image-rendering: pixelated`, each pixel doubled crisp as a plain
 * display shows it. At any other scale it stays smooth. Within one stream
 * pixel across the width counts as whole (the width is floored to a CSS pixel).
 */
export function drawnPixelated(width: number, frame: Size | null, dpr: number): boolean {
  if (!frame || frame.width <= 0 || width <= 0) return false;
  const scale = (width * Math.max(1, dpr)) / frame.width;
  const whole = Math.round(scale);
  return whole >= 2 && Math.abs(scale - whole) * frame.width < whole;
}

/** What the stage reads of a row: a computer's (`lastCallAt` null) never moves; a session ranks by when it acted. */
export interface StageCandidate {
  key: string;
  asking: boolean;
  lastCallAt: number | null;
}

export interface StageChoice {
  /** his press this visit */
  pick: string | null;
  /** the one on the stage before this render */
  kept: string | null;
  /** his pick remembered from before (lib/screens.ts) */
  remembered: string | null;
  /** the view is opening: only then does anything come to the stage by itself */
  opened: boolean;
  /**
   * the stage has stayed empty since the view opened and he has not stopped watching: his remembered computer whose
   * row came after the view settled (the Windows VM's state, a host's facts) still takes it
   */
  late?: boolean;
}

/**
 * Which row has the stage: his press this visit; else the one kept from before; else, as the view opens, a session
 * whose card waits, then his remembered pick while it is still listed, then the session that acted last; else none.
 * Nothing moves to the stage by itself while he watches: once open, a stage whose row went is empty. The one exception
 * is his own: a remembered computer (never a session) whose row arrives late takes a stage that has been empty since
 * the view opened (`late`).
 */
export function stageOf(rows: readonly StageCandidate[], choice: StageChoice): string | null {
  const listed = (key: string | null): key is string => !!key && rows.some((r) => r.key === key);
  if (listed(choice.pick)) return choice.pick;
  if (listed(choice.kept)) return choice.kept;
  if (!choice.opened) return choice.late && rows.some((r) => r.key === choice.remembered && r.lastCallAt === null) ? choice.remembered : null;
  const asking = rows.find((r) => r.asking);
  if (asking) return asking.key;
  if (listed(choice.remembered)) return choice.remembered;
  let last: StageCandidate | null = null;
  for (const r of rows) if (r.lastCallAt !== null && (!last || r.lastCallAt > (last.lastCallAt ?? 0))) last = r;
  return last?.key ?? null;
}
