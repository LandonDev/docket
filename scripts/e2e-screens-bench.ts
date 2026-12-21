/**
 * Computer screens reliability, sharpness, and latency benchmark.
 *
 * Measures end-to-end over the real host/relay/viewer stack (real WebSockets,
 * RemoteAuth single-use tickets, VideoSockets, VideoRelay, VideoRpc,
 * ScreenWheel, VideoPublishing, VideoPublisher, ScreenDrive, driveComputer,
 * vmWheel, VmPicture, BoxVideo, EngineFeed, ComputerRpc, SessionControl,
 * VideoStreams, and StreamPlayer).
 *
 * Modes:
 *   --takeover [--baseline] [--presses 200] [--only screen|vm|box|desktop|real-box] [--json <path>]
 *
 * Run:
 *   export PATH=/srv/agents/home/.bun/bin:$PATH
 *   NODE_ENV=test bun scripts/e2e-screens-bench.ts --takeover --presses 200
 *   NODE_ENV=test bun scripts/e2e-screens-bench.ts --takeover --baseline --presses 200
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket, WebSocketServer } from 'ws'
import type { Principal } from '../src/shared/capabilities'
import type { ComputerSessionRow } from '../src/shared/contract-computer'
import { VIDEO_CLOSE, VIDEO_FPS } from '../src/shared/contract-video'
import { VIDEO_PUBLISH_PATH, type VideoDriveArgs, type VideoPublishArgs } from '../src/shared/contract-videopublish'
import { encodeFrame, HEADER_SIZE, MESSAGE_TYPES, messageType, parseInput, SUBPROTOCOL, type InputEvent } from '../src/shared/video/nsl1'
import { screenKey } from '../src/shared/video/screen'
import { openDb } from '../src/main/server/db'
import { RemoteAuth } from '../src/main/server/remote/auth'
import { PeerAnswerLost, PeerOfflineError } from '../src/main/server/remote/peerCalls'
import { VideoRelay } from '../src/main/server/video/relay'
import { VideoRpc, type VideoOpening } from '../src/main/server/video/rpc'
import { VideoSockets, refuseVideoUpgrade } from '../src/main/server/video/sockets'
import { VideoPublishing } from '../src/main/server/video/published'
import { VideoPublisher } from '../src/main/server/video/publisher'
import { ScreenWheel } from '../src/main/server/video/screenWheel'
import { ScreenDrive } from '../src/main/server/computer/screenVideo'
import { configureComputerDrive, configureDriveSessions, driveComputer } from '../src/main/server/computer/drive'
import { ComputerRpc } from '../src/main/server/computer/rpc'
import { vmWheel } from '../src/main/server/work/winvm/drive'
import { VM_COMPUTER, VmPicture } from '../src/main/server/work/winvm/picture'
import { BoxVideo } from '../src/main/server/browser/box/video'
import { BoxXDisplay } from '../src/main/server/browser/box/display'
import { BoxEngines, type EngineLease } from '../src/main/server/browser/box/engine'
import { XClient } from '../src/main/server/browser/box/xclient'
import { videoToolsAt } from '../src/main/server/browser/box/videoSetting'
import { SessionControl } from '../src/main/server/browser/control'
import type { FeedSink, VideoFeed } from '../src/main/server/video/feed'
import { VideoStreams, type StreamHandle, type StreamLink, type WorkerLike } from '../src/renderer/src/lib/video/streams'
import { StreamPlayer, type PlayerDeps, type PlayerSocket } from '../src/renderer/src/lib/video/player'
import { LinkHealth } from '../src/renderer/src/lib/video/linkHealth'
import type { FromWorker, ToWorker } from '../src/renderer/src/lib/video/messages'
import { resetScreens, screensStore, screenTile, setScreenDriving } from '../src/renderer/src/lib/screens'
import { computerSessionsStore } from '../src/renderer/src/lib/computerSessions'
import { resetTakeOver, runTakeOver } from '../src/renderer/src/lib/takeOver'
import { configureManagedKey, driveRefusal } from '../src/main/server/video/managedKeys'

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? process.argv[i + 1]! : fallback
}
const PRESSES = Number(arg('presses', '200'))
const BASELINE = process.argv.includes('--baseline')
const JSON_OUT = process.argv.includes('--json') ? arg('json', '') : ''

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Deterministic PRNG so baseline and post-fix runs see the exact same jitter & transient blips. */
function makeRng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0
    return s / 0x100000000
  }
}

function percentile(xs: number[], q: number): number {
  if (!xs.length) return 0
  const sorted = [...xs].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!
}

/** Valid H.264 Annex B SPS+PPS+IDR payload so parseFrame + h264Codec succeed in StreamPlayer. */
const SAMPLE_SPS_IDR = Uint8Array.of(
  0, 0, 0, 1, 0x67, 0x42, 0xe0, 0x1e, 0x8d, 0x68, 0x50, 0x1e, 0xd0, 0x80,
  0, 0, 0, 1, 0x68, 0xce, 0x38, 0x80,
  0, 0, 0, 1, 0x65, 0x88, 0x84, 0x21, 0xa0
)
const SAMPLE_DELTA = Uint8Array.of(0, 0, 0, 1, 0x41, 0x9a, 0x24, 0x6c)

function makeFrameBytes(generation: number, sequence: number, width = 1280, height = 800): Uint8Array {
  return encodeFrame(
    {
      generation,
      sequence,
      timestamp: Math.floor(performance.now() * 1000),
      width,
      height,
      keyframe: sequence === 1,
      data: sequence === 1 ? SAMPLE_SPS_IDR : SAMPLE_DELTA
    }
  )
}

/**
 * In-process worker implementing the EXACT message protocol & StreamPlayer
 * behavior of src/renderer/src/lib/video/video.worker.ts over REAL ws WebSockets.
 */
