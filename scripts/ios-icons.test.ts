import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { drift, shapesOf, SWIFT, svgOf, swiftOf } from './gen-ios-icons'
import { allIcons, IOS_ICON_EXTRAS, IOS_ICONS, IOS_SYSTEM_SYMBOLS, swiftCase } from './lib/ios-icons'

/* The phone's glyphs are generated from the desktop's icon package (docs/IOS-DESIGN.md "Marks").
 * This holds the table whole and the generated files in step with it. */
const ROOT = resolve(import.meta.dirname, '..')

describe('the phone\'s glyph table (scripts/lib/ios-icons.ts)', () => {
  it('names a drawing the package has, or shapes of its own, for every glyph', () => {
    for (const [name, drawing] of allIcons()) {
      const shapes = shapesOf(drawing)
      expect(shapes.length, name).toBeGreaterThan(0)
      for (const [tag] of shapes) expect(['path', 'circle', 'rect'], `${name} draws a ${tag}`).toContain(tag)
    }
  })

  it('gives every glyph a Swift case of its own', () => {
    const cases = allIcons().map(([name]) => swiftCase(name))
    expect(new Set(cases).size).toBe(cases.length)
    expect(swiftCase('arrow.up.doc')).toBe('arrowUpDoc')
    expect(swiftCase('tc.kind.task-add')).toBe('tcKindTaskAdd')
    expect(swiftCase('repeat')).toBe('`repeat`')
  })

  it('keeps our own names apart from the old symbol names, and a system symbol out of both', () => {
    for (const name of Object.keys(IOS_ICON_EXTRAS)) expect(name.startsWith('tc.'), name).toBe(true)
    for (const name of Object.keys(IOS_ICONS)) expect(name.startsWith('tc.'), name).toBe(false)
    for (const name of Object.keys(IOS_SYSTEM_SYMBOLS)) expect(name in IOS_ICONS || name in IOS_ICON_EXTRAS, name).toBe(false)
  })

})

describe('the generated glyphs (scripts/gen-ios-icons.ts)', () => {
  it('refuses a drawing the package does not have', () => {
    expect(() => svgOf('NoSuchGlyphIcon')).toThrow(/has no NoSuchGlyphIcon/)
  })

  it('the tree holds exactly what the generator writes', () => {
    expect(existsSync(resolve(ROOT, SWIFT))).toBe(true)
    expect(readFileSync(resolve(ROOT, SWIFT), 'utf8')).toBe(swiftOf())
    expect(drift()).toEqual([])
  })
})
