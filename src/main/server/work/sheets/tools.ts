import { defaultResource, markCreated } from '../resources/defaults'
import { randomUUID } from 'node:crypto'
import { archiveMarkOf } from './host/backends'
import { z } from 'zod'
import type { SheetCellJson, SheetMutationJson, SheetSuggestion } from '@shared/contract-work-sheets'
import { agentPrincipal, workText, type CanvasItem, type Principal, type WorkToolResult } from '@shared/work'
import { errorText } from '@shared/work/ids'
import { sharedOf } from '../files/policy'
import { guestLinkedFile } from '../guests/store'
import { readOnlyOf } from '../files/readOnly'
import type { ToolCtx, WorkTool } from '../modules'
import { itemTouch } from '../working'
import type { WorkingEffect } from '@shared/work/working'
import { colName, parseA1, rangeName } from './a1'
import { agentFormat, checkboxBlanks, FORMAT_MAX_CELLS, FormatSchema, formatWords, heldOfPackage, place, ruleClash, ruleListMutation, ruleModel, ruleMutations, RuleSchema, ruleWords, where, type FormatAsk, type Placed, type RuleAsk } from './asks'
import type { RulesHeld } from './host/wire'
import type { ChangeAsk } from './changes'
import { ChartAskSchema, NoteAskSchema, PageAskSchema, TableAskSchema, type ActAnswer, type ActMade, type ChartAsk, type NoteAsk, type PageAsk, type TableAsk } from './actAsks'
import { ensureImported } from './formatsIn'
import { viewMutations, viewTab, viewWords, ViewAskSchema, type ViewAsk } from './view'
import { ensureCsvSheet, heldOf, heldOfPath, host, sheetsOf, storeKey, type Held, type Sheets } from './held'
import type { A1Cell } from './host/wire'
import { mutationsOf } from './mutations'
import { PACKAGE_UNIT } from './packages'
import type { SheetRead } from './jobs'
import { waitsNote } from './excelWaits'
import { suggestedIn } from '../outbox/words'

/**
 * The tools a Work thread reads and changes a sheet with
 * (docs/agents/work-sheets.md "The tools"). Cells are A1. The rule
 * (architecture §6.7, the owner's): a change the owner asked for, or one a
 * routine was granted, is written at once; an agent's own idea on a sheet
 * others share waits as a suggestion; on his own sheet it follows the
 * sheet's mode (written, with Undo, unless he set it to suggest).
 */

const fail = (text: string): WorkToolResult => ({ ...workText(text), isError: true })
/** The most cells one write or suggestion carries. */
export const WRITE_MAX = 1000

const target = {
  item: z.string().optional().describe("The id of a sheet item in this thread's canvas (from `canvas_open` or `sheet_create`)."),
  file: z.string().optional().describe('An .xlsx, .xlsm or .tcsheet on this computer that is not open in the canvas: its full path, or its name as files_list answers it.')
}
const CellSchema = z.object({
  at: z.string().min(2).max(300).describe("One cell: B4, or 'Q1 Budget'!B4 for another tab."),
  v: z.union([z.string().max(32_000), z.number(), z.boolean(), z.null()]).optional().describe('A value: a number as a number; a string is written as text as it stands ("007" stays 007); null empties the cell.'),
  f: z.string().max(8_000).optional().describe('A formula, with or without the leading =.')
})

interface Target {
  held: Exclude<Held, { at: 'excel' | 'google' }>
  item: CanvasItem | null
  /** where it lives: the item's source, or the file's */
  source: CanvasItem['source']
  /** others can edit it */
  shared: boolean
  /** which file a bare name was, for a read to say first (files/named.ts) */
  where: string
}

/**
 * The sheet a call names, and whether others can open it: a LifeOS sheet's own `shared` (the
 * service reads it), what Files says of where the file lies (a Teams or OneDrive library, a cloud
 * folder, another host: `sharedOf`, the test the grid's view uses), or what the scope says of the
 * source (a guest link, a Microsoft or Google file).
 */
