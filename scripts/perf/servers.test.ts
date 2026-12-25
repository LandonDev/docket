import { describe, expect, it } from 'vitest'
import { serversBench } from './run'
import { at, judge, SERVERS_BUDGETS, type Seen } from './servers'

const of = (rows: Record<string, [string, Record<string, number[][]>]>): Seen => new Map(Object.entries(rows).map(([what, [unit, by]]) => [what, { unit, by: new Map(Object.entries(by)), load: [] }]))
const one = (seen: Seen, id: string): { saw: number | null; ok: boolean } => {
  const v = judge(seen, 'new').find((x) => x.id === id)!
  return { saw: v.saw, ok: v.ok }
}

describe('what Servers is held to', () => {
  it("holds Docket's time less bare SSH's, round for round, so a slow machine fails nothing", () => {
    const what = 'a key to its echo, near'
    expect(one(of({ [what]: ['ms', { new: [[40, 41, 42], [12, 13, 14]], ssh2: [[38, 39, 40], [11, 12, 13]] }] }), 'S01')).toEqual({ saw: 1, ok: true })
    expect(one(of({ [what]: ['ms', { new: [[20, 20, 20]], ssh2: [[1, 1, 1]] }] }), 'S01')).toEqual({ saw: 19, ok: false })
  })

  it('counts round trips from what 110 ms more of road costs', () => {
    const trip = (near: number, far: number): Seen => of({ 'a command on an open connection, 40 ms away': ['ms', { new: [[near]] }], 'a command on an open connection, 150 ms away': ['ms', { new: [[far]] }] })
    // two trips on a machine that is 500 ms late with everything
    expect(one(trip(580, 800), 'S04')).toEqual({ saw: 2, ok: true })
    expect(one(trip(160, 600), 'S04')).toEqual({ saw: 4, ok: false })
  })

  it('takes what was not measured for no pass', () => {
    expect(judge(of({}), 'new').map((v) => [v.saw, v.ok])).toEqual(SERVERS_BUDGETS.map(() => [null, false]))
    expect(at([3, 1, 2], 0.5)).toBe(2)
  })

  it('is a family of `bun run perf`, with whatever else was said', () => {
    expect(serversBench(['--family', 'code'])).toBeNull()
    expect(serversBench(['--rounds', '1', '--family', 'servers'])!.slice(1)).toEqual(['--judge', '--rounds', '1'])
  })
})
