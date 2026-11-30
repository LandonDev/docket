import type { Window } from './window'

export function a1Point(page: Window): Promise<{ x: number; y: number } | null> {
  // Univer draws the grid on a canvas, with row and column headers before A1.
  return page.eval(`(() => {
    const canvas = [...document.querySelectorAll('[data-sheet-item] canvas')].find((el) => el.getBoundingClientRect().width > 100);
    const r = canvas?.getBoundingClientRect();
    return r ? { x: r.x + 78, y: r.y + 30 } : null;
  })()`)
}

export function shownA1(page: Window): Promise<unknown> {
  // The grid has no cell DOM. Read its existing handle, the same one its format row reads.
  return page.eval(`(() => {
    const grid = document.querySelector('[data-sheet-item]');
    if (!grid) return null;
    for (const el of [grid, ...grid.querySelectorAll('*')]) {
      const key = Object.keys(el).find((name) => name.startsWith('__reactFiber$'));
      for (let fiber = el[key]; fiber; fiber = fiber.return) {
        const api = fiber.memoizedProps?.sheet?.api;
        if (api) return api.getActiveWorkbook()?.getActiveSheet()?.getRange(0, 0)?.getValue();
      }
    }
    return null;
  })()`)
}

export function cellValue(sheet: string, strings: string, ref: string): string | undefined {
  const cell = [...sheet.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)]
    .find(([, attributes]) => attributes?.match(/\br="([^"]+)"/)?.[1] === ref)
  if (!cell) return undefined
  const kind = cell[1]?.match(/\bt="([^"]+)"/)?.[1]
  const inner = cell[2] ?? ''
  const value = inner.match(/<v>([^<]*)<\/v>/)?.[1]
  const runs = (text: string): string => [...text.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((r) => r[1]).join('')
  if (kind === 'inlineStr') return runs(inner)
  if (kind === 's' && value !== undefined) {
    const entry = [...strings.matchAll(/<si>([\s\S]*?)<\/si>/g)][Number(value)]?.[1]
    return entry === undefined ? undefined : runs(entry)
  }
  return value
}

/** A cell of a sheet's XML as Excel reads it: its type (`t`, none for a number), its value as shown, its formula. */
export function cellOf(sheet: string, strings: string, ref: string): { t: string | null; value: string | undefined; formula: string | undefined } | undefined {
  const cell = [...sheet.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)]
    .find(([, attributes]) => attributes?.match(/\br="([^"]+)"/)?.[1] === ref)
  if (!cell) return undefined
  return { t: cell[1]?.match(/\bt="([^"]+)"/)?.[1] ?? null, value: cellValue(sheet, strings, ref), formula: (cell[2] ?? '').match(/<f(?:\s[^>]*)?>([^<]*)<\/f>/)?.[1] }
}

/**
 * A save line that claims the holder has the committed cell before it does. `kept` is the line read before the edit:
 * the last save confirmed, which the line keeps word for word while the edit waits in its pause or a send is out
 * under 600 ms (docs/DESIGN.md "The Files place", canvas/calm.ts); it names that earlier save, not this edit.
 */
export function falseSaveLine(line: string | null, committed: boolean, landed: boolean, kept: string | null = null): boolean {
  if (!committed || !line || line === kept) return false
  // The holder's disk settles whether "Saved" is true. OneDrive sync can still be pending.
  return !landed && /^(?:Saved\b|On\b|Uploading\b|Waiting to upload\b)/.test(line)
}

/** The grid's Univer API in any page that mounts work-kit's sheet (the app's canvas, the guest's page): the handle
 *  its format row holds, found through React's props. An expression; null until the grid is ready. */
export const GRID_API = `(() => {
  for (const el of document.querySelectorAll('body *')) {
    const key = Object.keys(el).find((name) => name.startsWith('__reactFiber$'));
    let depth = 0;
    for (let fiber = el[key]; fiber && depth < 30; fiber = fiber.return, depth++) {
      const api = fiber.memoizedProps?.sheet?.api;
      if (api?.getActiveWorkbook?.()) return api;
    }
  }
  return null;
})()`

/** A cell's middle on screen: the grid's canvas, at the cell's place on it (headers counted, less its scroll); null when it is out of view. */
export function cellPoint(page: Window, ref: string): Promise<{ x: number; y: number } | null> {
  return page.eval(`(() => {
    const api = ${GRID_API};
    const canvas = [...document.querySelectorAll('canvas[id^="univer-sheet-main-canvas"]')].find((el) => el.getBoundingClientRect().width > 100);
    if (!api || !canvas) return null;
    const ws = api.getActiveWorkbook().getActiveSheet();
    const range = ws.getRange(${JSON.stringify(ref)}), r = canvas.getBoundingClientRect(), cell = range.getCellRect();
    // Frozen rows and columns do not scroll; the rest scroll from the first row and column past them.
    const freeze = ws.getFreeze(), rows = Math.max(0, freeze?.ySplit ?? 0), columns = Math.max(0, freeze?.xSplit ?? 0);
    // Scrolled: the first row and column in view, and how far into them; Univer counts the rows scrolled from the first one not frozen.
    const view = ws.getScrollState(), origin = ws.getRange(rows, columns).getCellRect(), first = ws.getRange(view.sheetViewStartRow + rows, view.sheetViewStartColumn + columns).getCellRect();
    const dx = range.getColumn() < columns ? 0 : first.x - origin.x + view.offsetX, dy = range.getRow() < rows ? 0 : first.y - origin.y + view.offsetY;
    const x = r.x + cell.x - dx + cell.width / 2, y = r.y + cell.y - dy + cell.height / 2;
    // A cell past the canvas's edge, or scrolled under the frozen part, is out of view: a press there lands on something else.
    const under = (range.getColumn() >= columns && x - cell.width / 2 < r.x + origin.x - 1) || (range.getRow() >= rows && y - cell.height / 2 < r.y + origin.y - 1);
    return !under && x > r.x && y > r.y && x < r.right && y < r.bottom ? { x, y } : null;
  })()`)
}

/** What a cell shows in the grid (a typed cell may be kept as a document of its own, with no value of its own). */
export function shownCell(page: Window, ref: string): Promise<string | null> {
  return page.eval(`(() => { const api = ${GRID_API}; return api ? api.getActiveWorkbook().getActiveSheet().getRange(${JSON.stringify(ref)}).getDisplayValue() : null })()`)
}

export interface GridMark { id: string; kind: string; range: { sheet: string; startRow: number; endRow: number; startColumn: number; endColumn: number } }
export interface GridPresence { id: string; name: string; hue: number; range: GridMark['range'] }

/** The marks and presence the sheet body hands the grid (SheetBody.tsx, work/sheets/agentMarks.ts), read from the
 *  grid's props: Univer paints them on its canvas, with no DOM of their own. Null until the grid is mounted. */
export function gridMarks(page: Window): Promise<{ marks: GridMark[]; presence: GridPresence[] } | null> {
  return page.eval(`(() => {
    for (const el of document.querySelectorAll('[data-sheet-item] *')) {
      const key = Object.keys(el).find((name) => name.startsWith('__reactFiber$'));
      let depth = 0;
      for (let fiber = el[key]; fiber && depth < 30; fiber = fiber.return, depth++) {
        const props = fiber.memoizedProps;
        if (props && Array.isArray(props.marks) && Array.isArray(props.presence))
          return JSON.parse(JSON.stringify({ marks: props.marks, presence: props.presence }));
      }
    }
    return null;
  })()`)
}
