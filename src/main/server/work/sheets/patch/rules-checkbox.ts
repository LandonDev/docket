import { posix } from 'node:path'
import { DataValidationType, type IRange, type ISheetDataValidationRule } from '@univerjs/core'
import { checkboxCells, checkboxMapping } from '@shared/work/excelView/controls'
import { elements, first } from '@shared/work/excelView/xml'
import { FormatColumns } from './format-columns'
import { FormatRows } from './format-rows'
import { boxRef, readRange } from './format-ranges'
import {
  applySplices,
  children,
  documentRoot,
  elementText,
  FormatRefused,
  openTag,
  setNumber,
  valueOf,
  withBody,
  type ElementSpan
} from './format-xml'
import { relsPath, type workbookMap } from './patch'
import { RulePart, RulesRefused, gridBox, inner, local, STYLE_ORDER } from './rules-xml'
import type { ValidationRule } from './rules-validation'
import { setAttrInTag, type Box } from './xml'

const PATH = 'xl/featurePropertyBag/featurePropertyBag.xml'
const NS = 'http://schemas.microsoft.com/office/spreadsheetml/2022/featurepropertybag'
const REL = 'http://schemas.microsoft.com/office/2022/11/relationships/FeaturePropertyBag'
const URI = '{C7286773-470A-42A8-94C5-96B5CB345126}'
const TYPE = 'application/vnd.ms-excel.featurepropertybag+xml'
type Book = ReturnType<typeof workbookMap>
type Read = (path?: string) => string | undefined
type Current = (path: string, source?: string) => { after: string }

function bagPart(book: Book) {
  return book.wbRels.rels.find((r) => r.type.toLowerCase().endsWith('/featurepropertybag'))
}

function mapping(xml?: string) {
  return checkboxMapping(elements(xml ?? '', 'bag', 16385))
}

function isBox(xf: string, mapped: boolean[]) {
  const index = first(xf, 'xfComplement')?.attrs.i
  return index !== undefined && /^\d+$/.test(index) && mapped[Number(index)]
}

export function readCheckboxStyles(book: Book, read: Read, stylePart?: string) {
  const rel = bagPart(book)
  const mapped = mapping(rel?.external ? undefined : read(rel?.target ?? PATH))
  const styles = new Set<number>()
  if (mapped.some(Boolean)) {
    const xfs = first(read(stylePart) ?? '', 'cellXfs')
    for (const [id, xf] of elements(xfs?.inner ?? '', 'xf', 65536).entries())
      if (isBox(xf.inner, mapped)) styles.add(id)
  }
  return styles
}

export function readCheckboxRule(
  xml: string,
  styles: Set<number>,
  id: string,
  rules: ISheetDataValidationRule[]
) {
  if (!styles.size) return
  const ranges: IRange[] = []
  const last = new Map<number, IRange>()
  for (const {
    ref: { row, column }
  } of checkboxCells(xml, styles)) {
    const run = last.get(column)
    if (run && run.endRow + 1 === row) run.endRow = row
    else {
      const range = { startRow: row, endRow: row, startColumn: column, endColumn: column }
      last.set(column, range)
      ranges.push(range)
    }
  }
  if (ranges.length)
    rules.push({ uid: id + '-checkbox', type: DataValidationType.CHECKBOX, ranges })
}

function append(xml: string, el: ElementSpan, text: string) {
  return withBody(openTag(xml, el), el.name, inner(xml, el) + text)
}

