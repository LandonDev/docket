import { describe, expect, it } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { NO_MERGE_PREFIX, landsNothing } from './landsNothing'

const meta = (id: string, patch: Partial<SessionMeta> = {}): SessionMeta => ({ id, parentId: null, threadType: null, ...patch }) as SessionMeta

function world(rows: SessionMeta[], marks: string[] = []) {
  const byId = new Map(rows.map((row) => [row.id, row]))
  return { get: (id: string) => byId.get(id) ?? null, getSetting: (key: string) => (marks.includes(key.slice(NO_MERGE_PREFIX.length)) && key.startsWith(NO_MERGE_PREFIX) ? '1' : null) }
}

describe('a thread that lands nothing', () => {
  it('is a prototype, and every subagent under one', () => {
    const rows = [meta('proto', { threadType: 'prototype' }), meta('child', { parentId: 'proto' }), meta('grand', { parentId: 'child' }), meta('impl', { threadType: 'implementation' }), meta('helper', { parentId: 'impl' })]
    const deps = world(rows)
    expect(['proto', 'child', 'grand', 'impl', 'helper'].map((id) => landsNothing(deps.get(id)!, deps))).toEqual([true, true, true, false, false])
  })

  it("is a child another host spawned from under one, by its mark, and that child's own subagents", () => {
    const rows = [meta('far', { parentId: 'a-thread-of-another-host' }), meta('under', { parentId: 'far' }), meta('other', { parentId: 'another-thread-there' })]
    const deps = world(rows, ['far'])
    expect(['far', 'under', 'other'].map((id) => landsNothing(deps.get(id)!, deps))).toEqual([true, true, false])
  })

  it('stops at a parent chain that loops', () => {
    const rows = [meta('a', { parentId: 'b' }), meta('b', { parentId: 'a' })]
    const deps = world(rows)
    expect(landsNothing(deps.get('a')!, deps)).toBe(false)
  })
})
