import { readFileSync } from 'node:fs'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { describe, expect, it, vi } from 'vitest'
import { importXlsx } from 'work-kit/sheet/xlsx'
import { excelContext } from './context'
import { readControls } from './controls'

// XlsxWriter workbook with in-cell checkboxes and VML buttons converted to unlinked
// checkboxes. The other objects include a note, a text box and a chart sheet.
const sample = readFileSync(new URL('./controls.test.xlsx', import.meta.url))
const sheet = 'xl/worksheets/sheet1.xml'
const rels = 'xl/worksheets/_rels/sheet1.xml.rels'
const drawing = 'xl/drawings/vmlDrawing1.vml'
const bags = 'xl/featurePropertyBag/featurePropertyBag.xml'
const tab = 'Decisions & notes'

function example(parts: Record<string, string | ((text: string) => string)> = {}) {
  const files = unzipSync(sample)
  for (const [path, edit] of Object.entries(parts)) {
    files[path] = strToU8(typeof edit === 'string' ? edit : edit(strFromU8(files[path])))
  }
  const bytes = zipSync(files)
  return excelContext(bytes, importXlsx(bytes))
}

const shape = (id: number, type: string, content = '', text = '') =>
  `<v:shape id="Form ${id}" o:spid="_x0000_s${id}"><v:textbox><div>${text}</div></v:textbox>
  <x:ClientData ObjectType="${type}"><x:Anchor>1, 3, 4, 0, 3, 0, 6, 2</x:Anchor>${content}</x:ClientData></v:shape>`

function legacy(vml: string) {
  return readControls(example({ [drawing]: `<xml>${vml}</xml>` })).filter(i => i.anchor?.endRow !== undefined)
}

