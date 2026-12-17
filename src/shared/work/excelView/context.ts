import type { ImportResult } from 'work-kit/sheet/xlsx'
import type { ExcelContext, SheetPart } from './types'
import { elements, first, openPackage, parseRels, relsPath, XLSX_LIMITS } from './xml'

const MiB = 1024 * 1024

/** A second, read-only pass. Never unzip the whole workbook or keep a second cell grid. */
export function excelContext(data: Uint8Array, source: ImportResult): ExcelContext {
  const zip = openPackage(data, { ...XLSX_LIMITS, partBytes: 24 * MiB, totalBytes: 96 * MiB })
  const bytes = (part: string) => zip.read(part)
  const decoder = new TextDecoder()
  const cache = new Map<string, string>()
  let cached = 0
  function text(part: string): string | undefined {
    const hit = cache.get(part)
    if (hit !== undefined) return hit
    const raw = bytes(part)
    if (!raw) return undefined
    const xml = decoder.decode(raw)
    // Readers share small parts. Leave large sheets collectible between passes.
    if (xml.length <= 8 * MiB && cached + xml.length <= 16 * MiB) {
      cache.set(part, xml)
      cached += xml.length
    }
    return xml
  }
  let relationships = 0
  function rels(part: string) {
    const xml = text(relsPath(part))
    relationships += xml?.length ?? 0
    if ((xml && xml.length > 2 * MiB) || relationships > 8 * MiB) {
      throw new Error('Too many Excel relationships to display')
    }
    return parseRels(xml, part)
  }

  const root = [...rels('').values()].find(r => r.type === 'officeDocument' && !r.external)
  const workbook = root?.target ?? 'xl/workbook.xml'
  const tabs = first(text(workbook) ?? '', 'sheets')
  const links = rels(workbook)
  const ids = new Map(source.report.sheets.map(s => [s.name, s.id]))
  const seen = new Set<string>()
  const sheets: SheetPart[] = []
  for (const [index, tab] of elements(tabs?.inner ?? '', 'sheet', XLSX_LIMITS.sheets).entries()) {
    const rel = links.get(tab.attrs['r:id'] ?? '')
    if (!rel || rel.external || (rel.type !== 'worksheet' && rel.type !== 'chartsheet')) continue
    const part = rel.target
    if (seen.has(part)) continue
    seen.add(part)
    const name = tab.attrs.name ?? `Sheet${index + 1}`
    sheets.push({
      name, part, id: rel.type === 'worksheet' ? ids.get(name) : undefined,
      get xml() { return text(part) ?? '' },
      rels: rels(part)
    })
  }
  return { source, names: zip.names, sheets, text, bytes, rels }
}
