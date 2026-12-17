import { describe, expect, it } from 'vitest'
import { askedUp, ROUTINE_UNKNOWN, routineRunUp } from './provenance'

/** The routine run a thread acts for, up its line (provenance.ts): one walk for the Outbox's grants and the Forms withhold. */
describe('the run a thread acts for', () => {
  const rows = new Map<string, { routineRunId?: string | null; parentId?: string | null; startedBy?: string | null }>([
    ['run-root', { routineRunId: 'run-1' }],
    ['child', { parentId: 'run-root' }],
    ['grandchild', { startedBy: 'child' }],
    ['his', {}],
    ['his-child', { parentId: 'his' }],
    ['orphan', { parentId: 'on-another-host' }]
  ])
  const get = (id: string) => rows.get(id) ?? null

  it("is a delegated child's and grandchild's run, by parent or starter", () => {
    expect(routineRunUp(get, 'run-root')).toBe('run-1')
    expect(routineRunUp(get, 'child')).toBe('run-1')
    expect(routineRunUp(get, 'grandchild')).toBe('run-1')
  })

  it('accepts a far starter as free of routines only when its host has proved that separately', () => {
    for (const farStarter of ['clean', 'no-project', 'project', 'unknown'] as const) {
      const read = (id: string) => id === 'far' ? { farStarter, startedBy: 'his' } : get(id)
      expect(routineRunUp(read, 'far')).toBe(farStarter === 'clean' ? null : ROUTINE_UNKNOWN)
    }
  })

  it('is none for his own threads, and unknown when the line cannot be followed', () => {
    expect(routineRunUp(get, 'his')).toBeNull()
    expect(routineRunUp(get, 'his-child')).toBeNull()
    expect(routineRunUp(get, 'orphan')).toBe(ROUTINE_UNKNOWN)
    expect(routineRunUp(get, 'not-here')).toBe(ROUTINE_UNKNOWN)
    const loop = (id: string) => ({ parentId: `${id}x` })
    expect(routineRunUp(loop, 'a')).toBe(ROUTINE_UNKNOWN)
  })
})

/** Whether he asked a thread for its job (`askedUp`): what stays with him runs with no card only there. */
describe('a thread he asked', () => {
  const rows = new Map<string, { routineRunId?: string | null; parentId?: string | null; startedBy?: string | null }>([
    ['his', {}],
    ['his-child', { parentId: 'his' }],
    ['his-started', { startedBy: 'his-child' }],
    ['pillar', {}],
    ['run-root', { routineRunId: 'run-1' }],
    ['run-child', { parentId: 'run-root' }],
    ['taken-run', { routineRunId: 'run-2' }],
    ['under-run', { routineRunId: 'run-3', startedBy: 'his' }],
    ['orphan', { parentId: 'on-another-host' }]
  ])
  const get = (id: string) => rows.get(id) ?? null
  const wrote = (id: string): boolean => id === 'his' || id === 'taken-run'

  it('is one he wrote in, and every thread below it by parent or starter', () => {
    expect(askedUp(get, wrote, 'his')).toBe(true)
    expect(askedUp(get, wrote, 'his-child')).toBe(true)
    expect(askedUp(get, wrote, 'his-started')).toBe(true)
  })

  it('is not a thread nobody wrote in, a routine run, or a run’s subagent', () => {
    expect(askedUp(get, wrote, 'pillar')).toBe(false)
    expect(askedUp(get, wrote, 'run-root')).toBe(false)
    expect(askedUp(get, wrote, 'run-child')).toBe(false)
  })

  it('is never a routine’s run, one he wrote in since included, nor a thread below one', () => {
    expect(askedUp(get, wrote, 'taken-run')).toBe(false)
    expect(askedUp(get, wrote, 'under-run')).toBe(false)
    expect(askedUp(get, (id) => id === 'run-child', 'run-child')).toBe(false)
  })

  it('is a thread a pillar started once he writes in it; never one whose line leaves this host (work-outbox.md)', () => {
    const he = (id: string): boolean => id === 'pillar' || id === 'orphan'
    expect(askedUp(get, he, 'pillar')).toBe(true)
    expect(askedUp(get, he, 'orphan')).toBe(false)
  })

  it('is not a thread whose line cannot be followed', () => {
    expect(askedUp(get, wrote, 'orphan')).toBe(false)
    expect(askedUp(get, wrote, 'not-here')).toBe(false)
    const loop = (id: string) => ({ parentId: `${id}x` })
    expect(askedUp(loop, () => false, 'a')).toBe(false)
  })
})
