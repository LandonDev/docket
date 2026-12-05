import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClientRequestSchema } from '@shared/contract'
import type { FileExported } from '@shared/contract-work-files'
import { rowExports } from '@shared/work/exportFormats'
import type { Caller } from '../modules'
import { EXPORT_GONE } from './exportFile'
import { closeFilesState } from './handle'
import { files } from './index'
import { copyDirOf } from '../office/files/handle'
import { setCopyAllowed } from '../office/files/library'
import { filesPaneOf } from '@shared/work/canvas'
import { at, approver, makeRig, phone, reader, thread, window, WS, type Rig } from './testkit'

/**
 * Export as from a Files row (docs/agents/work-files.md "Export as"): `work.files.export` makes a document, a sheet or
 * a deck in another format by the makers Preview and a mail's attach use, stood in for here (each has its own tests),
 * and hands it back in parts, fenced as a read of the file's own bytes is.
 */

const made = vi.hoisted(() => ({ calls: [] as unknown[][] }))
vi.mock('../formats/exporter', () => ({
  exportDoc: async (_ctx: unknown, _by: unknown, p: { source: unknown; format: string }) => (made.calls.push(['exportDoc', p.source, p.format]), { name: `Run of show.${p.format}`, data: Buffer.from(`doc as ${p.format}`).toString('base64'), warnings: [] })
}))
vi.mock('../docs/target', () => ({ targetOf: async (_ctx: unknown, _by: unknown, _m: string, source: unknown) => ({ at: 'file', source }) }))
vi.mock('../formats/itemFile', () => ({
  documentFile: async (_ctx: unknown, t: { source: unknown }, format: string) => (made.calls.push(['documentFile', t.source, format]), new TextEncoder().encode('doc as pdf')),
  toPdf: async (_ctx: unknown, from: string) => (made.calls.push(['toPdf', from]), new TextEncoder().encode('word as pdf'))
}))
vi.mock('../sheets/held', async (original) => ({
  ...(await original<typeof import('../sheets/held')>()),
  ensureCsvSheet: () => undefined,
  sheetsOf: async () => ({})
}))
vi.mock('../sheets/preview', async () => {
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const dir = join((await import('node:os')).tmpdir(), `tc-export-sheet-${process.pid}`)
  return {
    exportPreview: async (_s: unknown, item: { source: unknown; title: string }, p: { format: string }) => {
      made.calls.push(['exportPreview', item.source, p.format])
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, `a.${p.format}`), `sheet as ${p.format}`)
      return { rev: p.format.padEnd(32, '0'), size: `sheet as ${p.format}`.length, name: `Budget.${p.format}`, drops: [] }
    },
    storeFor: () => ({ store: { get: (rev: string) => ({ rev, ext: rev.replace(/0+$/, '') }), fileOf: (meta: { ext: string }) => join(dir, `a.${meta.ext}`) } })
  }
})
vi.mock('../slides/out', async () => {
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const dir = join((await import('node:os')).tmpdir(), `tc-export-deck-${process.pid}`)
  return {
    deckOut: async (_ctx: unknown, item: { source: unknown }, _by: unknown, ask: { format: string }) => {
      made.calls.push(['deckOut', item.source, ask.format])
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, ask.format), `deck as ${ask.format}`)
      return { file: { rev: ask.format, size: `deck as ${ask.format}`.length, name: `Talk.${ask.format === 'pics' ? 'zip' : ask.format === 'video' ? 'mp4' : ask.format}` } }
    },
    outPath: async (_ctx: unknown, _item: unknown, rev: string) => join(dir, rev)
  }
})
vi.mock('./places/lifeos', async (original) => ({
  ...(await original<typeof import('./places/lifeos')>()),
  openLifeos: async (_ctx: unknown, _by: unknown, workspaceId: string, ref: { table: string; id: string }) => {
    if (workspaceId !== WS || ref.id === 'other-sector') throw new Error('That LifeOS file is not in this job.')
    return { key: ref.id, kind: ref.table === 'docs' ? 'document' : 'sheet', source: ref, name: ref.table === 'docs' ? 'Run of show' : 'Budget' }
  }
}))

