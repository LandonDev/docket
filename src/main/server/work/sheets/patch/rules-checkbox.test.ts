import { readFileSync } from 'node:fs'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { expect, test } from 'vitest'
import { importXlsx, RESOURCE_NAMES } from 'work-kit/sheet/xlsx'
import { excelContext } from '@shared/work/excelView/context'
import { readControls } from '@shared/work/excelView/controls'
import { readCsv, writeXlsxWhole } from '../writer'
import { patchRules, readRules, type ValidationRule } from './rules'

const bag = 'xl/featurePropertyBag/featurePropertyBag.xml'
const styles = 'xl/styles.xml'
const sheet = 'xl/worksheets/sheet1.xml'
const rels = 'xl/_rels/workbook.xml.rels'
const range = { startRow: 0, endRow: 3, startColumn: 0, endColumn: 0 }
const rule = { uid: 'sheet1-checkbox', type: 'checkbox', ranges: [range] } as ValidationRule
const list = { uid: 'list', type: 'list', formula1: 'a,b', ranges: ['C1'] } as ValidationRule
const xml = (bytes: Uint8Array, part: string) => strFromU8(unzipSync(bytes)[part])
function make(rules: ValidationRule[] = [rule]) {
  const wb = readCsv('', 'test', 'Tasks')
  wb.styles = { marked: { bl: 1, bg: { rgb: '#11CC33' }, n: { pattern: '0.000' }, ht: 2 } }
  wb.sheets.sheet1!.cellData = {
    0: { 0: { v: 1, t: 3 }, 1: { v: 1, t: 3 } },
    1: { 0: { v: 0, t: 3 } },
    2: { 0: { s: 'marked' }, 1: { v: 1, t: 3, s: 'marked' } },
    4: { 0: { v: 'Pending', t: 1 } },
    5: { 0: { f: '=TRUE()', v: 1, t: 3 } }
  }
  wb.resources = [{ name: RESOURCE_NAMES.validations, data: JSON.stringify({ sheet1: rules }) }]
  const { bytes, left } = writeXlsxWhole(wb)
  expect(left).toEqual([])
  return bytes
}
function save(bytes: Uint8Array, rules: readonly ValidationRule[], sheet = 'Tasks') {
  return patchRules(bytes, [{ kind: 'validation', sheet, rules }]).bytes
}
function controls(bytes: Uint8Array) {
  return readControls(excelContext(bytes, importXlsx(bytes))).filter(
    (i) => i.kind === 'checkbox' && i.anchor?.endRow === undefined
  )
}

test('Excel and the saved-controls reader see native checkbox styles and ordinary Boolean values', () => {
  const bytes = make()
  expect(xml(bytes, rels)).toContain(
    'Type="http://schemas.microsoft.com/office/2022/11/relationships/FeaturePropertyBag" Target="featurePropertyBag/featurePropertyBag.xml"'
  )
  expect(xml(bytes, '[Content_Types].xml')).toContain(
    `PartName="/${bag}" ContentType="application/vnd.ms-excel.featurepropertybag+xml"`
  )
  expect(xml(bytes, bag)).toContain(
    '<bag type="Checkbox"/><bag type="XFControls"><bagId k="CellControl">0</bagId></bag><bag type="XFComplement"><bagId k="XFControls">1</bagId></bag><bag type="XFComplements" extRef="XFComplementsMapperExtRef"><a k="MappedFeaturePropertyBags"><bagId>2</bagId></a></bag>'
  )
  expect(xml(bytes, styles)).toContain(
    '<ext uri="{C7286773-470A-42A8-94C5-96B5CB345126}" xmlns:xfpb="http://schemas.microsoft.com/office/spreadsheetml/2022/featurepropertybag"><xfpb:xfComplement i="0"/></ext>'
  )
  expect(xml(bytes, styles).match(/xfpb:xfComplement/g)).toHaveLength(2)
  expect(xml(bytes, sheet)).not.toContain('dataValidation')
  expect(controls(bytes).map((i) => [i.anchor?.row, i.state])).toEqual([
    [0, 'checked'],
    [1, 'unchecked'],
    [2, 'unchecked'],
    [3, 'unchecked']
  ])
  expect(xml(bytes, sheet)).toContain('t="b"><f>TRUE()</f><v>1</v>')
})

test('work-kit imports the same rule, values and cell formatting', () => {
  const { workbook } = importXlsx(make())
  const resource = workbook.resources?.find((r) => r.name === RESOURCE_NAMES.validations)
  expect(JSON.parse(resource!.data)).toEqual({ sheet1: [rule] })
  const cells = workbook.sheets.sheet1!.cellData!
  expect([0, 1, 2, 3].map((r) => [cells[r]?.[0]?.v, cells[r]?.[0]?.t])).toEqual([
    [1, 3],
    [0, 3],
    [0, 3],
    [0, 3]
  ])
  expect(cells[2]?.[0]?.s).toEqual(cells[2]?.[1]?.s)
  expect(workbook.styles[cells[2]?.[0]?.s as string]).toMatchObject({
    bl: 1,
    n: { pattern: '0.000' },
    bg: { rgb: '#11CC33' }
  })
})