async function targetOf(ctx: ToolCtx, a: { item?: string; file?: string }, change = true): Promise<Target> {
  let item: CanvasItem | null = null
  let held: Exclude<Held, { at: 'excel' | 'google' }>
  let source: CanvasItem['source']
  let where = ''
  if (a.item) {
    item = ctx.canvas.get(a.item)
    if (!item || item.kind !== 'sheet' || item.sessionId !== ctx.canvas.paneOf(ctx.sessionId)) throw new Error(`This thread has no sheet ${a.item} in its canvas.`)
    const h = heldOf(item, ctx.dataDir)
    if (h.at === 'excel') throw new Error(`${item.title} lives in Excel: read and write it with office_range_read and office_range_write.`)
    if (h.at === 'google') throw new Error(`${item.title} lives in Google: read it with google_sheet_read and suggest cells with google_sheet_suggest.`)
    held = h
    source = item.source
    refuseLocked(ctx, held, change)
    if (change && source.at === 'file') (await import('../files/named')).refuseOutside(ctx, source.path, false)
    // (a thread's own item no window ever showed is held here: a shared workbook's copies go with the thread)
    if (held.at === 'package') (await sheetsOf(ctx)).packages.hold(held.path, item.id, ctx.sessionId)
  } else {
    if (!a.file) throw new Error('Pass `item` (a sheet open in the canvas) or `file` (its full path, or its name as files_list answers it).')
    const { namedFile, refuseOutside } = await import('../files/named')
    const { path, where: said } = await namedFile(ctx, a.file)
    where = said
    held = heldOfPath(path, ctx.dataDir)
    source = { at: 'file', host: ctx.host, path }
    refuseLocked(ctx, held, change)
    if (change) refuseOutside(ctx, path, true)
    // Read by its path, with no tab: this thread holds what is kept of it (a shared workbook's copies go with the thread).
    if (held.at === 'package') (await sheetsOf(ctx)).packages.hold(held.path, '', ctx.sessionId)
  }
  ensureCsvSheet(held, ctx.dataDir)
  // An .xls, .ods or .tsv is read and written through its Excel copy (formatsIn.ts); the file changes by his press alone.
  await ensureImported(ctx, held)
  const stored = held.at === 'service' ? (await host(ctx, 'open', { sheet: held.ref })).shared : false
  return { held, item, source, where, shared: stored || sharedOf(ctx, source) || ctx.scope.shared(source) || guestLinkedFile(ctx.db, source) }
}

/**
 * A workbook another pillar alone writes (a Microsoft form's answers) is never changed or suggested on, and one that
 * pillar alone reads to threads is not read here either: refused before anything is held or read.
 */
/** Says what the call did to the sheet, once true (work/working.ts). */
const report = (ctx: ToolCtx, t: Pick<Target, 'item' | 'source'>, effect: WorkingEffect): void => ctx.touch?.({ kind: 'sheet', source: t.source, ...(t.item ? { item: t.item.id } : {}), effect })

function refuseLocked(ctx: ToolCtx, held: Target['held'], change: boolean): void {
  const locked = held.at === 'package' ? readOnlyOf(ctx, { host: ctx.host, path: held.path }) : null
  if (!locked) return
  if (change) throw new Error(locked.refused)
  if (locked.readRefused) throw new Error(locked.readRefused)
}

function ownerSaid(ctx: ToolCtx, quote: string | undefined): boolean {
  if (!quote) return false
  try {
    return ctx.threads.ownerSaid(ctx.sessionId, quote)
  } catch {
    return false
  }
}

/**
 * Whether a change is written at once or waits, by the pillar's one rule: the owner asked for it in
 * so many words, or a routine runs it on a sheet nobody else reads, or it is the agent's own idea on
 * his own sheet set to write. `note` says why a claim was not taken.
 */
function ruled(ctx: ToolCtx, s: Sheets, t: Target, a: { because: 'asked' | 'routine' | 'own'; quote?: string }): { asked: boolean; routine: boolean; writes: boolean; note: string } {
  const asked = a.because === 'asked' && ownerSaid(ctx, a.quote)
  // A routine's run writes directly only where nobody else reads: on a shared sheet no grant covers it (milestone 50's hold review, finding 6).
  const routine = a.because === 'routine' && !!ctx.scope.routineRunId && !t.shared
  const writes = asked || routine || (!t.shared && s.suggestions.mode(storeKey(t.held)) === 'writes')
  const note = a.because === 'asked' && !asked ? ' The quote was not found among the owner\'s words in this thread, so this counts as your own idea.' : a.because === 'routine' && !routine ? (ctx.scope.routineRunId ? ' A routine writes to what others share only under a grant he made for it, and none does, so this counts as your own idea.' : ' This thread runs no routine, so this counts as your own idea.') : ''
  return { asked, routine, writes, note }
}

const because = {
  because: z.enum(['asked', 'routine', 'own']),
  quote: z.string().max(2000).optional().describe('With "asked": the owner\'s words, as he typed them in this thread.'),
  reason: z.string().max(300).optional().describe('One line the owner reads beside a suggestion: why this change.')
}

