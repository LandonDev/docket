import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Document, Packer, Paragraph } from 'docx'
import { PDFDocument } from 'pdf-lib'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { SessionMeta } from '@shared/events'
import type { WorkScope } from '@shared/work'
import { openDb, Store } from '../../db'
import type { SessionRegistry } from '../../sessions'
import { LIBREOFFICE_CONVERTERS } from '../formats'
import { WORK_MODULES, type ToolCtx, type WorkModule } from '../modules'
import { readZip } from '../sheets/patch/zip'
import { readCsv, writeXlsxWhole } from '../sheets/writer'
import { SLIDES_CONVERTERS } from '../slides/deck'
import { TWELVE } from '../slides/fixtures/twelve'
import { writeNewDeck } from '../slides/newDeck'

/**
 * mail_attach through the real tools (docs/agents/work-mail.md "Attachments"), behind TEMP_CODE_WORK_TOOLS_DATA (a
 * userData whose toolchain has LibreOffice and python-pptx; /srv/agents/temp-code-data on the box): a dummy deck, an
 * Excel file and a Word file in a Work workspace's folder go out as the files a mail carries. LifeOS is a stand-in that
 * takes the bytes; nothing leaves this process.
 */

vi.mock('../scope', async (original) => ({
  ...(await original<typeof import('../scope')>()),
  scopePart: () => ({
    scopeOf: (id: string): WorkScope => ({ sessionId: id, workspaceId: 'w1', sector: 'life', host: 'env_test', away: false, routineRunId: null, shared: () => false }),
    createWorkspace: async () => {
      throw new Error('not in this test')
    },
    admitSession: () => {}
  })
}))

const DATA = process.env.TEMP_CODE_WORK_TOOLS_DATA