// Bag IDs are positions. Append after existing bags, including any mapper, to keep every ID stable.
function addMapping(xml: string, index: number) {
  const part = new RulePart(xml, 'FeaturePropertyBags', [])
  const p = part.prefix
  const bags = part.siblings.filter((el) => local(el.name) === 'bag')
  const n = bags.length
  if (n > 16380) throw new RulesRefused('The workbook has too many feature bags.')
  const mapper = bags.find((el) => valueOf(openTag(xml, el), 'type') === 'XFComplements')
  let body = `<${p}bag type="Checkbox"/><${p}bag type="XFControls"><${p}bagId k="CellControl">${n}</${p}bagId></${p}bag><${p}bag type="XFComplement"><${p}bagId k="XFControls">${n + 1}</${p}bagId></${p}bag>`
  const link = `<${p}bagId>${n + 2}</${p}bagId>`
  if (mapper) {
    const array = [...children(xml, mapper)].find(
      (el) =>
        local(el.name) === 'a' && valueOf(openTag(xml, el), 'k') === 'MappedFeaturePropertyBags'
    )
    if (!array || index >= 65536 || [...children(xml, array)].length !== index)
      throw new RulesRefused('Excel’s feature mapping cannot be extended safely.')
    part.replace(array, append(xml, array, link))
  } else
    body += `<${p}bag type="XFComplements" extRef="XFComplementsMapperExtRef"><${p}a k="MappedFeaturePropertyBags">${link}</${p}a></${p}bag>`
  part.changes.push({ start: part.root.close, end: part.root.close, text: body })
  return part.render()
}

function register(book: Book, current: Current) {
  const rels = current(relsPath(book.wbPart))
  const links = new RulePart(rels.after, 'Relationships', [])
  const ids = new Set(book.wbRels.rels.map((r) => r.id))
  let n = 1
  while (ids.has('rId' + n)) n++
  links.add(
    'Relationship',
    `<${links.prefix}Relationship Id="rId${n}" Type="${REL}" Target="${posix.relative(posix.dirname(book.wbPart), PATH)}"/>`
  )
  rels.after = links.render()
  const types = current('[Content_Types].xml')
  const content = new RulePart(types.after, 'Types', [])
  if (!content.siblings.some((el) => valueOf(openTag(types.after, el), 'PartName') === '/' + PATH))
    content.add(
      'Override',
      `<${content.prefix}Override PartName="/${PATH}" ContentType="${TYPE}"/>`
    )
  types.after = content.render()
}

function changeControl(xml: string, p: string, index: number, add: boolean) {
  const xf = documentRoot(xml)!
  const list = [...children(xml, xf)].find((el) => local(el.name) === 'extLst')
  const ext = `<${p}ext uri="${URI}" xmlns:xfpb="${NS}"><xfpb:xfComplement i="${index}"/></${p}ext>`
  if (!list && !add) throw new RulesRefused('The checkbox format has no extension list.')
  if (!list) return append(xml, xf, `<${p}extLst>${ext}</${p}extLst>`)
  let text = ''
  if (add) {
    if (first(xml, 'xfComplement'))
      throw new RulesRefused('This cell already uses another Excel control.')
    text = append(xml, list, ext)
  } else {
    const entries = [...children(xml, list)]
    const control = entries.find((el) => first(inner(xml, el), 'xfComplement'))
    if (!control || [...children(xml, control)].length !== 1)
      throw new RulesRefused('Cannot separate this checkbox from another Excel feature.')
    if (entries.length > 1) return applySplices(xml, [{ ...control, text: '' }])
  }
  if (!add && inner(xml, xf).trim() === elementText(xml, list))
    return openTag(xml, xf).slice(0, -1) + '/>'
  return applySplices(xml, [{ ...list, text }])
}

