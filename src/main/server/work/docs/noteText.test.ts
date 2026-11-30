import { describe, expect, it } from 'vitest'
import type { CanvasSource } from '@shared/work'
import type { Caller, WorkCtx } from '../modules'
import { NOTE_IS_TEXT, noteText, targetOf } from './target'

/*
 * A LifeOS note LifeOS still keeps as markdown (`blockDocs` off, or longer than LifeOS makes a document of): the window
 * draws its text read only (`work.docs.note`) in place of a failure with a Retry that cannot work, and a thread is told
 * which tool reads it.
 */

type Row = { kind: string; title: string; body?: string; format?: string; docId?: string }

function ctxOf(rows: Record<string, Row>, blockDocs: boolean): WorkCtx {
  const owner = {
    query: async (fn: string, args: { id?: string }) => (fn === 'projectDocs:get' ? (rows[args.id ?? ''] ?? null) : fn === 'settings:get' ? { blockDocs } : null),
    mutation: async (fn: string, args: { id: string }) => (fn === 'projectDocs:open' ? (blockDocs && (rows[args.id]?.body ?? '').length <= 300_000 ? 'doc_1' : null) : null)
  }
  return { host: 'env_box', lifeos: { connected: () => true, owner: () => owner } } as unknown as WorkCtx
}

const note = (id: string): CanvasSource => ({ at: 'lifeos', table: 'projectDocs', id })
const window: Caller = { kind: 'local', caps: [] }
const model: Caller = { kind: 'model', caps: [], sessionId: 't1' }

describe('a LifeOS note kept as text', () => {
  const rows: Record<string, Row> = {
    n1: { kind: 'note', title: 'Talking points', body: '# Talking points\n\n- C12' },
    long: { kind: 'note', title: 'Minutes', body: 'x'.repeat(300_001) },
    blocks: { kind: 'note', title: 'Plan', format: 'blocks', docId: 'doc_9' },
    link: { kind: 'link', title: 'Site' }
  }

  it('is refused as a document in words that say what it is, never "once block documents are on"', async () => {
    await expect(targetOf(ctxOf(rows, false), window, 'work.docs.open', note('n1'))).rejects.toThrow(NOTE_IS_TEXT)
    // a thread is told which tool reads it
    await expect(targetOf(ctxOf(rows, false), model, 'doc', note('n1'))).rejects.toThrow(/read_doc/)
  })

  it('answers its text, read only, and why it is text', async () => {
    expect(await noteText(ctxOf(rows, false), note('n1'))).toEqual({ title: 'Talking points', markdown: '# Talking points\n\n- C12', why: 'off', canMake: false })
    // too long for LifeOS to make a document of: text whatever the setting
    expect(await noteText(ctxOf(rows, true), note('long'))).toMatchObject({ title: 'Minutes', why: 'long', canMake: false })
    // with block documents on, a short note can be made one: its open does it
    expect(await noteText(ctxOf(rows, true), note('n1'))).toMatchObject({ why: 'off', canMake: true })
  })

  it('answers nothing for a note that is a document, for what is not a note, and for any other source', async () => {
    expect(await noteText(ctxOf(rows, false), note('blocks'))).toBeNull()
    expect(await noteText(ctxOf(rows, false), note('link'))).toBeNull()
    expect(await noteText(ctxOf(rows, false), note('gone'))).toBeNull()
    expect(await noteText(ctxOf(rows, false), { at: 'lifeos', table: 'docs', id: 'doc_1' })).toBeNull()
  })
})