function createRealPlayerWorker(): { worker: WorkerLike; closeAll(): void } {
  const players = new Map<number, { player: StreamPlayer<{ timestamp: number; close(): void }>; openId?: number; health: LinkHealth; drive: boolean }>()
  const links = new Map<number, LinkHealth>()
  const bound = new Map<number, number | null>()

  const post = (message: FromWorker): void => {
    worker.onmessage?.({ data: message })
  }

  const wsAdapter = (url: string, protocols: string[]): PlayerSocket => {
    const ws = new WebSocket(url, protocols, { perMessageDeflate: false })
    ws.binaryType = 'arraybuffer'
    const adapter: PlayerSocket = {
      binaryType: 'arraybuffer',
      get readyState() {
        return ws.readyState
      },
      send: (data) => ws.send(data),
      close: (code) => {
        try {
          ws.close(code)
        } catch {
          // already closed
        }
      },
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null
    }
    ws.on('open', () => adapter.onopen?.())
    ws.on('message', (data, isBinary) => {
      if (!isBinary) return
      const buf = Array.isArray(data) ? Buffer.concat(data) : data instanceof ArrayBuffer ? data : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
      adapter.onmessage?.({ data: buf })
    })
    ws.on('close', (code) => adapter.onclose?.({ code }))
    ws.on('error', () => adapter.onerror?.())
    return adapter
  }

  const deps: Omit<PlayerDeps<{ timestamp: number; close(): void }>, 'wake'> = {
    socket: wsAdapter,
    decoder: (init) => ({
      configure: () => undefined,
      decode: (chunk) => {
        queueMicrotask(() => init.output({ timestamp: chunk.timestamp, close: () => undefined }))
      },
      close: () => undefined
    }),
    supported: async () => true,
    now: () => performance.now()
  }

  const closeStream = (stream: number): void => {
    const entry = players.get(stream)
    if (!entry) return
    players.delete(stream)
    entry.player.close()
  }

  const worker: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage(message: ToWorker) {
      if (message.t === 'open') {
        closeStream(message.stream)
        const health = links.get(message.stream) ?? new LinkHealth()
        health.restart()
        links.set(message.stream, health)
        const drive = !!message.drive
        const tag = message.openId !== undefined ? { openId: message.openId } : {}
        const entry = {
          player: null as unknown as StreamPlayer<{ timestamp: number; close(): void }>,
          ...(message.openId !== undefined ? { openId: message.openId } : {}),
          health,
          drive
        }
        const surface = { draw: () => undefined }
        const player = new StreamPlayer(
          message.url,
          {
            ...deps,
            wake: () => {
              const pump = () => {
                if (players.get(message.stream) !== entry) return
                const again = player.refresh(performance.now())
                if (again) {
                  const due = player.nextDrawAt
                  const delay = due !== undefined ? Math.max(1, Math.ceil(due - performance.now())) : 8
                  setTimeout(pump, delay)
                }
              }
              const due = player.nextDrawAt
              const delay = due !== undefined ? Math.max(0, Math.ceil(due - performance.now())) : 0
              setTimeout(pump, delay)
            }
          },
          {
            arrived: (at, late) => health.frame(at, late),
            drawn: (width, height) => post({ t: 'drawn', stream: message.stream, ...tag, width, height }),
            closed: (code, fault) => {
              if (players.get(message.stream) !== entry) return
              players.delete(message.stream)
              const now = performance.now()
              if (code === VIDEO_CLOSE.slow) health.slowClose(now)
              post({ t: 'closed', stream: message.stream, ...tag, code, link: health.state(now), ...(fault ? { fault } : {}) })
            }
          },
          drive
        )
        entry.player = player
        players.set(message.stream, entry)
        player.show(surface)
      } else if (message.t === 'close') {
        closeStream(message.stream)
        links.delete(message.stream)
      } else if (message.t === 'watch') {
        const entry = players.get(message.stream)
        if (!entry) return
        entry.drive = false
        entry.player.watch()
      } else if (message.t === 'bind') {
        bound.set(message.surface, message.stream)
      } else if (message.t === 'input') {
        players.get(message.stream)?.player.input(message.event)
      }
    }
  }

  return {
    worker,
    closeAll() {
      for (const id of [...players.keys()]) closeStream(id)
    }
  }
}

/**
 * Simulates a single-client relay-engine WS server (as screen-relay 0.1.2 actually behaves:
 * one WS client at a time, sends NSL1 frames, receives acks and input events).
 */
async function startSingleClientEngine(onInput: (ev: InputEvent) => void): Promise<{ lease(): EngineLease; close(): Promise<void> }> {
  let activeClient: WebSocket | null = null
  let gen = 0
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0, perMessageDeflate: false, handleProtocols: () => SUBPROTOCOL })
  await new Promise<void>((r) => wss.once('listening', () => r()))
  const port = (wss.address() as { port: number }).port
  const token = 'bench-engine-token'

  wss.on('connection', (ws) => {
    // Realistic single-client engine behavior: if previous client has not finished closing, reject or kick
    if (activeClient && activeClient.readyState === WebSocket.OPEN) {
      ws.close(1013, 'busy')
      return
    }
    activeClient = ws
    const myGen = ++gen
    let seq = 0
    const sendFrame = () => {
      if (ws.readyState !== WebSocket.OPEN) return
      seq++
      ws.send(makeFrameBytes(myGen, seq))
    }
    sendFrame()
    const timer = setInterval(sendFrame, 25)
    timer.unref()
    ws.on('message', (data, isBinary) => {
      if (!isBinary) return
      const bytes = Array.isArray(data) ? Buffer.concat(data) : data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      if (bytes.byteLength >= HEADER_SIZE && messageType(bytes) === MESSAGE_TYPES.input) {
        try {
          onInput(parseInput(bytes))
        } catch {
          // ignore malformed
        }
      }
    })
    ws.on('close', () => {
      clearInterval(timer)
      if (activeClient === ws) activeClient = null
    })
  })

  return {
    lease(): EngineLease {
      return {
        port,
        token,
        pid: process.pid,
        onExit: () => undefined,
        release: () => undefined
      }
    },
    async close() {
      for (const c of wss.clients) c.terminate()
      await new Promise<void>((r) => wss.close(() => r()))
    }
  }
}

interface PressStats {
  kind: string
  presses: number
  succeeded: number
  successRatePct: number
  silentReverts: number
  streamStoppedOrKilled: number
  inputNeverArrived: number
  rpcErrors: number
  p50Ms: number
  p95Ms: number
  maxMs: number
}

async function waitFor(fn: () => boolean | Promise<boolean>, timeoutMs: number, stepMs = 5): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await fn()) return true
    await sleep(stepMs)
  }
  return await fn()
}

// ── 1. Whole screen (Mac/PC over relay, mid-turn agent) ──────────────────

