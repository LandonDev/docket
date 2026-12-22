import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import type { Principal } from '@shared/capabilities'
import { VIDEO_CLOSE, VIDEO_REFUSALS, type VideoOpenAnswer } from '@shared/contract-video'
import { VIDEO_PUBLISH_PATH, type VideoPublishArgs } from '@shared/contract-videopublish'
import { encodeAck, encodeInput, parseFrame, parseInput, type Frame } from '@shared/video/nsl1'
import { SCREEN_FAILED, screenDriveRefusal } from '@shared/video/screen'
import { computerHarness } from '../computer/runHarness'
import { ScreenDrive, ScreenVideo, screenDrivenLine, screenFreeNotice } from '../computer/screenVideo'
import { configureScreenDriven, ownerDrivesLine } from '../computer/run'
import { openDb } from '../db'
import { RemoteAuth } from '../remote/auth'
import { PeerRefusal } from '../remote/peerCalls'
import { PublishedFeed, VideoPublishing } from './published'
import { SCREEN_DRIVE_GRACE_MS, VideoPublisher, judgeWatch } from './publisher'
import { VideoRelay } from './relay'
import { VideoRpc } from './rpc'
import { ScreenWheel } from './screenWheel'
import { VideoSockets, refuseVideoUpgrade } from './sockets'

/**
 * A Mac's whole screen from another of his computers (docs/agents/live-video.md "A whole screen"), between two hosts in
 * one process: "the box" is a real listener with the real relay, tickets and upgrades; "the Mac" is the real publisher
 * over the real screen source, its Take over judge and the fake computer service, which logs every input record it
 * would post. The peer calls are function calls; the sockets are real.
 */

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const until = async (what: () => boolean, ms = 5_000): Promise<void> => {
  const end = Date.now() + ms
  while (!what()) {
    if (Date.now() > end) throw new Error('timed out')
    await sleep(10)
  }
}

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
})

const KEY = 'screen:mac-env'

