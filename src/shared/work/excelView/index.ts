import type { ImportResult } from 'work-kit/sheet/xlsx'
import { excelContext } from './context'
import { readControls } from './controls'
import { readVisuals } from './visuals'
import { readAnalysis } from './analysis'
import { readLayout } from './layout'
import type { ExcelItem, ExcelReader } from './types'

const readers: [string, ExcelReader][] = [
  ['form controls', readControls],
  ['drawings and sparklines', readVisuals],
  ['charts and workbook data', readAnalysis],
  ['layout and links', readLayout]
]

const warning = (label: string, sheet?: string): ExcelItem => ({ kind: 'warning', label, sheet, limited: true })

// Some gaps in the grid have no separate reader. Never pass through raw part names,
// parser errors or relationship targets from the package.
export const SHEET_PROTECTION_NOTICE = 'Check sheet protection in Excel.'
const gaps: Record<string, string> = {
  sheetProtection: SHEET_PROTECTION_NOTICE,
  sheetsSharingAPart: 'Excel sheets share the same data. Some tabs are missing.',
  sharedFormulaFollowersBeforeMaster: 'Some shared formulas are missing.'
}

/** Once per import, on the sheet worker or the window's decode worker. An unreadable
 * object must neither stop the other readers nor turn an unknown answer into a blank. */
export function readExcelView(bytes: Uint8Array, source: ImportResult): ExcelItem[] {
  const items: ExcelItem[] = []
  try {
    const context = excelContext(bytes, source)
    // The cell importer can keep an empty tab when its worksheet part is missing.
    const parts = new Set(context.names)
    const available = new Set(context.sheets.filter(s => parts.has(s.part)).map(s => s.id))
    for (const tab of source.report.sheets) {
      if (!available.has(tab.id)) items.push(warning('Could not check this sheet for saved cells or controls.', tab.name))
    }
    for (const [name, read] of readers) {
      try {
        for (const item of read(context)) items.push(item)
      } catch {
        items.push(warning(`Could not read all Excel ${name}.`))
      }
    }
  } catch {
    items.push(warning('Could not check this workbook for saved controls and other Excel details.'))
  }
  for (const { kind, where } of source.report.unsupported) {
    if (Object.hasOwn(gaps, kind)) items.push(warning(gaps[kind], where))
  }
  if (source.objects.warnings.length) items.push(warning('Some Excel charts or pictures may be incomplete.'))
  return items
}
