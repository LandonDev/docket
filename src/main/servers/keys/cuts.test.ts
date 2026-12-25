import { appendFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { connect, createServer, type AddressInfo, type Socket } from 'node:net'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { engineRig } from '../../../../scripts/lib/serversEngineRig'
import { hasSshd, startTestSshd } from '../../../../scripts/lib/testSshd'

/** A line that is cut for good once it carried so many bytes to the server, whichever connection they were on, until it is mended. */
async function line(port: number): Promise<{ port: number; carried(): number; cutAfter(bytes: number): void; mend(): void; stop(): Promise<void> }> {
  const sockets = new Set<Socket>()
  let carried = 0
  let most = Infinity
  const over = (): boolean => carried >= most
  const drop = (): void => {
    for (const s of sockets) s.destroy()
    sockets.clear()
  }
  const server = createServer((near) => {
    if (over()) return void near.destroy()
    const far = connect(port, '127.0.0.1')
    for (const s of [near, far]) sockets.add(s.on('error', () => {}).setNoDelay(true))
    far.pipe(near)
    near.once('close', () => far.destroy())
    far.once('close', () => near.destroy())
    near.on('data', (d) => {
      const room = Math.max(0, most - carried)
      carried += d.length
      if (d.length < room) return void far.write(d)
      // the last piece goes in part: half a command, half a file
      far.write(d.subarray(0, room), () => drop())
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    port: (server.address() as AddressInfo).port,
    carried: () => carried,
    cutAfter: (bytes) => {
      carried = 0
      most = bytes
    },
    mend: () => void (most = Infinity),
    stop: async () => {
      drop()
      await new Promise((r) => server.close(r))
    }
  }
}

describe.skipIf(!hasSshd)('a line cut at every step of a key’s way', () => {
  const open: { stop(): Promise<unknown> }[] = []
  const keep = <T extends { stop(): Promise<unknown> }>(thing: T): T => (open.push(thing), thing)
  afterEach(async () => {
    for (const x of open.splice(0).reverse()) await x.stop()
  })
  const STEPS = 14

  it('leaves the list of keys whole, a way in that works, and nothing that another try does not mend', async () => {
    const sshd = keep(await startTestSshd())
    const way = keep(await line(sshd.port))
    const r = keep(engineRig())
    const web = await r.add('web', { port: way.port, user: sshd.user, userKey: sshd.userKey })
    // a line of his own, there before Docket
    const list = join(sshd.home, '.ssh/authorized_keys')
    mkdirSync(dirname(list), { recursive: true, mode: 0o700 })
    appendFileSync(list, `${sshd.userPublicKey.trim()} him\n`)
    const his = sshd.userPublicKey.trim().split(' ')[1]
    const listed = (): string[] => readFileSync(list, 'utf8').split('\n').filter((l) => l.trim()).map((l) => l.trim().split(' ')[1])
    const row = () => r.state().servers.find((s) => s.id === web.id)!
    const signsIn = async (): Promise<void> => {
      await r.call('servers.disconnect', { id: web.id })
      expect(await r.call('servers.test', { id: web.id })).toMatchObject({ ok: true })
    }
    /** does it whole once to learn how much goes, then again and again, cut a little later each time */
    const cutThrough = async (set: () => Promise<() => Promise<unknown>>, right: () => Promise<void>): Promise<void> => {
      const whole = await set()
      way.cutAfter(Infinity)
      await whole()
      const all = way.carried()
      for (let step = 1; step < STEPS; step++) {
        const act = await set()
        way.cutAfter(Math.floor((all * step) / STEPS))
        await act().catch(() => {})
        way.mend()
        // his own line is there, no line is half a line, and what the row says opens the door
        expect(listed(), `step ${step}`).toContain(his)
        for (const k of listed()) expect(k, `step ${step}`).toMatch(/^AAAA[A-Za-z0-9+/]{40,}=*$/)
        await signsIn()
        await right()
      }
    }

    // installed: one line in the end, however it went before
    await cutThrough(
      async () => {
        const key = await r.call('servers.keys.make', { name: `new ${Math.random()}` })
        return () => r.call('servers.keys.install', { id: key.id, serverId: web.id })
      },
      async () => {
        const key = r.state().keys.at(-1)!
        await r.call('servers.keys.install', { id: key.id, serverId: web.id })
        expect(listed().filter((k) => k === key.publicKey.split(' ')[1])).toHaveLength(1)
        await r.call('servers.keys.uninstall', { id: key.id, serverId: web.id })
      }
    )

    // replaced: the old one goes only once the new one opens the door
    await cutThrough(
      async () => {
        const key = await r.call('servers.keys.make', { name: `old ${Math.random()}` })
        await r.call('servers.keys.install', { id: key.id, serverId: web.id, use: true })
        return () => r.call('servers.keys.replace', { id: key.id })
      },
      async () => {
        const { auth } = row()
        const used = r.state().keys.find((k) => auth.by === 'key' && k.id === auth.keyId)!
        expect(listed()).toContain(used.publicKey.split(' ')[1])
      }
    )
    // no key's text is left beside the list
    const left = readdirSync(dirname(list)).filter((f) => f.includes('.docket-'))
    expect(left).toEqual([])
  }, 240_000)
})
