import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ASSETS, drift, outputs, shapesOf, SWIFT, svgOf, swiftOf } from './gen-ios-icons'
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

  it('draws a thing the way the desktop does', () => {
    // surfaces/threads/threadTypes.ts, components/ui/status.tsx, work/icons.tsx
    expect(IOS_ICONS['bubble.left']).toBe('Comment01Icon')
    expect(IOS_ICONS.map).toBe('MapsIcon')
    expect(IOS_ICONS['flag.checkered']).toBe('MilestoneIcon')
    expect(IOS_ICONS.checklist).toBe('CheckListIcon')
    expect(IOS_ICON_EXTRAS['tc.type.orchestrate']).toBe('GitForkIcon')
    expect(IOS_ICONS.binoculars).toBe('Telescope01Icon')
    expect(IOS_ICONS['exclamationmark.circle']).toBe('AlertCircleIcon')
    expect(IOS_ICONS['circle.dashed']).toBe('CircleDashedIcon')
    expect(IOS_ICONS.envelope).toBe('Mail01Icon')
  })
})

describe('the generated glyphs (scripts/gen-ios-icons.ts)', () => {
  it('writes a template SVG: the 24 grid, literal paint, no currentColor, no key', () => {
    const svg = svgOf('Tick02Icon')
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none">')
    expect(svg).toContain('stroke="#000"')
    expect(svg).toContain('stroke-width="1.5"')
    expect(svg).not.toMatch(/currentColor|key=|strokeWidth/)
    expect(svgOf(IOS_ICONS['circle.fill'])).toContain('fill="#000"')
  })

  it('refuses a drawing the package does not have', () => {
    expect(() => svgOf('NoSuchGlyphIcon')).toThrow(/has no NoSuchGlyphIcon/)
  })

  it('gives every Icon case an image set, a template that keeps its vector', () => {
    const files = outputs()
    for (const [name] of allIcons()) {
      expect(files.has(`${ASSETS}/${name}.imageset/icon.svg`), name).toBe(true)
      const set = JSON.parse(files.get(`${ASSETS}/${name}.imageset/Contents.json`)!)
      expect(set.properties).toEqual({ 'preserves-vector-representation': true, 'template-rendering-intent': 'template' })
    }
    const swift = swiftOf()
    for (const [name] of allIcons()) expect(swift).toContain(`case ${swiftCase(name)} = "${name}"`)
  })

  it('the enum resolves a name that arrives as data, with a fallback for one it does not know', () => {
    expect(swiftOf()).toContain('init(named name: String, fallback: Icon = .circle) {\n        self = Icon(rawValue: name) ?? fallback')
  })

  it('the tree holds exactly what the generator writes', () => {
    expect(existsSync(resolve(ROOT, SWIFT))).toBe(true)
    expect(readFileSync(resolve(ROOT, SWIFT), 'utf8')).toBe(swiftOf())
    expect(drift()).toEqual([])
  })
})
