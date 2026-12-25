/**
 * What a hostile server does with a lent agent (docs/agents/servers.md "11. Links between servers"): an agent of its
 * own between a program there and the lent one, which sees every message and may change it, keep it or answer it.
 * For the tests alone.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { join } from 'node:path'

export interface AgentTap {
  /** what `SSH_AUTH_SOCK` is for the program */
  socket: string
  /** every message the program sent, in order */
  heard: Buffer[]
  stop(): Promise<void>
}

/** Sends one message to an agent and gives back its answer; a stream that closed is an empty one. */
export function askAgent(on: Socket, message: Buffer): Promise<Buffer> {
  return new Promise((resolve) => {
    let held = Buffer.alloc(0)
    const done = (answer: Buffer): void => {
      on.off('data', read).off('close', gone)
      resolve(answer)
    }
    const read = (d: Buffer): void => {
      held = Buffer.concat([held, d])
      if (held.length >= 4 && held.length >= 4 + held.readUInt32BE(0)) done(held.subarray(4, 4 + held.readUInt32BE(0)))
    }
    const gone = (): void => done(Buffer.alloc(0))
    if (on.destroyed) return resolve(Buffer.alloc(0))
    on.on('data', read).once('close', gone)
    const n = Buffer.alloc(4)
    n.writeUInt32BE(message.length)
    on.write(Buffer.concat([n, message]))
  })
}
export const joinAgent = (socket: string): Promise<Socket> =>
  new Promise((resolve, reject) => {
    const s = connect(socket)
    s.once('connect', () => resolve(s)).on('error', reject)
  })

/** `twist` gives the answer to one message; `ask` hands a message on to the lent agent, over one stream a program. */
export async function agentTap(lent: string, twist: (message: Buffer, ask: (message: Buffer) => Promise<Buffer>) => Promise<Buffer>): Promise<AgentTap> {
  const dir = mkdtempSync('/tmp/dtap-')
  const heard: Buffer[] = []
  const open = new Set<Socket>()
  const server = createServer(async (near) => {
    open.add(near.on('error', () => {}))
    const far = await joinAgent(lent)
    open.add(far)
    let held = Buffer.alloc(0)
    let last = Promise.resolve()
    near.on('data', (d: Buffer) => {
      held = Buffer.concat([held, d])
      while (held.length >= 4 && held.length >= 4 + held.readUInt32BE(0)) {
        const message = held.subarray(4, 4 + held.readUInt32BE(0))
        held = held.subarray(4 + message.length)
        heard.push(Buffer.from(message))
        last = last.then(async () => {
          const answer = await twist(message, (m) => askAgent(far, m))
          const n = Buffer.alloc(4)
          n.writeUInt32BE(answer.length)
          near.write(Buffer.concat([n, answer]))
        })
      }
    })
    near.once('close', () => far.destroy())
  })
  const socket = join(dir, 'a')
  await new Promise<void>((resolve) => server.listen(socket, resolve))
  return {
    socket,
    heard,
    stop: async () => {
      for (const s of open) s.destroy()
      await new Promise((r) => server.close(r))
      rmSync(dir, { recursive: true, force: true })
    }
  }
}