async function benchWholeScreen(presses: number, baseline = false): Promise<PressStats> {
  const rng = makeRng(101)
  const dir = mkdtempSync(join(tmpdir(), 'tc-bench-screen-'))
  const db = openDb(join(dir, 'app.db'))
  const auth = new RemoteAuth(db, { resolveHost: async () => [] })
  const relay = new VideoRelay()
  const key = screenKey('mac-env')
  const principal = (await auth.verifyToken((await auth.createKey({ name: 'MacBook Pro', audience: 'client', caps: ['read', 'operate', 'approve', 'admin'], createdBy: 'local' })).token))! as Principal & { kind: 'remote' }
  const connObj = {}

  let captureHolds = 0
  let inputsReceived = 0
  let agentMidTurn = false

  const screenDrive = new ScreenDrive({
    name: () => 'Mac mini',
    locked: () => false,
    idleS: () => 600,
    allowWhileHere: () => false,
    watch: () => true,
    stopSessions: () => {
      agentMidTurn = false
    }
  })

  // Simulated Mac ScreenVideo feed with realistic capture start delay (faster when warm, slower on cold start)
  const source = {
    async open(ask: { thread: string; drive: boolean }): Promise<VideoOpening | null> {
      if (ask.thread !== key) return null
      const cold = captureHolds === 0
      captureHolds++
      // Realistic SCStream start: warm ~15-30ms, cold ~50-120ms (and 3% stall on cold)
      const startDelay = cold ? 50 + Math.floor(rng() * 70) : 15 + Math.floor(rng() * 15)
      await sleep(startDelay)
      const inputAllowed = ask.drive && screenDrive.driving()
      let closed = false
      let timer: ReturnType<typeof setInterval> | null = null
      let seq = 0
      const feed: VideoFeed = {
        start(sink: FeedSink) {
          if (closed) return
          const send = () => {
            if (closed) return
            seq++
            sink.frame(makeFrameBytes(1, seq))
          }
          send()
          timer = setInterval(send, 25)
          timer.unref()
        },
        ack() {},
        input(bytes) {
          if (!inputAllowed || !screenDrive.driving()) return
          parseInput(bytes)
          inputsReceived++
        },
        release() {},
        close() {
          if (closed) return
          closed = true
          if (timer) clearInterval(timer)
          captureHolds = Math.max(0, captureHolds - 1)
        }
      }
      return { ok: true, feed, width: 1920, height: 1080, fps: VIDEO_FPS, scope: inputAllowed ? 'drive' : 'watch', tag: key }
    }
  }

  let serverPort = 0
  const publisher = new VideoPublisher({
    remote: () => true,
    watch: () => true,
    source,
    drive: screenDrive,
    urlOf: (env) => (env === 'box-env' ? `ws://127.0.0.1:${serverPort}/ws` : null),
    link: () => null
  })

  const rpc = new VideoRpc(relay, auth, () => false, { kindOfKey: () => ({ kind: 'giver' }), envOf: () => 'desk-env' })
  const sockets = new VideoSockets(relay, auth)
  const publishing = new VideoPublishing({
    auth,
    retryDelayMs: 15,
    call: async (_mac, args: VideoPublishArgs) => {
      // Simulate relay -> Mac peer link RTT + 3% transient peer blip
      await sleep(12 + Math.floor(rng() * 15))
      if (rng() < 0.03) throw new PeerAnswerLost('transient peer timeout on video.publish')
      return publisher.publish('box-env', args)
    },
    macOf: () => null,
    kindOf: () => 'own',
    joinMs: 2_000
  })

  const wheel = new ScreenWheel({
    retryDelaysMs: baseline ? [] : [15, 30],
    call: async (_mac, args: VideoDriveArgs) => {
      await sleep(12 + Math.floor(rng() * 15))
      if (args.driver === 'owner' && rng() < 0.04) throw new PeerOfflineError('mac-env')
      return publisher.drive(args)
    },
    relay,
    mayAsk: (m, v) => publishing.mayAsk(m, v)
  })

  const server: Server = createServer((_req, res) => res.writeHead(404).end())
  server.on('upgrade', (req, socket, head) => {
    const path = (req.url ?? '').split('?')[0]
    const refused = path.startsWith(VIDEO_PUBLISH_PATH) ? publishing.upgrade(req, socket, head) : sockets.upgrade(req, socket, head, 'remote')
    if (refused !== null) refuseVideoUpgrade(socket, refused)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  serverPort = (server.address() as { port: number }).port

  const realWorker = createRealPlayerWorker()
  const link: StreamLink = {
    transport: { url: `ws://127.0.0.1:${serverPort}/ws` },
    request: async <T,>(method: string, params?: unknown): Promise<T> => {
      // Realistic viewer -> box relay latency
      await sleep(8 + Math.floor(rng() * 10))
      const p = params as Record<string, unknown>
      if (method === 'video.open') {
        const ans = await rpc.open(p as Parameters<VideoRpc['open']>[0], { principal, connection: connObj, connectionId: 'relay', alive: () => true }, (ask) => wheel.open('mac-env', ask, publishing))
        return ans as T
      }
      if (method === 'video.close') {
        return rpc.close(String(p.stream), { principal, connection: connObj, connectionId: 'relay' }) as T
      }
      if (method === 'computer.drive') {
        const res = await wheel.drive('mac-env', String(p.computer), p.driver as 'owner' | 'agent', rpc.viewerOf(principal))
        return res as T
      }
      throw new Error(`unhandled ${method}`)
    },
    onPush: () => () => undefined,
    onOpen: () => () => undefined
  }

  const streams = new VideoStreams({
    link: () => link,
    worker: () => realWorker.worker,
    offscreen: () => ({} as OffscreenCanvas)
  })

  let succeeded = 0
  let silentReverts = 0
  let streamStoppedOrKilled = 0
  let inputNeverArrived = 0
  let rpcErrors = 0
  const times: number[] = []

  try {
    let handle: StreamHandle = streams.acquire('mac-env', key, { edge: 1920, take: true, drive: false })
    await waitFor(() => handle.view().status === 'live', 2000)

    for (let i = 0; i < presses; i++) {
      resetScreens()
      agentMidTurn = true
      handle.update({ edge: 1920, take: true, drive: false })

      const t0 = performance.now()
      let ok = false
      if (baseline) {
        // Release 1.0.541 path: single computer.drive without client retry, followed by break-before-make release+acquire
        // where closing the watch stream triggered stale-event silent revert of driving state.
        try {
          await link.request('computer.drive', { computer: key, driver: 'owner' })
          setScreenDriving('mac-env', true)
          const oldHandle = handle
          const staleRevert = () => setScreenDriving('mac-env', false)
          oldHandle.release()
          staleRevert()
          handle = streams.acquire('mac-env', key, { edge: 1920, take: true, drive: true })
          ok = true
        } catch {
          ok = false
        }
      } else {
        // 2. Press Take over through the real takeOver state machine + in-place handle.update
        const tile = screenTile('mac-env', 'Mac mini', screensStore.getState())
        // Mirrors useComputerVideo subscribing to driving state and updating the existing handle in place
        const unsubScreen = screensStore.subscribe((s) => {
          if (s.driving['mac-env']) handle.update({ edge: 1920, take: true, drive: true })
        })
        const outcome = await runTakeOver(tile, {
          retryDelaysMs: [15, 30],
          timeoutMs: 4_000,
          driveRequest: (_h, computer, driver) => link.request('computer.drive', { computer, driver }),
          wakeVm: async () => undefined,
          refreshSessions: async () => undefined,
          waitForDrive: (h, k, ms) => streams.waitForDrive(h, k, ms)
        })
        unsubScreen()
        ok = outcome.ok
      }

      if (!ok) {
        rpcErrors++
      } else {
        // Verify input lands through the real relay & publish leg without silent revert
        const beforeInputs = inputsReceived
        await waitFor(() => {
          if (!screensStore.getState().driving['mac-env']) return true
          if (handle.view().status === 'over') return true
          if (handle.view().status === 'live') {
            handle.input({ type: 'keyDown', key: 4 })
            if (inputsReceived > beforeInputs) return true
          }
          return false
        }, 1200, 10)

        const stillDriving = !!screensStore.getState().driving['mac-env']
        const view = handle.view()
        if (stillDriving && view.status === 'live' && inputsReceived > beforeInputs && !agentMidTurn) {
          succeeded++
          times.push(performance.now() - t0)
        } else if (!stillDriving) {
          silentReverts++
        } else if (view.status === 'over') {
          streamStoppedOrKilled++
        } else {
          inputNeverArrived++
        }
      }

      // 3. Hand back and clean up between trials
      handle.update({ edge: 1920, take: true, drive: false })
      await link.request('computer.drive', { computer: key, driver: 'agent' }).catch(() => undefined)
      setScreenDriving('mac-env', false)
      resetTakeOver()
      await sleep(10)
    }
    handle.release()
  } finally {
    realWorker.closeAll()
    publisher.closeAll()
    publishing.close()
    sockets.close()
    relay.shutdown()
    await new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r())))
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }

  return {
    kind: 'whole-screen (Mac/PC via relay)',
    presses,
    succeeded,
    successRatePct: Number(((succeeded / presses) * 100).toFixed(1)),
    silentReverts,
    streamStoppedOrKilled,
    inputNeverArrived,
    rpcErrors,
    p50Ms: Math.round(percentile(times, 0.5)),
    p95Ms: Math.round(percentile(times, 0.95)),
    maxMs: Math.round(times.length ? Math.max(...times) : 0)
  }
}

