import { describe, expect, it, vi } from 'vitest'
import { LOCAL_PRINCIPAL } from '@shared/capabilities'
import type { ClientRequest } from '@shared/contract'
import type { ComputerClickPush, ComputerFramePush, ComputerPreviewPush } from '@shared/contract-computer'
import type { WinvmState } from '@shared/contract-work-winvm'
import { guestSizeFor } from '@shared/video/guestSize'
import type { StreamInfo } from '../../video/relay'
import { EngineFeed } from '../../browser/box/engineFeed'
import type { EngineLease } from '../../browser/box/engine'
import { VideoRelay, type ViewerSocket } from '../../video/relay'
import { VideoRpc } from '../../video/rpc'
import type { GuestModeAsk } from './door'
import { joinRows } from './host'
import { configureVmCopy, configureVmPaste, NO_VM_PASTE, VM_COMPUTER, VmPicture, type VmPictureDeps } from './picture'

type Push = ComputerFramePush | ComputerClickPush | ComputerPreviewPush

/** The Windows VM's row, its video source and its 4 fps picture, over a fake keeper and screen. */

const awake = (since = 1_000): WinvmState => ({ state: 'awake', step: null, error: null, cannot: null, sleepAfter: '30m', since })
const asleep: WinvmState = { ...awake(), state: 'asleep' }

function fakeLease(): EngineLease & { released: number } {
  const l = { port: 1, token: 't', pid: null, released: 0, onExit: () => {}, release: () => void l.released++ }
  return l
}

