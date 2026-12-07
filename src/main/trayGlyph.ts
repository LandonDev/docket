/**
 * The menu bar item's glyph (docs/agents/menu-bar-masters.md): Docket's
 * slabs as a template image, and the same with a dot while a master needs
 * him. Drawn here, in code, so a code-only update carries it: a picture in
 * the bundle's resources would need a signed release.
 *
 * On an 18 pt square: the top slab as a rhombus, the two under it as bands
 * parallel to its lower edges. The dot sits on the top right corner with a
 * clear ring around it, so it reads at one size in both menu bar colours.
 */
export const GLYPH_PT = 18

type Point = readonly [number, number]

const HALF_W = 7.5
const HALF_H = 4
const CX = 9
/** the slab's top, so the three sit centred on the square */
const TOP = 1.8
const GAP = 1.8
const BAND = 1.4

const slab: Point[] = [
  [CX, TOP],
  [CX + HALF_W, TOP + HALF_H],
  [CX, TOP + 2 * HALF_H],
  [CX - HALF_W, TOP + HALF_H]
]

/** A band under the slab: its lower edges, moved down by `y`. */
const band = (y: number): Point[] => [
  [CX - HALF_W, TOP + HALF_H + y],
  [CX, TOP + 2 * HALF_H + y],
  [CX + HALF_W, TOP + HALF_H + y],
  [CX + HALF_W, TOP + HALF_H + y + BAND],
  [CX, TOP + 2 * HALF_H + y + BAND],
  [CX - HALF_W, TOP + HALF_H + y + BAND]
]

const SHAPES: Point[][] = [slab, band(GAP), band(2 * GAP + BAND)]

const DOT: { at: Point; r: number; ring: number } = { at: [14.8, 3.6], r: 2.8, ring: 1.2 }

function inside(shape: Point[], x: number, y: number): boolean {
  let hit = false
  for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) {
    const [xi, yi] = shape[i]
    const [xj, yj] = shape[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

function inked(x: number, y: number, needs: boolean): boolean {
  if (needs) {
    const d = Math.hypot(x - DOT.at[0], y - DOT.at[1])
    if (d <= DOT.r) return true
    if (d <= DOT.r + DOT.ring) return false
  }
  return SHAPES.some((shape) => inside(shape, x, y))
}

const SAMPLES = 4

/** The glyph's coverage, one byte a pixel, at `scale` pixels a point. */
export function glyphAlpha(needs: boolean, scale: number): { size: number; alpha: Uint8Array } {
  const size = GLYPH_PT * scale
  const alpha = new Uint8Array(size * size)
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let hits = 0
      for (let sy = 0; sy < SAMPLES; sy++)
        for (let sx = 0; sx < SAMPLES; sx++) if (inked((px + (sx + 0.5) / SAMPLES) / scale, (py + (sy + 0.5) / SAMPLES) / scale, needs)) hits++
      alpha[py * size + px] = Math.round((hits * 255) / (SAMPLES * SAMPLES))
    }
  }
  return { size, alpha }
}

/** The glyph as the bitmap Electron's nativeImage takes: black, premultiplied BGRA. */
export function glyphBitmap(needs: boolean, scale: number): { size: number; buffer: Buffer } {
  const { size, alpha } = glyphAlpha(needs, scale)
  const buffer = Buffer.alloc(size * size * 4)
  for (let i = 0; i < alpha.length; i++) buffer[i * 4 + 3] = alpha[i]
  return { size, buffer }
}