/** The sheet as a change is laid on it: its grids' workbook id, its tabs, the revision it stands at, and the rules it holds (asked for only when a rule is checked). */
interface Standing {
  unit: string
  sheets: { id: string; name: string }[]
  rev: number
  rules(): Promise<RulesHeld>
  /** a table's or a page's ask run by the grid's own handle on the sheet as it stands (acts.ts, in the sheet worker); throws `Unplaced` with the words where the sheet has no place for it */
  act(ask: Acted): Promise<ActMade>
  /** a .tcsheet's archive mark at `rev`, as the service holding the book says it (backends.ts `TcsheetBackend.mark`) */
  mark?: string | null
  /** the book the service holds, at `rev` (a sheet the service holds alone) */
  book(): Promise<{ sheets?: Record<string, unknown> }>
}
async function standing(s: Sheets, held: Target['held']): Promise<Standing> {
  if (held.at === 'package') {
    const st = await s.packages.open(held.path)
    if (st.inspected.readOnly) throw new Error(st.inspected.readOnly)
    return { unit: PACKAGE_UNIT, sheets: st.inspected.sheets, rev: st.rev, rules: async () => heldOfPackage(await s.jobs.rules(held.path)), act: once(async (ask) => s.jobs.act({ store: 'package', path: held.path, ...ask })), book: async () => ({}) }
  }
  if (held.csv) throw new Error('A .csv keeps cell contents only: export it as Excel first (Export, then open the .xlsx).')
  const o = await host(s.ctx, 'open', { sheet: held.ref })
  let read: ReturnType<typeof import('./index').workbookOf> | undefined
  const book = () => (read ??= import('./index').then(({ workbookOf }) => workbookOf(s.ctx, held.ref, o.rev)))
  const act = once(async (ask: Acted) => s.jobs.act({ store: 'service', snapshot: JSON.stringify(await book()), ...ask }))
  return { unit: o.unit, sheets: o.sheets, rev: o.rev, rules: async () => o.rules, act, book, ...(o.mark !== undefined ? { mark: o.mark } : {}) }
}

/** The worker's answer for one ask, asked once for a standing: the words and the mutations come from one run. */
type Acted = { table: TableAsk } | { page: PageAsk } | { note: NoteAsk } | { chart: ChartAsk }
/** The ask of a change the sheet worker makes (acts.ts), or null for a format or a rule. */
const actedOf = (ask: ChangeAsk): Acted | null => (ask.kind === 'table' ? { table: ask.table } : ask.kind === 'page' ? { page: ask.page } : ask.kind === 'note' ? { note: ask.note } : ask.kind === 'chart' ? { chart: ask.chart } : null)
function once(ask: (acted: Acted) => Promise<ActAnswer>): (acted: Acted) => Promise<ActMade> {
  const seen = new Map<string, Promise<ActMade>>()
  return (acted) => {
    const key = JSON.stringify(acted)
    let got = seen.get(key)
    if (!got) {
      got = ask(acted).then((answer) => {
        if ('refused' in answer) throw new Unplaced(answer.refused)
        return answer
      })
      seen.set(key, got)
    }
    return got
  }
}

/**
 * A change the sheet as it stands has no place for: its tab gone, its range not on it, a rule that
 * cannot be made or that would replace what the sheet holds. Said as it is asked; at an accept it
 * turns that one change `orphaned`. Any other failure (the sheet worker, a read of the file) is a
 * passing fault and leaves the change waiting.
 */
/**
 * A sheet's cells as text, read as `sheet_read` reads them (the thread's own canvas item, or an .xlsx, .xlsm, .csv or
 * .tcsheet path), for another pillar's reader: the Microsoft form makers (msforms/makers/sheet.ts). Each cell by its
 * address, so an empty cell the read leaves out keeps its column.
 */
export async function readSheetCells(ctx: ToolCtx, a: { item?: string; file?: string }, range: string): Promise<{ at: string; v?: unknown }[][]> {
  const t = await targetOf(ctx, a, false)
  const s = await sheetsOf(ctx)
  const got = t.held.at === 'package' ? await s.packages.read(t.held.path, range) : await host(ctx, 'range', { sheet: t.held.ref, range })
  return got.cells as { at: string; v?: unknown }[][]
}

export class Unplaced extends Error {}
const placed = <T>(make: () => T): T => {
  try {
    return make()
  } catch (err) {
    throw new Unplaced(errorText(err))
  }
}

/**
 * Where a change lies and the words for it; throws what the agent reads when the ask cannot be laid: a rule that
 * cannot be made, or one that would replace what the sheet already holds, is refused as it is asked, not as he takes it.
 */
async function read(ask: ChangeAsk, now: Standing): Promise<{ at: Placed | null; words: string; sheet?: string }> {
  const { sheets } = now
  if (ask.kind === 'view') {
    const tab = placed(() => viewTab(ask.view, sheets))
    return { at: null, words: viewWords(ask.view, sheets.length > 1 ? tab.name : ''), sheet: tab.id }
  }
  if (ask.kind !== 'format' && ask.kind !== 'rule') {
    const got = await now.act(actedOf(ask)!)
    return { at: got.range ? { sheet: got.sheet, name: sheets.find((x) => x.id === got.sheet)?.name ?? '', range: got.range } : null, words: got.words, sheet: got.sheet }
  }
  if (ask.kind === 'format') {
    const at = placed(() => place(ask.range, sheets))
    const cells = (at.range.endRow - at.range.startRow + 1) * (at.range.endColumn - at.range.startColumn + 1)
    if (cells > FORMAT_MAX_CELLS) throw new Unplaced(`A format is laid on at most ${FORMAT_MAX_CELLS.toLocaleString('en')} cells: ask for a smaller range.`)
    return { at, words: formatWords(ask.format, where(at, sheets)) }
  }
  const rule = ask.rule
  const at = rule.kind === 'name' || (rule.kind === 'filter' && rule.range === null) ? null : placed(() => place(rule.range as string, sheets))
  const model = placed(() => ruleModel(rule, at, sheets))
  if (model.list !== 'conditional') {
    const clash = ruleClash(model, await now.rules(), sheets)
    if (clash) throw new Unplaced(clash)
  }
  // The filter taken off names its tab where the workbook has more than one.
  const off = model.list === 'filter' && !model.filter && sheets.length > 1 ? (sheets.find((x) => x.id === model.sheet)?.name ?? '') : ''
  return { at, words: ruleWords(rule, at ? where(at, sheets) : off) }
}