/** `giver`: the Mac is the giver, `watch.own` in its presence when `feature`, with the own computers he turned on there. */
async function hosts(opts: { giver?: { feature: boolean; open: Set<string> }; viewer?: 'giver' | 'own'; env?: Record<string, string> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tc-screen-'))
  const inputLog = join(dir, 'inputs.log')
  // ── the Mac: its screen, its judge of a Take over, and the publisher ──
  const h = computerHarness({ env: { FAKE_VIDEO_FPS: '100', FAKE_VIDEO_INPUT_LOG: inputLog, ...opts.env } })
  const logged: string[] = []
  const mac = { remote: true, locked: false, idleS: 600 as number | null, allow: false, port: 0 }
  const giver = opts.giver
  const watch = giver ? (viewer: 'giver' | 'phone' | 'own', viewerEnv?: string) => judgeWatch(viewer, viewerEnv, { kind: 'giver', switchValue: mac.remote ? null : '0', watchOpen: (env) => giver.open.has(env) }) : () => mac.remote
  const drive = new ScreenDrive({ name: () => 'Mac mini', locked: () => mac.locked, idleS: () => mac.idleS, allowWhileHere: () => mac.allow, watch })
  const screen = new ScreenVideo({ service: h.service, sessions: h.sessions, remote: () => mac.remote, envId: 'mac-env', drive, log: (line) => logged.push(line) })
  const publisher = new VideoPublisher({
    remote: () => mac.remote,
    watch,
    source: screen,
    drive,
    urlOf: (envId) => (envId === 'box-env' ? `ws://127.0.0.1:${mac.port}/ws` : null),
    link: () => null
  })
  // ── the box ──
  const db = openDb(join(dir, 'app.db'))
  const auth = new RemoteAuth(db, { resolveHost: async () => [] })
  const relay = new VideoRelay()
  const rpc = new VideoRpc(relay, auth, () => false, { kindOfKey: () => ({ kind: opts.viewer ?? 'giver' }), envOf: () => 'desk-env' })
  const sockets = new VideoSockets(relay, auth)
  const calls: VideoPublishArgs[] = []
  const publishing = new VideoPublishing({
    auth,
    call: async (_mac, args) => {
      calls.push(args)
      // a throw crosses the link as the peer's own refusal, as `servePeerCall` sends it
      return publisher.publish('box-env', args).catch((error: Error) => Promise.reject(new PeerRefusal(error.message)))
    },
    macOf: () => null,
    kindOf: () => (giver ? 'giver' : 'own'),
    turnedOn: () => giver?.feature === true,
    joinMs: 1_000
  })
  const drives: unknown[] = []
  const wheel = new ScreenWheel({ call: async (_mac, args) => (drives.push(args), publisher.drive(args)), relay, mayAsk: (m, v) => publishing.mayAsk(m, v) })
  const server: Server = createServer((_req, res) => res.writeHead(404).end())
  server.on('upgrade', (req, socket, head) => {
    const path = (req.url ?? '').split('?')[0]
    const refused = path.startsWith(VIDEO_PUBLISH_PATH) ? publishing.upgrade(req, socket, head) : sockets.upgrade(req, socket, head, 'remote')
    if (refused !== null) refuseVideoUpgrade(socket, refused)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  mac.port = (server.address() as { port: number }).port
  cleanups.push(
    () => publisher.closeAll(),
    () => publishing.close(),
    () => sockets.close(),
    () => relay.shutdown(),
    () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))),
    () => h.close(),
    () => {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  )
  // ── his other Mac's window: a key that may watch, on a lane relayed to the Mac ──
  const desk = (await auth.verifyToken((await auth.createKey({ name: 'MacBook Pro', audience: 'client', caps: ['read', 'approve'], createdBy: 'local' })).token))! as Principal & { kind: 'remote' }
  const me = { principal: desk, connection: {}, connectionId: 'c1' }
  const open = (o: { drive?: boolean; maxEdge?: number; key?: string } = {}): Promise<VideoOpenAnswer> =>
    rpc.open({ threadId: o.key ?? KEY, computer: o.key ?? KEY, maxEdge: o.maxEdge ?? 1920, ...(o.drive ? { drive: true } : {}) }, me, (ask) => wheel.open('mac-env', ask, publishing))
  const takeOver = () => wheel.drive('mac-env', KEY, 'owner', rpc.viewerOf(desk))
  const handBack = () => wheel.drive('mac-env', KEY, 'agent', rpc.viewerOf(desk))
  const watchStream = (answer: VideoOpenAnswer & { ok: true }) => {
    const frames: Frame[] = []
    const ws = new WebSocket(`ws://127.0.0.1:${mac.port}/video/${answer.stream}?ticket=${answer.ticket}`, ['nsl1'])
    ws.binaryType = 'arraybuffer'
    ws.on('message', (data) => {
      const frame = parseFrame(new Uint8Array(data as ArrayBuffer))
      frames.push({ ...frame, data: frame.data.slice() })
      ws.send(encodeAck(frame.generation, frame.sequence, 0))
    })
    ws.on('error', () => undefined)
    cleanups.push(() => ws.terminate())
    return { ws, frames }
  }
  const inputs = (): { stream: number; type: number }[] => {
    try {
      return readFileSync(inputLog, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    } catch {
      return []
    }
  }
  const starts = () => h.requests().filter((r) => r.method === 'capture.screen.start')
  return { mac, drive, publisher, relay, calls, drives, open, takeOver, handBack, watch: watchStream, inputs, starts, logged, service: h.service }
}

describe('a whole screen across a link', () => {
  it('brings the Mac’s display to his other computer at 1,920, 2,560 at most, and takes none of his input while he watches', async () => {
    const r = await hosts()
    const answer = await r.open()
    if (!answer.ok) throw new Error(`refused: ${answer.reason}`)
    expect(r.calls[0]).toMatchObject({ key: KEY, maxEdge: 1920 })
    expect(r.calls[0]!.drive).toBeUndefined()
    expect(r.starts()[0]!.params).toEqual({ maxEdge: 1920, fps: 120, mode: 'budget' })
    expect(answer).toMatchObject({ width: 1920, height: 1080 })
    const viewer = r.watch(answer)
    await until(() => viewer.frames.length >= 10)
    // the sign on the Mac says it is the whole screen, watched and not driven
    expect(r.publisher.watchers()).toEqual([expect.objectContaining({ name: 'MacBook Pro', screen: true })])
    expect(r.publisher.watchers()[0]!.driving).toBeUndefined()
    // a watch stream's input never reaches the Mac
    viewer.ws.send(encodeInput({ type: 'pointerMove', x: 0.5, y: 0.5 }, viewer.frames[0]!.generation))
    await sleep(100)
    expect(r.inputs()).toEqual([])
    // Sharper's 2,560 is the most it crosses at
    const sharp = await r.open({ maxEdge: 3840 })
    expect(sharp.ok).toBe(true)
    expect(r.calls[1]).toMatchObject({ maxEdge: 2560 })
  })

  it('asks a screen only of the machine it is', async () => {
    const r = await hosts()
    expect(await r.open({ key: 'screen:other-env' })).toEqual({ ok: false, reason: 'refused' })
    expect(r.calls).toEqual([])
  })

  it('takes his input once he takes over, and lets every key go at Hand back', async () => {
    const r = await hosts()
    expect(await r.takeOver()).toEqual({ computer: KEY, driver: 'owner' })
    expect(r.drive.driving()).toBe(true)
    const answer = await r.open({ drive: true })
    if (!answer.ok) throw new Error(`refused: ${answer.reason}`)
    expect(r.calls[0]).toMatchObject({ key: KEY, drive: true })
    expect(r.starts()[0]!.params).toMatchObject({ input: true })
    expect(r.relay.list()[0]).toMatchObject({ scope: 'drive', group: KEY })
    const viewer = r.watch(answer)
    await until(() => viewer.frames.length > 0)
    expect(r.publisher.watchers()[0]).toMatchObject({ screen: true, driving: true })
    viewer.ws.send(encodeInput({ type: 'pointerMove', x: 0.25, y: 0.75 }, viewer.frames[0]!.generation))
    viewer.ws.send(encodeInput({ type: 'keyDown', key: 4 }, viewer.frames[0]!.generation))
    await until(() => r.inputs().length >= 2)
    expect(r.inputs().map((i) => i.type)).toEqual([3, 1])
    await r.handBack()
    expect(r.drive.driving()).toBe(false)
    // every key and button he held goes up on the Mac
    await until(() => r.inputs().some((i) => i.type === 7))
    const after = r.inputs().length
    viewer.ws.send(encodeInput({ type: 'keyDown', key: 5 }, viewer.frames[0]!.generation))
    await sleep(100)
    expect(r.inputs()).toHaveLength(after)
  })

  it('refuses a Take over while he uses the Mac, unless he allowed it there, and while it is locked', async () => {
    const r = await hosts()
    r.mac.idleS = 30
    await expect(r.takeOver()).rejects.toThrow(screenDriveRefusal.here('Mac mini'))
    expect(r.drive.driving()).toBe(false)
    // a drive stream is not one until the Take over holds
    const answer = await r.open({ drive: true })
    expect(answer.ok && r.relay.list()[0]!.scope).toBe('watch')
    r.mac.allow = true
    await expect(r.takeOver()).resolves.toMatchObject({ driver: 'owner' })
    await r.handBack()
    r.mac.locked = true
    await expect(r.takeOver()).rejects.toThrow(screenDriveRefusal.locked('Mac mini'))
  })

  it('ends his Take over with the switch: every stream closes and the Mac takes no more input', async () => {
    const r = await hosts()
    await r.takeOver()
    const answer = await r.open({ drive: true })
    if (!answer.ok) throw new Error()
    r.mac.remote = false
    r.publisher.closeAll()
    expect(r.drive.driving()).toBe(false)
    // the box hears no drive from the Mac at the next open, and stops passing his input too
    r.mac.remote = true
    const again = await r.open({ drive: true })
    expect(again.ok && r.relay.list().at(-1)!.scope).toBe('watch')
  })
})

describe('a screen whose capture fails to start', () => {
  it('is tried again: one failure is never seen', async () => {
    const r = await hosts({ env: { FAKE_SCREEN_FAILS: '1' } })
    const answer = await r.open()
    if (!answer.ok) throw new Error(`refused: ${answer.reason}`)
    expect(r.calls).toHaveLength(1)
    expect(r.starts()).toHaveLength(2)
    expect(r.publisher.watchers()).toHaveLength(1)
    expect(r.logged).toEqual([])
    const viewer = r.watch(answer)
    await until(() => viewer.frames.length >= 3)
  })

  it('answers after the third with its own words, logged once with the service’s, and a later ask starts clean', async () => {
    const r = await hosts({ env: { FAKE_SCREEN_FAILS: '3' } })
    const from = Date.now()
    await expect(r.open()).rejects.toThrow(new RegExp(`^refused: ${SCREEN_FAILED}$`))
    expect(Date.now() - from).toBeLessThan(3_000)
    // the box asked once: no link retry on top of the computer's own
    expect(r.calls).toHaveLength(1)
    expect(r.starts()).toHaveLength(3)
    expect(r.publisher.watchers()).toEqual([])
    expect(r.logged).toEqual([expect.stringMatching(/^video: this screen did not open after 3 tries \(.*error 4097.*\)$/)])
    expect((await r.open()).ok).toBe(true)
  })

  it('starts the service again when it says its bytes pipe is closed', async () => {
    const r = await hosts({ env: { FAKE_SCREEN_FAILS: '1', FAKE_SCREEN_FAILURE: 'The bytes pipe for video is closed; restart the service.' } })
    const first = await r.service.connection()
    // the process that takes its place has a pipe that works
    ;(r.service as unknown as { opts: { env: Record<string, string> } }).opts.env.FAKE_SCREEN_FAILS = '0'
    expect((await r.open()).ok).toBe(true)
    expect(first.alive).toBe(false)
    expect(r.starts()).toHaveLength(2)
  })

  it('asks once for a missing grant, and says that', async () => {
    const r = await hosts({ env: { FAKE_SCREEN_RECORDING: '0' } })
    const answer = await r.open()
    expect(answer).toEqual({ ok: false, reason: 'permission' })
    expect(VIDEO_REFUSALS).toContain('permission')
    expect(r.starts()).toHaveLength(1)
  })

  it('still says a computer that cannot send its screen is one to update', async () => {
    const r = await hosts({ env: { FAKE_NO_SCREEN: '1' } })
    expect(await r.open()).toEqual({ ok: false, reason: 'unsupported' })
    expect(r.starts()).toEqual([])
  })
})

describe('his Stop on the watched computer', () => {
  it("ends the viewer's stream with `ended` and his Take over, and the next drive ask is told it watches", async () => {
    const r = await hosts()
    await r.takeOver()
    const answer = await r.open({ drive: true })
    if (!answer.ok) throw new Error(`refused: ${answer.reason}`)
    // a viewer that asked to drive hears that it does (contract-video.ts `drive`)
    expect(answer.drive).toBe(true)
    const viewer = r.watch(answer)
    await until(() => viewer.frames.length > 0)
    let closed: number | null = null
    viewer.ws.on('close', (code) => void (closed = code))
    // his Stop on the sign there
    r.publisher.stop()
    await until(() => closed !== null)
    expect(closed).toBe(VIDEO_CLOSE.ended)
    expect(r.drive.driving()).toBe(false)
    // the window asks again to drive: the box hears no drive from the Mac and says the stream only watches
    const again = await r.open({ drive: true })
    expect(again).toMatchObject({ ok: true, drive: false })
    // a watch ask is not told either way
    const watch = await r.open()
    expect(watch.ok && 'drive' in watch).toBe(false)
  })
})

describe("an own computer and the giver's screen", () => {
  const giver = (feature: boolean, open: string[] = []) => ({ feature, open: new Set(open) })

  it('off: the giver refuses both the picture and a Take over, and nothing of his is stopped', async () => {
    const r = await hosts({ viewer: 'own', giver: giver(true) })
    expect(await r.open()).toEqual({ ok: false, reason: 'off' })
    expect(r.calls[0]).toMatchObject({ viewer: 'own', viewerEnv: 'desk-env' })
    await expect(r.takeOver()).rejects.toThrow(screenDriveRefusal.watch('Mac mini'))
    expect(r.drive.driving()).toBe(false)
    expect(r.starts()).toEqual([])
  })

  it("on: both, under the giver's own watch switch", async () => {
    const r = await hosts({ viewer: 'own', giver: giver(true, ['desk-env']) })
    const answer = await r.open()
    if (!answer.ok) throw new Error(`refused: ${answer.reason}`)
    await expect(r.takeOver()).resolves.toMatchObject({ driver: 'owner' })
    expect(r.drive.driving()).toBe(true)
    await r.handBack()
    r.mac.remote = false
    await expect(r.takeOver()).rejects.toThrow(screenDriveRefusal.watch('Mac mini'))
  })

  it('an older giver is refused on the box: neither is asked of it', async () => {
    const r = await hosts({ viewer: 'own', giver: giver(false, ['desk-env']) })
    expect(await r.open()).toEqual({ ok: false, reason: 'refused' })
    await expect(r.takeOver()).rejects.toThrow(/refused/)
    expect(r.calls).toEqual([])
    expect(r.drives).toEqual([])
  })

  it("the giver's own window is as before", async () => {
    const r = await hosts({ viewer: 'giver', giver: giver(true) })
    expect((await r.open()).ok).toBe(true)
    await expect(r.takeOver()).resolves.toMatchObject({ driver: 'owner' })
  })
})

describe('a Take over with no screen stream left', () => {
  it('ends by itself after the grace: a window that closed never hands back', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const r = await hosts()
      await r.takeOver()
      const answer = await r.open({ drive: true })
      if (!answer.ok) throw new Error()
      r.publisher.stop()
      expect(r.drive.driving()).toBe(false)
      // a stream that ends by itself leaves the Take over for the grace
      await r.takeOver()
      const again = await r.open({ drive: true })
      if (!again.ok) throw new Error()
      ;[...(r.publisher as unknown as { live: Set<{ stop: () => void }> }).live][0]!.stop()
      expect(r.drive.driving()).toBe(true)
      vi.advanceTimersByTime(SCREEN_DRIVE_GRACE_MS)
      expect(r.drive.driving()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the Take over judge', () => {
  const judge = (o: Partial<{ watch: boolean; locked: boolean; idleS: number | null; allow: boolean }> = {}) =>
    new ScreenDrive({ name: () => 'Mac mini', watch: () => o.watch ?? true, locked: () => o.locked ?? false, idleS: () => (o.idleS === undefined ? 600 : o.idleS), allowWhileHere: () => o.allow ?? false })
  const take = { key: KEY, driver: 'owner' as const, viewer: 'own' as const, viewerName: 'MacBook Pro' }

  it('asks the watch rule first, then the lock, then whether he is here', () => {
    expect(judge({ watch: false, locked: true }).drive(take)).toEqual({ ok: false, reason: screenDriveRefusal.watch('Mac mini') })
    expect(judge({ locked: true, idleS: 1 }).drive(take)).toEqual({ ok: false, reason: screenDriveRefusal.locked('Mac mini') })
    expect(judge({ idleS: 119 }).drive(take)).toEqual({ ok: false, reason: screenDriveRefusal.here('Mac mini') })
    expect(judge({ idleS: 120 }).drive(take)).toEqual({ ok: true })
    // nobody sits at a Mac with no idle reading
    expect(judge({ idleS: null }).drive(take)).toEqual({ ok: true })
    expect(judge({ idleS: 1, allow: true }).drive(take)).toEqual({ ok: true })
  })

  it('holds a Take over again without asking whether he is here, and tells each change once', () => {
    const state = { idleS: 600 }
    const d = new ScreenDrive({ name: () => 'Mac mini', watch: () => true, locked: () => false, idleS: () => state.idleS, allowWhileHere: () => false })
    const told: boolean[] = []
    d.onChange((on) => told.push(on))
    expect(d.drive(take)).toEqual({ ok: true })
    // the picture's own input reads as his here
    state.idleS = 0
    expect(d.drive(take)).toEqual({ ok: true })
    d.drive({ ...take, driver: 'agent' })
    d.handBack()
    expect(told).toEqual([true, false])
  })
})

describe('a Take over takes the screen from the threads', () => {
  const take = { key: KEY, driver: 'owner' as const, viewer: 'own' as const, viewerName: 'MacBook Pro' }

  it('stops their sessions, refuses their calls while it holds, and tells each one turned away at Hand back', () => {
    let stops = 0
    const woken: [string, string][] = []
    const d = new ScreenDrive({ name: () => 'Gaming PC', watch: () => true, locked: () => false, idleS: () => 600, allowWhileHere: () => false, stopSessions: () => void stops++, wake: (id, notice) => void woken.push([id, notice]) })
    configureScreenDriven((id) => d.refusal(id))
    try {
      expect(ownerDrivesLine('t1')).toBeNull()
      d.drive(take)
      d.drive(take)
      expect(stops).toBe(1)
      expect(ownerDrivesLine('t1')).toBe(screenDrivenLine('Gaming PC'))
      expect(ownerDrivesLine('t2')).toBe(screenDrivenLine('Gaming PC'))
      expect(ownerDrivesLine('t1')).toBe(screenDrivenLine('Gaming PC'))
      d.drive({ ...take, driver: 'agent' })
      expect(woken).toEqual([
        ['t1', screenFreeNotice('Gaming PC')],
        ['t2', screenFreeNotice('Gaming PC')]
      ])
      expect(ownerDrivesLine('t1')).toBeNull()
      // a second Take over tells only the threads it turned away
      d.drive(take)
      d.handBack()
      expect(woken).toHaveLength(2)
    } finally {
      configureScreenDriven(null)
    }
  })
})

describe('a published screen feed on the box', () => {
  it('passes his input up only on a screen he drives, and lets every key go at release', () => {
    const sent: Uint8Array[] = []
    const socket = { send: (b: Uint8Array) => void sent.push(b), close: () => undefined, on: () => undefined }
    const watching = new PublishedFeed('abcdefgh1234', () => undefined, 1_000)
    watching.attach(socket)
    watching.input(encodeInput({ type: 'keyDown', key: 4 }, 1))
    watching.release()
    expect(sent).toEqual([])
    watching.close()
    const driving = new PublishedFeed('abcdefgh5678', () => undefined, 1_000)
    driving.drives = true
    driving.attach(socket)
    driving.input(encodeInput({ type: 'keyDown', key: 4 }, 1))
    driving.release()
    expect(sent.map((b) => parseInput(b).type)).toEqual(['keyDown', 'releaseAll'])
    driving.close()
  })
})

describe('a Take over while its drive stream is still opening', () => {
  /** The Mac's publisher alone, over a screen source whose second stream waits on the test, and sockets that never dial. */
  function swap() {
    const drive = new ScreenDrive({ name: () => 'Mac mini', locked: () => false, idleS: () => 600, allowWhileHere: () => false, watch: () => true })
    const feed = { start: () => undefined, close: () => undefined, ack: () => undefined, input: () => undefined }
    const opened = { ok: true as const, feed, width: 1920, height: 1200, fps: 30, scope: 'drive' as const }
    let finish: (answer: typeof opened | null) => void = () => undefined
    let fail: (error: Error) => void = () => undefined
    let opens = 0
    const source = { open: () => (++opens === 1 ? Promise.resolve(opened) : new Promise<typeof opened | null>((r, no) => ((finish = r), (fail = no)))) }
    const socket = { on: () => undefined, send: () => undefined, close: () => undefined }
    const publisher = new VideoPublisher({ remote: () => true, watch: () => true, source: source as never, drive, urlOf: () => 'ws://127.0.0.1:1/ws', link: () => null, dial: () => socket as never })
    const ask = (publish: string): VideoPublishArgs => ({ key: KEY, publish, ticket: 't', maxEdge: 1920, viewer: 'own', drive: true })
    return { drive, publisher, ask, finish: (answer: typeof opened | null) => finish(answer), fail: (error: Error) => fail(error), opened }
  }

  it('keeps it however long the capture takes to start, and lets it go once that stream fails', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const s = swap()
      expect(s.drive.drive({ key: KEY, driver: 'owner', viewer: 'own', viewerName: 'MacBook Pro' })).toEqual({ ok: true })
      await s.publisher.publish('box-env', s.ask('p1'))
      // the window swaps its watch stream for a drive stream: the old one closes before the new one is ready
      ;[...(s.publisher as unknown as { live: Set<{ stop: () => void }> }).live][0]!.stop()
      const second = s.publisher.publish('box-env', s.ask('p2'))
      vi.advanceTimersByTime(SCREEN_DRIVE_GRACE_MS * 3)
      expect(s.drive.driving()).toBe(true)
      s.finish(null)
      await second
      expect(s.drive.driving()).toBe(true)
      vi.advanceTimersByTime(SCREEN_DRIVE_GRACE_MS)
      expect(s.drive.driving()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('lets it go after the grace when that stream’s capture fails', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const s = swap()
      s.drive.drive({ key: KEY, driver: 'owner', viewer: 'own', viewerName: 'MacBook Pro' })
      await s.publisher.publish('box-env', s.ask('p1'))
      ;[...(s.publisher as unknown as { live: Set<{ stop: () => void }> }).live][0]!.stop()
      const second = s.publisher.publish('box-env', s.ask('p2'))
      s.fail(new Error(`refused: ${SCREEN_FAILED}`))
      await expect(second).rejects.toThrow(SCREEN_FAILED)
      expect(s.drive.driving()).toBe(true)
      vi.advanceTimersByTime(SCREEN_DRIVE_GRACE_MS)
      expect(s.drive.driving()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps it when the slow stream opens', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const s = swap()
      s.drive.drive({ key: KEY, driver: 'owner', viewer: 'own', viewerName: 'MacBook Pro' })
      await s.publisher.publish('box-env', s.ask('p1'))
      ;[...(s.publisher as unknown as { live: Set<{ stop: () => void }> }).live][0]!.stop()
      const second = s.publisher.publish('box-env', s.ask('p2'))
      vi.advanceTimersByTime(SCREEN_DRIVE_GRACE_MS * 3)
      s.finish(s.opened)
      await expect(second).resolves.toMatchObject({ ok: true, drive: true })
      vi.advanceTimersByTime(SCREEN_DRIVE_GRACE_MS * 3)
      expect(s.drive.driving()).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('ScreenWheel retries transient peer errors on Take over without retrying policy refusals', async () => {
    let calls = 0
    const relay = new VideoRelay()
    const wheel = new ScreenWheel({
      retryDelaysMs: [0, 0],
      relay,
      call: async (_mac, args) => {
        calls++
        if (args.driver === 'owner' && calls < 3) throw new Error('Mac offline: transient blip')
        return { ok: true }
      }
    })
    await expect(wheel.drive('mac-env', KEY, 'owner', { kind: 'giver', sector: null, name: 'MacBook Pro' })).resolves.toEqual({ computer: KEY, driver: 'owner' })
    expect(calls).toBe(3)
    expect(wheel.driving(KEY)).toBe(true)

    // Policy refusal returns immediately on attempt 1 (never retried)
    let refusalCalls = 0
    const refusingWheel = new ScreenWheel({
      retryDelaysMs: [0, 0],
      relay,
      call: async () => {
        refusalCalls++
        return { ok: false, reason: screenDriveRefusal.here('Mac mini') }
      }
    })
    await expect(refusingWheel.drive('mac-env', KEY, 'owner', { kind: 'giver', sector: null, name: 'MacBook Pro' })).rejects.toThrow(/using Mac mini/)
    expect(refusalCalls).toBe(1)

    // PeerRefusal is never retried and surfaces with a `refused:` prefix so the viewer never retries it either
    let peerRefusalCalls = 0
    const peerRefusingWheel = new ScreenWheel({
      retryDelaysMs: [0, 0],
      relay,
      call: async () => {
        peerRefusalCalls++
        throw new PeerRefusal('denied by peer')
      }
    })
    await expect(peerRefusingWheel.drive('mac-env', KEY, 'owner', { kind: 'giver', sector: null, name: 'MacBook Pro' })).rejects.toThrow(/^refused: denied by peer$/)
    expect(peerRefusalCalls).toBe(1)

    // A Hand back arriving while an owner retry is in flight cancels the owner attempt and releases on the computer so it cannot land late.
    let resolveLate!: (v: unknown) => void
    const lateCalls: string[] = []
    const cancelWheel = new ScreenWheel({
      retryDelaysMs: [0],
      relay,
      call: async (_mac, args) => {
        lateCalls.push(args.driver)
        if (args.driver === 'owner') return new Promise((r) => (resolveLate = r))
        return { ok: true }
      }
    })
    const pendingOwner = cancelWheel.drive('mac-env', KEY, 'owner', { kind: 'giver', sector: null, name: 'MacBook Pro' })
    await sleep(5)
    await cancelWheel.drive('mac-env', KEY, 'agent', { kind: 'giver', sector: null, name: 'MacBook Pro' })
    resolveLate({ ok: true })
    await expect(pendingOwner).rejects.toThrow(/cancelled/)
    expect(cancelWheel.driving(KEY)).toBe(false)
    expect(lateCalls).toEqual(['owner', 'agent', 'agent'])
  })

  it('VideoPublisher.drive(owner) cancels a stale hand-back timer from an earlier closed stream', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const s = swap()
      await s.publisher.publish('box-env', s.ask('p1'))
      ;[...(s.publisher as unknown as { live: Set<{ stop: () => void }> }).live][0]!.stop()
      // Advance almost to the end of the old grace window, then take over fresh
      vi.advanceTimersByTime(SCREEN_DRIVE_GRACE_MS - 100)
      expect(s.drive.drive({ key: KEY, driver: 'owner', viewer: 'own', viewerName: 'MacBook Pro' })).toEqual({ ok: true })
      s.publisher.drive({ key: KEY, driver: 'owner', viewer: 'own', viewerName: 'MacBook Pro' })
      // The old timer must not fire 100 ms later
      vi.advanceTimersByTime(500)
      expect(s.drive.driving()).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})