let rig: Rig
beforeEach(() => {
  rig = makeRig()
  made.calls.length = 0
  writeFileSync(join(rig.folder, 'Plan.docx'), 'word')
  writeFileSync(join(rig.folder, 'Talk.pptx'), 'deck')
  writeFileSync(join(rig.folder, 'Roster.csv'), 'a,b')
  // The converter stands in for LibreOffice: it writes what it was asked for.
  ;(rig.ctx as { convert: unknown }).convert = async (job: { from: string; to: string; input: string }) => {
    made.calls.push(['convert', job.from, job.to])
    const output = `${job.input}.${job.to}`
    writeFileSync(output, `word as ${job.to}`)
    return { output, warnings: [] }
  }
})
afterEach(() => {
  closeFilesState(rig.db)
  rig.close()
})

async function call(params: Record<string, unknown>, by: Caller = window): Promise<FileExported> {
  const req = ClientRequestSchema.parse({ id: '1', method: 'work.files.export', params: { workspaceId: WS, offset: 0, length: 1024, ...params } })
  const out = await files.handle!(req, rig.ctx, by)
  if (!out.handled) throw new Error('not handled')
  return out.result as FileExported
}
const text = (out: FileExported): string => Buffer.from(out.data, 'base64').toString()

describe('work.files.export, Export as from a row', () => {
  it('makes every format Files offers, for each kind, by its kind\'s own maker', async () => {
    const tcdoc = at(join(rig.folder, 'Run of show.tcdoc'))
    const word = at(join(rig.folder, 'Plan.docx'))
    const xlsx = at(join(rig.folder, 'Budget.xlsx'))
    const csv = at(join(rig.folder, 'Roster.csv'))
    const deck = at(join(rig.folder, 'Talk.pptx'))
    const lifeDoc = { at: 'lifeos', table: 'docs', id: 'd1' } as const
    const lifeSheet = { at: 'lifeos', table: 'sheets', id: 's1' } as const
    const want: [unknown, string, unknown[]][] = []
    for (const f of rowExports(tcdoc, 'Run of show.tcdoc')!.formats) want.push([tcdoc, f.id, f.id === 'pdf' ? ['documentFile', tcdoc, 'pdf'] : ['exportDoc', tcdoc, f.id]])
    for (const f of rowExports(lifeDoc, '')!.formats) want.push([lifeDoc, f.id, f.id === 'pdf' ? ['documentFile', lifeDoc, 'pdf'] : ['exportDoc', lifeDoc, f.id]])
    for (const f of rowExports(word, 'Plan.docx')!.formats) want.push([word, f.id, f.id === 'pdf' ? ['toPdf', 'docx'] : ['convert', 'docx', f.id]])
    for (const ref of [xlsx, csv, lifeSheet]) for (const f of rowExports(ref, ref.at === 'file' ? ref.path : '')!.formats) want.push([ref, f.id, ['exportPreview', ref, f.id]])
    for (const f of rowExports(deck, 'Talk.pptx')!.formats) want.push([deck, f.id, ['deckOut', deck, f.id]])
    expect(want.map(([, id]) => id).join(' ')).toBe('docx pdf md odt rtf docx pdf md odt rtf pdf odt rtf pdf ods xls csv tsv html xlsx pdf ods xls tsv html xlsx pdf ods xls csv tsv html pdf pics video odp')
    for (const [ref, format, call0] of want) {
      made.calls.length = 0
      const out = await call({ ref, format })
      expect(made.calls[0], `${JSON.stringify(ref)} ${format}`).toEqual(call0)
      expect(out.end).toBe(true)
      expect(text(out).endsWith(` as ${format}`)).toBe(true)
    }
  })

  it('names the file by its own stem and the format', async () => {
    expect((await call({ ref: at(join(rig.folder, 'Plan.docx')), format: 'pdf' })).name).toBe('Plan.pdf')
    expect((await call({ ref: at(join(rig.folder, 'Plan.docx')), format: 'odt' })).name).toBe('Plan.odt')
    expect((await call({ ref: at(join(rig.folder, 'Talk.pptx')), format: 'video' })).name).toBe('Talk.mp4')
  })

  it("refuses a format Files does not offer for the file: its own, one only the open editor makes, or a file with none", async () => {
    await expect(call({ ref: at(join(rig.folder, 'Plan.docx')), format: 'docx' })).rejects.toThrow('open it and use Export…')
    await expect(call({ ref: at(join(rig.folder, 'Plan.docx')), format: 'md' })).rejects.toThrow('open it and use Export…')
    await expect(call({ ref: at(join(rig.folder, 'Run of show.tcdoc')), format: 'html' })).rejects.toThrow('open it and use Export…')
    await expect(call({ ref: at(join(rig.folder, 'Budget.xlsx')), format: 'xlsx' })).rejects.toThrow('open it and use Export…')
    await expect(call({ ref: at(join(rig.folder, 'notes.txt')), format: 'pdf' })).rejects.toThrow('open it and use Export…')
    expect(made.calls).toEqual([])
  })

  it('hands the file back in parts, each part naming what was made, and lets it go after the last', async () => {
    const ref = at(join(rig.folder, 'Plan.docx'))
    const first = await call({ ref, format: 'odt', length: 4 })
    expect([text(first), first.end, first.size]).toEqual(['word', false, 'word as odt'.length])
    const rest = await call({ ref, format: 'odt', offset: 4, length: 1024, made: first.made })
    expect([text(rest), rest.end]).toEqual([' as odt', true])
    // Made once: the later part made nothing again.
    expect(made.calls.filter((c) => c[0] === 'convert')).toHaveLength(1)
    await expect(call({ ref, format: 'odt', offset: 0, made: first.made })).rejects.toThrow(EXPORT_GONE)
    // A part names the file and format it was made of: another's name reads nothing.
    const again = await call({ ref, format: 'odt', length: 2 })
    await expect(call({ ref, format: 'rtf', offset: 2, made: again.made })).rejects.toThrow(EXPORT_GONE)
    await expect(call({ ref: at(join(rig.folder, 'Talk.pptx')), format: 'pdf', offset: 2, made: again.made })).rejects.toThrow(EXPORT_GONE)
  })

  it("is fenced as a read of the file's own bytes: a remote key gets the workspace's folder and LifeOS, never a library's, the VM's or a path outside", async () => {
    expect(text(await call({ ref: at(join(rig.folder, 'Plan.docx')), format: 'pdf' }, reader))).toBe('word as pdf')
    expect(text(await call({ ref: { at: 'lifeos', table: 'docs', id: 'd1' }, format: 'md' }, phone))).toBe('doc as md')
    const lib = at(join(rig.team, 'General', 'Plan.docx'))
    expect(text(await call({ ref: lib, format: 'pdf' }))).toBe('word as pdf')
    await expect(call({ ref: lib, format: 'pdf' }, phone)).rejects.toThrow()
    await expect(call({ ref: at('C:\\Users\\tcuser\\OneDrive - Dummy U\\Plan.docx'), format: 'pdf' })).rejects.toThrow()
    await expect(call({ ref: at(join(rig.otherFolder, 'Payroll.xlsx')), format: 'pdf' }, phone)).rejects.toThrow()
    await expect(call({ ref: { at: 'lifeos', table: 'docs', id: 'other-sector' }, format: 'md' })).rejects.toThrow('not in this job')
    // A thread makes its files with its own tools (mail_attach): never this door.
    await expect(call({ ref: at(join(rig.folder, 'Plan.docx')), format: 'pdf' }, thread('t1'))).rejects.toThrow()
  })
})

