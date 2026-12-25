import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { engineRig, type EngineRig } from '../../../../scripts/lib/serversEngineRig'
import { delayProxy, hasSshd, startTestSshd, type DelayProxy, type TestSshd } from '../../../../scripts/lib/testSshd'
import { Pace } from './pace'
import { ServerSide } from './serverSide'

const closing: (() => unknown)[] = []
afterEach(async () => {
  for (const c of closing.splice(0)) await c()
})

it('asks for twice what the link holds, and for no more than there is room for', () => {
  const real = performance.now
  let at = 0
  performance.now = () => at
  try {
    const p = new Pace(40)
    // as fast as it is asked for: twice as much each time, to the most
    for (let i = 0; i < 20; i++) {
      at += 50
      p.came(p.bytes * 1.25)
    }
    expect(p.bytes).toBe(32 * 1024 * 1024)
    // 100 MB/s over 40 ms holds 4 MB
    for (let i = 0; i < 20; i++) {
      at += 50
      p.came(5_000_000)
    }
    expect(p.bytes / 1e6).toBeCloseTo(8, 0)
  } finally {
    performance.now = real
  }
})

// holds ssh2's insides, which pace.ts leans on: a new version of it that counts another way fails here
it.skipIf(!hasSshd)('lets a server fill a long link, where ssh2 alone stops at 2 MB', async () => {
  const sshd: TestSshd = await startTestSshd()
  const far: DelayProxy = await delayProxy(sshd.port, 50)
  const rig: EngineRig = engineRig()
  const dir = mkdtempSync(join(tmpdir(), 'docket-pace-'))
  closing.push(() => rig.stop(), () => far.stop(), () => sshd.stop(), () => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'x'), randomBytes(120_000_000))
  const s = await rig.add('far', { ...sshd, port: far.port })
  const side = await ServerSide.open(rig.engine['svc'], s.id, AbortSignal.timeout(20_000))
  const from = performance.now()
  let got = 0
  for await (const b of side.give(join(dir, 'x'), 0, 120_000_000)) got += b.length
  const seconds = (performance.now() - from) / 1000
  side.close()
  expect(got).toBe(120_000_000)
  // 2 MB each 100 ms is 20 MB/s
  expect(got / 1e6 / seconds).toBeGreaterThan(35)
})
