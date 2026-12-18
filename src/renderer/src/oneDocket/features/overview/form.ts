import type { View } from './model'

export type Form = 'empty' | 'panels' | 'lead' | 'briefs' | 'rows'
export type Grid = { cols: number; rows: number; rowHeight: number; spanLast: boolean }
export type Slot = { key: string; section: string }

export function formOf(n: number, width: number, height: number, view: View): Form {
  if (!n) return 'empty'
  if (view === 'Inspector' || view === 'Timeline' || n >= 9) return 'rows'
  if (n <= 2 || (n <= 4 && width >= 680)) return 'panels'
  return width >= 1360 && height >= 640 ? 'lead' : 'briefs'
}

export function gridOf(n: number, width: number, height: number, form: Form): Grid {
  const capacity = Math.max(1, Math.min(4, Math.floor(width / 340)))
  const rows = Math.max(1, Math.ceil(n / capacity))
  const cols = form === 'panels' ? Math.max(1, Math.ceil(n / rows)) : capacity
  return { cols, rows, rowHeight: Math.max(300, height / rows), spanLast: rows > 1 && cols > 1 && n % cols === 1 }
}