describe('work.files.export of a file Open takes in as a copy (the VM\'s, another computer\'s)', () => {
  const MAC = 'env_mac'
  const macFile = { at: 'file', host: MAC, path: '/Users/l/Library/CloudStorage/OneDrive-Dummy U/Plan.docx' } as const
  let reads = 0
  beforeEach(() => {
    reads = 0
    // His Mac, as the host link reaches it: its file's bytes, a piece at a time (office/files/handle.ts `copyIn`).
    Object.assign(rig.ctx, {
      peer(host: string) {
        return {
          async call(_module: string, verb: string, args: { offset: number }) {
            if (host !== MAC) throw new Error(`host offline: ${host} has no live link to this host`)
            if (verb !== 'filesRead') throw new Error(`${verb} is not answered there`)
            reads++
            return { name: 'Plan.docx', data: Buffer.from('word').subarray(args.offset).toString('base64'), version: 'v1', size: 4, end: true }
          }
        }
      }
    })
  })
  const openWords = async (ref: unknown, by: Caller = window): Promise<string> => {
    const req = ClientRequestSchema.parse({ id: '1', method: 'work.files.open', params: { workspaceId: WS, ref } })
    return files.handle!(req, rig.ctx, by).then(() => 'opened', (err: Error) => err.message)
  }
  const exportWords = (ref: unknown, by: Caller = window): Promise<string> => call({ ref, format: 'pdf' }, by).then(() => 'exported', (err: Error) => err.message)
  const left = (): string[] => {
    const dir = copyDirOf(rig.dataDir, filesPaneOf(WS))
    const walk = (d: string): string[] => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)])) : [])
    return walk(dir)
  }

  it("is refused where Open is, in Open's own words: the workspace keeps Teams files where they are, the VM is not set up", async () => {
    const vm = at('C:\\Users\\tcuser\\Dummy U\\Esports Staff - Documents\\General\\Plan.docx')
    setCopyAllowed(rig.db, WS, false)
    for (const ref of [macFile, vm]) {
      const words = await openWords(ref)
      expect(words).not.toBe('opened')
      expect(await exportWords(ref)).toBe(words)
    }
    // A key that may only read opens no copy, so it exports none: refused in the words open's capability check says.
    setCopyAllowed(rig.db, WS, true)
    expect(await exportWords(macFile, reader)).toBe('forbidden: work.files.open needs operate')
    expect(reads).toBe(0)
  })

  it('makes the file from a copy taken in as Open takes it, for his remote window too, and leaves no copy, tab or record behind', async () => {
    setCopyAllowed(rig.db, WS, true)
    made.calls.length = 0
    expect(text(await call({ ref: macFile, format: 'pdf' }, approver))).toBe('word as pdf')
    expect(made.calls[0]).toEqual(['toPdf', 'docx'])
    expect(text(await call({ ref: macFile, format: 'odt' }))).toBe('word as odt')
    expect(reads).toBe(2)
    expect(left()).toEqual([])
    expect(rig.db.prepare('SELECT COUNT(*) AS n FROM work_files_copies').get()).toEqual({ n: 0 })
    expect((rig.db.prepare('SELECT COUNT(*) AS n FROM work_files_tabs').get() as { n: number }).n).toBe(0)
    // Its later parts read on from what was made: the copy is not taken in again.
    const first = await call({ ref: macFile, format: 'rtf', length: 2 })
    await call({ ref: macFile, format: 'rtf', offset: 2, made: first.made })
    expect(reads).toBe(3)
  })

  it("makes a tab's copy's file from the copy that tab holds, and leaves that copy as it was", async () => {
    setCopyAllowed(rig.db, WS, true)
    expect(await openWords(macFile)).toBe('opened')
    const copies = left()
    expect(copies).toHaveLength(1)
    const before = reads
    expect(text(await call({ ref: macFile, format: 'pdf' }))).toBe('word as pdf')
    expect(reads).toBe(before)
    expect(left()).toEqual(copies)
  })
})

