import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { movedClock } from './testClock'

const sleep = movedClock()
let dir: string
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-clock-'))
  writeFileSync(join(dir, 'note'), 'read')
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

it('an hour goes by at once, with every timer and the date in it', async () => {
  const from = Date.now()
  const real = performance.now()
  const seen: string[] = []
  setTimeout(() => seen.push('late'), 3_600_001)
  setTimeout(() => seen.push('due'), 3_599_000)
  const beat = setInterval(() => seen.push('beat'), 1_800_000)
  await sleep(3_600_000)
  expect(seen).toEqual(['beat', 'due', 'beat'])
  expect(Date.now() - from).toBe(3_600_000)
  clearInterval(beat)
  expect(performance.now() - real).toBeLessThan(60_000)
})

it('stands still while nothing sleeps', async () => {
  let rang = false
  setTimeout(() => (rang = true), 1)
  await new Promise((r) => setImmediate(r))
  expect(rang).toBe(false)
})

it('waits for the real work a timer starts, and for the timer that work sets', async () => {
  const seen: string[] = []
  setTimeout(async () => {
    seen.push(await readFile(join(dir, 'note'), 'utf8'))
    setTimeout(() => execFile(process.execPath, ['-e', 'process.stdout.write("ran")'], (_err, out) => void seen.push(out)), 100)
  }, 100)
  await sleep(300)
  // a child is given a quarter of a second of the real clock in each step; past that the test waits for what it wants
  await vi.waitFor(() => expect(seen).toEqual(['read', 'ran']))
})
