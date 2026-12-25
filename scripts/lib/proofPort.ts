/**
 * A port for something a proof starts later: an instance's remote listener, an OAuth redirect. Asking the kernel for
 * a free one (`listen(0)`, close, use it seconds on) hands out a number the kernel may give to the next asker first,
 * and the gate's store proofs run side by side, each with two instances that listen on port 0 a dozen times. So a
 * proof's ports come from below every host's ephemeral range (Linux starts at 32768, macOS and Windows at 49152),
 * where the kernel gives none, and each process starts at its own eight by its pid.
 */
import { createServer } from 'node:net'

export const PROOF_PORT_FROM = 20_000
export const PROOF_PORT_TO = 32_000
export const PROOF_PORTS_EACH = 8

/** The ports a process tries, in order: its own eight first, then the rest of the range. */
export function* proofPorts(pid: number): Generator<number> {
  const span = PROOF_PORT_TO - PROOF_PORT_FROM
  const first = (pid % (span / PROOF_PORTS_EACH)) * PROOF_PORTS_EACH
  for (let i = 0; i < span; i++) yield PROOF_PORT_FROM + ((first + i) % span)
}

const canListen = (port: number): Promise<boolean> =>
  new Promise((ok) => {
    const s = createServer()
    s.once('error', () => ok(false))
    s.listen(port, '127.0.0.1', () => s.close(() => ok(true)))
  })

const mine = proofPorts(process.pid)

/** The next port of this process that nothing listens on; never the same one twice. */
export async function proofPort(ports: Generator<number> = mine, free: (port: number) => Promise<boolean> = canListen): Promise<number> {
  for (;;) {
    const next = ports.next()
    if (next.done) throw new Error(`no free port from ${PROOF_PORT_FROM} to ${PROOF_PORT_TO}`)
    if (await free(next.value)) return next.value
  }
}