/**
 * Lays a format or a rule on a sheet as an ordinary edit by `by`: the row's own mutations for a
 * format (the sheet worker makes them, compose.ts), the grid's own for a rule on a sheet the
 * service holds, the whole list a rule leaves for an opened Excel file. `rev` is the revision the
 * change was made for: the store moves it through what landed since, and answers false where it
 * cannot (rows, columns or sheets changed in between). A change the sheet as it stands has no
 * place for (its tab gone, its name taken since) throws `Unplaced`, before anything is written.
 */
export async function layChange(s: Sheets, held: Target['held'], ask: ChangeAsk, by: Principal, label: string, rev?: number): Promise<boolean> {
  if (held.at === 'package') {
    const base = rev ?? (await s.packages.open(held.path)).rev
    // The list it leaves (a tab's rules, tables, charts or page set-up) is worked out in the save's own turn, from
    // the file as that save finds it: a list taken since `rev` (another proposal of that tab, his own change) is in it
    // and stays, so the store's list check does not hold it to `rev`. Rows or sheets moved since still answer a conflict.
    const got = await s.packages.edit(held.path, base, [], by, { label, under: async () => ({ mutations: await mutationsFor(s, held, ask, await standing(s, held)), label }) })
    return !('conflict' in got)
  }
  const now = await standing(s, held)
  const base = rev ?? now.rev
  const mutations = await mutationsFor(s, held, ask, now)
  const got = await host(s.ctx, 'apply', { sheet: held.ref, baseRev: base, mutations, by })
  return !('conflict' in got)
}

async function mutationsFor(s: Sheets, held: Target['held'], ask: ChangeAsk, now: Standing): Promise<SheetMutationJson[]> {
  if (ask.kind === 'view') return viewMutations(now.unit, placed(() => viewTab(ask.view, now.sheets)).id, ask.view)
  if (ask.kind !== 'format' && ask.kind !== 'rule') return (await now.act(actedOf(ask)!)).mutations
  const { at } = await read(ask, now)
  let mutations: SheetMutationJson[]
  if (ask.kind === 'format') {
    const format = agentFormat(ask.format)
    mutations = await s.jobs.compose({
      unit: now.unit,
      sheets: now.sheets,
      sheet: at!.sheet,
      range: at!.range,
      ...(Object.keys(format).length ? { format } : {}),
      ...(ask.format.width !== undefined ? { width: ask.format.width } : {}),
      ...(ask.format.height !== undefined ? { height: ask.format.height } : {}),
      ...(held.at === 'package' ? { path: held.path } : {})
    })
  } else {
    const model = ruleModel(ask.rule, at, now.sheets)
    if (held.at === 'package') {
      // No grid runs over an Excel file: the rows a filter's criteria hide are worked out from its cells, for the writer to hide.
      const columns = model.list === 'filter' ? model.filter?.filterColumns : undefined
      const out = model.list === 'filter' && model.filter && columns?.length ? await s.jobs.filtered(held.path, model.sheet, model.filter.ref, columns) : undefined
      mutations = [ruleListMutation(model, await s.jobs.rules(held.path), out)]
    } else {
      mutations = ruleMutations(now.unit, model, await now.rules())
      // A checkbox's blanks become FALSE in the same change, as the grid's form makes one.
      if (model.list === 'validation' && model.rule.type === 'checkbox') {
        const blanks = checkboxBlanks(now.unit, model, (await now.book()).sheets?.[model.sheet] as Parameters<typeof checkboxBlanks>[2])
        if (blanks) mutations.push(blanks)
      }
    }
  }
  return mutations
}

/** Keeps a format or a rule for the owner to take or drop: on this host alone (changes.ts). */
async function propose(s: Sheets, t: Target, ask: ChangeAsk, by: Principal, reason: string | undefined): Promise<string> {
  const now = await standing(s, t.held)
  const { at, words, sheet } = await read(ask, now)
  // Made once now and thrown away, so one that cannot be made (a format that changes nothing) is refused as it is asked.
  await mutationsFor(s, t.held, ask, now)
  // (over a .tcsheet, the archive it was made over, as the service holds it, never the path's bytes now: one put at the
  // same path later does not take it, held.ts `settleArchive`. A service that says no mark is read from the file.)
  const archive = t.held.at === 'service' && 'tcsheet' in t.held.ref ? (now.mark !== undefined ? now.mark : archiveMarkOf(t.held.ref.tcsheet)(now.rev)) : null
  s.changes.add(storeKey(t.held), { id: randomUUID(), changeSet: randomUUID(), by, ...(reason ? { reason } : {}), sheet: at?.sheet ?? sheet ?? now.sheets[0]!.id, range: at ? at.range : null, words, ask, rev: now.rev, archive })
  return words
}

