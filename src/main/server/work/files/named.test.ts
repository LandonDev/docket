import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { filesPaneOf } from '@shared/work'
import { appRoot } from '../../appRoot'
import { canvasTools } from '../canvas/tools'
import type { ToolCtx, WorkTool } from '../modules'
import { pdfTools } from '../pdf/tools'
import { sheetTools } from '../sheets/tools'
import { ANOTHER_JOBS, DOCKETS_OWN, KEPT_BY_DOCKET, NAME_IN_NO_JOB, NO_FILE_AT, pathNamed, refuseOutside } from './named'
import { setSearchCaps } from './search'
import { makeRig, WS, type Rig } from './testkit'
import { filesTools } from './tools'

/** A file a thread names to another tool, by the name files_list answers (files/named.ts), and what it may write. */

let rig: Rig
const as = (sessionId = 't1'): ToolCtx => Object.assign(Object.create(null), rig.ctx, { scope: rig.ctx.scopeOf(sessionId)!, sessionId, signal: new AbortController().signal }) as ToolCtx
const put = (...parts: string[]): string => {
  const path = join(...parts)
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, 'x')
  return path
}
const refusal = (words: string, ctx = as()): Promise<string> => pathNamed(ctx, words).then((p) => `opened ${p}`, (err: Error) => err.message)

beforeEach(() => void (rig = makeRig()))
afterEach(() => {
  setSearchCaps(null)
  rig.close()
})