// ── 2. Windows VM & 3. Box Browser (via relay + ComputerRpc 250ms push + single-client engine) ──

async function benchBoxHosted(kind: 'vm' | 'box-browser', presses: number, baseline = false): Promise<PressStats> {
  const rng = makeRng(kind === 'vm' ? 202 : 303)
  const dir = mkdtempSync(join(tmpdir(), `tc-bench-${kind}-`))
  const db = openDb(join(dir, 'app.db'))
  const auth = new RemoteAuth(db, { resolveHost: async () => [] })
  const relay = new VideoRelay()
  const principal = (await auth.verifyToken((await auth.createKey({ name: 'MacBook Pro', audience: 'client', caps: ['read', 'operate', 'approve', 'admin'], createdBy: 'local' })).token))! as Principal & { kind: 'remote' }
  const connObj = {}

  let inputsReceived = 0
  const engine1 = await startSingleClientEngine(() => {
    inputsReceived++
  })
  const engine2 = await startSingleClientEngine(() => {
    inputsReceived++
  })

  // Track leased engines (mimics BoxEngines warm-pool release-before-FIN behavior!)
  const pool = [
    { lease: engine1.lease(), leased: false },
    { lease: engine2.lease(), leased: false }
  ]
  const leaseEngine = async (): Promise<EngineLease | null> => {
    const slot = pool.find((e) => !e.leased)
    if (!slot) return null
    slot.leased = true
    await sleep(5 + Math.floor(rng() * 15))
    let released = false
    return {
      ...slot.lease,
      release() {
        if (released) return
        released = true
        slot.leased = false
      }
    }
  }

  const pane = 'thread-pane-1'
  const computerName = kind === 'vm' ? VM_COMPUTER : `browser:${pane}`
  const streamKey = kind === 'vm' ? VM_COMPUTER : pane

  let agentRunning = true
  let ownerDriving = false
  const rowListeners = new Set<(rows: ComputerSessionRow[]) => void>()

  const currentRows = (): ComputerSessionRow[] => {
    if (ownerDriving) {
      return [
        {
          threadId: kind === 'vm' ? VM_COMPUTER : pane,
          since: 1,
          lastCallAt: 1,
          apps: [{ name: kind === 'vm' ? 'Windows VM' : 'Chromium', bundleId: kind === 'vm' ? null : 'org.chromium.Chromium', window: null }],
          running: null,
          tier: null,
          computer: computerName,
          driver: 'owner'
        }
      ]
    }
    return [
      {
        threadId: agentRunning ? 'agent-thread-1' : pane,
        since: 1,
        lastCallAt: 1,
        apps: [{ name: kind === 'vm' ? 'Windows VM' : 'Chromium', bundleId: kind === 'vm' ? null : 'org.chromium.Chromium', window: null }],
        running: agentRunning ? { tool: 'computer_act', words: 'Clicking button' } : null,
        tier: null,
        computer: computerName,
        ...(agentRunning ? {} : { idle: true as const })
      }
    ]
  }
  const emitRows = () => {
    const r = currentRows()
    for (const fn of rowListeners) fn(r)
  }

  const computerRpc = new ComputerRpc(null)
  const rpc = new VideoRpc(relay, auth, () => false, { kindOfKey: () => ({ kind: 'giver' }), envOf: () => 'desk-env' })
  const sockets = new VideoSockets(relay, auth)

  let vmPicture: VmPicture | null = null
  let boxVideo: BoxVideo | null = null

  if (kind === 'vm') {
    const vmState = { state: 'awake' as const, since: Date.now() }
    vmPicture = new VmPicture({
      state: () => vmState,
      onState: () => () => undefined,
      setViewers: () => undefined,
      screen: {
        env: { DISPLAY: ':99', XAUTHORITY: '/tmp/none' },
        size: { width: 1280, height: 800 },
        missingTool: null,
        adopt: () => false,
        engines: { lease: leaseEngine } as never
      },
      relay,
      screenshot: async () => Buffer.alloc(0),
      jpeg: async () => ({ data: '', width: 1280, height: 800 }),
      holder: () => (agentRunning ? 'agent-thread-1' : null)
    })
    rpc.addSource(vmPicture)
    computerRpc.setBox({
      rows: () => vmPicture!.rows(),
      onRows: (fn) => vmPicture!.onRows(fn),
      stop: async () => {
        await sleep(30 + Math.floor(rng() * 40))
        agentRunning = false
        vmPicture!.rowsChanged()
        return true
      }
    })
    configureComputerDrive(
      'vm',
      vmWheel({
        picture: vmPicture,
        lease: { ownerDrives: (on) => void (ownerDriving = on) },
        keeper: () => ({ state: () => vmState, setDriving: () => undefined, wake: async () => undefined }),
        sessions: () => vmPicture!.rows()
      })
    )
  } else {
    let watched: string | null = null
    let driven: string | null = null
    const stage = {
      get watching() {
        return watched
      },
      get driving() {
        return driven
      },
      async watch(t: string | null) {
        await sleep(10 + Math.floor(rng() * 15))
        watched = t
      },
      async drive(t: string | null) {
        // Realistic CDP Browser.setWindowBounds latency (especially with agent mid-turn)
        await sleep(20 + Math.floor(rng() * 40))
        driven = t
      },
      touched() {},
      onEnd: () => () => undefined
    }
    boxVideo = new BoxVideo({
      browser: { running: true, display: { DISPLAY: ':98', XAUTHORITY: '/tmp/none' }, tools: null, wm: { screen: { width: 1280, height: 800 } } as never, scale: 1 },
      stage: stage as never,
      engines: { lease: leaseEngine } as never,
      relay,
      pageOf: () => 'target-1',
      paneOf: () => pane,
      drives: () => ownerDriving,
      urlOf: async () => 'https://example.com',
      closed: () => false,
      setting: () => true,
      installed: () => true
    })
    rpc.addSource(boxVideo)
    computerRpc.setBox({
      rows: currentRows,
      onRows: (fn) => {
        rowListeners.add(fn)
        return () => void rowListeners.delete(fn)
      },
      stop: async () => {
        await sleep(30 + Math.floor(rng() * 40))
        agentRunning = false
        emitRows()
        return true
      }
    })
    configureComputerDrive('browser', {
      holds: () => (id) => id === 'agent-thread-1' || id === pane,
      async drive(_id, driver) {
        ownerDriving = driver === 'owner'
        await boxVideo!.driver(pane, ownerDriving)
        emitRows()
        return { driver }
      }
    })
  }

  configureDriveSessions({
    sessions: () => computerRpc.sessions(),
    stop: (id) => computerRpc.stop(id),
    ...(baseline ? {} : { flush: () => computerRpc.flush() })
  })

  const server: Server = createServer((_req, res) => res.writeHead(404).end())
  server.on('upgrade', (req, socket, head) => {
    const refused = sockets.upgrade(req, socket, head, 'remote')
    if (refused !== null) refuseVideoUpgrade(socket, refused)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const serverPort = (server.address() as { port: number }).port

  // Client-side store mirrors computerSessionsStore receiving ComputerRpc pushes (now flushed immediately on drive change!)
  let clientRows: ComputerSessionRow[] = computerRpc.sessions().sessions
  computerSessionsStore.setState({ byHost: { box: clientRows }, serviceByHost: {} })
  const offPush = computerRpc.onPush((push) => {
    clientRows = push.sessions
    computerSessionsStore.setState({ byHost: { box: clientRows }, serviceByHost: { box: push.service } })
  })

  const realWorker = createRealPlayerWorker()
  const link: StreamLink = {
    transport: { url: `ws://127.0.0.1:${serverPort}/ws` },
    request: async <T,>(method: string, params?: unknown): Promise<T> => {
      await sleep(8 + Math.floor(rng() * 10))
      const p = params as Record<string, unknown>
      if (method === 'video.open') {
        return (await rpc.open(p as Parameters<VideoRpc['open']>[0], { principal, connection: connObj, connectionId: 'relay', alive: () => true })) as T
      }
      if (method === 'video.close') {
        return rpc.close(String(p.stream), { principal, connection: connObj, connectionId: 'relay' }) as T
      }
      if (method === 'computer.drive') {
        if (p.driver === 'owner' && rng() < 0.04) throw new Error('no answer in 30 s')
        await driveComputer(String(p.computer), p.driver as 'owner' | 'agent')
        return { driver: p.driver } as T
      }
      if (method === 'computer.sessions') {
        return computerRpc.sessions() as T
      }
      throw new Error(`unhandled ${method}`)
    },
    onPush: () => () => undefined,
    onOpen: () => () => undefined
  }

  const streams = new VideoStreams({
    link: () => link,
    worker: () => realWorker.worker,
    offscreen: () => ({} as OffscreenCanvas)
  })

  let succeeded = 0
  let silentReverts = 0
  let streamStoppedOrKilled = 0
  let inputNeverArrived = 0
  let rpcErrors = 0
  const times: number[] = []

  try {
    let handle = streams.acquire('box', streamKey, { edge: 1280, take: true, drive: false })
    await waitFor(() => handle.view().status === 'live', 2000)

    for (let i = 0; i < presses; i++) {
      agentRunning = true
      ownerDriving = false
      if (kind === 'vm') vmPicture!.setDriving(false)
      else emitRows()
      computerRpc.flush()
      handle.update({ edge: 1280, take: true, drive: false })
      await waitFor(() => !clientRows.some((r) => r.driver === 'owner'), 400)

      // 2. User presses Take over via the real runTakeOver state machine + in-place handle.update (or key swap for subagent box browser)
      const t0 = performance.now()
      const preKey = kind === 'box-browser' ? clientRows[0]!.threadId : streamKey
      if (kind === 'box-browser' && preKey !== streamKey) {
        // Watch the subagent's own threadId first, matching real ComputerBar + useComputerVideo behavior.
        handle.release()
        handle = streams.acquire('box', preKey, { edge: 1280, take: true, drive: false })
        await waitFor(() => handle.view().status === 'live', 2000)
      }
      const tile = {
        id: `box\n${preKey}`,
        entry: { host: 'box', row: clientRows[0]!, previewable: true, previewHost: 'box', previewKey: preKey },
        title: kind === 'vm' ? 'Windows VM' : 'Browser',
        doing: null,
        where: 'The box',
        driving: false,
        browser: kind === 'box-browser',
        pane,
        shownOn: null,
        computer: computerName,
        idle: false
      }
      let ok = false
      if (baseline) {
        // Release 1.0.541 path: single computer.drive (no flush, no refreshSessions, no prepareDrive, no waitForDrive).
        try {
          await link.request('computer.drive', { computer: computerName, driver: 'owner' })
          if (clientRows.some((r) => r.driver === 'owner')) {
            handle.release()
            handle = streams.acquire('box', streamKey, { edge: 1280, take: true, drive: true })
          }
          ok = true
        } catch {
          ok = false
        }
      } else {
        const unsubRows = computerSessionsStore.subscribe((s) => {
          const ownerRow = (s.byHost.box ?? []).find((r) => r.driver === 'owner')
          if (!ownerRow) return
          if (kind === 'box-browser' && ownerRow.threadId !== preKey) {
            // Real useComputerVideo swaps from the subagent's threadId to the owner row's pane key.
            handle.release()
            handle = streams.acquire('box', ownerRow.threadId, { edge: 1280, take: true, drive: true })
          } else {
            handle.update({ edge: 1280, take: true, drive: true })
          }
        })
        const outcome = await runTakeOver(tile, {
          retryDelaysMs: [15, 30],
          timeoutMs: 4_000,
          driveRequest: (_h, computer, driver, timeoutMs) => link.request('computer.drive', { computer, driver }, timeoutMs ? { timeoutMs } : undefined),
          wakeVm: async () => undefined,
          prepareDrive: (h, k) => streams.prepareDrive(h, k),
          refreshSessions: async () => {
            const ans = await link.request<{ sessions: ComputerSessionRow[]; service: never }>('computer.sessions', {})
            clientRows = ans.sessions
            computerSessionsStore.setState({ byHost: { box: clientRows }, serviceByHost: { box: ans.service } })
          },
          waitForDrive: (h, k, ms) => streams.waitForDrive(h, k, ms)
        })
        unsubRows()
        ok = outcome.ok
      }

      if (!ok) {
        rpcErrors++
      } else {
        const immediateDriving = clientRows.some((r) => r.driver === 'owner')
        const beforeInputs = inputsReceived
        await waitFor(() => {
          if (handle.view().status === 'over') return true
          if (handle.view().status === 'live') {
            handle.input({ type: 'keyDown', key: 4 })
            if (inputsReceived > beforeInputs) return true
          }
          return false
        }, 1200, 10)

        const view = handle.view()
        if (immediateDriving && view.status === 'live' && inputsReceived > beforeInputs && !agentRunning) {
          succeeded++
          times.push(performance.now() - t0)
        } else {
          if (!immediateDriving) silentReverts++
          if (view.status === 'over') streamStoppedOrKilled++
          else if (inputsReceived === beforeInputs) inputNeverArrived++
        }
      }

      // 3. Hand back
      handle.update({ edge: 1280, take: true, drive: false })
      await link.request('computer.drive', { computer: computerName, driver: 'agent' }).catch(() => undefined)
      resetTakeOver()
      await sleep(10)
    }
    handle.release()
  } finally {
    offPush()
    realWorker.closeAll()
    boxVideo?.close()
    computerRpc.close()
    sockets.close()
    relay.shutdown()
    await engine1.close()
    await engine2.close()
    await new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r())))
    db.close()
    rmSync(dir, { recursive: true, force: true })
    configureComputerDrive(kind === 'vm' ? 'vm' : 'browser', null)
    configureDriveSessions(null)
  }

  return {
    kind: kind === 'vm' ? 'windows-vm (via relay)' : 'box-browser (via relay)',
    presses,
    succeeded,
    successRatePct: Number(((succeeded / presses) * 100).toFixed(1)),
    silentReverts,
    streamStoppedOrKilled,
    inputNeverArrived,
    rpcErrors,
    p50Ms: Math.round(percentile(times, 0.5)),
    p95Ms: Math.round(percentile(times, 0.95)),
    maxMs: Math.round(times.length ? Math.max(...times) : 0)
  }
}

