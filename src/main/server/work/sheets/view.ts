import { z } from 'zod'
import type { SheetMutationJson } from '@shared/contract-work-sheets'

/** How many rows and columns a freeze may hold: past these the sheet would be all frozen part. */
export const FREEZE_MAX = { rows: 100, columns: 26 }

/** `sheet_view`'s ask: the rows frozen at the top and the columns at the left of one tab; 0 and 0 unfreezes. */
export const ViewAskSchema = z.object({
  freeze: z.object({
    rows: z.number().int().min(0).max(FREEZE_MAX.rows).describe('Rows kept at the top while the rest scrolls: 1 for a header row, 0 for none.'),
    columns: z.number().int().min(0).max(FREEZE_MAX.columns).describe('Columns kept at the left: 1 for a first column of names, 0 for none.')
  }),
  sheet: z.string().max(200).optional().describe("The tab's name; the first tab when left out.")
})
export type ViewAsk = z.infer<typeof ViewAskSchema>

/** The tab a view ask names: by its name, else the first. Throws the words the agent reads. */
export function viewTab<T extends { id: string; name: string }>(ask: ViewAsk, sheets: readonly T[]): T {
  const tab = ask.sheet === undefined ? sheets[0] : sheets.find((x) => x.name === ask.sheet)
  if (!tab) throw new Error(ask.sheet === undefined ? 'The workbook has no sheets.' : `There is no sheet named ${ask.sheet}.`)
  return tab
}

/** A freeze in his words: "The top row and the first column frozen on Roster". */
export function viewWords(ask: ViewAsk, tab: string): string {
  const { rows, columns } = ask.freeze
  const on = tab ? ` on ${tab}` : ''
  if (!rows && !columns) return `Nothing frozen${on}`
  const parts = [rows === 1 ? 'the top row' : rows ? `the top ${rows} rows` : '', columns === 1 ? 'the first column' : columns ? `the first ${columns} columns` : ''].filter(Boolean)
  const said = parts.join(' and ')
  return `${said[0]!.toUpperCase()}${said.slice(1)} frozen${on}`
}

/** The grid's own mutation for a freeze, as the canvas's Freeze menu makes it (work-kit layout.ts): -1 on an axis with none. */
export function viewMutations(unit: string, sheet: string, ask: ViewAsk): SheetMutationJson[] {
  const { rows, columns } = ask.freeze
  return [{ id: 'sheet.mutation.set-frozen', params: { unitId: unit, subUnitId: sheet, xSplit: columns, ySplit: rows, startRow: rows > 0 ? rows : -1, startColumn: columns > 0 ? columns : -1 } }]
}
