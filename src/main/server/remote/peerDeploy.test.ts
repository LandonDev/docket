import { z } from 'zod'
import { describe, expect, it, vi } from 'vitest'
import type { DeployStatus, HostLogPush } from '@shared/contract-host'
import { PeerDeploy } from './peerDeploy'

const status = (phase: DeployStatus['phase'], exit: number | null = null): DeployStatus => ({
  job: 'deploy',
  phase,
  target: 'v1.0.283',
  startedAt: 1,
  finishedAt: null,
  exit,
  stoppable: false,
  installed: true,
  installHint: '',
  version: '1.0.280'
})

function setup(links = [{ id: 'box', name: 'The box' }]) {
  const calls: { method: string; params: unknown }[] = []
  let snapshot = { text: '', status: status('idle') }
  let connected = true
  const request = vi.fn(async (method: string, params?: unknown) => {
    calls.push({ method, params })
    if (method === 'host.deploy') return status('pending')
    if (method === 'host.deployStatus') return snapshot.status
    if (method === 'host.log') return snapshot
    throw new Error(`unexpected ${method}`)
  })
  const peer = new PeerDeploy({
    links: () => links,
    link: (id) => (connected && links.some((l) => l.id === id) ? (request as never) : null)
  })
  return {
    peer,
    calls,
    setSnapshot: (text: string, s: DeployStatus) => {
      snapshot = { text, status: s }
    },
    disconnect: () => {
      connected = false
    },
    reconnect: () => {
      connected = true
    }
  }
}

