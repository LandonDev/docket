import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { toolDigest, toolNotice } from './toolNotice'

/*
 * A running thread is told, once, when its Work tools changed since its last turn (docs/agents/work.md "When a tool
 * changes"): which ones, to read them again, and to fetch again a schema it fetched earlier.
 */

const tool = (name: string, description: string, input: z.ZodObject = z.object({ name: z.string() })) => ({ name, description, input })
const before = [tool('guest_link', 'Asks for a guest link. It is held.'), tool('guest_link_revoke', 'Revokes a link.')]
const after = [tool('guest_link', 'Creates the link now. No Outbox item, no Create press.', z.object({ name: z.string(), downloads: z.array(z.string()).optional() })), tool('guest_link_revoke', 'Revokes a link.'), tool('guest_link_list', 'Lists the links.')]

describe('a thread whose Work tools changed', () => {
  it('is told nothing at its first turn, and nothing when its tools are as they were', () => {
    const db = new DatabaseSync(':memory:')
    expect(toolNotice(db, 't1', before, false)).toBeNull()
    expect(toolNotice(db, 't1', before, true)).toBeNull()
  })

  it('is told once which tools changed or are new, to read them again, and to fetch the changed ones again', () => {
    const db = new DatabaseSync(':memory:')
    toolNotice(db, 't1', before, false)
    const line = toolNotice(db, 't1', after, true)!
    expect(line).toContain('changed: guest_link')
    expect(line).toContain('new: guest_link_list')
    expect(line).not.toContain('guest_link_revoke')
    expect(line).toContain("Read a tool's description again before saying what it can or cannot do")
    expect(line).toContain('select:mcp__work__guest_link,mcp__work__guest_link_list')
    // Once: the next turn on the same tools hears nothing.
    expect(toolNotice(db, 't1', after, true)).toBeNull()
  })

  it('names a tool that is gone, and keeps each thread apart', () => {
    const db = new DatabaseSync(':memory:')
    toolNotice(db, 't1', after, false)
    toolNotice(db, 't2', after, false)
    expect(toolNotice(db, 't1', before, true)).toContain('gone: guest_link_list')
    expect(toolNotice(db, 't2', after, true)).toBeNull()
  })

  it('tells a thread from before this rule, once it has had a turn, that its tools may have changed', () => {
    const db = new DatabaseSync(':memory:')
    const line = toolNotice(db, 'old', after, true)!
    expect(line).toContain("The app's Work tools may have changed since your earlier turns.")
    expect(line).toContain('may be stale: fetch a tool again before calling it')
    expect(toolNotice(db, 'old', after, true)).toBeNull()
  })
})

describe("the tools' digests, kept between turns", () => {
  it('reports new words on the same schema, and a new schema under the same name', () => {
    const db = new DatabaseSync(':memory:')
    const input = z.object({ name: z.string() })
    toolNotice(db, 't1', [tool('guest_link', 'Asks for a link.', input)], false)
    expect(toolNotice(db, 't1', [tool('guest_link', 'Makes the link.', input)], true)).toContain('changed: guest_link')
    expect(toolNotice(db, 't1', [tool('guest_link', 'Makes the link.', z.object({ name: z.string().max(80) }))], true)).toContain('changed: guest_link')
  })

  it('keeps two tools that share a schema apart', () => {
    const db = new DatabaseSync(':memory:')
    const input = z.object({ id: z.string() })
    const open = tool('open', 'Opens it.', input)
    expect(toolDigest(open)).not.toBe(toolDigest(tool('close', 'Closes it.', input)))
    toolNotice(db, 't1', [open, tool('close', 'Closes it.', input)], false)
    const line = toolNotice(db, 't1', [open, tool('close', 'Closes it for good.', input)], true)
    expect(line).toContain('changed: close)')
  })

  it('converts no schema at a second turn, though the tools are new objects', () => {
    const db = new DatabaseSync(':memory:')
    let converted = 0
    const counted = (input: z.ZodObject<{ name: z.ZodString }>) => {
      ;(input._zod as { toJSONSchema?: () => unknown }).toJSONSchema = () => (converted++, { type: 'object' })
      return input
    }
    const one = counted(z.object({ name: z.string() }))
    const two = counted(z.object({ name: z.string() }))
    const list = () => [tool('read', 'Reads it.', one), tool('move', 'Moves it.', two)]
    toolNotice(db, 't1', list(), false)
    expect(converted).toBe(2)
    expect(toolNotice(db, 't1', list(), true)).toBeNull()
    expect(converted).toBe(2)
  })

  it("makes the same bytes as ever: stored threads hold them, and a changed one tells each its tools changed", () => {
    const input = z.object({ name: z.string().describe('Who it is for.'), days: z.number().int().min(1).default(7), emails: z.array(z.string()).optional() })
    expect(toolDigest({ description: 'Makes a guest link.', input })).toBe('0f831bd777a9579c')
  })
})