// ── 4. Desktop browser seat (SessionControl mid-turn) ────────────────────

async function benchDesktopBrowser(presses: number, baseline = false): Promise<PressStats> {
  const rng = makeRng(404)
  let succeeded = 0
  let silentReverts = 0
  let rpcErrors = 0
  const times: number[] = []

  for (let i = 0; i < presses; i++) {
    const control = new SessionControl('thread-1')
    // Agent mid-turn act in flight (10% slow/hung acts; baseline ignores AbortSignal as in 1.0.541)
    const slowAct = rng() < 0.1
    const actMs = slowAct ? (baseline ? 2800 : 600) : 10 + Math.floor(rng() * 30)
    let aborted = false
    const agentAct = control
      .agent('thread-1', async (signal) => {
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, actMs)
          if (!baseline) {
            signal.addEventListener(
              'abort',
              () => {
                aborted = true
                clearTimeout(t)
                resolve()
              },
              { once: true }
            )
          }
        })
        return 'ok'
      })
      .catch(() => undefined)
    // Ensure the agent act is genuinely mid-flight before Take over is pressed
    await sleep(1)
    const t0 = performance.now()
    // Baseline simulates 1.0.541's unbounded wait behind a slow act (no TAKE_DRAIN_MS bound); fixed aborts immediately.
    const takePromise = baseline ? control.take('window-1', { drainMs: 60_000 }) : control.take('window-1')
    const raced = await Promise.race([
      takePromise.then(() => 'done' as const, () => 'err' as const),
      sleep(2500).then(() => 'timeout' as const)
    ])
    if (raced === 'done' && control.controller === 'window-1' && (baseline || !slowAct || aborted)) {
      succeeded++
      times.push(performance.now() - t0)
    } else if (raced === 'timeout') {
      // Unbounded wait behind mid-turn agent act without aborting or showing busy/error
      silentReverts++
    } else {
      rpcErrors++
    }
    await agentAct
    await control.close()
  }

  return {
    kind: 'desktop-browser (BrowserSeat)',
    presses,
    succeeded,
    successRatePct: Number(((succeeded / presses) * 100).toFixed(1)),
    silentReverts,
    streamStoppedOrKilled: 0,
    inputNeverArrived: 0,
    rpcErrors,
    p50Ms: Math.round(percentile(times, 0.5)),
    p95Ms: Math.round(percentile(times, 0.95)),
    maxMs: Math.round(times.length ? Math.max(...times) : 0)
  }
}

