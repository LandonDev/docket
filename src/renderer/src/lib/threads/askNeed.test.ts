import { describe, expect, it } from 'vitest'
import { askWords, waitingUnder } from './askNeed'

type Row = { id: string; parentId?: string; status: string; statusDetail?: string; activity?: string }
const tree = (rows: Row[]) => (id: string) => rows.filter((row) => row.parentId === id) as never[]

describe('askWords', () => {
  it('says nothing with no asker', () => {
    expect(askWords([])).toBeNull()
  })

  it("names one agent's ask by what the host said of it", () => {
    expect(askWords([{ statusDetail: 'awaiting answer' }])).toBe('An agent has a question')
    expect(askWords([{ statusDetail: 'awaiting approval' }])).toBe('An agent needs approval')
    expect(askWords([{ activity: 'Awaiting approval' }])).toBe('An agent needs approval')
    expect(askWords([{}])).toBe('An agent is waiting')
  })

  it('counts several, whatever each waits on', () => {
    expect(askWords([{ statusDetail: 'awaiting answer' }, { statusDetail: 'awaiting approval' }, {}])).toBe('3 agents are waiting')
  })

  it('never repeats the row\'s own word', () => {
    for (const askers of [[{}], [{ statusDetail: 'awaiting answer' }], [{}, {}]]) expect(askWords(askers)).not.toMatch(/needs you/i)
  })
})

describe('waitingUnder', () => {
  const rows: Row[] = [
    { id: 'root', status: 'waiting' },
    { id: 'a', parentId: 'root', status: 'running' },
    { id: 'a1', parentId: 'a', status: 'waiting', statusDetail: 'awaiting answer' },
    { id: 'b', parentId: 'root', status: 'waiting' },
    { id: 'c', parentId: 'root', status: 'done' },
    { id: 'far', parentId: 'elsewhere', status: 'waiting' },
  ]

  it('finds the waiting agents under a thread at any depth, in the tree\'s order, never the thread itself', () => {
    expect(waitingUnder(tree(rows), 'root').map((m: Row) => m.id)).toEqual(['a1', 'b'])
    expect(waitingUnder(tree(rows), 'a').map((m: Row) => m.id)).toEqual(['a1'])
    expect(waitingUnder(tree(rows), 'c')).toEqual([])
  })

  it('ends on a loop of parents', () => {
    const loop: Row[] = [
      { id: 'x', parentId: 'y', status: 'waiting' },
      { id: 'y', parentId: 'x', status: 'waiting' },
    ]
    expect(waitingUnder(tree(loop), 'x').map((m: Row) => m.id)).toEqual(['y'])
  })
})
