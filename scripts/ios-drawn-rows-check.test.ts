import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

// scripts/lib/drawn_rows_check.py over hand-made looks: what the replies proof must fail on, and what it lets be.
const checker = resolve(import.meta.dirname, 'lib', 'drawn_rows_check.py')
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

type Cell = { item: number; key: number; top: number; height: number; content: number; want: number; spill: number; cut: number; gliding: boolean }
const cell = (item: number, top: number, more: Partial<Cell> = {}): Cell =>
  ({ item, key: item, top, height: 100, content: 90, want: 100, spill: 0, cut: 0, gliding: false, ...more })
const look = (t: number, phase: string, cells: Cell[], more: { end?: number; bottom?: boolean } = {}) =>
  ({ t, phase, offset: 0, end: 0, bottom: true, count: 2, again: 0, cells, looks: 3, ...more })

/** The app at rest, away and back, with one look put in the place of its own. */
function run(change: Record<number, ReturnType<typeof look>> = {}, label = 'case', place = 'bottom') {
  const rest = [cell(0, 0), cell(1, 100)]
  const phases = ['active', 'active', 'inactive', 'background', 'inactive', 'active', 'active']
  const dir = mkdtempSync(join(tmpdir(), 'drawn-rows-'))
  dirs.push(dir)
  writeFileSync(join(dir, 'looks.json'), JSON.stringify(phases.map((phase, i) => change[i] ?? look(i * 100, phase, rest))))
  const done = spawnSync('python3', [checker, join(dir, 'looks.json'), label, place], { encoding: 'utf8' })
  return { ok: done.status === 0, said: done.stderr }
}

describe('scripts/lib/drawn_rows_check.py', () => {
  it('passes rows at rest, and a group cut by its shrinking cell', () => {
    expect(run()).toEqual({ ok: true, said: '' })
    expect(run({ 1: look(100, 'active', [cell(0, 0, { cut: 120, gliding: true }), cell(1, 100)]) }).ok).toBe(true)
  })

  it('fails anything drawn past its cell, though the row itself fits or its cell is gliding', () => {
    expect(run({ 1: look(100, 'active', [cell(0, 0, { spill: 58 }), cell(1, 100)]) }).said).toContain('drew over the ones round it by 58')
    expect(run({ 1: look(100, 'active', [cell(0, 0, { spill: 58, gliding: true }), cell(1, 100)]) }).ok).toBe(false)
  })

  it('fails a row at rest that still has more than a line cut away', () => {
    expect(run({ 1: look(100, 'active', [cell(0, 0, { cut: 122 }), cell(1, 100)]) }).said).toContain('more to cut away than a line by 122')
    expect(run({ 1: look(100, 'active', [cell(0, 0, { cut: 7 }), cell(1, 100)]) }).ok).toBe(true)
  })

  it("fails a row that moves while iOS's picture of the app still fades, active or not, and not after it", () => {
    const moved = [cell(0, -36), cell(1, 64)]
    expect(run({ 4: look(400, 'inactive', moved) }).said).toContain("moved by 36 pt under iOS's picture")
    expect(run({ 5: look(500, 'active', moved), 6: look(600, 'active', moved) }).ok).toBe(false)
    expect(run({ 5: look(900, 'active', moved), 6: look(1000, 'active', moved) }).ok).toBe(true)
  })

  it('fails a reader up in the thread whose missed rows never landed', () => {
    const phases = ['active', 'active', 'inactive', 'background', 'inactive', 'active', 'active']
    const up = (last: number) => Object.fromEntries(phases.map((phase, i) =>
      [i, look(i * 100, phase, [cell(0, 0), cell(1, 100)], { bottom: false, end: i === 6 ? last : 860 })]))
    expect(run(up(860), 'minute-up', 'up').said).toContain('what was missed never landed')
    expect(run(up(4000), 'minute-up', 'up')).toEqual({ ok: true, said: '' })
    // A row that joined as the app was leaving is not one it missed.
    const leaving = { ...up(860), 0: look(0, 'active', [cell(0, 0), cell(1, 100)], { bottom: false, end: 808 }), 1: look(100, 'active', [cell(0, 0), cell(1, 100)], { bottom: false, end: 808 }) }
    expect(run(leaving, 'minute-up', 'up').said).toContain('what was missed never landed')
  })
})