/** One format or rule under the write rule: written at once, or kept as a suggestion in words. */
async function change(ctx: ToolCtx, a: { item?: string; file?: string; because: 'asked' | 'routine' | 'own'; quote?: string; reason?: string }, ask: ChangeAsk): Promise<WorkToolResult> {
  try {
    const t = await targetOf(ctx, a)
    const s = await sheetsOf(ctx)
    const { asked, routine, writes, note } = ruled(ctx, s, t, a)
    const by = agentPrincipal(ctx.host, ctx.sessionId)
    if (!writes) {
      const words = await propose(s, t, ask, by, a.reason)
      report(ctx, t, 'suggest')
      await announceItem(s, t.item)
      return workText(`${suggestedIn('sheet', `${words.replace(/\.$/, '')}, because ${whySuggested(t)}`)}${note}`)
    }
    const { words } = await read(ask, await standing(s, t.held))
    if (!(await layChange(s, t.held, ask, by, words))) throw new Error('The sheet changed as this was written: read it again and try once more.')
    report(ctx, t, 'write')
    // His own sheet, on the agent's own idea: the bar says what was done. History takes it back, not the line (no cell's contents changed, and the grid's own Undo does not hold an agent's change).
    if (!asked && !routine) s.suggestions.setWritten(storeKey(t.held), { id: randomUUID(), text: words, at: Date.now(), undo: false })
    await announceItem(s, t.item)
    return workText(`${ended(words)}${note}`)
  } catch (err) {
    return fail(errorText(err))
  }
}

/** Words as a sentence: a full stop unless they end one already (a quoted note's own). */
const ended = (words: string): string => (/[.!?]”?$/.test(words) ? words : `${words}.`)
/** Why an agent's own change became a suggestion. */
const whySuggested = (t: Pick<Target, 'shared'>): string => (t.shared ? 'others share this sheet' : 'the owner set this sheet to suggest')

const shown = (c: { at: string; v?: unknown; f?: string }): string => (c.f !== undefined ? `${c.at} ${c.f}${c.v !== undefined ? ` = ${JSON.stringify(c.v)}` : ''}` : c.v !== undefined ? `${c.at} ${JSON.stringify(c.v)}` : '')
/** A cell as `sheet_read` says it: its value or formula (a checkbox by its state), then its note's words. */
const show = (c: { at: string; v?: unknown; f?: string; note?: string; check?: boolean }): string => {
  const cell = c.check === undefined ? shown(c) : `${c.at} checkbox ${c.check ? 'ticked (TRUE)' : 'not ticked (FALSE)'}${c.f !== undefined ? ` by ${c.f}` : ''}`
  return c.note === undefined ? cell : `${cell || c.at} note ${JSON.stringify(c.note)}`
}

/** Keep saved answers beside the cells they belong to, including controls with
 * no cell value. Put loss notices first so a clipped reply cannot imply a blank. */
export function sheetReadLines(rows: SheetRead['cells'], excel?: SheetRead['excel']): string[] {
  if (!rows.length) return ['(no rows to show)']
  const lines: string[] = []
  const explicit = excel && rows.length * rows[0].length <= 100
  const unknown = excel?.incomplete || excel?.truncated
  let left = 48_000
  let cut = false
  for (const row of rows) {
    const cells: string[] = []
    for (const cell of row) {
      const word = show(cell)
      const saved = excel?.cells[cell.at]
      const text = saved ? `${word || cell.at} · saved ${saved.join(', ')}` : word || (explicit ? `${cell.at} ${unknown ? 'no cell value' : 'blank'}` : '')
      if (!text) continue
      if (text.length + 5 > left) {
        cut = true
        if (left > 10) cells.push(text.slice(0, left - 5) + '…')
        break
      }
      left -= text.length + 5
      cells.push(text)
    }
    if (cells.length) lines.push(cells.join('  |  '))
    if (cut) break
  }
  if (!lines.length) lines.push(unknown ? '(no cell values returned)' : '(every cell in that range is empty)')
  if (excel?.other) lines.unshift('Excel objects appear at their anchor cells. Check the grid or workbook details for previews.')
  if (excel?.protection) lines.unshift(excel.protection)
  if (excel?.partial) lines.unshift('Some Excel previews are partial. Check the original in Excel.')
  if (excel?.incomplete) lines.unshift('Some Excel details are missing or uncertain. A cell without a value may still hold a control. Check in Excel.')
  if (cut || excel?.truncated) lines.unshift('Limited result. Some text or answers were left out. Read a smaller range before treating cells as blank.')
  return lines
}

