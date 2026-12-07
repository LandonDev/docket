import { expect, it } from 'vitest'
import { RUN_OUTPUT_KEEP, RunOutputs } from './runOutput'

it('keeps what a call streams and answers from an offset', () => {
  const out = new RunOutputs()
  out.append('s1', 'c1', 'line 1\n', 10)
  out.append('s1', 'c1', 'line 2\n', 20)
  expect(out.read('s1', 'c1', undefined)).toEqual({ data: 'line 1\nline 2\n', next: 14 })
  expect(out.read('s1', 'c1', 7)).toEqual({ data: 'line 2\n', next: 14 })
  expect(out.read('s1', 'c1', 14)).toEqual({ data: '', next: 14 })
  expect(out.stat('s1', 'c1')).toEqual({ size: 14, mtimeMs: 20 })
  expect(out.tail('s1', 'c1', 3)).toBe(' 2\n')
  expect(out.read('s1', 'nope', undefined)).toBeNull()
})

it("answers a call only to its own thread: another thread's ask with the same call id reaches nothing", () => {
  const out = new RunOutputs()
  out.append('s1', 'c1', 'secret\n', 10)
  expect(out.read('s2', 'c1', undefined)).toBeNull()
  expect(out.stat('s2', 'c1')).toBeNull()
  expect(out.tail('s2', 'c1', 100)).toBe('')
  expect(out.has('s2', 'c1')).toBe(false)
  // Nor can another thread's result drop it.
  out.drop('s2', 'c1')
  expect(out.has('s1', 'c1')).toBe(true)
})

it('keeps only the end of a long output, and reads from there when asked for what it dropped', () => {
  const out = new RunOutputs()
  out.append('s1', 'c1', 'a'.repeat(RUN_OUTPUT_KEEP), 1)
  out.append('s1', 'c1', 'tail', 2)
  const all = out.read('s1', 'c1', 0)!
  expect(all.data).toHaveLength(RUN_OUTPUT_KEEP)
  expect(all.data.endsWith('tail')).toBe(true)
  expect(all.next).toBe(RUN_OUTPUT_KEEP + 4)
})

it('drops a call at its result and a thread when it goes', () => {
  const out = new RunOutputs()
  out.append('s1', 'c1', 'x', 1)
  out.append('s2', 'c2', 'y', 1)
  out.drop('s1', 'c1')
  expect(out.has('s1', 'c1')).toBe(false)
  out.forget('s2')
  expect(out.has('s2', 'c2')).toBe(false)
})