describe('a name files_list answers', () => {
  it('opens the one file of that name, at the top or in a folder, with every name the list gives', async () => {
    const list = filesTools.find((t) => t.name === 'files_list')!
    for (const at of ['', 'Events']) {
      const { entries } = (await list.run(list.input.parse({ place: 'folder', path: at }), as())).structuredContent as { entries: { file: string; kind: string }[] }
      const files = entries.filter((e) => e.kind !== 'folder')
      expect(files.length).toBeGreaterThan(0)
      for (const e of files) expect(await pathNamed(as(), e.file)).toBe(join(rig.folder, e.file))
    }
    expect(await pathNamed(as(), 'Bracket.pdf')).toBe(join(rig.folder, 'Events', 'Spring LAN', 'Bracket.pdf'))
    // A library's file is in the thread's places too.
    expect(await pathNamed(as(), 'Spring budget.xlsx')).toBe(join(rig.team, 'General', 'Spring budget.xlsx'))
  })

  it('takes a name in another case, and the one written as asked before it', async () => {
    expect(await pathNamed(as(), 'run of show.TCDOC')).toBe(join(rig.folder, 'Run of show.tcdoc'))
    // An accent is spelled two ways on a disk, and the list answers either.
    put(rig.folder, 'Events', 'Cafe\u0301 plan.tcdoc')
    for (const name of ['Caf\u00e9 plan.tcdoc', 'Cafe\u0301 plan.tcdoc']) expect((await pathNamed(as(), name)).normalize('NFC')).toBe(join(rig.folder, 'Events', 'Caf\u00e9 plan.tcdoc'))
    if (process.platform !== 'linux') return
    put(rig.folder, 'Events', 'run of show.tcdoc')
    expect(await pathNamed(as(), 'Run of show.tcdoc')).toBe(join(rig.folder, 'Run of show.tcdoc'))
  })

  it('opens none of several, and lists them by place and path, never by a path of the host', async () => {
    put(rig.folder, 'Plan.tcdoc')
    expect(await pathNamed(as(), 'Plan.tcdoc')).toBe(join(rig.folder, 'Plan.tcdoc'))
    // The second made a moment after the first was found.
    put(rig.folder, 'Events', 'Plan.tcdoc')
    const said = await refusal('Plan.tcdoc')
    expect(said).toMatch(/^2 files are named "Plan.tcdoc", so none was opened:/)
    expect(said).toContain('{"place":"folder","path":"Plan.tcdoc"}')
    expect(said).toContain('{"place":"folder","path":"Events/Plan.tcdoc"}')
    expect(said).toContain('files_open')
    expect(said).not.toContain(rig.base)
    // With its folder it is one file.
    expect(await pathNamed(as(), 'Events/Plan.tcdoc')).toBe(join(rig.folder, 'Events', 'Plan.tcdoc'))
  })

  it('refuses a name no place holds, and never reads it against the working folder', async () => {
    const said = await refusal('Never made.tcdoc')
    expect(said).toMatch(/^No file named "Never made.tcdoc" in this job's places on this computer\. .*files_list.*files_open/)
    // This process stands in the repo: a file of it by that name is not the thread's.
    expect(await refusal('package.json')).toMatch(/^No file named/)
    expect(await refusal('src/main/index.ts')).toMatch(/^No file named/)
  })

  it('reaches no other job, no link out, no parent folder and no folder', async () => {
    expect(await refusal('Payroll.xlsx')).toMatch(/^No file named/)
    expect(await refusal('secret.txt')).toMatch(/^No file named/)
    if (process.platform !== 'win32') expect(await refusal('way out/secret.txt')).toMatch(/^No file named/)
    expect(await refusal('../Other Job/Payroll.xlsx')).toContain('no "." or ".."')
    expect(await refusal('Events')).toMatch(/^No file named/)
    expect(await pathNamed(as('t2'), 'Payroll.xlsx')).toBe(join(rig.otherFolder, 'Payroll.xlsx'))
  })

  it('does not take a single match for the only one when the search stopped early', async () => {
    setSearchCaps({ dirs: 1 })
    const said = await refusal('Run of show.tcdoc')
    expect(said).toMatch(/^One file is named "Run of show.tcdoc", but another may be: the search stopped/)
    expect(said).toContain('{"place":"folder","path":"Run of show.tcdoc"}')
  })

  it('has no folder to look in for a chat in no job', async () => {
    expect(await refusal('Run of show.tcdoc', as('chat'))).toBe(NAME_IN_NO_JOB('Run of show.tcdoc'))
  })

  it('takes a full path as it is, once a file is there', async () => {
    const path = join(rig.outside, 'secret.txt')
    expect(await pathNamed(as(), path)).toBe(path)
    for (const gone of [join(rig.folder, 'Gone.tcdoc'), join(rig.folder, 'Events')]) expect(await refusal(gone)).toBe(NO_FILE_AT(gone))
  })
})

describe('a drive path', () => {
  it("is the Windows VM's on this host, and this computer's own on Windows, where it passes the same checks", async () => {
    const tool = canvasTools.find((t) => t.name === 'canvas_open')!
    const open = async () => {
      const got = await tool.run(tool.input.parse({ kind: 'document', title: 'It', source: { at: 'file', host: 'env_pc', path: 'C:\\Work\\Plan.tcdoc' } }), as())
      return (got.content[0] as { text: string }).text
    }
    const was = process.platform
    try {
      Object.defineProperty(process, 'platform', { value: 'linux' })
      expect(await open()).toMatch(/^Opened It/)
      Object.defineProperty(process, 'platform', { value: 'win32' })
      expect(await open()).toContain('a name on another computer')
    } finally {
      Object.defineProperty(process, 'platform', { value: was })
    }
  })
})

describe('where a thread may write by path', () => {
  const said = (path: string, named = true, ctx = as()): string | null => {
    try {
      refuseOutside(ctx, path, named)
      return null
    } catch (err) {
      return (err as Error).message
    }
  }

  it("writes in its job's folder and on his disk, never in Docket's program folder", () => {
    expect(said(join(rig.folder, 'Run of show.tcdoc'))).toBeNull()
    expect(said(join(rig.outside, 'secret.txt'))).toBeNull()
    for (const named of [true, false]) expect(said(join(appRoot(), 'Plan.tcdoc'), named)).toBe(DOCKETS_OWN)
    // A name with no folder is read there too, so it is refused; a file in the Windows VM is on no disk of this host.
    expect(said('Plan.tcdoc', false)).toBe(DOCKETS_OWN)
    if (process.platform !== 'win32') expect(said('Z:\\OneDrive\\Show.pptx', false)).toBeNull()
    // A job whose folder holds the program's does not open it.
    rig.db.prepare('UPDATE workspaces SET path = ? WHERE id = ?').run(join(appRoot(), '..'), WS)
    expect(said(join(appRoot(), 'Plan.tcdoc'))).toBe(DOCKETS_OWN)
    rig.db.prepare('UPDATE workspaces SET path = ? WHERE id = ?').run(rig.folder, WS)
    if (process.platform === 'win32') return
    symlinkSync(appRoot(), join(rig.outside, 'link'))
    expect(said(join(rig.outside, 'link', 'Plan.tcdoc'))).toBe(DOCKETS_OWN)
  })

  it("keeps out of another job's folder and Docket's own data, unless the file is open in its job", () => {
    const theirs = put(rig.otherFolder, 'Plan.tcdoc')
    const kept = put(rig.dataDir, 'work-files', 'word', 'abc', 'Plan.tcdoc')
    const another = put(rig.dataDir, 'canvas', 't2', 'i9', 'Plan.tcdoc')
    expect(said(theirs)).toBe(ANOTHER_JOBS)
    // A chat in no job reaches every job's documents.
    expect(said(theirs, true, as('chat'))).toBeNull()
    expect(said(theirs, true, as('t2'))).toBeNull()
    expect(said(kept)).toBe(KEPT_BY_DOCKET)
    expect(said(another)).toBe(KEPT_BY_DOCKET)
    expect(said(put(rig.dataDir, 'canvas', 't1', 'i1', 'Plan.tcdoc'))).toBeNull()
    // What was attached to a thread of this job, never to another's.
    rig.scopes.set('t1b', { workspaceId: WS })
    for (const id of ['t1', 't1b']) for (const root of ['attachments', 'canvas']) expect(said(put(rig.dataDir, root, id, 'Plan.tcdoc'))).toBeNull()
    for (const id of ['t2', 'chat', 'gone']) expect(said(put(rig.dataDir, 'attachments', id, 'Plan.tcdoc'))).toBe(KEPT_BY_DOCKET)
    // He opened one beside the thread, and one in the job's Files.
    const source = (path: string) => ({ at: 'file' as const, host: rig.ctx.host, path })
    const his = rig.canvas.open('t1', { kind: 'document', source: source(theirs), title: 'Plan' })
    rig.canvas.open(filesPaneOf(WS), { kind: 'document', source: source(kept), title: 'Plan' })
    expect(said(theirs)).toBeNull()
    expect(said(kept)).toBeNull()
    expect(said(another)).toBe(KEPT_BY_DOCKET)
    // Its tab closed, the rule stands again.
    rig.canvas.close(his.id)
    expect(said(theirs)).toBe(ANOTHER_JOBS)
  })
})

describe('the sheet and PDF tools', () => {
  const run = async (tools: WorkTool[], name: string, args: Record<string, unknown>): Promise<string> => {
    const tool = tools.find((t) => t.name === name)!
    return ((await tool.run(tool.input.parse(args), as())).content[0] as { text: string }).text
  }

  it('look a name up the same way, and write no sheet of another job', async () => {
    expect(await run(sheetTools, 'sheet_read', { file: 'Never made.xlsx', range: 'A1' })).toMatch(/^No file named "Never made.xlsx"/)
    expect(await run(pdfTools, 'pdf_extract', { file: 'Never made.pdf' })).toMatch(/^No file named "Never made.pdf"/)
    // Found: the file's own bytes are what it says next.
    expect(await run(pdfTools, 'pdf_extract', { file: 'Bracket.pdf' })).toBe('Bracket.pdf is not a PDF.')
    expect(await run(sheetTools, 'sheet_read', { file: 'notes.txt', range: 'A1' })).toMatch(/^notes.txt is not a workbook/)
    const cells = [{ at: 'A1', v: 1 }]
    expect(await run(sheetTools, 'sheet_write', { file: join(rig.otherFolder, 'Payroll.xlsx'), cells, because: 'own' })).toBe(ANOTHER_JOBS)
  })
})

describe('canvas_open', () => {
  const tool = canvasTools.find((t) => t.name === 'canvas_open')!
  const open = async (kind: string, path: string, host = rig.ctx.host) => {
    const got = await tool.run(tool.input.parse({ kind, title: 'It', source: { at: 'file', host, path } }), as())
    return { text: (got.content[0] as { text: string }).text, error: got.isError === true }
  }

  it('opens a name as the file it is, by its full path on this computer', async () => {
    for (const host of [rig.ctx.host, 'this computer']) {
      expect((await open('document', 'Run of show.tcdoc', host)).text).toContain(join(rig.folder, 'Run of show.tcdoc'))
      expect(rig.ctx.canvas.forSession(as().sessionId).at(-1)?.source).toEqual({ at: 'file', host: rig.ctx.host, path: join(rig.folder, 'Run of show.tcdoc') })
    }
    expect((await open('document', 'Never made.tcdoc')).text).toMatch(/^No file named/)
    expect((await open('document', 'Plan.tcdoc', 'env_mac')).text).toContain('files_open')
  })

  it('opens no blank for a document that is not there, and nothing it may not write', async () => {
    const gone = join(rig.folder, 'Gone.tcdoc')
    expect((await open('document', gone)).text).toBe(NO_FILE_AT(gone))
    const theirs = put(rig.otherFolder, 'Plan.tcdoc')
    expect((await open('document', theirs)).text).toBe(ANOTHER_JOBS)
    expect((await open('document', theirs, 'loose word')).text).toBe(ANOTHER_JOBS)
    // One only read stays open to it, and opens no door to a write.
    expect((await open('pdf', theirs)).error).toBe(false)
    expect(() => refuseOutside(as(), theirs, true)).toThrow(ANOTHER_JOBS)
    expect((await open('document', theirs)).text).toBe(ANOTHER_JOBS)
    // Nor does the same deck named for PowerPoint.
    const deck = put(rig.otherFolder, 'Deck.pptx')
    const office = (path: string) => tool.run(tool.input.parse({ kind: 'slides', title: 'It', source: { at: 'microsoft', host: rig.ctx.host, app: 'powerpoint', name: 'Deck.pptx', ref: { kind: 'path', path } } }), as())
    expect(((await office(deck)).content[0] as { text: string }).text).toBe(ANOTHER_JOBS)
    expect((await office(put(rig.folder, 'Mine.pptx'))).isError).toBeFalsy()
    // Not there yet is no way in either.
    expect((await open('sheet', join(rig.otherFolder, 'Later.xlsx'))).text).toBe(ANOTHER_JOBS)
    rmSync(theirs)
  })
})