describe('Excel controls on saved sheets', () => {
  it('keeps the No column, a true blank, ordinary Booleans and the original file distinct', () => {
    const bytes = Uint8Array.from(sample)
    const ctx = excelContext(bytes, importXlsx(bytes))
    expect(ctx.sheets.map(s => [s.name, s.id])).toEqual([[tab, 'sheet1'], ['Additional', 'sheet2'], ['Whole chart', undefined]])
    const cells = ctx.source.workbook.sheets.sheet1!.cellData!
    expect(cells[1]?.[2]).toBeUndefined()
    const items = readControls(ctx)
    expect(items.map(i => [i.sheet, i.anchor?.column, i.anchor?.row, i.state, i.caption])).toEqual([
      [tab, 2, 1, 'checked', 'No'], [tab, 2, 2, 'unchecked', 'No'], [tab, 1, 6, 'checked', 'Yes'],
      [tab, 2, 3, 'checked', undefined], [tab, 2, 4, 'unchecked', undefined], [tab, 1, 7, 'checked', undefined],
      ['Additional', 2, 1, 'unchecked', undefined]
    ])
    expect(items.every(i => i.overlay && i.kind === 'checkbox' && i.label.includes(i.state!))).toBe(true)
    expect(items[0].anchor).toMatchObject({ x: 8, y: 6, endColumn: 2, endRow: 1, endX: 38, endY: 23 })
    expect(cells[1]?.[2]).toBeUndefined()
    expect(Buffer.from(bytes).equals(sample)).toBe(true)
  })

  it('follows the mapper index and typed bag references, including a nonzero checkbox id', () => {
    const ctx = example({
      [bags]: xml => xml.replace('<bag type="Checkbox"/>', '<bag type="Other"/><bag type="Checkbox"/>')
        .replace('>1</bagId>', '>2</bagId>').replace('>0</bagId>', '>1</bagId>')
        .replace('<bagId>2', '<bagId>0</bagId><bagId>3'),
      'xl/styles.xml': xml => xml.replace('xfComplement i="0"', 'xfComplement i="1"')
    })
    expect(readControls(ctx).filter(i => i.kind === 'checkbox')).toHaveLength(7)
    const broken = readControls(example({ [bags]: xml => xml.replace('>0</bagId>', '>99</bagId>') }))
    expect(broken.filter(i => i.kind === 'checkbox')).toHaveLength(3)
    expect(broken.some(i => i.kind === 'warning')).toBe(true)
  })

  it('never guesses a missing answer or hides text under an in-cell checkbox', () => {
    const ctx = example({ [sheet]: xml => xml.replace('s="2" t="b"><v>1</v></c>', 's="2"/>')
      .replace('s="2" t="b"><v>0</v>', 's="2" t="str"><v>pending</v>') })
    expect(readControls(ctx).filter(i => i.state === 'unknown')).toMatchObject([
      { anchor: { row: 3 }, limited: true, overlay: true },
      { anchor: { row: 4 }, limited: true, overlay: false }
    ])
  })

  it('uses only internal linked cells and distinguishes missing, mixed and conflicting answers', () => {
    const items = legacy(
      shape(1, 'Checkbox', '<x:FmlaLink>$E$3</x:FmlaLink>') +
      shape(2, 'Checkbox', "<x:FmlaLink>'Additional'!$C$2</x:FmlaLink>") +
      shape(3, 'Checkbox', '<x:FmlaLink>E2</x:FmlaLink><x:Checked>1</x:Checked>') +
      shape(4, 'Checkbox', '<x:Checked>2</x:Checked>') +
      shape(5, 'Checkbox') +
      shape(6, 'Checkbox', '<x:FmlaLink>[external.xlsx]Other!A1</x:FmlaLink>'))
    expect(items.map(i => i.state)).toEqual(['checked', 'unchecked', 'unknown', 'mixed', 'unknown', 'unknown'])
    expect(items[2].detail).toContain('conflict')
    expect(JSON.stringify(items)).not.toContain('external.xlsx')
  })

  it('preserves captions and disabled states without exposing macros, passwords or markup', () => {
    const items = legacy(
      shape(1, 'Radio', '<x:Checked>1</x:Checked><x:Disabled/>', '<font>Tea &amp; milk</font>') +
      shape(2, 'Button', '<x:FmlaMacro>secret</x:FmlaMacro>', 'Save') +
      shape(3, 'Spin', '<x:Val>9</x:Val>') + shape(4, 'Mystery') +
      shape(5, 'Edit', '<x:SecretEdit/>', 'secret') + shape(6, 'Note'))
    expect(items).toMatchObject([
      { kind: 'radio', caption: 'Tea & milk', state: 'checked', label: expect.stringContaining('disabled') },
      { kind: 'button', caption: 'Save' },
      { kind: 'control', detail: 'Saved value 9.' },
      { kind: 'control', limited: true, overlay: false },
      { kind: 'control', limited: true, overlay: false }
    ])
    expect(JSON.stringify(items)).not.toMatch(/secret|<font>/)
  })

  it('joins VML, worksheet and ctrlProp records once and never opens ActiveX parts', () => {
    const ctx = example({
      [sheet]: xml => xml.replace('</worksheet>', `<controls>
        <control shapeId="33" r:id="p" name="Option"/><control shapeId="34" r:id="a" name="Old">
        <controlPr><anchor><from><col>2</col><colOff>9525</colOff><row>1</row></from>
        <to><col>3</col><row>2</row></to></anchor></controlPr></control></controls></worksheet>`),
      [rels]: xml => xml.replace('</Relationships>', `<Relationship Id="p" Type="r/ctrlProp" Target="../ctrlProps/c.xml"/>
        <Relationship Id="a" Type="r/control" Target="../activeX/a.xml"/></Relationships>`),
      [drawing]: shape(33, 'Checkbox', '<x:Checked>0</x:Checked>', 'Answer'),
      'xl/ctrlProps/c.xml': '<formControlPr objectType="CheckBox" checked="Checked"/>',
      'xl/activeX/a.xml': 'secret'
    })
    const text = vi.spyOn(ctx, 'text')
    const items = readControls(ctx)
    expect(items).toHaveLength(6)
    expect(items[0]).toMatchObject({ kind: 'checkbox', state: 'unknown', caption: 'Answer', detail: 'Saved states conflict.' })
    expect(items[1]).toMatchObject({ kind: 'control', label: 'ActiveX control, Old', overlay: false,
      limited: true, anchor: { row: 1, column: 2, x: 1, endColumn: 3 } })
    expect(text).not.toHaveBeenCalledWith('xl/activeX/a.xml')
  })

  it('bounds work independently of the declared sheet dimensions and reports truncation', () => {
    const cells = Array.from({ length: 10_001 }, (_, i) => `<c r="A${i + 1}" s="2" t="b"><v>1</v></c>`).join('')
    const items = readControls(example({ [sheet]: `<worksheet><dimension ref="A1:XFD1048576"/><sheetData><row>${cells}</row></sheetData></worksheet>`, [drawing]: '<xml/>' }))
    expect(items).toHaveLength(10_001)
    expect(items.at(-1)).toMatchObject({ kind: 'warning', limited: true })
  })
})