function setup(o: { state?: WinvmState | null; display?: boolean; missingTool?: string | null; leases?: number; holder?: string | null; device?: 'vga' | 'virtio'; sizes?: boolean; hardwareCursor?: boolean; frame?: VmPictureDeps['frame']; frameStop?: () => void; sinceInput?: () => number | null } = {}) {
  let state: WinvmState | null = o.state === undefined ? awake() : o.state
  const listeners = new Set<(s: WinvmState | null) => void>()
  const viewers: number[] = []
  const leases: ReturnType<typeof fakeLease>[] = []
  let left = o.leases ?? 3
  let shots = 0
  const display = o.display ?? true
  let holder = o.holder ?? null
  const relay = new VideoRelay()
  const deps: VmPictureDeps = {
    state: () => state,
    onState: (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
    setViewers: (n) => void viewers.push(n),
    screen: {
      env: display ? { DISPLAY: ':7', XAUTHORITY: '/x' } : null,
      size: display ? { width: 1280, height: 800 } : null,
      missingTool: o.missingTool ?? null,
      adopt: () => {},
      engines: {
        lease: async () => {
          if (left <= 0) return null
          left--
          const l = fakeLease()
          leases.push(l)
          return l
        }
      } as never
    },
    relay: o.sinceInput ? Object.assign(Object.create(relay) as VideoRelay, { sinceInput: o.sinceInput }) : relay,
    ...(o.frame ? { frame: o.frame } : {}),
    ...(o.frameStop ? { frameStop: o.frameStop } : {}),
    hardwareCursor: () => o.hardwareCursor ?? true,
    screenshot: async () => {
      shots++
      return Buffer.from('png')
    },
    jpeg: async (_png, edge) => ({ data: 'anBn', width: Math.min(edge, 1280), height: Math.round(Math.min(edge, 1280) * 0.625) }),
    holder: () => holder,
    ...(o.sizes === false
      ? {}
      : {
          display: {
            set: async (mode) => (asked.push(mode), { ...mode, adapter: 'Red Hat VirtIO GPU DOD controller', taken: true }),
            lease: async () => (leasedThroughDisplay++, deps.screen.engines.lease())
          },
          device: () => o.device ?? 'vga'
        })
  }
  const asked: GuestModeAsk[] = []
  let leasedThroughDisplay = 0
  const picture = new VmPicture(deps)
  const set = (s: WinvmState | null): void => {
    state = s
    for (const fn of listeners) fn(s)
  }
  return { picture, relay, viewers, leases, set, shots: () => shots, hold: (h: string | null) => (holder = h), asked, leasedThroughDisplay: () => leasedThroughDisplay }
}

const ask = (o: { computer?: string; thread?: string } = {}) => ({ thread: o.thread ?? VM_COMPUTER, computer: o.computer ?? VM_COMPUTER, maxEdge: 1280, take: false, drive: false, principal: LOCAL_PRINCIPAL, local: true })

describe("the Windows VM's row", () => {
  it('is listed while the VM is awake, idle and titled by its own name when no thread holds it', () => {
    const { picture } = setup()
    expect(picture.rows()).toEqual([
      { threadId: VM_COMPUTER, since: 1_000, lastCallAt: 1_000, apps: [{ name: 'Windows VM', bundleId: null, window: null }], running: null, tier: null, computer: VM_COMPUTER, idle: true }
    ])
    expect(setup({ state: asleep }).picture.rows()).toEqual([])
    expect(setup({ state: null }).picture.rows()).toEqual([])
  })

  it('names the thread that holds it, and is not idle then', () => {
    const t = setup({ holder: 'thread-1' })
    expect(t.picture.rows()[0]).toMatchObject({ threadId: 'thread-1', computer: VM_COMPUTER })
    expect(t.picture.rows()[0]!.idle).toBeUndefined()
  })

  it("goes to a managed computer's window only while a Work thread of its own sector holds it (the watch rule)", async () => {
    const t = setup({ holder: 'purdue-thread' })
    const managed = { kind: 'managed' as const, sector: 'purdue', name: 'Purdue PC', sectorOf: (thread: string) => (thread === 'purdue-thread' ? 'purdue' : 'cosmic') }
    const remote = { kind: 'remote' as const, keyId: 'k', name: 'Purdue PC', audience: 'client' as const, caps: ['approve' as const] }
    expect(await t.picture.open({ ...ask(), principal: remote, local: false, viewer: managed })).toMatchObject({ ok: true })
    t.hold('cosmic-thread')
    expect(await t.picture.open({ ...ask(), principal: remote, local: false, viewer: managed })).toEqual({ ok: false, reason: 'refused' })
    t.hold(null)
    expect(await t.picture.open({ ...ask(), principal: remote, local: false, viewer: managed })).toEqual({ ok: false, reason: 'refused' })
    // a given computer's window sees it as before
    expect(await t.picture.open({ ...ask(), principal: remote, local: false, viewer: { kind: 'given', sector: null, name: 'PC' } })).toMatchObject({ ok: true })
    // the VM changes hands while the engine starts: asked again, refused, and the engine given back
    t.hold('purdue-thread')
    const opening = t.picture.open({ ...ask(), principal: remote, local: false, viewer: managed })
    t.hold('cosmic-thread')
    expect(await opening).toEqual({ ok: false, reason: 'refused' })
    expect(t.leases.at(-1)!.released).toBe(1)
  })

  it("ends a managed window's stream once the VM passes out of its sector, or to him", async () => {
    const t = setup({ holder: 'purdue-thread' })
    const start = vi.spyOn(EngineFeed.prototype, 'start').mockImplementation(() => {})
    try {
      const sectors: Record<string, string> = { 'purdue-thread': 'purdue', 'purdue-2': 'purdue', 'cosmic-thread': 'cosmic' }
      const rpc = new VideoRpc(t.relay, { mintStreamTicket: () => ({ ticket: 'k', expiresIn: 30 }) }, () => false, {
        kindOfKey: (id) => (id === 'purdue-pc' ? { kind: 'managed', sector: 'purdue' } : { kind: 'giver' }),
        sectorOf: (thread) => sectors[thread] ?? null
      })
      rpc.addSource(t.picture)
      const open = async (keyId: string) => {
        const answer = await rpc.open({ threadId: 'vm:windows', computer: VM_COMPUTER, maxEdge: 640 }, { connectionId: keyId, connection: {}, principal: { kind: 'remote', keyId, name: keyId, audience: 'client', caps: ['approve'] } })
        if (!answer.ok) throw new Error(answer.reason)
        return answer.stream
      }
      const purdue = await open('purdue-pc')
      const giver = await open('giver')
      const live = () => t.relay.list().map((s) => s.id)
      // another thread of the same sector keeps it
      t.hold('purdue-2')
      t.picture.rowsChanged()
      expect(live()).toEqual([purdue, giver])
      t.hold('cosmic-thread')
      t.picture.rowsChanged()
      expect(live()).toEqual([giver])
      // his Take over ends a managed window's stream too: nobody's sector holds it then
      const again = (t.hold('purdue-thread'), await open('purdue-pc'))
      t.picture.setDriving(true)
      expect(live()).not.toContain(again)
      expect(live()).toContain(giver)
    } finally {
      start.mockRestore()
      t.relay.shutdown()
    }
  })

  it('offers no Take over where the VM has no window', () => {
    expect(setup({ display: false, missingTool: 'qemu-window' }).picture.rows()[0]).toMatchObject({ pictureOnly: true })
    expect(setup().picture.rows()[0]!.pictureOnly).toBeUndefined()
  })

  it('tells the rows when it wakes and sleeps', () => {
    const t = setup({ state: asleep })
    const seen: number[] = []
    t.picture.onRows((rows) => seen.push(rows.length))
    t.set(awake())
    t.set(asleep)
    expect(seen).toEqual([1, 0])
  })

  it("yields to the sessions of the threads that drive it, and marks every row picture-only with no window", async () => {
    const t = setup()
    const session = { threadId: 'b', since: 1, lastCallAt: 1, apps: [], running: null, tier: null, computer: VM_COMPUTER }
    let driven = [session]
    const sessions = { rows: () => driven, onRows: () => () => true, stop: async (id: string) => id === 'b' }
    const rows = joinRows(sessions, t.picture)
    expect(rows.rows().map((r) => r.threadId)).toEqual(['b'])
    expect(await rows.stop('b')).toBe(true)
    driven = []
    expect(rows.rows().map((r) => r.threadId)).toEqual([VM_COMPUTER])
    expect(await rows.stop(VM_COMPUTER)).toBe(false)
    const bare = setup({ display: false, missingTool: 'qemu-window' })
    expect(joinRows({ ...sessions, rows: () => [session] }, bare.picture).rows()[0]).toMatchObject({ threadId: 'b', pictureOnly: true })
  })
})

describe("the Windows VM's video", () => {
  it('answers only an ask that names it, whatever the thread', async () => {
    const t = setup()
    expect(await t.picture.open({ ...ask(), computer: undefined } as never)).toBeNull()
    expect(await t.picture.open(ask({ computer: 'browser:x' }))).toBeNull()
    const opening = await t.picture.open(ask({ thread: 'any-thread' }))
    expect(opening).toMatchObject({ ok: true, width: 1280, height: 800, scope: 'watch', group: VM_COMPUTER, tag: VM_COMPUTER })
  })

  it('refuses while it sleeps, without its tools, and past three viewers', async () => {
    expect(await setup({ state: asleep }).picture.open(ask())).toEqual({ ok: false, reason: 'unsupported' })
    expect(await setup({ display: false, missingTool: 'screen-relay' }).picture.open(ask())).toEqual({ ok: false, reason: 'no-tools' })
    expect(await setup({ display: false }).picture.open(ask())).toEqual({ ok: false, reason: 'unsupported' })
    const t = setup({ leases: 3 })
    for (let i = 0; i < 3; i++) expect((await t.picture.open(ask()))?.ok).toBe(true)
    expect(await t.picture.open(ask())).toEqual({ ok: false, reason: 'busy' })
  })

  it('lets the relay sample its clock and blocks X cursor records for std VGA', async () => {
    expect(await setup({ hardwareCursor: false }).picture.open(ask())).toMatchObject({ ok: true, captureClock: true, cursor: false })
    expect(await setup().picture.open(ask())).toMatchObject({ ok: true, captureClock: true })
  })

  it("sends the thread's click in desktop pixels to each joined watcher under its own video id", async () => {
    const t = setup()
    const start = vi.spyOn(EngineFeed.prototype, 'start').mockImplementation(() => {})
    const rpc = new VideoRpc(t.relay, { mintStreamTicket: () => ({ ticket: 'k', expiresIn: 30 }) }, () => true)
    rpc.addSource(t.picture)
    const pushes: ComputerClickPush[] = []
    const join = async (connectionId: string, attach: boolean) => {
      const answer = await rpc.open({ threadId: 'vm:windows', computer: VM_COMPUTER, maxEdge: 640 }, {
        connectionId, connection: {}, principal: LOCAL_PRINCIPAL, push: (p) => pushes.push(p)
      })
      if (!answer.ok) throw new Error(answer.reason)
      if (attach) expect(t.relay.attach({ stream: answer.stream, scope: 'watch', holder: { local: connectionId } }, { bufferedAmount: 0, send: () => {}, close: () => {}, on: () => {} })).toBe(true)
      return answer.stream
    }
    const [first, second] = await (async () => {
      try {
        return [await join('first', true), await join('second', true), await join('unjoined', false)]
      } finally {
        start.mockRestore()
      }
    })()
    t.picture.click([-1, 2])
    t.picture.click([1280, 800])
    expect(pushes).toEqual([])
    t.picture.click([110, 70])
    expect(pushes).toEqual([first, second].map((preview) => ({ push: 'computer-click', preview, at: [110, 70], width: 1280, height: 800 })))
    t.picture.setDriving(true)
    t.picture.click([110, 70])
    expect(pushes).toHaveLength(2)
    t.relay.shutdown()
  })

  it('gives its engine back when the stream ends', async () => {
    const t = setup()
    const opening = await t.picture.open(ask())
    if (!opening?.ok) throw new Error('not opened')
    opening.feed.close()
    expect(t.leases[0]!.released).toBe(1)
  })

  it('is opened through the RPC by `computer`, holds the VM awake while watched, and ends when it sleeps', async () => {
    const t = setup()
    const rpc = new VideoRpc(t.relay, { mintStreamTicket: () => ({ ticket: 'k', expiresIn: 30 }) }, () => true)
    rpc.addSource(t.picture)
    const connection = {}
    const caller = { principal: { kind: 'remote' as const, keyId: 'k1', name: 'phone', audience: 'client' as const, caps: ['read' as const, 'operate' as const, 'approve' as const] }, connection, connectionId: '1' }
    expect(await rpc.open({ threadId: 'x', maxEdge: 1280 }, caller)).toEqual({ ok: false, reason: 'unsupported' })
    const answer = await rpc.open({ threadId: 'x', computer: VM_COMPUTER, maxEdge: 1280 }, caller)
    if (!answer.ok) throw new Error(answer.reason)
    const closed: number[] = []
    const socket: ViewerSocket = { bufferedAmount: 0, send: () => {}, close: (code) => void closed.push(code), on: () => {} }
    expect(t.relay.attach({ stream: answer.stream, scope: 'watch', holder: { keyId: 'k1' } }, socket)).toBe(true)
    expect(t.viewers.at(-1)).toBe(1)
    t.set(asleep)
    expect(closed).toHaveLength(1)
    expect(t.viewers.at(-1)).toBe(0)
  })
})

describe("the Windows VM's size", () => {
  const stream = { id: 'v1', tag: VM_COMPUTER, scope: 'drive', group: VM_COMPUTER } as StreamInfo
  const fit = { stream: 'v1', mode: 'fit' as const, width: 1728, height: 1117, scale: 2, detail: 'sharp' as const }

  it('takes his ask on virtio-gpu: the mode guestSizeFor makes of it, as the guest took it', async () => {
    const s = setup({ device: 'virtio' })
    const mode = guestSizeFor({ width: 1728, height: 1117 }, 2, 'sharp')
    expect(await s.picture.size(stream, fit)).toEqual({ ok: true, ...mode })
    expect(s.asked).toEqual([mode])
  })

  it('answers unsupported on std VGA, asleep, with no window, without a display to change, or for another stream', async () => {
    const unsupported = { ok: false, reason: 'unsupported' }
    expect(await setup({ device: 'vga' }).picture.size(stream, fit)).toEqual(unsupported)
    expect(await setup({ device: 'virtio', state: asleep }).picture.size(stream, fit)).toEqual(unsupported)
    expect(await setup({ device: 'virtio', display: false }).picture.size(stream, fit)).toEqual(unsupported)
    expect(await setup({ sizes: false }).picture.size(stream, fit)).toEqual(unsupported)
    const s = setup({ device: 'virtio' })
    expect(await s.picture.size({ ...stream, tag: 'box' }, fit)).toEqual(unsupported)
    expect(s.asked).toEqual([])
  })

  it('leases its engines through the display, so none is handed out during a change', async () => {
    const s = setup({ device: 'virtio' })
    expect(await s.picture.open(ask())).toMatchObject({ ok: true })
    expect(s.leasedThroughDisplay()).toBe(1)
  })
})

describe("the Windows VM's 4 fps picture", () => {
  const start = (maxEdge = 640): ClientRequest => ({ id: '1', method: 'computer.preview.start', params: { threadId: VM_COMPUTER, maxEdge } }) as ClientRequest
  const access = { principal: LOCAL_PRINCIPAL, desktop: true, box: false }
  const tick = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

  it('takes only its own requests, with ids that never meet the box browser previews', async () => {
    const t = setup()
    const sent: unknown[] = []
    const viewer = { connection: {}, send: (f: unknown) => void sent.push(f) }
    expect(t.picture.previews.owns({ id: '1', method: 'computer.preview.start', params: { threadId: 'thread', maxEdge: 640 } } as ClientRequest)).toBe(false)
    expect(t.picture.previews.owns({ id: '1', method: 'computer.preview.ack', params: { preview: 'preview_1', seq: 1 } } as ClientRequest)).toBe(false)
    const started = await t.picture.previews.handle(start(), viewer, access)
    expect(started.result).toMatchObject({ preview: 'vm-preview_1', app: 'Windows VM', window: null, width: 640, height: 400 })
    t.picture.previews.dropConnection(viewer.connection)
  })

  it('sends QMP shots as frames while watched, and none once the watcher stops', async () => {
    const t = setup()
    const sent: Push[] = []
    const viewer = { connection: {}, send: (f: Push) => void sent.push(f) }
    await t.picture.previews.handle(start(), viewer, access)
    await tick(700)
    const frames = sent.filter((f): f is ComputerFramePush => f.push === 'computer-frame')
    expect(frames.length).toBeGreaterThanOrEqual(1)
    expect(frames[0]).toMatchObject({ preview: 'vm-preview_1', width: 640, height: 400, data: 'anBn' })
    for (const f of frames) await t.picture.previews.handle({ id: '2', method: 'computer.preview.ack', params: { preview: f.preview, seq: f.seq } } as ClientRequest, viewer, access)
    await t.picture.previews.handle({ id: '3', method: 'computer.preview.stop', params: { preview: 'vm-preview_1' } } as ClientRequest, viewer, access)
    const after = t.shots()
    await tick(600)
    expect(t.shots()).toBe(after)
  })

  it('takes its frames from the off-loop maker where there is one, and lets it go with the last watcher', async () => {
    let made = 0
    let stopped = 0
    const t = setup({ frame: async (edge) => (made++, { data: 'ZnJhbWU=', width: edge, height: 400 }), frameStop: () => void stopped++ })
    const sent: Push[] = []
    const viewer = { connection: {}, send: (f: Push) => void sent.push(f) }
    await t.picture.previews.handle(start(), viewer, access)
    await tick(300)
    expect(made).toBeGreaterThanOrEqual(1)
    expect(t.shots()).toBe(0)
    expect(sent.find((f): f is ComputerFramePush => f.push === 'computer-frame')).toMatchObject({ data: 'ZnJhbWU=', width: 640 })
    await t.picture.previews.handle({ id: '3', method: 'computer.preview.stop', params: { preview: 'vm-preview_1' } } as ClientRequest, viewer, access)
    expect(stopped).toBe(1)
  })

  it('takes no shot while his input is in flight, and shoots again once it is quiet', async () => {
    let since: number | null = 100
    const t = setup({ sinceInput: () => since })
    const sent: Push[] = []
    const viewer = { connection: {}, send: (f: Push) => void sent.push(f) }
    // The first shot gives the tile its size, whatever he is doing.
    await t.picture.previews.handle(start(), viewer, access)
    for (const f of sent.filter((f): f is ComputerFramePush => f.push === 'computer-frame')) await t.picture.previews.handle({ id: '2', method: 'computer.preview.ack', params: { preview: f.preview, seq: f.seq } } as ClientRequest, viewer, access)
    const first = t.shots()
    await tick(600)
    expect(t.shots()).toBe(first)
    since = 900
    await tick(600)
    expect(t.shots()).toBeGreaterThan(first)
    t.picture.previews.dropConnection(viewer.connection)
  })

  it('ends every watcher when the VM sleeps, and refuses a start then', async () => {
    const t = setup()
    const sent: Push[] = []
    await t.picture.previews.handle(start(), { connection: {}, send: (f: Push) => void sent.push(f) }, access)
    t.set(asleep)
    expect(sent.at(-1)).toEqual({ push: 'computer-preview', preview: 'vm-preview_1', state: 'ended', reason: 'closed' })
    await expect(t.picture.previews.handle(start(), { connection: {}, send: () => {} }, access)).rejects.toThrow(/No computer window/)
  })

  it('goes where the box browser goes (mayWatch): never to the box host own socket', async () => {
    const t = setup()
    await expect(t.picture.previews.handle(start(), { connection: {}, send: () => {} }, { principal: LOCAL_PRINCIPAL, desktop: false, box: false })).rejects.toThrow(/forbidden/)
  })
})

describe("his Take over, on the VM's video", () => {
  const drive = { ...ask(), drive: true }

  it('gives a drive stream only while he drives, and a watch stream to every other ask', async () => {
    const t = setup()
    expect(await t.picture.open(drive)).toMatchObject({ ok: true, scope: 'watch' })
    t.picture.setDriving(true)
    expect(t.relay.driving(VM_COMPUTER)).toBe(true)
    expect(await t.picture.open(drive)).toMatchObject({ ok: true, scope: 'drive', group: VM_COMPUTER })
    expect(await t.picture.open(ask())).toMatchObject({ ok: true, scope: 'watch' })
    t.picture.setDriving(false)
    expect(t.relay.driving(VM_COMPUTER)).toBe(false)
  })

  it('lists his row while he drives, under the VM name, with nothing idle about it', () => {
    const t = setup({ holder: 'thread-1' })
    t.picture.setDriving(true)
    expect(t.picture.rows()[0]).toMatchObject({ threadId: VM_COMPUTER, driver: 'owner', computer: VM_COMPUTER })
    expect(t.picture.rows()[0]!.idle).toBeUndefined()
    // with threads' sessions still listed as he takes it, his row is the one shown
    const rows = joinRows({ rows: () => [{ threadId: 'thread-1', since: 1, lastCallAt: 1, apps: [], running: null, tier: null, computer: VM_COMPUTER }], onRows: () => () => true, stop: async () => true }, t.picture)
    expect(rows.rows().map((r) => [r.threadId, r.driver])).toEqual([[VM_COMPUTER, 'owner']])
  })

  it('hands back by itself when the VM goes to sleep under him', () => {
    const t = setup()
    let back = 0
    t.picture.setDriving(true, () => void back++)
    t.set(asleep)
    expect(back).toBe(1)
  })

  it('takes his paste through the VM clipboard where B9 set it, and says it is not there yet otherwise', async () => {
    const t = setup()
    t.picture.setDriving(true)
    const rpc = new VideoRpc(t.relay, { mintStreamTicket: () => ({ ticket: 'k', expiresIn: 30 }) }, () => true)
    rpc.addSource(t.picture)
    const connection = {}
    const caller = { principal: LOCAL_PRINCIPAL, connection, connectionId: '1' }
    const answer = await rpc.open({ threadId: 'x', computer: VM_COMPUTER, maxEdge: 1280, drive: true }, caller)
    if (!answer.ok) throw new Error(answer.reason)
    await expect(rpc.paste({ stream: answer.stream, text: 'hi' }, caller)).rejects.toThrow(NO_VM_PASTE)
    const pasted: string[] = []
    configureVmPaste(async (text) => void pasted.push(text))
    await rpc.paste({ stream: answer.stream, text: 'hi' }, caller)
    expect(pasted).toEqual(['hi'])
    configureVmPaste(null)
  })

  it('hands his copy in the VM back for his own clipboard, on his own drive stream only, while he drives', async () => {
    const t = setup()
    t.picture.setDriving(true)
    const rpc = new VideoRpc(t.relay, { mintStreamTicket: () => ({ ticket: 'k', expiresIn: 30 }) }, () => true)
    rpc.addSource(t.picture)
    const caller = { principal: LOCAL_PRINCIPAL, connection: {}, connectionId: '1' }
    const answer = await rpc.open({ threadId: 'x', computer: VM_COMPUTER, maxEdge: 1280, drive: true }, caller)
    if (!answer.ok) throw new Error(answer.reason)
    await expect(rpc.copy({ stream: answer.stream }, caller)).rejects.toThrow(NO_VM_PASTE)
    configureVmCopy(async () => ({ text: 'copied in Notepad', truncated: false }))
    expect(await rpc.copy({ stream: answer.stream }, caller)).toEqual({ text: 'copied in Notepad' })
    // another socket's stream is not his to read
    await expect(rpc.copy({ stream: answer.stream }, { ...caller, connection: {} })).rejects.toThrow(/needs a stream you are driving/)
    // handed back: nothing comes out
    t.picture.setDriving(false)
    await expect(rpc.copy({ stream: answer.stream }, caller)).rejects.toThrow(/needs a stream you are driving/)
    configureVmCopy(null)
  })
})
