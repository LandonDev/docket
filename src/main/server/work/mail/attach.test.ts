import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ToolCtx } from '../modules'

/**
 * mail_attach and mail_detach (docs/agents/work-mail.md "Attachments"): a file of the job or an item beside the thread
 * goes into LifeOS's store as the composer's own attach does, and onto the draft as the thread's round; Purdue's
 * mail and another job's draft take nothing; a mail carries 25 MB at most; nothing is sent.
 */

const files = vi.hoisted(() => ({ bytes: { name: 'Floor plan.pdf', data: Buffer.alloc(2048, 1), shared: false } as { name: string; data: Buffer; shared: boolean } | Error }))
vi.mock('../files/tools', () => ({
  ATTACH_MAX: 25 * 1024 * 1024,
  jobFileBytes: async () => {
    if (files.bytes instanceof Error) throw files.bytes
    return files.bytes
  }
}))
vi.mock('../files/saveAs', () => ({ exportBytes: async (_ctx: unknown, _source: unknown, format: string) => ({ name: `Run of show.${format}`, data: Buffer.from(`%${format}`) }) }))

const { attachTool, detachTool, NOT_A_DRAFT, NOT_THIS_JOB, PURDUE_FILES, TOO_MUCH, typeOf } = await import('./attach')

type Call = { fn: string; args: Record<string, unknown> }
function ctxFor(sector: string, drafts: Record<string, unknown>, opts: { items?: Record<string, unknown> } = {}) {
  const calls: Call[] = []
  const owner = {
    query: async (fn: string, args: { id: string }) => (fn === 'compose:get' ? (drafts[args.id] ? { row: drafts[args.id] } : null) : null),
    mutation: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args })
      if (fn === 'compose:uploadUrl') return 'https://lifeos.test/api/storage/upload?token=t'
      return null
    }
  }
  const ctx = {
    host: 'box',
    sessionId: 'child',
    signal: new AbortController().signal,
    scope: { kind: 'work', workspaceId: 'ws', sector },
    lifeos: { connected: () => true, owner: () => owner },
    canvas: {
      paneOf: () => 'master',
      get: (id: string) => opts.items?.[id] ?? null,
      forWorkspace: () => Object.values(opts.items ?? {})
    }
  } as unknown as ToolCtx
  return { ctx, calls }
}
const draft = (extra: Record<string, unknown> = {}) => ({ status: 'draft', sector: 'life', message: { kind: 'mail', attachments: [] }, ...extra })
const text = (r: { content: Array<{ type: string; text?: string }> }) => r.content.map((c) => c.text ?? '').join('')

afterEach(() => {
  vi.unstubAllGlobals()
  files.bytes = { name: 'Floor plan.pdf', data: Buffer.alloc(2048, 1), shared: false }
})