async function announceItem(s: Sheets, item: CanvasItem | null): Promise<void> {
  if (!item) return
  const { announce } = await import('./index')
  await announce(s, item)
}

/**
 * Writes accepted suggestions over a package: what each proposed, as the owner's own edit. `pick` answers which of
 * them to write, from the cells as the save finds them; it runs under the file's one lock (packages.ts `under`).
 */
export async function writeAccepted(s: Sheets, path: string, pick: () => Promise<readonly SheetSuggestion[]>, by: Principal): Promise<void> {
  const state = await s.packages.open(path)
  const under = async (): Promise<{ mutations: SheetMutationJson[]; label: string }> => {
    const decided = await pick()
    const mutations = mutationsOf(
      PACKAGE_UNIT,
      decided.map((d) => ({ sheet: d.sheet, row: d.row, col: d.col, cell: d.proposed }))
    )
    return { mutations, label: `Accepted ${decided.length === 1 ? '1 change' : `${decided.length} changes`}` }
  }
  const got = await s.packages.edit(path, state.rev, [], by, { under })
  if ('conflict' in got) throw new Error('The file changed while accepting: try again.')
}

/** The agent's cells as suggestions over a package: by Univer sheet id and zero-based cell, with what is there now as the base. */
async function suggestOnPackage(s: Sheets, path: string, cells: readonly A1Cell[], by: Principal, reason: string | undefined): Promise<string> {
  const st = await s.packages.open(path)
  const at = cells.map((c) => {
    const r = parseA1(c.at)
    if (!r || r.startRow !== r.endRow || r.startColumn !== r.endColumn) throw new Error(`${c.at} is not one cell.`)
    const sheet = r.sheet === undefined ? st.inspected.sheets[0] : st.inspected.sheets.find((x) => x.name === r.sheet)
    if (!sheet) throw new Error(`There is no sheet named ${r.sheet}.`)
    // (a string is text: shown in the cell as the words it writes)
    const proposed: SheetCellJson | null = c.f !== undefined ? { f: c.f.startsWith('=') ? c.f : `=${c.f}` } : c.v === undefined || c.v === null || c.v === '' ? null : { v: c.v, ...(typeof c.v === 'string' ? { t: 1 } : {}) }
    return { sheet: sheet.id, row: r.startRow, col: r.startColumn, proposed }
  })
  const base = await s.packages.cellsAt(path, at)
  const changeSet = randomUUID()
  s.suggestions.add(
    `file:${path}`,
    changeSet,
    by,
    reason,
    at.map((c, i) => ({ ...c, base: base[i].cell }))
  )
  return changeSet
}