test('add, move and remove boxes without changing text, formatting or list rules', () => {
  const before = make([list])
  expect(unzipSync(before)[bag]).toBeUndefined()
  expect(xml(before, rels)).not.toContain('FeaturePropertyBag')
  const added = save(before, [list, rule])
  expect(controls(added)).toHaveLength(4)
  const held = readRules(added).sheets.Tasks.validation
  expect(held.map((r) => r.type)).toEqual(['list', 'checkbox'])
  expect(save(added, held)).toBe(added)
  const moved = save(added, [list, { ...rule, ranges: ['A5:A6', 'B8:C9'] }])
  expect(controls(moved)).toHaveLength(6)
  expect(xml(moved, sheet)).toContain('Pending')
  expect(xml(moved, sheet)).toContain('<f>TRUE()</f>')
  const cleared = save(moved, [list])
  expect(controls(cleared)).toHaveLength(0)
  expect(readRules(cleared).sheets.Tasks.validation.map((r) => r.type)).toEqual(['list'])
  const cells = importXlsx(cleared).workbook.sheets.sheet1!.cellData!
  expect(cells[0]?.[0]).toEqual(cells[0]?.[1])
  expect(cells[7]?.[1]).toMatchObject({ t: 3, v: 0 })
})

test('reuse an existing nonzero Excel mapping and leave other sheets alone', () => {
  const files = unzipSync(readFileSync('src/shared/work/excelView/controls.test.xlsx'))
  files[bag] = strToU8(strFromU8(files[bag]).replace('<bagId>2', '<bagId>0</bagId><bagId>2'))
  files[styles] = strToU8(
    strFromU8(files[styles]).replaceAll('xfComplement i="0"', 'xfComplement i="1"')
  )
  const bytes = zipSync(files)
  const held = readRules(bytes).sheets.Additional.validation
  const after = save(bytes, [...held, { ...rule, ranges: ['F9'] }], 'Additional')
  expect(xml(after, sheet)).toBe(xml(bytes, sheet))
  expect(xml(after, bag)).toBe(xml(bytes, bag))
  expect(xml(after, rels)).toBe(xml(bytes, rels))
  expect(xml(after, styles)).not.toContain('xfComplement i="0"')
  expect(controls(after)).toHaveLength(controls(bytes).length + 1)
  expect(
    controls(save(after, [], 'Additional')).filter((i) => i.sheet === 'Additional')
  ).toHaveLength(0)
})

test('keep unrelated bags, mappings and style extensions', () => {
  const files = unzipSync(make([]))
  files[bag] = strToU8(xml(make(), bag).replace('type="Checkbox"', 'type="Other"'))
  files[styles] = strToU8(
    strFromU8(files[styles]).replace(
      '</xf></cellXfs>',
      '<extLst><ext uri="keep"><other/></ext></extLst></xf></cellXfs>'
    )
  )
  const bytes = save(zipSync(files), [rule])
  expect(xml(bytes, bag)).toContain('<bagId>2</bagId><bagId>6</bagId>')
  expect(xml(bytes, styles)).toContain('xfComplement i="1"')
  expect(controls(bytes)).toHaveLength(4)
  expect(xml(bytes, styles)).toContain('<ext uri="keep"><other/></ext><ext uri=')
  expect(controls(save(bytes, []))).toHaveLength(0)
})

test('an explicit empty value and an inherited format both survive the patch path', () => {
  const files = unzipSync(make())
  const original = strFromU8(files[sheet])
  const id = original.match(/r="A1" t="b" s="(\d+)"/)![1]
  files[sheet] = strToU8(
    original
      .replace(/<row r="1"/, `<row r="1" s="${id}" customFormat="1"`)
      .replace(`r="A1" t="b" s="${id}"`, 'r="A1" t="b"')
      .replace('r="B1"', 'r="B1" s="0"')
      .replace('<v>1</v>', '<v/>')
  )
  const bytes = zipSync(files)
  expect(readRules(bytes).sheets.Tasks.validation).toEqual([rule])
  const written = save(bytes, [rule])
  expect(controls(written).map((i) => i.state)).toEqual(Array(4).fill('unchecked'))
  expect(controls(save(written, []))).toHaveLength(0)
})

test('a checkbox cannot overwrite a different mapped control or create unbounded cells', () => {
  const files = unzipSync(make())
  files[bag] = strToU8(strFromU8(files[bag]).replace('type="Checkbox"', 'type="Other"'))
  expect(() => save(zipSync(files), [rule])).toThrow(/another Excel control/)
  expect(() => save(make([]), [{ ...rule, ranges: ['A:A'] }])).toThrow(/million/)
})
