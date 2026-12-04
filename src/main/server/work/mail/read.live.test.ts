import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Document, Packer, Paragraph, TextRun } from 'docx'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { SessionMeta } from '@shared/events'
import type { WorkScope } from '@shared/work'
import { openDb, Store } from '../../db'
import type { SessionRegistry } from '../../sessions'
import { LIBREOFFICE_CONVERTERS } from '../formats'
import { Toolchain } from '../formats/tools'
import { WORK_MODULES, type ToolCtx, type WorkModule } from '../modules'
import { PDF_CONVERTERS } from '../pdf/extract'
import { readCsv, writeXlsxWhole } from '../sheets/writer'
import { MAIL_CONVERTERS, mailAttachmentTool, pngSize, TILE } from './read'

/**
 * mail_attachment through the real tools (docs/agents/work-mail.md "A mail's files, for a thread"), behind
 * TEMP_CODE_WORK_TOOLS_DATA (a userData whose toolchain has ffmpeg, LibreOffice and the PDF reader; /srv/agents/temp-code-data
 * on the box). LifeOS is a stand-in serving dummy files; nothing leaves this process.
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

describe.skipIf(!DATA)('mail_attachment through the real tools', () => {
  let dir: string
  let db: ReturnType<typeof openDb>
  let work: ReturnType<typeof import('../ctx').startWork>
  const files: Record<string, { name: string; contentType: string; bytes: Buffer; inline?: boolean }> = {}

  const ctx = (): ToolCtx => {
    vi.stubGlobal('fetch', async (url: string) => new Response(new Uint8Array(files[url.split('/').pop()!]!.bytes)))
    const view = { thread: { _id: 'th1', sector: 'life' }, messages: [{ _id: 'm1', attachments: Object.entries(files).map(([partId, f]) => ({ partId, name: f.name, contentType: f.contentType, size: f.bytes.length, inline: !!f.inline, url: `https://lifeos.test/store/${partId}`, fetch: 'done' })) }] }
    const owner = { query: async (fn: string) => (fn === 'mail:thread' ? view : null), mutation: async () => null }
    return { ...work.ctx, scope: { sessionId: 't1', workspaceId: 'w1', sector: 'life', host: 'env_test', away: false, routineRunId: null, shared: () => false }, sessionId: 't1', signal: new AbortController().signal, mentionReach: () => ({ sectors: ['life'] }), lifeos: { connected: () => true, owner: () => owner } } as unknown as ToolCtx
  }
  const read = async (args: Record<string, unknown>) => {
    const got = await mailAttachmentTool.run(args, ctx())
    return { text: got.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n'), images: got.content.flatMap((c) => (c.type === 'image' ? [c] : [])), error: !!got.isError }
  }

  beforeAll(async () => {
    const { startWork } = await import('../ctx')
    const { canvas } = await import('../canvas')
    dir = mkdtempSync(join(tmpdir(), 'tc-mail-read-live-'))
    symlinkSync(join(DATA!, 'work-tools'), join(dir, 'work-tools'))
    db = openDb(join(dir, 'test.db'))
    WORK_MODULES.splice(0, WORK_MODULES.length, { id: 'formats', ensure() {}, convert: [...LIBREOFFICE_CONVERTERS, ...PDF_CONVERTERS, ...MAIL_CONVERTERS] } as WorkModule)
    const registry = { get: (id: string) => ({ id, provider: 'claude', workspaceId: 'w1', scope: 'work' }) as SessionMeta, eventsAfter: () => [], onRemoved: () => () => {}, onWorkspaceDeleted: () => () => {} } as unknown as SessionRegistry
    work = startWork({ db, store: new Store(db), registry, environmentId: 'env_test', dataDir: dir, log: () => {}, remoteFence: { roots: () => [], denied: () => [] } }, [canvas])
    await work.handle({ id: '1', method: 'work.set', params: { enabled: true } } as never, { kind: 'local', caps: ['read', 'operate', 'approve', 'admin'] } as never)

    // A Word file with small words, also drawn as a page and made tall: the screenshot.
    const docx = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph({ children: [new TextRun({ text: 'The gate code is 4417.', size: 16 })] }), new Paragraph('Two long tables by the stage.')] }] }))
    files.word = { name: 'Seating.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: Buffer.from(docx) }
    const docxPath = join(dir, 'shot.docx')
    writeFileSync(docxPath, docx)
    const pdf = (await work.ctx.convert({ from: 'docx', to: 'pdf', input: docxPath })).output
    const page = (await work.ctx.convert({ from: 'pdf', to: 'png', input: pdf, options: { page: 1 } })).output
    const tall = join(dir, 'tall.png')
    const ffmpeg = new Toolchain(DATA!).bin('ffmpeg')!
    const pad = spawnSync(ffmpeg, ['-v', 'error', '-y', '-i', page, '-vf', `scale=1170:-2,pad=1170:${TILE * 2 + 400}:0:0:white`, tall])
    expect(pad.status).toBe(0)
    files.shot = { name: 'screenshot.png', contentType: 'image/png', bytes: readFileSync(tall) }
    files.inline = { name: 'image001.png', contentType: 'image/png', bytes: readFileSync(page), inline: true }
    // A PDF of two pages: words on the first, a scan (a picture, no text layer) on the second.
    const two = await PDFDocument.create()
    const font = await two.embedFont(StandardFonts.Helvetica)
    two.addPage([612, 792]).drawText('Invoice 1042 is due on Friday.', { x: 72, y: 700, size: 14, font })
    const scan = await two.embedPng(readFileSync(page))
    two.addPage([612, 792]).drawImage(scan, { x: 0, y: 0, width: 612, height: 792 })
    files.pdf = { name: 'invoice.pdf', contentType: 'application/pdf', bytes: Buffer.from(await two.save()) }
    files.book = { name: 'budget.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: Buffer.from(writeXlsxWhole(readCsv('Item,Cost\nTables,40\nChairs,12', 's1', 'Budget')).bytes) }
  }, 300_000)

  afterAll(async () => {
    vi.unstubAllGlobals()
    work?.close()
    db?.close()
    WORK_MODULES.splice(0, WORK_MODULES.length)
    rmSync(dir, { recursive: true, force: true })
  })

  it('a tall screenshot comes back as pictures the model sees, in bands no wider than a tile, never crushed', async () => {
    const got = await read({ refs: ['att:th1:m1:shot'] })
    expect(got.error, got.text).toBe(false)
    expect(got.images.length).toBe(3)
    for (const image of got.images) {
      const size = pngSize(Buffer.from(image.data, 'base64'))!
      expect(size.width).toBe(1170)
      expect(size.height).toBeLessThanOrEqual(TILE)
    }
    expect(got.text).toContain('It is tall: 3 bands')
    // MAIL_READ_SHOTS: the bands as the model gets them, for a real model to read (docs/agents/work-mail.md).
    const shots = process.env.MAIL_READ_SHOTS
    if (shots) got.images.forEach((image, i) => writeFileSync(join(shots, `band-${i + 1}.png`), Buffer.from(image.data, 'base64')))
  }, 300_000)

  it('an inline picture comes back as a picture too', async () => {
    const got = await read({ refs: ['att:th1:m1:inline'] })
    expect(got.images.length).toBeGreaterThanOrEqual(1)
    expect(got.text).toContain("in the mail's text")
  }, 300_000)

  it('a PDF comes back as its words by page, and its scanned page as a picture on request', async () => {
    const words = await read({ refs: ['att:th1:m1:pdf'] })
    expect(words.text).toContain('2 pages')
    expect(words.text).toContain('Invoice 1042 is due on Friday.')
    const scan = await read({ refs: ['att:th1:m1:pdf'], page: 2 })
    expect(scan.images.length).toBeGreaterThanOrEqual(1)
  }, 300_000)

  it('a Word file comes back as its words, an Excel file as its rows', async () => {
    const word = (await read({ refs: ['att:th1:m1:word'] })).text
    expect(word).toContain('The gate code is 4417.')
    const rows = (await read({ refs: ['att:th1:m1:book'] })).text
    expect(rows).toContain('Sheet "Budget"')
    expect(rows).toContain('Tables,40')
  }, 300_000)
})
