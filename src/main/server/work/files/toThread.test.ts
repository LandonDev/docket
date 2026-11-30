import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ClientRequestSchema } from '@shared/contract'
import type { FilesTabs } from '@shared/contract-work-files'
import type { CanvasItem } from '@shared/work'
import type { Caller } from '../modules'
import { closeFilesState, NOT_THIS_JOB, noThreadViewer } from './handle'
import { files } from './index'
import { at, makeRig, phone, window, WS, type Rig } from './testkit'

/**
 * Open beside a chat (docs/agents/work-files.md "Open beside a chat"): his press puts a file of the job in an existing
 * thread's own pane, in the kind Files seats it as, and makes no tab; a file the pane held before opens as that item.
 */

let rig: Rig
beforeEach(() => {
  rig = makeRig()
})
afterEach(() => {
  closeFilesState(rig.db)
  rig.close()
})

async function call<T>(method: string, params: Record<string, unknown>, by: Caller = window): Promise<T> {
  const req = ClientRequestSchema.parse({ id: '1', method, params: { workspaceId: WS, ...params } })
  const out = await files.handle!(req, rig.ctx, by)
  if (!out.handled) throw new Error(`${method} was not handled`)
  return out.result as T
}
const toThread = (path: string, by?: Caller, sessionId = 't1') => call<{ item: CanvasItem }>('work.files.toThread', { sessionId, ref: at(path) }, by)

describe('work.files.toThread', () => {
  it("opens a file of the workspace's folder in the thread's pane in its kind, and makes no tab", async () => {
    const { item } = await toThread(join(rig.folder, 'Events', 'Spring LAN', 'Bracket.pdf'))
    expect(item).toMatchObject({ sessionId: 't1', kind: 'pdf', title: 'Bracket.pdf', state: 'open', source: at(join(rig.folder, 'Events', 'Spring LAN', 'Bracket.pdf')) })
    expect(rig.canvas.list('t1').map((i) => i.id)).toEqual([item.id])
    expect((await call<FilesTabs>('work.files.tabs', {})).tabs.filter((t) => t.kind === 'file')).toEqual([])
  })

  it('opens a closed item again as the same item, never a second tab of it', async () => {
    const first = (await toThread(join(rig.folder, 'Budget.xlsx'))).item
    rig.canvas.close(first.id)
    const again = (await toThread(join(rig.folder, 'Budget.xlsx'))).item
    expect(again.id).toBe(first.id)
    expect(again.state).toBe('open')
    expect((await toThread(join(rig.folder, 'Budget.xlsx'))).item.id).toBe(first.id)
    expect(rig.canvas.list('t1')).toHaveLength(1)
  })

  it("seats text a Files tab edits as a document, as a thread's canvas always has", async () => {
    expect((await toThread(join(rig.folder, 'notes.txt'))).item.kind).toBe('document')
  })

  it('opens a library file of the job where it lies, under its hold rules', async () => {
    const { item } = await toThread(join(rig.team, 'General', 'Spring budget.xlsx'))
    expect(item.kind).toBe('sheet')
    expect(JSON.stringify(item.source)).toContain('Spring budget.xlsx')
  })

  it('refuses a file no kind of a thread shows, in words that name Files', async () => {
    writeFileSync(join(rig.folder, 'Bundle.zip'), 'zip')
    await expect(toThread(join(rig.folder, 'Bundle.zip'))).rejects.toThrow(noThreadViewer('Bundle.zip'))
  })

  it("refuses a thread of another job, and a remote key's file outside its roots", async () => {
    await expect(toThread(join(rig.folder, 'Budget.xlsx'), window, 't2')).rejects.toThrow(NOT_THIS_JOB)
    await expect(toThread(join(rig.folder, 'Budget.xlsx'), window, 'chat')).rejects.toThrow(NOT_THIS_JOB)
    await expect(toThread(join(rig.team, 'General', 'Plan.docx'), phone)).rejects.toThrow()
    expect(rig.canvas.list('t1')).toEqual([])
  })
})