describe('mail_attach', () => {
  it('puts a job file in LifeOS’s store and on the draft as the thread’s round; nothing is sent', async () => {
    const posted: Array<{ url: string; type: string | null; size: number }> = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      posted.push({ url, type: new Headers(init.headers).get('Content-Type'), size: (init.body as Uint8Array).byteLength })
      return new Response(JSON.stringify({ storageId: 'st_1' }))
    })
    const { ctx, calls } = ctxFor('life', { d1: draft() })
    const result = await attachTool.run({ draft: 'd1', place: 'Workspace', path: 'Floor plan.pdf' }, ctx)
    expect(result.isError).toBeUndefined()
    expect(posted).toEqual([{ url: 'https://lifeos.test/api/storage/upload?token=t', type: 'application/pdf', size: 2048 }])
    expect(calls.at(-1)).toEqual({ fn: 'compose:agentAttach', args: { id: 'd1', files: [{ storageId: 'st_1', name: 'Floor plan.pdf', contentType: 'application/pdf', size: 2048 }], by: 'agent:box:master' } })
    expect(text(result)).toMatch(/Nothing was sent: he sends/)
  })

  it('attaches a document beside the thread as Word or PDF, drawn by the host', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ storageId: 'st_2' })))
    const items = { doc1: { id: 'doc1', kind: 'document', sessionId: 'master', title: 'Run of show', source: { at: 'lifeos', table: 'docs', id: 'x' } } }
    const { ctx, calls } = ctxFor('life', { d1: draft() }, { items })
    expect((await attachTool.run({ draft: 'd1', item: 'doc1', format: 'pdf' }, ctx)).isError).toBeUndefined()
    expect((calls.at(-1)!.args.files as Array<{ name: string }>)[0]!.name).toBe('Run of show.pdf')
    expect((await attachTool.run({ draft: 'd1', item: 'doc1', format: 'pptx' }, ctx)).isError).toBe(true)
  })

  it("takes nothing others can open at Purdue, another job's draft, a draft already sent, or past 25 MB", async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('nothing may be uploaded')
    })
    const purdue = ctxFor('purdue', { d1: draft({ sector: 'purdue' }) })
    files.bytes = { name: 'Budget.xlsx', data: Buffer.alloc(10), shared: true }
    expect(text(await attachTool.run({ draft: 'd1', name: 'Budget.xlsx' }, purdue.ctx))).toBe(PURDUE_FILES)
    files.bytes = { name: 'Floor plan.pdf', data: Buffer.alloc(2048, 1), shared: false }
    const other = ctxFor('life', { d1: draft({ sector: 'cosmic' }) })
    expect(text(await attachTool.run({ draft: 'd1', name: 'x.pdf' }, other.ctx))).toBe(NOT_THIS_JOB)
    const sent = ctxFor('life', { d1: draft({ status: 'queued' }) })
    expect(text(await attachTool.run({ draft: 'd1', name: 'x.pdf' }, sent.ctx))).toBe(NOT_A_DRAFT)
    const full = ctxFor('life', { d1: draft({ message: { kind: 'mail', attachments: [{ name: 'Big.zip', size: 24 * 1024 * 1024 }] } }) })
    files.bytes = { name: 'More.pdf', data: Buffer.alloc(2 * 1024 * 1024), shared: false }
    expect(text(await attachTool.run({ draft: 'd1', name: 'More.pdf' }, full.ctx))).toBe(TOO_MUCH(24 * 1024 * 1024, 2 * 1024 * 1024))
    for (const c of [purdue, other, sent, full]) expect(c.calls).toEqual([])
  })

  it('says a file the job does not reach in the files fence’s own words', async () => {
    files.bytes = new Error("That is not in this workspace's folder or a library it may use.")
    const { ctx, calls } = ctxFor('life', { d1: draft() })
    expect(text(await attachTool.run({ draft: 'd1', place: 'Elsewhere', path: 'x.pdf' }, ctx))).toMatch(/not in this workspace/)
    expect(calls).toEqual([])
  })

  it('names a file’s type for the mail by its extension', () => {
    expect(typeOf('Plan.DOCX')).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    expect(typeOf('notes')).toBe('application/octet-stream')
  })
})

describe('mail_detach', () => {
  it('takes files off by name as the thread’s round, at Purdue too, since nothing leaves', async () => {
    const { ctx, calls } = ctxFor('life', { d1: draft() })
    expect((await detachTool.run({ draft: 'd1', names: ['Floor plan.pdf'] }, ctx)).isError).toBeUndefined()
    expect(calls).toEqual([{ fn: 'compose:agentDetach', args: { id: 'd1', names: ['Floor plan.pdf'], by: 'agent:box:master' } }])
    expect((await detachTool.run({ draft: 'd1', names: ['x'] }, ctxFor('purdue', { d1: draft({ sector: 'purdue' }) }).ctx)).isError).toBeUndefined()
  })

  it("attaches a file of Purdue's job that no one else can open (the workspace's own folder)", async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ storageId: 'st_3' })))
    const { ctx, calls } = ctxFor('purdue', { d1: draft({ sector: 'purdue' }) })
    expect((await attachTool.run({ draft: 'd1', place: 'folder', path: 'Floor plan.pdf' }, ctx)).isError).toBeUndefined()
    expect(calls.at(-1)?.fn).toBe('compose:agentAttach')
  })
})
