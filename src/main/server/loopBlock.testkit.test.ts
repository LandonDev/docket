import { expect, it } from 'vitest'
import { watchLoop } from './loopBlock.testkit'

const turn = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms))

it('counts a stretch of work and a held disk, and not a wait that is nobody’s work', async () => {
  let held = 0
  const wait = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  const quiet = watchLoop()
  await turn()
  wait(400)
  await turn()
  expect(quiet()).toBeLessThan(200)

  const disk = watchLoop(() => held)
  await turn()
  wait(400)
  held += 400
  await turn()
  expect(disk()).toBeGreaterThanOrEqual(350)

  const busy = watchLoop()
  await turn()
  for (const end = performance.now() + 5_000, from = process.cpuUsage(); process.cpuUsage(from).user < 300_000 && performance.now() < end; );
  expect(busy()).toBeGreaterThanOrEqual(250)
})