export const sheetTools: WorkTool[] = [
  {
    name: 'sheet_read',
    description:
      'Reads cells: each one\'s value, formula, note and checkbox state, and saved Excel controls at their anchors. Check warnings before calling a cell blank. `range` is A1 (B4:D9, or \'Q1 Budget\'!A1:F40; at most 10,000 cells). ' +
      'Pass `item` for a sheet in the canvas, or `file` for an .xlsx, .xlsm or .tcsheet. It names the tab\'s filter; `rows: "visible"` leaves out hidden rows.',
    input: z.object({
      ...target,
      range: z.string().min(2).max(300).describe("A1: B4:D9 on the first tab, or 'Q1 Budget'!B4:D9 for another."),
      rows: z.enum(['all', 'visible']).default('all').describe('visible: leave out rows the filter or a hand has hidden.')
    }),
    readOnly: true,
    run: async (args, ctx) => {
      const a = args as { item?: string; file?: string; range: string; rows?: 'all' | 'visible' }
      try {
        const t = await targetOf(ctx, a, false)
        const s = await sheetsOf(ctx)
        const got: SheetRead = t.held.at === 'package' ? await s.packages.read(t.held.path, a.range, a.rows ?? 'all') : await host(ctx, 'range', { sheet: t.held.ref, range: a.range })
        report(ctx, t, 'read')
        const first = parseA1(a.range)?.startRow ?? 0
        const hidden = new Set(got.hidden ?? [])
        const visible = a.rows === 'visible'
        const kept = visible ? got.cells.filter((_, i) => !hidden.has(first + i)) : got.cells
        const lines = sheetReadLines(kept, got.excel)
        const head = [got.sheet, ...(got.filter ? [`Filter on ${rangeName(got.filter.ref)}${got.filter.columns.length ? ` (criteria on ${[...got.filter.columns].sort((a, b) => a - b).map(colName).join(', ')})` : ''}`] : [])]
        // Where the store cannot say which rows are hidden, every row is given, and said so.
        const left = !visible ? '' : got.hidden === undefined ? '(hidden rows not known here)' : got.cells.length > kept.length ? `(${got.cells.length - kept.length === 1 ? '1 hidden row' : `${got.cells.length - kept.length} hidden rows`} left out)` : ''
        // What the sheet tools do not reach in this file, so the thread does not claim a change it could not make.
        const waits = t.held.at === 'package' ? waitsNote((await s.packages.open(t.held.path)).inspected.reach?.parts) : ''
        return workText(t.where + [...head, ...lines, left, waits && '\n' + waits].filter(Boolean).join('\n'))
      } catch (err) {
        return fail(errorText(err))
      }
    }
  },
  {
    name: 'sheet_write',
    description:
      'Changes cells of a sheet. Say why: `because: "asked"` with `quote`, his own words asking for it, writes at once; `"routine"` writes at once in a routine\'s run; `"own"` is your idea: ' +
      'a sheet others share, or one he set to suggest, keeps it as a suggestion and does not change; otherwise it is written and he can take it back. ' +
      `At most ${WRITE_MAX} cells a call; null empties a cell.`,
    input: z.object({
      ...target,
      cells: z.array(CellSchema).min(1).max(WRITE_MAX),
      because: z.enum(['asked', 'routine', 'own']),
      quote: z.string().max(2000).optional().describe('With "asked": the owner\'s words, as he typed them in this thread.'),
      reason: z.string().max(300).optional().describe('One line the owner reads beside a suggestion: why this change.')
    }),
    readOnly: false,
    run: async (args, ctx) => {
      const a = args as { item?: string; file?: string; cells: A1Cell[]; because: 'asked' | 'routine' | 'own'; quote?: string; reason?: string }
      try {
        const t = await targetOf(ctx, a)
        const s = await sheetsOf(ctx)
        const key = storeKey(t.held)
        const { asked, routine, writes, note } = ruled(ctx, s, t, a)
        const by = agentPrincipal(ctx.host, ctx.sessionId)
        const label = `Wrote ${a.cells.length === 1 ? a.cells[0].at : `${a.cells.length} cells`}`
        if (!writes) {
          const count = await suggest(s, t, a.cells, by, a.reason)
          report(ctx, t, 'suggest')
          await announceItem(s, t.item)
          return workText(`${suggestedIn('sheet', `${count === 1 ? '1 cell' : `${count} cells`}, because ${whySuggested(t)}`)}${note}`)
        }
        const writeId = randomUUID()
        if (t.held.at === 'package') await s.packages.writeCells(t.held.path, a.cells, by, label, writeId)
        else await host(ctx, 'cells', { sheet: t.held.ref, cells: a.cells, by, label, suggest: false })
        report(ctx, t, 'write')
        // His own sheet, on the agent's own idea: the bar says what was written, with Undo.
        if (!asked && !routine) s.suggestions.setWritten(key, { id: writeId, text: label, at: Date.now() })
        await announceItem(s, t.item)
        return workText(`${label}.${note}`)
      } catch (err) {
        return fail(errorText(err))
      }
    }
  },
  {
    name: 'sheet_suggest',
    description:
      'Proposes cell changes the owner accepts or rejects one cell, or one run of neighbouring cells, at a time. Nothing in the sheet changes until he accepts. ' +
      `Cells in A1, at most ${WRITE_MAX} a call; \`reason\` is one line he reads beside them.`,
    input: z.object({ ...target, cells: z.array(CellSchema).min(1).max(WRITE_MAX), reason: z.string().max(300).optional() }),
    readOnly: false,
    run: async (args, ctx) => {
      const a = args as { item?: string; file?: string; cells: A1Cell[]; reason?: string }
      try {
        const t = await targetOf(ctx, a)
        const s = await sheetsOf(ctx)
        const count = await suggest(s, t, a.cells, agentPrincipal(ctx.host, ctx.sessionId), a.reason)
        report(ctx, t, 'suggest')
        await announceItem(s, t.item)
        return workText(suggestedIn('sheet', count === 1 ? '1 cell' : `${count} cells`))
      } catch (err) {
        return fail(errorText(err))
      }
    }
  },
  {
    name: 'sheet_format',
    description:
      'Formats a range of a sheet: bold, colours, a number format, borders, alignment, a named cell style, column widths and row heights. `range` is A1. ' +
      'Say why, as for `sheet_write`: on a sheet others share, or one set to suggest, your own idea waits in words for the owner and nothing changes.',
    input: z.object({ ...target, range: z.string().min(2).max(300), format: FormatSchema, ...because }),
    readOnly: false,
    run: async (args, ctx) => {
      const a = args as { item?: string; file?: string; range: string; format: FormatAsk; because: 'asked' | 'routine' | 'own'; quote?: string; reason?: string }
      return change(ctx, a, { kind: 'format', range: a.range, format: a.format })
    }
  },
  {
    name: 'sheet_rule',
    description:
      'Adds one rule to a sheet: a `highlight` (conditional format), a colour `scale`, a data `bar`, a `list` or a `check` of what a cell may hold, a `custom` validation, `checkbox`es, a `name` for a range, or the `filter`. ' +
      'Say why, as for `sheet_write`: on a sheet others share your own idea waits in words for the owner.',
    input: z.object({ ...target, rule: RuleSchema, ...because }),
    readOnly: false,
    run: async (args, ctx) => {
      const a = args as { item?: string; file?: string; rule: RuleAsk; because: 'asked' | 'routine' | 'own'; quote?: string; reason?: string }
      return change(ctx, a, { kind: 'rule', rule: a.rule })
    }
  },
  {
    name: 'sheet_table',
    description:
      'Tables: `make` one of a range, `change` its name, style, range or switches, set a column\'s `total`, or `convert` it back to a range. ' +
      'Say why, as for `sheet_write`: on a sheet others share your own idea waits in words for the owner.',
    input: z.object({ ...target, table: TableAskSchema, ...because }),
    readOnly: false,
    run: async (args, ctx) => {
      const a = args as { item?: string; file?: string; table: TableAsk; because: 'asked' | 'routine' | 'own'; quote?: string; reason?: string }
      return change(ctx, a, { kind: 'table', table: a.table })
    }
  },
  {
    name: 'sheet_page',
    description:
      'Page set-up of one tab: orientation, paper, margins, a scale or a fit to pages, the print area, a manual break, title rows or columns. ' +
      'Say why, as for `sheet_write`: on a sheet others share your own idea waits in words for the owner.',
    input: z.object({ ...target, page: PageAskSchema, ...because }),
    readOnly: false,
    run: async (args, ctx) => {
      const a = args as { item?: string; file?: string; page: PageAsk; because: 'asked' | 'routine' | 'own'; quote?: string; reason?: string }
      return change(ctx, a, { kind: 'page', page: a.page })
    }
  },
  {
    name: 'sheet_note',
    description:
      'Sets the words of the note on one cell, or with `text: null` removes it. An Excel file takes only new words for a note it has; a .tcsheet or LifeOS sheet also makes and removes notes. ' +
      'Say why, as for `sheet_write`: on a sheet others share your own idea waits in words for the owner.',
    input: z.object({ ...target, note: NoteAskSchema, ...because }),
    readOnly: false,
    run: async (args, ctx) => {
      const a = args as { item?: string; file?: string; note: NoteAsk; because: 'asked' | 'routine' | 'own'; quote?: string; reason?: string }
      return change(ctx, a, { kind: 'note', note: a.note })
    }
  },
  {
    name: 'sheet_chart',
    description:
      'Charts: `make` a column, bar, line or pie chart of a range with a title, `change` one\'s kind, range or title, or `remove` it. ' +
      'Say why, as for `sheet_write`: on a sheet others share your own idea waits in words for the owner.',
    input: z.object({ ...target, chart: ChartAskSchema, ...because }),
    readOnly: false,
    run: async (args, ctx) => {
      const a = args as { item?: string; file?: string; chart: ChartAsk; because: 'asked' | 'routine' | 'own'; quote?: string; reason?: string }
      return change(ctx, a, { kind: 'chart', chart: a.chart })
    }
  },
  {
    name: 'sheet_view',
    description:
      'Freezes rows at the top and columns at the left of one tab, kept in place as the rest scrolls, for everyone who opens it: `freeze: { rows: 1, columns: 0 }` freezes a header row; 0 and 0 unfreezes. ' +
      'Say why, as for `sheet_write`: on a sheet others share your own idea waits in words for the owner.',
    input: z.object({ ...target, view: ViewAskSchema, ...because }),
    readOnly: false,
    run: async (args, ctx) => {
      const a = args as { item?: string; file?: string; view: ViewAsk; because: 'asked' | 'routine' | 'own'; quote?: string; reason?: string }
      return change(ctx, a, { kind: 'view', view: a.view })
    }
  },
  {
    name: 'sheet_create',
    description: 'Makes a new, empty sheet and opens it in this thread\'s canvas: a LifeOS sheet when this workspace is linked to a sector, else a .tcsheet file. Answers its item id.',
    input: z.object({ title: z.string().min(1).max(200) }),
    readOnly: false,
    run: async (args, ctx) => {
      try {
        const { createSheet } = await import('./index')
        const title = (args as { title: string }).title
        const item = await createSheet(await sheetsOf(ctx), ctx.sessionId, title, () => defaultResource(ctx, ctx.sessionId, title, '.tcsheet'))
        markCreated(ctx, ctx.sessionId, item)
        ctx.touch?.(itemTouch(item, 'write'))
        return workText(`Opened ${item.title} as item ${item.id}.`)
      } catch (err) {
        return fail(errorText(err))
      }
    }
  }
]

async function suggest(s: Sheets, t: Target, cells: readonly A1Cell[], by: Principal, reason: string | undefined): Promise<number> {
  if (t.held.at === 'package') {
    await suggestOnPackage(s, t.held.path, cells, by, reason)
    return cells.length
  }
  return (await host(s.ctx, 'cells', { sheet: t.held.ref, cells: [...cells], by, label: 'Suggested', suggest: true, ...(reason ? { reason } : {}) })).count
}