describe('Excel control fallbacks', () => {
  it('uses saved form properties and drawing captions even without a VML shape', () => {
    const items = readControls(example({
      [drawing]: '<xml/>',
      [sheet]: xml => xml.replace('</worksheet>', '<controls><control shapeId="88" r:id="x"/></controls></worksheet>'),
      [rels]: xml => xml.replace('</Relationships>', '<Relationship Id="x" Type="r/ctrlProp" Target="../ctrlProps/x.xml"/></Relationships>'),
      'xl/ctrlProps/x.xml': '<formControlPr objectType="Radio" checked="Unchecked" fmlaLink="I7"/>',
      'xl/drawings/drawing1.xml': `<twoCellAnchor><from><col>1</col><row>2</row></from>
        <to><col>3</col><row>3</row></to><sp><cNvPr id="2"><compatExt spid="_x0000_s88"/></cNvPr>
        <txBody><p><r><t>Renew</t></r></p></txBody></sp></twoCellAnchor>`
    }))
    expect(items[0]).toMatchObject({ kind: 'radio', caption: 'Renew', state: 'unchecked', overlay: true,
      anchor: { column: 1, row: 2 }, detail: expect.stringContaining('Group selection 3') })
  })

  it('recognizes inherited styles only on saved cells and respects explicit overrides', () => {
    const ctx = example({ [drawing]: '<xml/>', [sheet]: `<worksheet><cols><col min="1" max="1" style="2"/></cols>
      <sheetData><row r="5"><c t="b"><v>0</v></c></row>
      <row r="7" s="2" customFormat="1"><c s="0" t="b"><v>1</v></c><c t="b"><v>1</v></c></row></sheetData></worksheet>` })
    expect(readControls(ctx).filter(i => i.sheet === tab)).toMatchObject([
      { anchor: { column: 0, row: 4 }, state: 'unchecked' },
      { anchor: { column: 1, row: 6 }, state: 'checked' }
    ])
  })

  it('warns about missing or oversized parts and keeps unrelated answers', () => {
    const ctx = example({ [drawing]: '', [bags]: ' '.repeat(24 * 1024 * 1024 + 1) })
    expect(() => ctx.text(bags)).toThrow(/too large/)
    expect(readControls(ctx)).toMatchObject([{ kind: 'warning' }, { kind: 'warning', sheet: tab }])
    const noForm = example({ [drawing]: '' })
    expect(readControls(noForm).filter(i => i.kind === 'checkbox')).toHaveLength(4)
  })

  it('omits hidden overlays, handles unusable coordinates and never follows an external relationship', () => {
    const ctx = example({
      [drawing]: shape(11, 'Radio').replace('<v:shape ', '<v:shape style="visibility:hidden" ') +
        shape(12, 'Button').replace('1, 3, 4', '99999, 3, 4'),
      [rels]: xml => xml.replace('</Relationships>', '<Relationship Id="out" Type="r/vmlDrawing" Target="outside" TargetMode="External"/></Relationships>')
    })
    const text = vi.spyOn(ctx, 'text')
    const items = readControls(ctx)
    expect(items[0].kind).toBe('warning')
    expect(items[1]).toMatchObject({ overlay: false, label: expect.stringContaining('hidden') })
    expect(items[2]).toMatchObject({ overlay: false, limited: true, anchor: undefined })
    expect(text).not.toHaveBeenCalledWith('outside')
  })
})

it('reads the saved button in a macro workbook without opening its code', () => {
  const bytes = readFileSync('src/main/server/work/sheets/harness/corpus/macro.xlsm')
  const ctx = excelContext(bytes, importXlsx(bytes))
  const text = vi.spyOn(ctx, 'text')
  const items = readControls(ctx)
  expect(items).toMatchObject([{ kind: 'button', caption: 'Press Me', anchor: { row: 0, column: 1 }, overlay: true }])
  expect(JSON.stringify(items)).not.toContain('say_hello')
  expect(text).not.toHaveBeenCalledWith('xl/vbaProject.bin')
})