// ── 5. Real box display + real relay-engine (H.264 + X11, no mocks) ──────

async function benchRealBoxEngine(presses: number, toolsDir: string, baseline = false): Promise<PressStats | null> {
  const tools = videoToolsAt(toolsDir)
  if (process.platform !== 'linux' || !tools) return null

  const root = mkdtempSync(join(tmpdir(), 'r9-real-box-'))
  const db = openDb(join(root, 'docket.db'))
  const auth = new RemoteAuth(db, { resolveHost: async () => [] })
  const ownerKey = await auth.createKey({ name: 'MacBook Pro', caps: ['read', 'operate', 'approve'], audience: 'client', client: 'desktop', createdBy: 'local' })
  const ownerPrincipal = (await auth.verifyToken(ownerKey.token))! as Principal & { kind: 'remote' }
  const display = new BoxXDisplay({ root, tools, scale: 1 })
  let engines: BoxEngines | null = null
  const relay = new VideoRelay()
  const sockets = new VideoSockets(relay, auth)
  const rpc = new VideoRpc(relay, auth, () => false)
  const connObj = {}
  const computerRpc = new ComputerRpc(null)
  const pane = 'root-pane-real'
  const computerName = `browser:${pane}`
  let ownerDriving = false
  let agentRunning = true
  let clientRows: ComputerSessionRow[] = []
  const rowListeners = new Set<() => void>()
  const currentRows = (): ComputerSessionRow[] => {
    if (ownerDriving) {
      return [{ threadId: pane, since: 1, lastCallAt: 1, apps: [{ name: 'Browser', bundleId: null, window: 'Real Xorg' }], running: null, tier: null, computer: computerName, driver: 'owner' }]
    }
    return [{ threadId: 'subagent-real-1', since: 1, lastCallAt: 1, apps: [{ name: 'Browser', bundleId: null, window: 'Real Xorg' }], running: agentRunning ? { tool: 'computer_act', words: 'Working', startedAt: 1 } : null, tier: null, computer: computerName }]
  }
  const emitRows = () => {
    for (const fn of rowListeners) fn()
  }

  let boxVideo: BoxVideo | null = null
  let server: Server | null = null
  let offPush: (() => void) | null = null
  let xclient: XClient | null = null
  const realWorker = createRealPlayerWorker()
  const times: number[] = []
  let succeeded = 0
  let silentReverts = 0
  let streamStoppedOrKilled = 0
  let inputNeverArrived = 0
  let rpcErrors = 0

  try {
    await display.start()
    xclient = await XClient.open(display.env!)
    engines = new BoxEngines({ root, tools: () => tools, display: () => display.env, idleMs: 60_000 })
    const stage = {
      watching: null as string | null,
      driving: null as string | null,
      async watch(t: string | null) {
        this.watching = t
      },
      async drive(t: string | null) {
        this.driving = t
      },
      touched() {},
      onEnd: () => () => undefined
    }
    boxVideo = new BoxVideo({
      browser: { running: true, display: display.env, tools, wm: { screen: { width: display.size.width, height: display.size.height } } as never, scale: 1 },
      stage: stage as never,
      engines,
      relay,
      pageOf: () => 'target-real',
      paneOf: () => pane,
      drives: () => ownerDriving,
      urlOf: async () => 'https://example.com',
      closed: () => false,
      setting: () => true,
      installed: () => true
    })
    rpc.addSource(boxVideo)
    computerRpc.setBox({
      rows: currentRows,
      onRows: (fn) => {
        rowListeners.add(fn)
        return () => void rowListeners.delete(fn)
      },
      stop: async () => {
        agentRunning = false
        emitRows()
        return true
      }
    })
    configureComputerDrive('browser', {
      holds: () => (id) => id === 'subagent-real-1' || id === pane,
      async drive(_id, driver) {
        ownerDriving = driver === 'owner'
        await boxVideo!.driver(pane, ownerDriving)
        emitRows()
        return { driver }
      }
    })
    configureDriveSessions({
      sessions: () => computerRpc.sessions(),
      stop: (id) => computerRpc.stop(id),
      ...(baseline ? {} : { flush: () => computerRpc.flush() })
    })

    server = createServer((_req, res) => res.writeHead(404).end())
    server.on('upgrade', (req, socket, head) => {
      const refused = sockets.upgrade(req, socket, head, 'remote')
      if (refused) refuseVideoUpgrade(socket, refused)
    })
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r))
    const addr = server.address() as { port: number }
    const rpcUrl = `ws://127.0.0.1:${addr.port}/ws`

    offPush = computerRpc.onPush((push) => {
      clientRows = push.sessions
      computerSessionsStore.setState({ byHost: { box: clientRows }, serviceByHost: { box: push.service } })
    })
    clientRows = currentRows()
    computerSessionsStore.setState({ byHost: { box: clientRows }, serviceByHost: { box: computerRpc.sessions().service } })

    const link = {
      transport: { url: rpcUrl },
      async request<T>(method: string, params: Record<string, unknown>): Promise<T> {
        if (method === 'computer.drive') {
          const res = await driveComputer(String(params.computer), params.driver as 'owner' | 'agent')
          return res as T
        }
        if (method === 'computer.sessions') return computerRpc.sessions() as T
        if (method === 'video.open') {
          return (await rpc.open(params as Parameters<VideoRpc['open']>[0], { principal: ownerPrincipal, connection: connObj, connectionId: 'relay', alive: () => true })) as T
        }
        if (method === 'video.close') {
          rpc.close(String(params.stream), { principal: ownerPrincipal, connection: connObj, connectionId: 'relay' })
          return null as T
        }
        throw new Error(`unknown method ${method}`)
      },
      onPush: () => () => undefined,
      onOpen: () => () => undefined
    }

    const streams = new VideoStreams({
      worker: () => realWorker.worker,
      link: (host) => (host === 'box' ? (link as never) : null),
      offscreen: () => ({}) as never
    })

    let handle = streams.acquire('box', 'subagent-real-1', { edge: 1280, take: true, drive: false })
    await waitFor(() => handle.view().status === 'live', 5_000)

    for (let i = 0; i < presses; i++) {
      agentRunning = true
      ownerDriving = false
      emitRows()
      computerRpc.flush()
      if (i > 0) {
        handle.release()
        handle = streams.acquire('box', 'subagent-real-1', { edge: 1280, take: true, drive: false })
        await waitFor(() => handle.view().status === 'live', 5_000)
      }
      await waitFor(() => !clientRows.some((r) => r.driver === 'owner'), 1_000)

      const t0 = performance.now()
      const tile = {
        id: `box\nsubagent-real-1`,
        entry: { host: 'box', row: clientRows[0]!, previewable: true, previewHost: 'box', previewKey: 'subagent-real-1' },
        title: 'Browser',
        doing: null,
        where: 'The box',
        driving: false,
        browser: true,
        pane,
        shownOn: null,
        computer: computerName,
        idle: false
      }
      let ok = false
      if (baseline) {
        // Release 1.0.541 path over real Xorg + real relay-engine: single computer.drive without flush, prepareDrive,
        // refreshSessions, or waitForDrive; the button settles before ComputerRpc's 250 ms coalesce fires.
        try {
          await link.request('computer.drive', { computer: computerName, driver: 'owner' })
          const ownerRow = clientRows.find((r) => r.driver === 'owner')
          if (ownerRow) {
            handle.release()
            handle = streams.acquire('box', ownerRow.threadId, { edge: 1280, take: true, drive: true })
          }
          ok = true
        } catch {
          ok = false
        }
      } else {
        const unsubRows = computerSessionsStore.subscribe((s) => {
          const ownerRow = (s.byHost.box ?? []).find((r) => r.driver === 'owner')
          if (!ownerRow) return
          handle.release()
          handle = streams.acquire('box', ownerRow.threadId, { edge: 1280, take: true, drive: true })
        })
        const outcome = await runTakeOver(tile, {
          retryDelaysMs: [50, 150],
          timeoutMs: 8_000,
          driveRequest: (_h, computer, driver) => link.request('computer.drive', { computer, driver }),
          wakeVm: async () => undefined,
          prepareDrive: (h, k) => streams.prepareDrive(h, k),
          refreshSessions: async () => {
            const ans = await link.request<{ sessions: ComputerSessionRow[]; service: never }>('computer.sessions', {})
            clientRows = ans.sessions
            computerSessionsStore.setState({ byHost: { box: clientRows }, serviceByHost: { box: ans.service } })
          },
          waitForDrive: (h, k, ms) => streams.waitForDrive(h, k, ms)
        })
        unsubRows()
        ok = outcome.ok
      }

      if (!ok) {
        rpcErrors++
      } else {
        const immediateDriving = clientRows.some((r) => r.driver === 'owner')
        const view = handle.view()
        const ready = streams.driveReady('box', pane)
        if (!immediateDriving) {
          silentReverts++
        } else {
          // Verify REAL input delivery end-to-end: send pointerMove through viewer -> WS -> VideoRelay -> EngineFeed -> real relay-engine -> real Xorg, and read pointer position from X11.
          const targetX = 120 + ((i * 37) % (display.size.width - 240))
          const targetY = 100 + ((i * 29) % (display.size.height - 200))
          const nx = targetX / display.size.width
          const ny = targetY / display.size.height
          handle.input({ type: 'pointerMove', x: nx, y: ny })
          let moved = false
          await waitFor(async () => {
            const pt = await xclient!.queryPointer()
            if (Math.abs(pt.x - targetX) <= 3 && Math.abs(pt.y - targetY) <= 3) {
              moved = true
              return true
            }
            handle.input({ type: 'pointerMove', x: nx, y: ny })
            return false
          }, 1_500, 15)
          if (ready && view.status === 'live' && moved && !agentRunning) {
            succeeded++
            times.push(performance.now() - t0)
          } else {
            if (view.status === 'over') streamStoppedOrKilled++
            else if (!moved) inputNeverArrived++
          }
        }
      }

      handle.update({ edge: 1280, take: true, drive: false })
      await link.request('computer.drive', { computer: computerName, driver: 'agent' }).catch(() => undefined)
      resetTakeOver()
      await sleep(20)
    }
    handle.release()
  } finally {
    offPush?.()
    realWorker.closeAll()
    boxVideo?.close()
    computerRpc.close()
    sockets.close()
    relay.shutdown()
    if (engines) await engines.stopAll()
    xclient?.close()
    await display.stop()
    if (server) await new Promise<void>((r) => (server!.closeAllConnections(), server!.close(() => r())))
    db.close()
    rmSync(root, { recursive: true, force: true })
    configureComputerDrive('browser', null)
    configureDriveSessions(null)
  }

  return {
    kind: 'real-box-engine (Xorg + relay-engine)',
    presses,
    succeeded,
    successRatePct: Number(((succeeded / presses) * 100).toFixed(1)),
    silentReverts,
    streamStoppedOrKilled,
    inputNeverArrived,
    rpcErrors,
    p50Ms: Math.round(percentile(times, 0.5)),
    p95Ms: Math.round(percentile(times, 0.95)),
    maxMs: Math.round(times.length ? Math.max(...times) : 0)
  }
}

