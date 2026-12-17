import { OFFICE_THEME, type OfficeTheme } from 'work-kit/format/theme'
import type { ExcelItem, ExcelReader } from './types'
import type { Visuals } from './visualsCommon'
import { cellImages } from './visualsImages'
import { drawings } from './visualsShapes'
import { sparklines } from './visualsSparklines'

/** Workbook-wide limits include repeated references to the same image or range. */
export const readVisuals: ExcelReader = (ctx) => {
  const items: ExcelItem[] = []
  let bytes = 12 * 1024 * 1024
  const state: Visuals = {
    ctx,
    theme: (ctx.source.workbook.custom?.theme as OfficeTheme | undefined) ?? OFFICE_THEME,
    remaining: 2000,
    drawingBytes: 8 * 1024 * 1024,
    points: 50000,
    pixels: 32000000,
    media: 8 * 1024 * 1024,
    emit(item) {
      if (!this.remaining) return
      bytes -= item.src?.length ?? 0
      if (bytes < 0) {
        this.remaining = 0
        return
      }
      this.remaining--
      items.push(item)
    }
  }
  let images: ReturnType<typeof cellImages> | null = null
  for (const sheet of ctx.sheets) {
    if (!state.remaining) break
    const xml = sheet.xml
    if (xml.includes('drawing')) drawings(state, sheet, xml)
    if (/\svm\s*=/.test(xml)) {
      if (images === null) images = cellImages(state)
      images?.(sheet, xml)
    }
    if (xml.includes('sparklineGroup')) sparklines(state, sheet, xml)
  }
  if (!state.remaining)
    items.push({
      kind: 'warning',
      limited: true,
      label: 'Reached the display limit for drawings, cell images and sparklines.'
    })
  return items
}
