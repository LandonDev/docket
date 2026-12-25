import { describe, expect, it } from 'vitest'
import { exportFromOf, rowExports } from './exportFormats'

/** The one table of formats (docs/agents/work-files.md "Export as"), read by each kind's Preview and by Files. */
describe('the formats a document, a sheet and a deck go out as', () => {
  it('says what each file is to the exporter, and nothing of one it does not make', () => {
    const file = (path: string) => ({ at: 'file', host: 'h', path })
    expect(['Run.tcdoc', 'Plan.docx', 'B.tcsheet', 'B.xlsx', 'B.xlsm', 'R.csv', 'T.pptx', 'T.key'].map((n) => exportFromOf(file(n), n))).toEqual(['doc', 'word', 'sheet', 'sheet', 'sheet', 'sheet', 'deck', 'deck'])
    for (const n of ['Old.doc', 'B.xls', 'B.ods', 'R.tsv', 'Brief.pdf', 'notes.txt', 'Folder']) expect(exportFromOf(file(n), n), n).toBeNull()
    expect(exportFromOf({ at: 'lifeos', table: 'docs' }, 'Run of show')).toBe('doc')
    expect(exportFromOf({ at: 'lifeos', table: 'sheets' }, 'Budget')).toBe('sheet')
    expect(exportFromOf({ at: 'lifeos', table: 'projectDocs' }, 'Note')).toBeNull()
    expect(exportFromOf({ at: 'drive' }, 'Plan.docx')).toBeNull()
    expect(exportFromOf(null, 'Plan.docx')).toBeNull()
  })

  it("leaves a file's own format out (that is Download), and a document's Web page to the open editor", () => {
    const ids = (name: string): string[] | undefined => rowExports({ at: 'file' }, name)?.formats.map((f) => f.id)
    expect(ids('B.xlsm')).not.toContain('xlsx')
    expect(ids('R.csv')).not.toContain('csv')
    expect(ids('T.odp')).not.toContain('odp')
    expect(ids('T.ppt')).toEqual(['pptx', 'pdf', 'pics', 'video', 'odp'])
    expect(ids('Run.tcdoc')).not.toContain('html')
    expect(ids('Plan.docx')).toEqual(['pdf', 'odt', 'rtf'])
  })
})