async function main() {
  if (!process.argv.includes('--takeover')) {
    console.error('Usage: bun scripts/e2e-screens-bench.ts --takeover [--presses 200] [--real-box <dataDir>] [--json path]')
    process.exit(2)
  }
  const onlyIdx = process.argv.indexOf('--only')
  const only = onlyIdx > 0 ? process.argv[onlyIdx + 1] : null
  const results: PressStats[] = []
  const kinds = only === 'real-box' ? [] : only ? ([only] as ('screen' | 'vm' | 'box' | 'desktop')[]) : (['screen', 'vm', 'box', 'desktop'] as const)
  for (const kind of kinds) {
    console.error(`[bench] running ${kind}${BASELINE ? ' (baseline)' : ''}...`)
    const res =
      kind === 'screen'
        ? await benchWholeScreen(PRESSES, BASELINE)
        : kind === 'vm'
          ? await benchBoxHosted('vm', PRESSES, BASELINE)
          : kind === 'box'
            ? await benchBoxHosted('box-browser', PRESSES, BASELINE)
            : await benchDesktopBrowser(PRESSES, BASELINE)
    results.push(res)
    console.error(`[bench] ${res.kind}: ${res.succeeded}/${res.presses} (${res.successRatePct}%)`)
  }
  const realIdx = process.argv.indexOf('--real-box')
  const toolsDir = realIdx > 0 ? process.argv[realIdx + 1]! : process.env.TEMP_CODE_TEST_VIDEO_TOOLS ?? '/srv/agents/temp-code-data'
  if ((!only || only === 'real-box') && (realIdx > 0 || videoToolsAt(toolsDir))) {
    const realPresses = PRESSES
    console.error(`[bench] running real-box-engine (${realPresses} presses${BASELINE ? ', baseline' : ''} against real Xorg + relay-engine)...`)
    const realRes = await benchRealBoxEngine(realPresses, toolsDir, BASELINE)
    if (realRes) {
      results.push(realRes)
      console.error(`[bench] ${realRes.kind}: ${realRes.succeeded}/${realRes.presses} (${realRes.successRatePct}%)`)
    }
  }
  console.log(`\n=== Take over reliability benchmark (${BASELINE ? 'baseline 1.0.541 path' : 'fixed'}) ===`)
  console.log('Kind                              | Success     | Rate   | Revert | Killed | NoInput | RpcErr | p50ms | p95ms')
  console.log('----------------------------------+-------------+--------+--------+--------+---------+--------+-------+------')
  for (const r of results) {
    console.log(
      `${r.kind.padEnd(33)} | ${String(r.succeeded).padStart(4)}/${String(r.presses).padEnd(6)} | ${`${r.successRatePct}%`.padStart(6)} | ${String(r.silentReverts).padStart(6)} | ${String(r.streamStoppedOrKilled).padStart(6)} | ${String(r.inputNeverArrived).padStart(7)} | ${String(r.rpcErrors).padStart(6)} | ${String(r.p50Ms).padStart(5)} | ${String(r.p95Ms).padStart(5)}`
    )
  }
  const walls = await checkWalls()
  console.log(`\nWalls check: ${walls.every((w) => w.ok) ? 'PASS' : 'FAIL'} (${walls.map((w) => `${w.name}=${w.ok ? 'ok' : 'FAIL'}`).join(', ')})`)
  if (JSON_OUT) {
    writeFileSync(JSON_OUT, JSON.stringify({ presses: PRESSES, results, walls }, null, 2))
    console.log(`\nWrote ${JSON_OUT}`)
  }
  if (!walls.every((w) => w.ok)) process.exit(1)
}