describe.skipIf(!DATA)('mail_attach through the real tools', () => {
  let dir: string
  let folder: string
  let db: ReturnType<typeof openDb>
  let work: ReturnType<typeof import('../ctx').startWork>
  let tool: typeof import('./attach').attachTool
  const sent: Array<{ name: string; bytes: Buffer }> = []
  const items: Record<string, string> = {}

  /** A thread's context with LifeOS a stand-in: one draft of this job, an upload address, and the attach that names it. */
  const ctx = (): ToolCtx => {
    let next = ''
    const owner = {
      query: async (fn: string) => (fn === 'compose:get' ? { row: { status: 'draft', sector: 'life', message: { kind: 'mail', attachments: [] } } } : null),
      mutation: async (fn: string, args: { files?: Array<{ name: string }> }) => {
        if (fn === 'compose:uploadUrl') return 'https://lifeos.test/upload'
        if (fn === 'compose:agentAttach') sent.at(-1)!.name = args.files![0]!.name
        return null
      }
    }
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      sent.push({ name: next, bytes: Buffer.from(init.body as Uint8Array) })
      return new Response(JSON.stringify({ storageId: 'st' }))
    })
    return { ...work.ctx, scope: { sessionId: 't1', workspaceId: 'w1', sector: 'life', host: 'env_test', away: false, routineRunId: null, shared: () => false }, sessionId: 't1', signal: new AbortController().signal, lifeos: { connected: () => true, owner: () => owner } } as unknown as ToolCtx
  }
  const attach = async (item: string, format: string): Promise<{ text: string; error: boolean; file?: { name: string; bytes: Buffer } }> => {
    const before = sent.length
    const got = await tool.run({ draft: 'd1', item: items[item], format }, ctx())
    const text = got.content.map((c) => (c.type === 'text' ? c.text : '')).join('')
    return { text, error: !!got.isError, ...(sent.length > before ? { file: sent.at(-1)! } : {}) }
  }
  const pages = async (b: Buffer): Promise<number> => (await PDFDocument.load(b)).getPageCount()

  beforeAll(async () => {
    const { startWork } = await import('../ctx')
    const { canvas } = await import('../canvas')
    const { slides } = await import('../slides')
    tool = (await import('./attach')).attachTool
    dir = mkdtempSync(join(tmpdir(), 'tc-attach-live-'))
    folder = join(dir, 'Job')
    symlinkSync(join(DATA!, 'work-tools'), join(dir, 'work-tools'))
    db = openDb(join(dir, 'test.db'))
    WORK_MODULES.splice(0, WORK_MODULES.length, { id: 'formats', ensure() {}, convert: [...LIBREOFFICE_CONVERTERS, ...SLIDES_CONVERTERS] } as WorkModule)
    const registry = { get: (id: string) => ({ id, provider: 'claude', workspaceId: 'w1', scope: 'work' }) as SessionMeta, eventsAfter: () => [], onRemoved: () => () => {}, onWorkspaceDeleted: () => () => {} } as unknown as SessionRegistry
    work = startWork({ db, store: new Store(db), registry, environmentId: 'env_test', dataDir: dir, log: () => {}, remoteFence: { roots: () => [folder], denied: () => [] } }, [canvas, slides])
    const { mkdirSync } = await import('node:fs')
    mkdirSync(folder)
    db.prepare(`INSERT INTO workspaces (id, name, path, kind, sector, created_at) VALUES ('w1', 'Job', ?, 'work', 'life', ?)`).run(folder, Date.now())
    const handled = await work.handle({ id: '1', method: 'work.set', params: { enabled: true } } as never, { kind: 'local', caps: ['read', 'operate', 'approve', 'admin'] } as never)
    expect(handled.handled).toBe(true)
    // The dummy files: a deck, an Excel workbook, a Word document.
    const deck = join(folder, 'Run of show.pptx')
    writeFileSync(deck, await writeNewDeck({ title: 'Run of show', slides: TWELVE.slice(0, 3) }))
    const book = join(folder, 'Table budget.xlsx')
    writeFileSync(book, writeXlsxWhole(readCsv('Item,Cost\nTables,40\nChairs,12', 's1', 'Budget')).bytes)
    const word = join(folder, 'Seating.docx')
    writeFileSync(word, await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('Two long tables by the stage.')] }] })))
    const open = (kind: 'slides' | 'sheet' | 'document', path: string, title: string) => work.ctx.canvas.open('t1', kind, { at: 'file', host: 'env_test', path }, title).id
    items.deck = open('slides', deck, 'Run of show.pptx')
    items.book = open('sheet', book, 'Table budget.xlsx')
    items.word = open('document', word, 'Seating.docx')
  }, 180_000)

  afterAll(async () => {
    vi.unstubAllGlobals()
    await work?.handle({ id: '2', method: 'work.set', params: { enabled: false } } as never, { kind: 'local', caps: ['admin'] } as never).catch(() => {})
    work?.close()
    db?.close()
    WORK_MODULES.splice(0, WORK_MODULES.length)
    rmSync(dir, { recursive: true, force: true })
  })

  it('a deck attaches as PowerPoint: a zip that holds ppt/presentation.xml', async () => {
    const got = await attach('deck', 'pptx')
    expect(got.error, got.text).toBe(false)
    expect(got.file!.name).toBe('Run of show.pptx')
    expect(got.file!.bytes.subarray(0, 4).toString('latin1')).toBe('PK\u0003\u0004')
    expect([...readZip(new Uint8Array(got.file!.bytes)).byName.keys()]).toContain('ppt/presentation.xml')
  }, 300_000)

  it('a deck attaches as PDF: a PDF with a page a slide', async () => {
    const got = await attach('deck', 'pdf')
    expect(got.error, got.text).toBe(false)
    expect(got.file!.name).toBe('Run of show.pdf')
    expect(got.file!.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    expect(await pages(got.file!.bytes)).toBe(3)
  }, 300_000)

  it('an Excel file attaches as PDF: a PDF with pages', async () => {
    const got = await attach('book', 'pdf')
    expect(got.error, got.text).toBe(false)
    expect(got.file!.name).toBe('Table budget.pdf')
    expect(got.file!.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    expect(await pages(got.file!.bytes)).toBeGreaterThan(0)
  }, 300_000)

  it('a Word file attaches as PDF: a PDF with pages', async () => {
    const got = await attach('word', 'pdf')
    expect(got.error, got.text).toBe(false)
    expect(got.file!.name).toBe('Seating.pdf')
    expect(got.file!.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    expect(await pages(got.file!.bytes)).toBeGreaterThan(0)
  }, 300_000)
})
