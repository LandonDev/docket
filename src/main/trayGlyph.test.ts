import { describe, expect, it } from 'vitest'
import { GLYPH_PT, glyphAlpha, glyphBitmap } from './trayGlyph'

const at = (g: { size: number; alpha: Uint8Array }, x: number, y: number): number => g.alpha[Math.floor(y * (g.size / GLYPH_PT)) * g.size + Math.floor(x * (g.size / GLYPH_PT))]

describe('the menu bar glyph', () => {
  it('is the slabs: ink at the slab’s middle, clear in the gaps and the corners', () => {
    const g = glyphAlpha(false, 2)
    expect(g.size).toBe(36)
    expect(at(g, 9, 5.8)).toBe(255)
    expect(at(g, 0.5, 0.5)).toBe(0)
    expect(at(g, 17.5, 17.5)).toBe(0)
    // under the slab's bottom point: a gap, a band, a gap, a band
    expect([10.6, 12.3, 13.8, 15.5].map((y) => at(g, 9, y))).toEqual([0, 255, 0, 255])
  })

  it('mirrors left to right', () => {
    const g = glyphAlpha(false, 2)
    for (let y = 0; y < g.size; y++) for (let x = 0; x < g.size / 2; x++) expect(g.alpha[y * g.size + x]).toBe(g.alpha[y * g.size + (g.size - 1 - x)])
  })

  it('changes only by its dot when a master needs him: a dot, and a clear ring around it', () => {
    const idle = glyphAlpha(false, 2)
    const needs = glyphAlpha(true, 2)
    expect(at(needs, 14.8, 3.6)).toBe(255)
    // where the slab was, just outside the dot: cut clear
    expect(at(idle, 11.8, 5.2)).toBe(255)
    expect(at(needs, 11.8, 5.2)).toBe(0)
    // far from the dot nothing moved
    for (let y = 20; y < 36; y++) for (let x = 0; x < 36; x++) expect(needs.alpha[y * 36 + x]).toBe(idle.alpha[y * 36 + x])
  })

  it('is black ink on clear as a bitmap, at one and two pixels a point', () => {
    for (const scale of [1, 2]) {
      const { size, buffer } = glyphBitmap(true, scale)
      expect(buffer.length).toBe(size * size * 4)
      for (let i = 0; i < buffer.length; i += 4) expect(buffer[i] + buffer[i + 1] + buffer[i + 2]).toBe(0)
      expect(buffer.some((_, i) => i % 4 === 3 && buffer[i] === 255)).toBe(true)
    }
  })
})