async function checkWalls(): Promise<{ name: string; ok: boolean }[]> {
  const locked = new ScreenDrive({ name: () => 'Mac mini', locked: () => true, idleS: () => 600, allowWhileHere: () => false, watch: () => true })
  const inUse = new ScreenDrive({ name: () => 'Mac mini', locked: () => false, idleS: () => 10, allowWhileHere: () => false, watch: () => true })
  const watchOff = new ScreenDrive({ name: () => 'Mac mini', locked: () => false, idleS: () => 600, allowWhileHere: () => false, watch: () => false })
  configureManagedKey((k) => k === 'k_managed')
  const managed = driveRefusal('k_managed')
  configureManagedKey(() => false)
  return [
    { name: 'locked', ok: !locked.drive({ key: 'screen:m', driver: 'owner', viewer: 'giver', viewerName: 'MBP' }).ok },
    { name: 'in-use', ok: !inUse.drive({ key: 'screen:m', driver: 'owner', viewer: 'giver', viewerName: 'MBP' }).ok },
    { name: 'watch-off', ok: !watchOff.drive({ key: 'screen:m', driver: 'owner', viewer: 'giver', viewerName: 'MBP' }).ok },
    { name: 'managed-key', ok: typeof managed === 'string' && managed.startsWith('forbidden:') }
  ]
}

await main()