// Never change a shared xf in place. Reuse equal records across sheets and saves.
function formats(xml: string, mapped: boolean[]) {
  const part = new RulePart(xml, 'styleSheet', STYLE_ORDER)
  const list = part.first('cellXfs')
  if (!list) throw new RulesRefused('The workbook has no cell formats.')
  const records = [...children(xml, list)]
    .filter((el) => local(el.name) === 'xf')
    .map((el) => elementText(xml, el))
  const original = records.length
  const ids = new Map(records.map((xf, i) => [xf, i]))
  const memo = new Map<number, number>()
  const index = mapped.indexOf(true)
  function style(old: number, add: boolean) {
    const key = add ? old : ~old
    const known = memo.get(key)
    if (known !== undefined) return known
    const xf = records[old]
    if (!xf) throw new RulesRefused('A cell refers to a missing Excel format.')
    let id = old
    if (Boolean(isBox(xf, mapped)) !== add) {
      const next = changeControl(xf, part.prefix, index, add)
      id = ids.get(next) ?? records.length
      if (id === records.length) {
        if (id >= 65536) throw new RulesRefused('The workbook has too many cell formats.')
        ids.set(next, id)
        records.push(next)
      }
    }
    memo.set(key, id)
    return id
  }
  return {
    add: (old: number) => style(old, true),
    clear: (old: number) => style(old, false),
    render() {
      if (records.length === original) return xml
      const tag = setNumber(openTag(xml, list), 'count', records.length)
      part.replace(
        list,
        withBody(tag, list.name, inner(xml, list) + records.slice(original).join(''))
      )
      return part.render()
    }
  }
}

export function patchCheckboxes(
  book: Book,
  read: Read,
  current: Current,
  stylePart: string | undefined,
  edits: Map<string, readonly ValidationRule[]>
) {
  if (!edits.size) return
  const adding = [...edits.values()].some((rules) => rules.length)
  const rel = bagPart(book)
  const path = rel?.target ?? PATH
  const source = rel?.external ? undefined : read(path)
  const mapped = mapping(source)
  if (!adding && !mapped.some(Boolean)) return
  const originalStyles = read(stylePart)
  if (!stylePart || !originalStyles)
    throw new RulesRefused('The workbook has no styles part for checkboxes.')
  if (adding) {
    if (rel && !source)
      throw new RulesRefused('The workbook’s feature property bag is unavailable.')
    if (!rel) register(book, current)
    if (!mapped.some(Boolean)) {
      const state = current(path, source ?? '')
      state.after = addMapping(
        source ??
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<FeaturePropertyBags xmlns="${NS}"/>`,
        mapped.length
      )
      mapped.push(true)
    }
  }
  const styles = current(stylePart, originalStyles)
  const table = formats(styles.after, mapped)
  for (const [name, rules] of edits) {
    const boxes = rules.flatMap((rule) => {
      if (!rule.ranges.length) throw new RulesRefused('Give the checkbox at least one cell range.')
      return rule.ranges.map(gridBox)
    })
    const state = current(name)
    const part = new RulePart(state.after, 'worksheet', [])
    const { xml, prefix: p } = part
    const data = part.first('sheetData')
    if (!data) throw new RulesRefused('The worksheet has no sheet data.')
    const columns = new FormatColumns(
      xml,
      part.siblings.filter((el) => el.name === p + 'cols'),
      p,
      8
    ).styles()
    const dim = part.first('dimension')
    const ref = dim && valueOf(openTag(xml, dim), 'ref')
    const used = ref ? readRange(ref) : undefined
    const include = (b: Box) => {
      if (!used) return
      used.r1 = Math.min(used.r1, b.r1)
      used.r2 = Math.max(used.r2, b.r2)
      used.c1 = Math.min(used.c1, b.c1)
      used.c2 = Math.max(used.c2, b.c2)
    }
    try {
      new FormatRows(xml, p, part.changes, include, { columns, clear: table.clear }).apply(
        data,
        [{ kind: 'cells', order: 0, boxes, columns, style: table.add, checkbox: true }],
        []
      )
    } catch (e) {
      if (e instanceof FormatRefused) throw new RulesRefused(e.message)
      throw e
    }
    if (dim && used && boxRef(used) !== ref)
      part.changes.push({
        start: dim.start,
        end: dim.openEnd,
        text: setAttrInTag(openTag(xml, dim), 'ref', boxRef(used))
      })
    state.after = part.render()
  }
  styles.after = table.render()
}
