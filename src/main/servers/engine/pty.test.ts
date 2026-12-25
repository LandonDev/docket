import type { AddressInfo } from 'node:net'
import { Client, Server, utils, type ClientChannel } from 'ssh2'
import { afterEach, describe, expect, it } from 'vitest'
import { askAtOnce } from './pty'

const ends: (() => void)[] = []
afterEach(() => ends.splice(0).forEach((end) => end()))

/** A server that answers for the terminal only once the command is asked for too. */
async function connected(terminal: boolean): Promise<{ client: Client; asked: string[] }> {
  const pair = utils.generateKeyPairSync('ed25519')
  const asked: string[] = []
  const server = new Server({ hostKeys: [pair.private] }, (c) => {
    c.on('error', () => {})
    c.on('authentication', (ctx) => ctx.accept())
    c.on('session', (accept) => {
      const session = accept()
      let answer: (() => void) | undefined
      session.on('pty', (yes, no) => {
        asked.push('terminal')
        answer = terminal ? yes : no
      })
      session.on('exec', (yes, _no, { command }) => {
        asked.push(command)
        answer?.()
        const ch = yes()
        ch.write(command)
        ch.exit(0)
        ch.end()
      })
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const client = new Client()
  await new Promise<void>((done, fail) => client.once('ready', done).once('error', fail).connect({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, username: 'me' }))
  ends.push(() => (client.destroy(), server.close()))
  askAtOnce(client)
  return { client, asked }
}
const exec = (client: Client, command: string, pty: boolean): Promise<string> =>
  new Promise((resolve, reject) =>
    client.exec(command, pty ? { pty: { cols: 80, rows: 24 } } : {}, (err: Error | undefined, ch: ClientChannel) => {
      if (err) return reject(err)
      let said = ''
      ch.on('data', (d: Buffer) => (said += d)).once('close', () => resolve(said))
    })
  )

describe('a terminal and its shell', () => {
  it('are asked for at once: the command comes before the terminal is answered', async () => {
    const { client, asked } = await connected(true)
    expect(await Promise.all([exec(client, 'one', true), exec(client, 'two', true), exec(client, 'three', false)])).toEqual(['one', 'two', 'three'])
    expect(asked.filter((a) => a === 'terminal')).toHaveLength(2)
  }, 20_000)

  it('are refused together, and the connection goes on', async () => {
    const { client } = await connected(false)
    await expect(exec(client, 'one', true)).rejects.toThrow('Unable to request a pseudo-terminal')
    expect(await exec(client, 'two', false)).toBe('two')
  }, 20_000)
})
