import type { ImportResult } from 'work-kit/sheet/xlsx'
import type { Rel } from './xml'
export interface SheetPart {
  name: string
  id?: string // snapshot sheet id, absent for a chart sheet
  part: string
  xml: string
  rels: Map<string,Rel>
}
export interface ExcelContext {
  source: ImportResult
  names: readonly string[]
  sheets: readonly SheetPart[]
  text(part:string): string | undefined
  bytes(part:string): Uint8Array | undefined
  rels(part:string): Map<string,Rel>
}
export interface ExcelAnchor {
  row: number
  column: number // zero based. With no other fields cover a single cell.
  x?: number
  y?: number // offsets px at 100%
  endRow?: number
  endColumn?: number // exclusive end corner, offset from start of this cell by endX/endY
  endX?: number
  endY?: number
  width?: number
  height?: number // fixed px if no end corner
}
export type ExcelKind = 'checkbox' | 'radio' | 'button' | 'control' | 'shape' | 'text' | 'image' | 'sparkline' | 'chart' | 'pivot' | 'slicer' | 'macro' | 'query' | 'connection' | 'external' | 'whatIf' | 'group' | 'split' | 'link' | 'format' | 'warning'
export interface ExcelItem {
  kind: ExcelKind
  sheet?: string // Excel tab name, not id. Omit only for workbook scope.
  anchor?: ExcelAnchor
  label: string // concise human description for list and AI, include checkbox state
  detail?: string // saved visible text, useful numbers etc. No raw XML or connection strings.
  state?: 'checked' | 'unchecked' | 'mixed' | 'unknown'
  caption?: string // actual control/shape text
  url?: string // inert href for links only
  src?: string // data URL only: vetted local raster or internally drawn self-contained SVG; no workbook SVG
  // overlay is true only to draw in situ; otherwise show in details
  overlay?: boolean
  limited?: boolean // if something meaningful cannot be drawn faithfully or needs Excel
}
export type ExcelReader = (ctx: ExcelContext) => ExcelItem[]