describe('PeerDeploy', () => {
  it('refuses zero or several links and names them; one box is the box', () => {
    expect(() => setup([]).peer.resolveBox()).toThrow('no host is linked')
    expect(() =>
      setup([
        { id: 'a', name: 'Box A' },
        { id: 'b', name: 'Box B' }
      ]).peer.resolveBox()
    ).toThrow('several hosts are linked (Box A, Box B)')
    expect(setup().peer.resolveBox()).toBe('box')
  })

  it('fires host.deploy over the link, follows the log through host.log and the pushes, and reads the status', async () => {
    const { peer, calls, setSnapshot } = setup()
    await expect(peer.deploy('v1.0.283')).resolves.toMatchObject({ phase: 'pending' })
    expect(calls[0]).toEqual({ method: 'host.deploy', params: { ref: 'v1.0.283' } })
    setSnapshot('== box-update v1.0.283\n', status('running'))
    const heard: HostLogPush[] = []
    peer.subscribe(-7, (p) => heard.push(p))
    await vi.waitFor(() => expect(heard).toHaveLength(1))
    expect(heard[0]).toEqual({ push: 'host-log', job: 'deploy', append: '== box-update v1.0.283\n', status: status('running') })
    // The box's pushes on the link reach the subscriber; other pushes and other jobs do not.
    expect(peer.onPeerPush('box', { push: 'host-log', job: 'deploy', append: 'SOURCE: release asset\n', status: status('running') })).toBe(true)
    expect(peer.onPeerPush('box', { push: 'host-log', job: 'publish', append: 'x', status: status('running') })).toBe(false)
    expect(peer.onPeerPush('other', { push: 'host-log', job: 'deploy', append: 'y', status: status('running') })).toBe(true)
    expect(heard).toHaveLength(2)
    expect(heard[1].append).toBe('SOURCE: release asset\n')
    await expect(peer.status()).resolves.toMatchObject({ phase: 'running' })
  })
  it("an older box app that refuses the bound ref: the same deploy is asked once more as the plain ref, and its answer says unbound (R3-S2, by R1's ruling)", async () => {
    const calls: { ref: string; id?: string }[] = []
    const request = async (_method: string, params: unknown) => {
      const p = params as { ref: string; id?: string }
      calls.push(p)
      // The older app's rule, as its error reads.
      if (p.ref.includes('@')) throw new Error('ref: master or a v1.0.N tag only')
      return { job: 'deploy', phase: 'pending', target: p.ref, startedAt: 1, finishedAt: null, exit: null, stoppable: false, installed: true, installHint: '', version: '1.0.1' }
    }
    const peer = new PeerDeploy({ links: () => [{ id: 'box', name: 'The box' }], link: () => request as never })
    const status = await peer.deploy('master', 'deploy-9', 'c'.repeat(40))
    expect(calls).toEqual([{ ref: `master@${'c'.repeat(40)}`, id: 'deploy-9' }, { ref: 'master', id: 'deploy-9' }])
    expect(status.unbound).toBe('the box app (an older Docket)')
    // Any other refusal is the answer: no second ask.
    const other = new PeerDeploy({ links: () => [{ id: 'box', name: 'The box' }], link: () => (async () => { throw new Error('a deploy of master is in progress') }) as never })
    await expect(other.deploy('master', 'deploy-10', 'c'.repeat(40))).rejects.toThrow('in progress')
  })

  it('counts each time the box\'s link comes back, and no other host\'s (R3-S8)', () => {
    const peer = new PeerDeploy({ links: () => [{ id: 'box', name: 'The box' }], link: () => null })
    expect(peer.seam()).toBe(0)
    peer.linkUp('box')
    peer.linkUp('elsewhere')
    expect(peer.seam()).toBe(1)
  })

  it("a batch's deploy of the branch carries the commit it released to the box (R2-S3)", async () => {
    const calls: { method: string; params: unknown }[] = []
    const request = async (method: string, params: unknown) => (calls.push({ method, params }), { job: 'deploy', phase: 'pending', target: 'master', startedAt: 1, finishedAt: null, exit: null, stoppable: false, installed: true, installHint: '', version: '1.0.1' })
    const peer = new PeerDeploy({ links: () => [{ id: 'box', name: 'The box' }], link: () => request as never })
    await peer.deploy('master', 'deploy-9', 'c'.repeat(40))
    expect(calls[0]).toEqual({ method: 'host.deploy', params: { ref: `master@${'c'.repeat(40)}`, id: 'deploy-9' } })
    // A box older than the bound ref refuses it before anything is built (its rule, as it stood), where a field it does
    // not know would have been dropped and master built as it stands (R3-S2).
    const olderBox = z.object({ ref: z.string().regex(/^(master|v1\.0\.\d+)$/), id: z.string().optional() })
    expect(olderBox.safeParse(calls[0].params).success).toBe(false)
    expect(olderBox.safeParse({ ref: 'master', id: 'x', commit: 'c'.repeat(40) }).success).toBe(true)
  })


  it('after the box restarted into the new build, the fresh snapshot feeds only the unseen tail and its done status closes the step', async () => {
    const { peer, setSnapshot, disconnect, reconnect } = setup()
    await peer.deploy('v1.0.283')
    setSnapshot('== box-update v1.0.283\nSOURCE: asset\n', status('running'))
    const heard: HostLogPush[] = []
    peer.subscribe(-7, (p) => heard.push(p))
    await vi.waitFor(() => expect(heard).toHaveLength(1))
    peer.onPeerPush('box', { push: 'host-log', job: 'deploy', append: 'TRIAL PASS: ok\n', status: status('running') })
    disconnect()
    peer.linkUp('box')
    expect(heard).toHaveLength(2)
    // The new process re-read the whole file and finished.
    setSnapshot('== box-update v1.0.283\nSOURCE: asset\nTRIAL PASS: ok\nCOMMIT PASS: done\n== box-update exited 0\n', status('done', 0))
    reconnect()
    peer.linkUp('box')
    await vi.waitFor(() => expect(heard).toHaveLength(3))
    expect(heard[2]).toEqual({
      push: 'host-log',
      job: 'deploy',
      append: 'COMMIT PASS: done\n== box-update exited 0\n',
      status: status('done', 0)
    })
    // A link-up of another host, or with nobody subscribed, asks nothing.
    peer.linkUp('other')
    heard.length = 0
    peer.subscribe(-7, () => {})()
    peer.linkUp('box')
    await new Promise((r) => setTimeout(r, 5))
    expect(heard).toEqual([])
  })

  it('status without a link answers the last status it heard, else refuses', async () => {
    const { peer, disconnect, reconnect } = setup()
    disconnect()
    await expect(peer.status()).rejects.toThrow('the box is not connected')
    reconnect()
    await peer.deploy('master')
    disconnect()
    await expect(peer.status()).resolves.toMatchObject({ phase: 'pending' })
  })

  it('a fresh process reads the one box with no deploy of its own, and every connection hears the log', async () => {
    const { peer, setSnapshot } = setup()
    setSnapshot('== box-update master\n', status('running'))
    await expect(peer.status()).resolves.toMatchObject({ phase: 'running' })
    const step: HostLogPush[] = []
    const watch: HostLogPush[] = []
    peer.subscribe(-7, (p) => step.push(p))
    peer.subscribe(-8, (p) => watch.push(p))
    await vi.waitFor(() => expect(watch.length).toBeGreaterThan(0))
    peer.onPeerPush('box', { push: 'host-log', job: 'deploy', append: '== box-update exited 0\n', status: status('done', 0) })
    expect(step.at(-1)?.status.phase).toBe('done')
    expect(watch.at(-1)?.status.phase).toBe('done')
  })

  it('with no deploy of its own, it reads whichever single box is linked now', async () => {
    const links = [{ id: 'old', name: 'Old box' }]
    const request = vi.fn(async () => status('running'))
    const peer = new PeerDeploy({ links: () => links, link: (id) => (links.some((l) => l.id === id) ? (request as never) : null) })
    peer.linkUp('old')
    links.splice(0, 1, { id: 'box', name: 'The box' })
    await expect(peer.status()).resolves.toMatchObject({ phase: 'running' })
    expect(peer.onPeerPush('box', { push: 'host-log', job: 'deploy', status: status('running') })).toBe(true)
  })

  it("sends the deploy's id with its request, and drops a log snapshot asked for before a deploy that came after it", async () => {
    const calls: { method: string; params: unknown }[] = []
    let answerLog: (v: unknown) => void = () => {}
    const request = vi.fn((method: string, params?: unknown) => {
      calls.push({ method, params })
      if (method === 'host.log') return new Promise((r) => (answerLog = r))
      return Promise.resolve(status('pending'))
    })
    const peer = new PeerDeploy({ links: () => [{ id: 'box', name: 'The box' }], link: () => request as never })
    const heard: HostLogPush[] = []
    // A watch subscribes first: its snapshot read is out when the deploy is asked for.
    peer.subscribe(-8, (p) => heard.push(p))
    await peer.deploy('master', 'deploy-9')
    expect(calls.find((c) => c.method === 'host.deploy')?.params).toEqual({ ref: 'master', id: 'deploy-9' })
    answerLog({ text: 'the run before\n', status: { ...status('done', 0), id: 'deploy-8' } })
    await new Promise((r) => setTimeout(r, 5))
    expect(heard).toEqual([])
  })
})
