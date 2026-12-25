import { createServer } from 'node:net'
import { describe, expect, it } from 'vitest'
import { proofPort, proofPorts, PROOF_PORT_FROM, PROOF_PORT_TO, PROOF_PORTS_EACH } from './proofPort'

const first = (pid: number, n: number): number[] => {
  const ports = proofPorts(pid)
  return Array.from({ length: n }, () => ports.next().value as number)
}

describe('a proof’s ports', () => {
  it('stay below every host’s ephemeral range, so the kernel hands none of them out', () => {
    const all = [...proofPorts(12_345)]
    expect(Math.min(...all)).toBe(PROOF_PORT_FROM)
    expect(Math.max(...all)).toBe(PROOF_PORT_TO - 1)
    expect(PROOF_PORT_TO).toBeLessThan(32_768)
    expect(new Set(all).size).toBe(PROOF_PORT_TO - PROOF_PORT_FROM)
  })

  it('differ between proofs that run at once', () => {
    const pids = Array.from({ length: 200 }, (_, i) => 71_400 + i)
    const ports = pids.flatMap((pid) => first(pid, PROOF_PORTS_EACH))
    expect(new Set(ports).size).toBe(ports.length)
  })

  it('pass over one that something listens on, and never come twice', async () => {
    const [a, b] = first(7, 2)
    const ports = proofPorts(7)
    expect(await proofPort(ports, async (p) => p !== a)).toBe(b)
    expect(await proofPort(ports, async () => true)).toBe(b! + 1)
  })

  it('ask the host whether a port is held', async () => {
    const held = createServer()
    const port = await proofPort()
    await new Promise<void>((ok) => held.listen(port, '127.0.0.1', () => ok()))
    function* two(): Generator<number> {
      yield port
      yield PROOF_PORT_TO - 1
    }
    try {
      expect(await proofPort(two())).toBe(PROOF_PORT_TO - 1)
    } finally {
      held.close()
    }
  })
})
