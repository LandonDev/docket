import { describe, expect, it } from 'vitest'
import { DUE_STALE_MS, dueLine, markDue, NIGHT_IDLE_S, nightNotice, nightVerdict, parseDue, settleDue, SCREEN_ROWS, type ComputerDue, type NightFacts } from './computerProofsDue'
import { parseProofLine, redProofsNotice } from './releasePhases'

const DAY = 86_400_000
const due: ComputerDue = { version: '1.0.480', head: 'abc', release: 'v1.0.479', what: 'src/main/server/computer/run.ts', at: 1_000 * DAY }

describe('the due record', () => {
  it('reads back what was written, and nothing from a broken file', () => {
    expect(parseDue(JSON.stringify(due))).toEqual(due)
    expect(parseDue(JSON.stringify({ ...due, red: { for: '1.0.480', at: 5, rows: ['e2e-tc-computer'], log: '/g/l.log' } }))?.red).toEqual({ for: '1.0.480', at: 5, rows: ['e2e-tc-computer'], log: '/g/l.log' })
    expect(parseDue('{"version":"1.0.480"}')).toBeNull()
    expect(parseDue('not json')).toBeNull()
    expect(parseDue(null)).toBeNull()
  })

  it('a newer release keeps when they first fell due and what it counted from', () => {
    expect(markDue(null, due)).toEqual(due)
    const red = { ...due, red: { for: '1.0.480', at: 2, rows: ['e2e-computer-bridge'], log: null } }
    const next = markDue(red, { version: '1.0.481', head: 'def', release: 'v1.0.480', what: 'native/tc-computer/A.swift', at: 1_002 * DAY })
    expect(next).toMatchObject({ version: '1.0.481', head: 'def', release: 'v1.0.479', what: 'src/main/server/computer/run.ts', at: 1_000 * DAY })
    // The red of an older release no longer holds the night run back.
    expect(nightVerdict({ ...awake, due: next })).toEqual({ run: true })
  })
})

describe('a run that asked for the screen rows settles it', () => {
  it('red on any row, cleared only when all four are green, left as it was otherwise', () => {
    const green = SCREEN_ROWS.map((name) => ({ name, verdict: 'passed' as const }))
    expect(settleDue(due, green, 9)).toBeNull()
    expect(settleDue(due, [...green.slice(1), { name: 'e2e-tc-computer', verdict: 'red', log: '/g/logs/e2e-tc-computer.log' }], 9)?.red).toEqual({ for: '1.0.480', at: 9, rows: ['e2e-tc-computer'], log: '/g/logs/e2e-tc-computer.log' })
    // the screen locked under one row, or only one row asked for by hand: still due
    expect(settleDue(due, [...green.slice(1), { name: 'e2e-tc-computer', verdict: 'left' }], 9)).toBe(due)
    expect(settleDue(due, green.slice(0, 1), 9)).toBe(due)
  })
})

describe("the publish's line", () => {
  it('fresh: a skip that says when they run; past three days or red on this release: a red row', () => {
    const fresh = dueLine(due, due.at + DAY)
    expect(fresh).toBe('proof – computer-proofs due: src/main/server/computer/run.ts changed since v1.0.479; they run when Away is on for Code and the Mac is idle and unlocked')
    expect(redProofsNotice('1.0.481', [parseProofLine(fresh)!])).toBeNull()

    const stale = dueLine(due, due.at + DUE_STALE_MS + DAY)
    expect(stale).toBe('proof ✗ computer-proofs due 4 days and not run: src/main/server/computer/run.ts changed since v1.0.479; they run when Away is on for Code and the Mac is idle and unlocked')
    expect(redProofsNotice('1.0.481', [parseProofLine(stale)!])).toBe(
      'The proofs after v1.0.481 are red: computer-proofs (due 4 days and not run: src/main/server/computer/run.ts changed since v1.0.479; they run when Away is on for Code and the Mac is idle and unlocked). The release stays live.'
    )

    const red = dueLine({ ...due, red: { for: '1.0.480', at: 2, rows: ['e2e-computer-bridge', 'e2e-computer-preview'], log: '/g/logs/e2e-computer-bridge.log' } }, due.at + DAY)
    expect(red).toBe('proof ✗ computer-proofs red on v1.0.480: e2e-computer-bridge, e2e-computer-preview, log /g/logs/e2e-computer-bridge.log')
    expect(parseProofLine(red)).toEqual({ row: 'computer-proofs', outcome: 'failed', note: 'red on v1.0.480: e2e-computer-bridge, e2e-computer-preview', log: '/g/logs/e2e-computer-bridge.log' })
  })
})

const awake: NightFacts = { due, away: true, screen: 'unlocked', power: 'awake', idleS: NIGHT_IDLE_S, busy: null }

describe('when the Mac runs them', () => {
  it('only with something due, Away on for Code, the screen unlocked and awake, five quiet minutes, and nothing else running', () => {
    expect(nightVerdict(awake)).toEqual({ run: true })
    expect(nightVerdict({ ...awake, due: null })).toEqual({ run: false, why: 'nothing is due' })
    expect(nightVerdict({ ...awake, away: false })).toEqual({ run: false, why: 'Away is off for Code' })
    expect(nightVerdict({ ...awake, screen: 'locked' })).toEqual({ run: false, why: 'the screen is locked' })
    expect(nightVerdict({ ...awake, screen: 'unknown' })).toEqual({ run: false, why: 'the screen is locked' })
    expect(nightVerdict({ ...awake, saver: true })).toEqual({ run: false, why: 'the screen is locked' })
    expect(nightVerdict({ ...awake, power: 'asleep' })).toEqual({ run: false, why: 'the Mac is asleep' })
    expect(nightVerdict({ ...awake, idleS: NIGHT_IDLE_S - 1 })).toEqual({ run: false, why: 'the Mac has been idle 299s of 300s' })
    expect(nightVerdict({ ...awake, busy: 'a publish is running' })).toEqual({ run: false, why: 'a publish is running' })
  })

  it('once per release: red on this release waits for a newer one', () => {
    expect(nightVerdict({ ...awake, due: { ...due, red: { for: '1.0.480', at: 2, rows: ['e2e-tc-computer'], log: null } } })).toEqual({
      run: false,
      why: 'they went red on v1.0.480; a newer release runs them again'
    })
  })
})

describe("the night run's line for him", () => {
  it('names the red screen rows and the first log, and says nothing when all are green', () => {
    const lines = ['proof ✗ e2e-computer-bridge failed twice, log /g/logs/e2e-computer-bridge.log', 'proof ✓ e2e-tc-computer passed on the second try', 'proof ✗ e2e-computer-preview exit 1, log /g/logs/e2e-computer-preview.log']
    expect(nightNotice('1.0.480', lines.map((l) => parseProofLine(l)!))).toBe('The computer proofs for v1.0.480 went red: e2e-computer-bridge, e2e-computer-preview. Log: /g/logs/e2e-computer-bridge.log')
    expect(nightNotice('1.0.480', [parseProofLine(lines[1])!])).toBeNull()
  })
})
