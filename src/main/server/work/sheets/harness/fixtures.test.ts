import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { readEntry, readZip, writeZip, type Entry, type Zip } from '../patch/zip'

/**
 * The fixtures the editors plan's sheets lab measured with (sheets-measure.md sections 2 to 4),
 * kept with what was read back from them. Unlike roundtrip.test.ts this runs everywhere: it needs
 * no LibreOffice and no Python. It holds what the plan's patch decision rests on: a part-local
 * patch through the production zip writer changes the parts it names and keeps every other entry
 * byte for byte.
 */
const CORPUS = join(__dirname, 'corpus')
const PATCHES = ['style', 'layout', 'cf', 'validation', 'name', 'filter', 'page', 'page-fixed', 'combined'] as const
/** The parts each patch changes, of the base workbook's 11. */
const CHANGED: Record<(typeof PATCHES)[number], string[]> = {
  style: ['xl/worksheets/sheet1.xml', 'xl/styles.xml'],
  layout: ['xl/worksheets/sheet1.xml'],
  cf: ['xl/worksheets/sheet1.xml', 'xl/styles.xml'],
  validation: ['xl/worksheets/sheet1.xml'],
  name: ['xl/workbook.xml'],
  filter: ['xl/worksheets/sheet1.xml'],
  page: ['xl/worksheets/sheet1.xml', 'xl/workbook.xml'],
  'page-fixed': ['xl/worksheets/sheet1.xml', 'xl/workbook.xml'],
  combined: ['xl/worksheets/sheet1.xml', 'xl/styles.xml', 'xl/workbook.xml']
}

const bytesOf = (file: string): Uint8Array => new Uint8Array(readFileSync(join(CORPUS, file)))
/** An entry's whole local record: header, name, extra field, compressed bytes, data descriptor. */
function localRecord(z: Zip, e: Entry): Buffer {
  const v = new DataView(z.buf.buffer, z.buf.byteOffset, z.buf.byteLength)
  let end = e.localOffset + 30 + v.getUint16(e.localOffset + 26, true) + v.getUint16(e.localOffset + 28, true) + e.compSize
  if (e.flags & 8) end += v.getUint32(end, true) === 0x08074b50 ? 16 : 12
  return Buffer.from(z.buf.subarray(e.localOffset, end))
}

describe('the nine part-local patches', () => {
  const base = readZip(bytesOf('patch/base.xlsx'))

  for (const name of PATCHES) {
    test(`${name}: the zip writer changes ${CHANGED[name].length} of 11 entries and keeps the rest byte for byte`, () => {
      const parts = JSON.parse(readFileSync(join(CORPUS, `patch/${name}.parts.json`), 'utf8')) as Record<string, string>
      expect(Object.keys(parts).sort()).toEqual([...CHANGED[name]].sort())
      const replace = new Map(Object.entries(parts).map(([part, xml]) => [part, new Uint8Array(Buffer.from(xml))]))
      const out = readZip(writeZip(base, replace, new Set(), new Map()))
      expect([...out.byName.keys()]).toEqual([...base.byName.keys()])
      const kept = readZip(bytesOf(`patch/${name}.xlsx`))
      for (const e of base.entries) {
        const now = out.byName.get(e.name)!
        if (replace.has(e.name)) expect(Buffer.from(readEntry(out, e.name)).equals(Buffer.from(replace.get(e.name)!)), e.name).toBe(true)
        else expect(localRecord(out, now).equals(localRecord(base, e)), e.name).toBe(true)
        // and it is the workbook the lab measured, part for part
        expect(Buffer.from(readEntry(out, e.name)).equals(Buffer.from(readEntry(kept, e.name))), `${e.name} as kept`).toBe(true)
      }
    })
  }

})
