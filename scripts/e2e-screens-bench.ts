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
 *   --takeover [--clean] [--presses 200] [--only screen|vm|box|desktop|real-box] [--json <path>]
 *
 * Portable across both v1.0.541 (baseline tag) and this branch: run the exact same
 * script inside a detached worktree at tag v1.0.541 and in this branch.
 * - `--clean`: 0% injected transient peer/RPC blips (isolates pure protocol/state races
 *   on v1.0.541 vs this branch; `real-box-engine` always has 0% injected blips).
 * - default: injects 3-4% transient peer/RPC blips in the simulated relay paths so
 *   both checkouts are also compared under transient link instability.
 *
 * Run:
 *   export PATH=/srv/agents/home/.bun/bin:$PATH
 *   NODE_ENV=test bun scripts/e2e-screens-bench.ts --takeover --clean --presses 200
 *   NODE_ENV=test bun scripts/e2e-screens-bench.ts --takeover --presses 200
 */
import { execSync, spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { connect, createServer as createTcp, type Socket } from 'node:net'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { FFIType, dlopen, ptr } from 'bun:ffi'
import { WebSocket, WebSocketServer } from 'ws'
import type { Principal } from '../src/shared/capabilities'
import type { ComputerSessionRow } from '../src/shared/contract-computer'
import { VIDEO_CLOSE, VIDEO_FPS } from '../src/shared/contract-video'
import { VIDEO_PUBLISH_PATH, type VideoDriveArgs, type VideoPublishArgs } from '../src/shared/contract-videopublish'
import { encodeFrame, HEADER_SIZE, MESSAGE_TYPES, messageType, parseFrame, parseInput, SUBPROTOCOL, type InputEvent } from '../src/shared/video/nsl1'
import { screenKey } from '../src/shared/video/screen'
import { openDb } from '../src/main/server/db'
import { RemoteAuth, type StreamClaim } from '../src/main/server/remote/auth'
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
import { BoxChromium, findChromium } from '../src/main/server/browser/box/chromium'
import { BoxStage } from '../src/main/server/browser/box/stage'
import { BoxVideo } from '../src/main/server/browser/box/video'
import { BoxXDisplay } from '../src/main/server/browser/box/display'
import { BoxEngines, type EngineLease } from '../src/main/server/browser/box/engine'
import { EngineFeed } from '../src/main/server/browser/box/engineFeed'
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
import { configureManagedKey, driveRefusal } from '../src/main/server/video/managedKeys'

/** Loaded dynamically so the exact same benchmark script runs unmodified against tag v1.0.541 and this branch. */
type TakeOverModule = {
  runTakeOver: (tile: Record<string, unknown>, deps: Record<string, unknown>) => Promise<{ ok: boolean; reason?: string }>
  resetTakeOver: () => void
}
const takeOverMod: TakeOverModule | null = await import('../src/renderer/src/lib/takeOver')
  .then((m) => (typeof m.runTakeOver === 'function' ? (m as unknown as TakeOverModule) : null))
  .catch(() => null)
const HAS_TAKEOVER_SM = takeOverMod !== null

const PRESSES = Number(arg('presses', '200'))
const CLEAN = process.argv.includes('--clean')
const JSON_OUT = process.argv.includes('--json') ? arg('json', '') : ''

/** Uses XClient.queryPointer() when present, else sends X11 QueryPointer (opcode 38) through XClient's own socket on v1.0.541. */
async function queryX11Pointer(xclient: XClient): Promise<{ x: number; y: number }> {
  const anyClient = xclient as unknown as {
    queryPointer?: () => Promise<{ x: number; y: number }>
    request: (opcode: number, data: number, body: Buffer) => Promise<Buffer>
    id: (window: number) => Buffer
    root: number
  }
  if (typeof anyClient.queryPointer === 'function') return anyClient.queryPointer()
  const reply = await anyClient.request(38, 0, anyClient.id(anyClient.root))
  return { x: reply.readInt16LE(20), y: reply.readInt16LE(22) }
}

/** Updates an existing StreamHandle in place when supported (this branch), else mirrors v1.0.541's useComputerVideo release+acquire. */
function setHandleDrive(streams: VideoStreams, handle: StreamHandle, host: string, key: string, edge: number, drive: boolean): StreamHandle {
  const anyHandle = handle as unknown as { update?: (want: { edge: number; take: boolean; drive: boolean }) => void }
  if (typeof anyHandle.update === 'function') {
    anyHandle.update({ edge, take: true, drive })
    return handle
  }
  handle.release()
  return streams.acquire(host, key, { edge, take: true, drive })
}

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? process.argv[i + 1]! : fallback
}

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
  buttonReverts: number
  streamStoppedOrKilled: number
  inputNeverArrived: number
  agentNotStopped: number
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

async function benchWholeScreen(presses: number): Promise<PressStats> {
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
      // Simulate relay -> Mac peer link RTT (+ 3% transient peer blip unless --clean)
      await sleep(12 + Math.floor(rng() * 15))
      if (!CLEAN && rng() < 0.03) throw new PeerAnswerLost('transient peer timeout on video.publish')
      return publisher.publish('box-env', args)
    },
    macOf: () => null,
    kindOf: () => 'own',
    joinMs: 2_000
  })

  const wheel = new ScreenWheel({
    retryDelaysMs: [15, 30],
    call: async (_mac, args: VideoDriveArgs) => {
      await sleep(12 + Math.floor(rng() * 15))
      if (!CLEAN && args.driver === 'owner' && rng() < 0.04) throw new PeerOfflineError('mac-env')
      return publisher.drive(args)
    },
    relay,
    mayAsk: (m, v) => publishing.mayAsk(m, v)
  } as ConstructorParameters<typeof ScreenWheel>[0])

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
  let buttonReverts = 0
  let streamStoppedOrKilled = 0
  let inputNeverArrived = 0
  let agentNotStopped = 0
  let rpcErrors = 0
  const times: number[] = []

  try {
    let handle: StreamHandle = streams.acquire('mac-env', key, { edge: 1920, take: true, drive: false })
    await waitFor(() => handle.view().status === 'live', 2000)

    for (let i = 0; i < presses; i++) {
      resetScreens()
      agentMidTurn = true
      handle = setHandleDrive(streams, handle, 'mac-env', key, 1920, false)
      await waitFor(() => handle.view().status === 'live', 2000)

      const t0 = performance.now()
      let ok = false
      if (!HAS_TAKEOVER_SM) {
        // v1.0.541's real takeOver + useComputerVideo path (no forced local reverts):
        // computer.drive -> setScreenDriving(true) -> release() + acquire(drive: true) on real VideoStreams.
        try {
          await link.request('computer.drive', { computer: key, driver: 'owner' })
          setScreenDriving('mac-env', true)
          handle = setHandleDrive(streams, handle, 'mac-env', key, 1920, true)
          ok = true
        } catch {
          ok = false
        }
      } else {
        // Fixed path: runTakeOver state machine + in-place handle.update
        const tile = screenTile('mac-env', 'Mac mini', screensStore.getState())
        const unsubScreen = screensStore.subscribe((s) => {
          if (s.driving['mac-env']) handle = setHandleDrive(streams, handle, 'mac-env', key, 1920, true)
        })
        const anyStreams = streams as unknown as { waitForDrive: (h: string, k: string, ms: number) => Promise<boolean> }
        const outcome = await takeOverMod!.runTakeOver(tile as unknown as Record<string, unknown>, {
          retryDelaysMs: [15, 30],
          timeoutMs: 4_000,
          driveRequest: (_h: string, computer: string, driver: string) => link.request('computer.drive', { computer, driver }),
          wakeVm: async () => undefined,
          refreshSessions: async () => undefined,
          waitForDrive: (h: string, k: string, ms: number) => anyStreams.waitForDrive(h, k, ms)
        })
        unsubScreen()
        ok = outcome.ok
      }

      if (!ok) {
        rpcErrors++
      } else {
        // Wait up to 1,200 ms for the real stream to stay live, remain driving, and deliver real input.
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
          buttonReverts++
        } else if (view.status === 'over') {
          streamStoppedOrKilled++
        } else if (agentMidTurn) {
          agentNotStopped++
        } else {
          inputNeverArrived++
        }
      }

      // 3. Hand back and clean up between trials
      handle = setHandleDrive(streams, handle, 'mac-env', key, 1920, false)
      await link.request('computer.drive', { computer: key, driver: 'agent' }).catch(() => undefined)
      setScreenDriving('mac-env', false)
      takeOverMod?.resetTakeOver()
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
    buttonReverts,
    streamStoppedOrKilled,
    inputNeverArrived,
    agentNotStopped,
    rpcErrors,
    p50Ms: Math.round(percentile(times, 0.5)),
    p95Ms: Math.round(percentile(times, 0.95)),
    maxMs: Math.round(times.length ? Math.max(...times) : 0)
  }
}

// ── 2. Windows VM & 3. Box Browser (via relay + ComputerRpc 250ms push + single-client engine) ──

async function benchBoxHosted(kind: 'vm' | 'box-browser', presses: number): Promise<PressStats> {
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

  const flushRpc = typeof (computerRpc as unknown as { flush?: () => void }).flush === 'function' ? () => (computerRpc as unknown as { flush: () => void }).flush() : undefined
  configureDriveSessions({
    sessions: () => computerRpc.sessions(),
    stop: (id, opts) => computerRpc.stop(id, opts),
    ...(flushRpc ? { flush: flushRpc } : {})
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
        if (!CLEAN && p.driver === 'owner' && rng() < 0.04) throw new Error('no answer in 30 s')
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
  let buttonReverts = 0
  let streamStoppedOrKilled = 0
  let inputNeverArrived = 0
  let agentNotStopped = 0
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
      flushRpc?.()
      handle = setHandleDrive(streams, handle, 'box', streamKey, 1280, false)
      await waitFor(() => !clientRows.some((r) => r.driver === 'owner'), 500)

      const t0 = performance.now()
      const preKey = kind === 'box-browser' ? clientRows[0]!.threadId : streamKey
      if (kind === 'box-browser' && preKey !== streamKey) {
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
      const unsubRows = computerSessionsStore.subscribe((s) => {
        const ownerRow = (s.byHost.box ?? []).find((r) => r.driver === 'owner')
        if (!ownerRow) return
        if (kind === 'box-browser' && ownerRow.threadId !== preKey) {
          handle.release()
          handle = streams.acquire('box', ownerRow.threadId, { edge: 1280, take: true, drive: true })
        } else {
          handle = setHandleDrive(streams, handle, 'box', streamKey, 1280, true)
        }
      })

      let ok = false
      let immediateDriving = false
      if (!HAS_TAKEOVER_SM) {
        // v1.0.541's real takeOver: single computer.drive RPC, button stops spinning when RPC returns.
        try {
          await link.request('computer.drive', { computer: computerName, driver: 'owner' })
          immediateDriving = clientRows.some((r) => r.driver === 'owner')
          ok = true
        } catch {
          ok = false
        }
      } else {
        const anyStreams = streams as unknown as {
          prepareDrive: (h: string, k: string) => void
          waitForDrive: (h: string, k: string, ms: number) => Promise<boolean>
        }
        const outcome = await takeOverMod!.runTakeOver(tile as unknown as Record<string, unknown>, {
          retryDelaysMs: [15, 30],
          timeoutMs: 4_000,
          driveRequest: (_h: string, computer: string, driver: string, timeoutMs?: number) =>
            (link.request as (m: string, p: unknown, o?: unknown) => Promise<unknown>)('computer.drive', { computer, driver }, timeoutMs ? { timeoutMs } : undefined),
          wakeVm: async () => undefined,
          prepareDrive: (h: string, k: string) => anyStreams.prepareDrive(h, k),
          refreshSessions: async () => {
            const ans = await link.request<{ sessions: ComputerSessionRow[]; service: never }>('computer.sessions', {})
            clientRows = ans.sessions
            computerSessionsStore.setState({ byHost: { box: clientRows }, serviceByHost: { box: ans.service } })
          },
          waitForDrive: (h: string, k: string, ms: number) => anyStreams.waitForDrive(h, k, ms)
        })
        ok = outcome.ok
        immediateDriving = clientRows.some((r) => r.driver === 'owner')
      }

      if (!ok) {
        unsubRows()
        rpcErrors++
      } else {
        if (!immediateDriving) buttonReverts++
        // Wait honestly up to 1,200 ms even on v1.0.541 so the 250 ms coalescer has full time to deliver the push
        // and open the drive stream, then verify real input delivery through the real relay/socket/engine.
        const beforeInputs = inputsReceived
        await waitFor(() => {
          if (!clientRows.some((r) => r.driver === 'owner')) return false
          if (handle.view().status === 'over') return true
          if (handle.view().status === 'live') {
            handle.input({ type: 'keyDown', key: 4 })
            if (inputsReceived > beforeInputs) return true
          }
          return false
        }, 1200, 10)
        unsubRows()

        const eventualDriving = clientRows.some((r) => r.driver === 'owner')
        const view = handle.view()
        if (eventualDriving && view.status === 'live' && inputsReceived > beforeInputs && !agentRunning) {
          succeeded++
          times.push(performance.now() - t0)
        } else {
          if (!eventualDriving) silentReverts++
          if (view.status === 'over') streamStoppedOrKilled++
          else if (inputsReceived === beforeInputs) inputNeverArrived++
          if (agentRunning) agentNotStopped++
        }
      }

      // 3. Hand back
      handle = setHandleDrive(streams, handle, 'box', streamKey, 1280, false)
      await link.request('computer.drive', { computer: computerName, driver: 'agent' }).catch(() => undefined)
      takeOverMod?.resetTakeOver()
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
    buttonReverts,
    streamStoppedOrKilled,
    inputNeverArrived,
    agentNotStopped,
    rpcErrors,
    p50Ms: Math.round(percentile(times, 0.5)),
    p95Ms: Math.round(percentile(times, 0.95)),
    maxMs: Math.round(times.length ? Math.max(...times) : 0)
  }
}

// ── 4. Desktop browser seat (SessionControl mid-turn) ────────────────────

async function benchDesktopBrowser(presses: number): Promise<PressStats> {
  const rng = makeRng(404)
  let succeeded = 0
  let silentReverts = 0
  let rpcErrors = 0
  const times: number[] = []

  for (let i = 0; i < presses; i++) {
    const control = new SessionControl('thread-1')
    // Agent mid-turn act in flight (10% slow 2,800 ms navigation/wait acts; identical workload on v1.0.541 and this branch)
    const slowAct = rng() < 0.1
    const actMs = slowAct ? 2800 : 10 + Math.floor(rng() * 30)
    let aborted = false
    const agentAct = (control.agent as (t: string, run: (signal?: AbortSignal) => Promise<string>) => Promise<string>)('thread-1', async (signal?: AbortSignal) => {
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, actMs)
        signal?.addEventListener(
          'abort',
          () => {
            aborted = true
            clearTimeout(t)
            resolve()
          },
          { once: true }
        )
      })
      return 'ok'
    }).catch(() => undefined)
    // Ensure the agent act is genuinely mid-flight before Take over is pressed
    await sleep(1)
    const t0 = performance.now()
    // Call the checkout's own SessionControl.take('window-1') unmodified; 2,500 ms responsiveness bar.
    const takePromise = control.take('window-1')
    const raced = await Promise.race([
      takePromise.then(() => 'done' as const, () => 'err' as const),
      sleep(2500).then(() => 'timeout' as const)
    ])
    if (raced === 'done' && control.controller === 'window-1') {
      succeeded++
      times.push(performance.now() - t0)
    } else if (raced === 'timeout') {
      // Blocked past 2.5 s behind mid-turn agent act without aborting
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
    buttonReverts: silentReverts,
    streamStoppedOrKilled: 0,
    inputNeverArrived: 0,
    agentNotStopped: 0,
    rpcErrors,
    p50Ms: Math.round(percentile(times, 0.5)),
    p95Ms: Math.round(percentile(times, 0.95)),
    maxMs: Math.round(times.length ? Math.max(...times) : 0)
  }
}

// ── 5. Real box display + real relay-engine (H.264 + X11, no mocks) ──────

async function benchRealBoxEngine(presses: number, toolsDir: string): Promise<PressStats | null> {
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
  let buttonReverts = 0
  let streamStoppedOrKilled = 0
  let inputNeverArrived = 0
  let agentNotStopped = 0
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
    const flushRpc = typeof (computerRpc as unknown as { flush?: () => void }).flush === 'function' ? () => (computerRpc as unknown as { flush: () => void }).flush() : undefined
    configureDriveSessions({
      sessions: () => computerRpc.sessions(),
      stop: (id, opts) => computerRpc.stop(id, opts),
      ...(flushRpc ? { flush: flushRpc } : {})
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
      flushRpc?.()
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
      const unsubRows = computerSessionsStore.subscribe((s) => {
        const ownerRow = (s.byHost.box ?? []).find((r) => r.driver === 'owner')
        if (!ownerRow) return
        handle.release()
        handle = streams.acquire('box', ownerRow.threadId, { edge: 1280, take: true, drive: true })
      })

      let ok = false
      let immediateDriving = false
      if (!HAS_TAKEOVER_SM) {
        // v1.0.541's real takeOver: single computer.drive RPC; subscribe above opens drive handle when the 250 ms push lands.
        try {
          await link.request('computer.drive', { computer: computerName, driver: 'owner' })
          immediateDriving = clientRows.some((r) => r.driver === 'owner')
          ok = true
        } catch {
          ok = false
        }
      } else {
        const anyStreams = streams as unknown as {
          prepareDrive: (h: string, k: string) => void
          waitForDrive: (h: string, k: string, ms: number) => Promise<boolean>
        }
        const outcome = await takeOverMod!.runTakeOver(tile as unknown as Record<string, unknown>, {
          retryDelaysMs: [50, 150],
          timeoutMs: 8_000,
          driveRequest: (_h: string, computer: string, driver: string) => link.request('computer.drive', { computer, driver }),
          wakeVm: async () => undefined,
          prepareDrive: (h: string, k: string) => anyStreams.prepareDrive(h, k),
          refreshSessions: async () => {
            const ans = await link.request<{ sessions: ComputerSessionRow[]; service: never }>('computer.sessions', {})
            clientRows = ans.sessions
            computerSessionsStore.setState({ byHost: { box: clientRows }, serviceByHost: { box: ans.service } })
          },
          waitForDrive: (h: string, k: string, ms: number) => anyStreams.waitForDrive(h, k, ms)
        })
        ok = outcome.ok
        immediateDriving = clientRows.some((r) => r.driver === 'owner')
      }

      if (!ok) {
        unsubRows()
        rpcErrors++
      } else {
        if (!immediateDriving) buttonReverts++
        // Wait honestly up to 1,500 ms for the owner row push, live drive stream, AND real X11 cursor movement via QueryPointer!
        const targetX = 120 + ((i * 37) % (display.size.width - 240))
        const targetY = 100 + ((i * 29) % (display.size.height - 200))
        const nx = targetX / display.size.width
        const ny = targetY / display.size.height
        let moved = false
        await waitFor(async () => {
          if (!clientRows.some((r) => r.driver === 'owner')) return false
          if (handle.view().status === 'over') return true
          if (handle.view().status !== 'live') return false
          handle.input({ type: 'pointerMove', x: nx, y: ny })
          const pt = await queryX11Pointer(xclient!)
          if (Math.abs(pt.x - targetX) <= 3 && Math.abs(pt.y - targetY) <= 3) {
            moved = true
            return true
          }
          return false
        }, 1_500, 15)
        unsubRows()

        const eventualDriving = clientRows.some((r) => r.driver === 'owner')
        const view = handle.view()
        const anyStreams = streams as unknown as { driveReady?: (h: string, k: string) => boolean }
        const ready = typeof anyStreams.driveReady === 'function' ? anyStreams.driveReady('box', pane) : view.status === 'live'
        if (eventualDriving && ready && view.status === 'live' && moved && !agentRunning) {
          succeeded++
          times.push(performance.now() - t0)
        } else {
          if (!eventualDriving) silentReverts++
          if (view.status === 'over') streamStoppedOrKilled++
          else if (!moved) inputNeverArrived++
          if (agentRunning) agentNotStopped++
        }
      }

      handle = setHandleDrive(streams, handle, 'box', pane, 1280, false)
      await link.request('computer.drive', { computer: computerName, driver: 'agent' }).catch(() => undefined)
      takeOverMod?.resetTakeOver()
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
    buttonReverts,
    streamStoppedOrKilled,
    inputNeverArrived,
    agentNotStopped,
    rpcErrors,
    p50Ms: Math.round(percentile(times, 0.5)),
    p95Ms: Math.round(percentile(times, 0.95)),
    maxMs: Math.round(times.length ? Math.max(...times) : 0)
  }
}

// ── 6. Real box smooth & shaped-relay latency benchmark (--smooth) ──────

interface SmoothRow {
  scenario: string
  mode: 'drive' | 'watch'
  fps: number
  drawn: number
  dropped: number
  capToDrawP50Ms: number
  capToDrawP95Ms: number
  waitP50Ms: number
  waitP95Ms: number
  jitterDevMs: number
  inputP50Ms: number | null
  inputP95Ms: number | null
}

const SCROLL_PAGE = `<!doctype html><meta charset=utf-8><title>scroll</title><style>html,body{margin:0;height:100%;overflow:hidden}#doc{position:absolute;inset:0;overflow:auto;padding:24px 12%;background:#fff;color:#111;font:15px/1.5 system-ui,sans-serif}</style><div id=doc></div><script>
const doc=document.getElementById('doc');let s='';for(let i=0;i<600;i++)s+='<h3>Section '+i+'</h3><p>'+('The quick brown fox jumps over the lazy dog, row '+i+'. ').repeat(8)+'</p>';doc.innerHTML=s
let n=0;(function frame(){n++;doc.scrollTop=(n*6)%(doc.scrollHeight-doc.clientHeight);requestAnimationFrame(frame)})()
</script>`

function makeMonotonicNowUs(): () => number {
  const libc = dlopen('libc.so.6', { clock_gettime: { args: [FFIType.i32, FFIType.ptr], returns: FFIType.i32 } })
  const monotonicUs = (): number => {
    const spec = new BigInt64Array(2)
    libc.symbols.clock_gettime(1, ptr(spec))
    return Number(spec[0]! * 1_000_000n + spec[1]! / 1000n)
  }
  const ownUs = (): number => Number(process.hrtime.bigint() / 1000n)
  const offsetUs = Math.min(...Array.from({ length: 16 }, () => monotonicUs() - ownUs()))
  return () => ownUs() + offsetUs
}

/** Byte-stream TCP proxy that paces both legs at `kbit` kbit/s with `delayMs` one-way delay. */
function startShapedTcpProxy(targetPort: number, kbit: number, delayMs: number): Promise<{ port: number; close(): void }> {
  const bytesPerMs = (kbit * 1000) / 8 / 1000
  const pipe = (from: Socket, to: Socket): void => {
    const queue: { at: number; buf: Buffer }[] = []
    let busy = false
    let ended = false
    const pump = async (): Promise<void> => {
      if (busy) return
      busy = true
      while (queue.length) {
        const { at, buf } = queue[0]!
        const wait = at - Date.now()
        if (wait > 0) await sleep(wait)
        let off = 0
        while (off < buf.length) {
          const n = kbit ? Math.max(1, Math.min(buf.length - off, Math.ceil(bytesPerMs * 4))) : buf.length - off
          if (!to.destroyed) to.write(buf.subarray(off, off + n))
          off += n
          if (kbit) await sleep(n / bytesPerMs)
        }
        queue.shift()
        if (queue.length < 64) from.resume()
      }
      busy = false
      if (ended && !to.destroyed) to.end()
    }
    from.on('data', (buf: Buffer) => {
      queue.push({ at: Date.now() + delayMs, buf })
      if (queue.length >= 64) from.pause()
      void pump()
    })
    from.on('close', () => {
      ended = true
      void pump()
    })
    from.on('error', () => {})
  }
  const socks = new Set<Socket>()
  const server = createTcp((client) => {
    const upstream = connect(targetPort, '127.0.0.1')
    client.setNoDelay(true)
    upstream.setNoDelay(true)
    socks.add(client).add(upstream)
    pipe(client, upstream)
    pipe(upstream, client)
  })
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        port: (server.address() as { port: number }).port,
        close: () => {
          for (const s of socks) s.destroy()
          server.close()
        }
      })
    )
  )
}

/** Frame-level WebSocket relay adding fixed one-way latency + deterministic downstream burst stalls while preserving TCP order. */
function startJitterWsProxy(targetPort: number, oneWayMs: number, spikesMs: number[]): Promise<{ port: number; close(): Promise<void> }> {
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false })
  const srv = createServer((_req, res) => res.writeHead(404).end())
  const conns = new Set<WebSocket>()
  srv.on('upgrade', (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (viewer) => {
      const upstream = new WebSocket(`ws://127.0.0.1:${targetPort}${req.url ?? ''}`, [SUBPROTOCOL], { perMessageDeflate: false })
      viewer.binaryType = 'arraybuffer'
      upstream.binaryType = 'arraybuffer'
      conns.add(viewer).add(upstream)
      const downQ: { data: Buffer; due: number }[] = []
      const upQ: { data: Buffer; due: number }[] = []
      let downTimer: ReturnType<typeof setTimeout> | undefined
      let upTimer: ReturnType<typeof setTimeout> | undefined
      let frameCount = 0
      const pumpDown = (): void => {
        while (downQ.length && downQ[0]!.due <= performance.now()) {
          const item = downQ.shift()!
          if (viewer.readyState === WebSocket.OPEN) viewer.send(item.data)
        }
        downTimer = downQ.length ? setTimeout(pumpDown, Math.max(0, downQ[0]!.due - performance.now())) : undefined
      }
      const pumpUp = (): void => {
        while (upQ.length && upQ[0]!.due <= performance.now()) {
          const item = upQ.shift()!
          if (upstream.readyState === WebSocket.OPEN) upstream.send(item.data)
        }
        upTimer = upQ.length ? setTimeout(pumpUp, Math.max(0, upQ[0]!.due - performance.now())) : undefined
      }
      upstream.on('message', (raw) => {
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer)
        let extra = 0
        if (buf.length >= HEADER_SIZE && buf[5] === MESSAGE_TYPES.frame) {
          frameCount++
          if (spikesMs.length && frameCount % 8 === 0) extra = spikesMs[(frameCount / 8 - 1) % spikesMs.length]!
        }
        const due = Math.max(performance.now() + oneWayMs + extra, downQ.at(-1)?.due ?? 0)
        downQ.push({ data: buf, due })
        if (!downTimer) pumpDown()
      })
      viewer.on('message', (raw) => {
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer)
        const due = Math.max(performance.now() + oneWayMs, upQ.at(-1)?.due ?? 0)
        upQ.push({ data: buf, due })
        if (!upTimer) pumpUp()
      })
      const clean = (): void => {
        clearTimeout(downTimer)
        clearTimeout(upTimer)
        try { viewer.close() } catch {}
        try { upstream.close() } catch {}
      }
      viewer.on('close', clean)
      upstream.on('close', clean)
      viewer.on('error', clean)
      upstream.on('error', clean)
    })
  })
  return new Promise((resolve) =>
    srv.listen(0, '127.0.0.1', () =>
      resolve({
        port: (srv.address() as { port: number }).port,
        close: async () => {
          for (const c of conns) try { c.terminate() } catch {}
          await new Promise<void>((r) => (srv.closeAllConnections(), srv.close(() => r())))
        }
      })
    )
  )
}

async function benchSmoothRealBox(secs: number, toolsDir: string): Promise<SmoothRow[]> {
  const tools = videoToolsAt(toolsDir)
  const bin = findChromium()
  if (process.platform !== 'linux' || !tools || !bin) {
    throw new Error('benchSmoothRealBox requires Linux, Chromium, and screen-relay video tools')
  }
  const nowUs = makeMonotonicNowUs()
  const cpus = availableParallelism()
  const cores = cpus >= 16 ? `${cpus - 8}-${cpus - 1}` : `0-${cpus - 1}`
  const pinned = ((cmd: string, args: string[], options: object) => spawn('taskset', ['-c', cores, cmd, ...args], options)) as never as typeof spawn
  const root = mkdtempSync(join(tmpdir(), 'r9-smooth-box-'))
  const site = createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(SCROLL_PAGE))
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r))
  const siteUrl = `http://127.0.0.1:${(site.address() as { port: number }).port}/`

  const browser = new BoxChromium({
    root,
    bin: () => bin,
    video: () => tools,
    spawn: pinned,
    makeDisplay: (t) => new BoxXDisplay({ root, tools: t, scale: 1, spawn: pinned })
  })
  const stage = new BoxStage({ endpoint: () => browser.endpoint(), wm: () => browser.wm })
  const engines = new BoxEngines({ root, tools: () => browser.tools, display: () => browser.display, spawn: pinned, idleMs: 60_000 })
  const relay = new VideoRelay()
  const tickets = new Map<string, StreamClaim>()
  const sockets = new VideoSockets(relay, {
    consumeStreamTicket: (ticket, stream) => (tickets.get(ticket)?.stream === stream ? tickets.get(ticket)! : null)
  })
  const http = createServer((_req, res) => res.writeHead(404).end())
  http.on('upgrade', (req, sock, head) => {
    const refused = sockets.upgrade(req, sock, head, 'remote')
    if (refused) refuseVideoUpgrade(sock, refused)
  })
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r))
  const directPort = (http.address() as { port: number }).port

  const rows: SmoothRow[] = []
  let xclient: XClient | null = null
  try {
    await browser.endpoint()
    if (!browser.display) throw new Error('BoxChromium did not start headed')
    const target = await stage.open(siteUrl)
    await stage.watch(target)
    await sleep(1_000)
    xclient = await XClient.open(browser.display)

    const runScenario = async (
      scenario: string,
      mode: 'drive' | 'watch',
      connectPort: number
    ): Promise<SmoothRow> => {
      const lease = (await engines.lease())!
      const feed = new EngineFeed(lease, mode === 'drive')
      const holder = { keyId: 'smooth-bench' }
      const group = 'smooth'
      relay.setDriver(group, mode === 'drive')
      const stream = relay.open({ thread: 'smooth', group, scope: mode, holder, connection: {}, feed })
      const ticket = `t-${stream}-${Date.now()}`
      tickets.set(ticket, { stream, scope: mode, holder })
      const url = `ws://127.0.0.1:${connectPort}/video/${stream}?ticket=${ticket}`

      const frameMeta = new Map<number, { captureUs: number; arrivedMs: number }>()
      const capToDrawMs: number[] = []
      const waitMs: number[] = []
      const drawDts: number[] = []
      let lastDrawAt = 0
      let recording = false
      let drawnInWindow = 0
      let droppedBefore = 0

      let wakeTimer: ReturnType<typeof setTimeout> | undefined
      let player!: StreamPlayer<{ timestamp: number; close(): void }>
      const scheduleWake = (): void => {
        if (wakeTimer) return
        if (mode === 'drive') {
          const deadline = player.nextDrawAt
          if (deadline === undefined) return
          wakeTimer = setTimeout(() => {
            wakeTimer = undefined
            player.refresh(performance.now())
            if (player.nextDrawAt !== undefined) scheduleWake()
          }, Math.max(0, Math.ceil(deadline - performance.now())))
        } else {
          wakeTimer = setTimeout(() => {
            wakeTimer = undefined
            if (player.refresh(performance.now())) scheduleWake()
          }, 16)
        }
      }

      const wsAdapter = (wsUrl: string, protocols: string[]): PlayerSocket => {
        const ws = new WebSocket(wsUrl, protocols, { perMessageDeflate: false })
        ws.binaryType = 'arraybuffer'
        const adapter: PlayerSocket = {
          binaryType: 'arraybuffer',
          get readyState() {
            return ws.readyState
          },
          send: (data) => ws.send(data),
          close: (code) => {
            try { ws.close(code) } catch {}
          },
          onopen: null,
          onmessage: null,
          onclose: null,
          onerror: null
        }
        ws.on('open', () => adapter.onopen?.())
        ws.on('message', (data, isBinary) => {
          if (!isBinary) return
          const buf = Array.isArray(data)
            ? Buffer.concat(data)
            : data instanceof ArrayBuffer
              ? data
              : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
          if (buf.byteLength >= HEADER_SIZE && new Uint8Array(buf)[5] === MESSAGE_TYPES.frame) {
            const parsed = parseFrame(buf)
            frameMeta.set(parsed.sequence, { captureUs: parsed.timestamp, arrivedMs: performance.now() })
          }
          adapter.onmessage?.({ data: buf })
        })
        ws.on('close', (code) => adapter.onclose?.({ code }))
        ws.on('error', () => adapter.onerror?.())
        return adapter
      }

      let live = false
      player = new StreamPlayer<{ timestamp: number; close(): void }>(
        url,
        {
          socket: wsAdapter,
          decoder: (init) => ({
            configure: () => undefined,
            decode: (chunk) => {
              setTimeout(() => init.output({ timestamp: chunk.timestamp, close: () => undefined }), 1)
            },
            close: () => undefined
          }),
          supported: async () => true,
          now: () => performance.now(),
          wake: scheduleWake
        },
        {
          drawn: () => {
            live = true
          },
          closed: () => undefined
        },
        mode === 'drive'
      )

      try {
        player.show({
          draw: (frame) => {
            const meta = frameMeta.get(frame.timestamp)
            if (meta) {
              frameMeta.delete(frame.timestamp)
              if (recording) {
                const nowPerf = performance.now()
                capToDrawMs.push(Math.max(0, (nowUs() - meta.captureUs) / 1000))
                waitMs.push(Math.max(0, nowPerf - meta.arrivedMs))
                if (lastDrawAt) drawDts.push(nowPerf - lastDrawAt)
                lastDrawAt = nowPerf
                drawnInWindow++
              }
            }
          }
        })

        await waitFor(() => live, 8_000)
        await sleep(1_500)
        const getDropped = (): number => ((player as unknown as { dropped?: number }).dropped ?? 0)
        droppedBefore = getDropped()
        recording = true
        const tStart = performance.now()

        const inputLats: number[] = []
        if (mode === 'drive') {
          const w = browser.wm?.screen.width ?? 1280
          const h = browser.wm?.screen.height ?? 800
          const probes = 20
          const stepMs = Math.max(80, Math.floor((secs * 1000) / probes))
          for (let i = 0; i < probes; i++) {
            const targetX = 160 + ((i * 47) % (w - 320))
            const targetY = 120 + ((i * 31) % (h - 240))
            const tIn = performance.now()
            player.input({ type: 'pointerMove', x: targetX / w, y: targetY / h })
            const hit = await waitFor(async () => {
              const pt = await queryX11Pointer(xclient!)
              return Math.abs(pt.x - targetX) <= 3 && Math.abs(pt.y - targetY) <= 3
            }, 800, 2)
            if (hit) inputLats.push(performance.now() - tIn)
            const left = tStart + (i + 1) * stepMs - performance.now()
            if (left > 0) await sleep(left)
          }
        } else {
          await sleep(secs * 1000)
        }

        const elapsedS = (performance.now() - tStart) / 1000
        recording = false
        const dropped = getDropped() - droppedBefore

        return {
          scenario,
          mode,
          fps: Number((drawnInWindow / elapsedS).toFixed(1)),
          drawn: drawnInWindow,
          dropped,
          capToDrawP50Ms: Number(percentile(capToDrawMs, 0.5).toFixed(1)),
          capToDrawP95Ms: Number(percentile(capToDrawMs, 0.95).toFixed(1)),
          waitP50Ms: Number(percentile(waitMs, 0.5).toFixed(1)),
          waitP95Ms: Number(percentile(waitMs, 0.95).toFixed(1)),
          jitterDevMs: Number((percentile(drawDts, 0.95) - percentile(drawDts, 0.5)).toFixed(1)),
          inputP50Ms: inputLats.length ? Number(percentile(inputLats, 0.5).toFixed(1)) : null,
          inputP95Ms: inputLats.length ? Number(percentile(inputLats, 0.95).toFixed(1)) : null
        }
      } finally {
        clearTimeout(wakeTimer)
        player.close()
        relay.close(stream)
        await sleep(150)
      }
    }

    rows.push(await runScenario('box-loopback', 'drive', directPort))
    const p8 = await startShapedTcpProxy(directPort, 8000, 25)
    try {
      rows.push(await runScenario('box-relay-8M/50ms', 'drive', p8.port))
    } finally {
      p8.close()
    }
    const p5 = await startShapedTcpProxy(directPort, 5000, 30)
    try {
      rows.push(await runScenario('box-relay-5M/60ms', 'watch', p5.port))
    } finally {
      p5.close()
    }
    const pj = await startJitterWsProxy(directPort, 25, [60, 100, 80, 100])
    try {
      rows.push(await runScenario('box-relay-jitter', 'drive', pj.port))
      rows.push(await runScenario('box-relay-jitter', 'watch', pj.port))
    } finally {
      await pj.close()
    }
  } finally {
    xclient?.close()
    sockets.close()
    relay.shutdown()
    await engines.stopAll().catch(() => {})
    stage.close()
    await browser.stop().catch(() => {})
    await new Promise<void>((r) => (http.closeAllConnections(), http.close(() => r())))
    await new Promise<void>((r) => (site.closeAllConnections(), site.close(() => r())))
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
  return rows
}

async function main() {
  const sha = (() => {
    try {
      return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim()
    } catch {
      return 'unknown'
    }
  })()
  if (process.argv.includes('--smooth')) {
    const secs = Number(arg('secs', '4'))
    const realIdx = process.argv.indexOf('--real-box')
    const toolsDir = realIdx > 0 ? process.argv[realIdx + 1]! : (process.env.TEMP_CODE_TEST_VIDEO_TOOLS ?? '/srv/agents/temp-code-data')
    console.error(`[bench ${sha}] running --smooth (${secs}s/scenario on real Xorg + Chromium + relay-engine)...`)
    const rows = await benchSmoothRealBox(secs, toolsDir)
    console.log(`\n=== Real box smooth & shaped-relay benchmark (git ${sha}, ${secs}s/scenario; capture -> presenter draw, 1 ms stub decoder, no canvas paint) ===`)
    console.log('Scenario           | Mode  |   FPS | Drawn | Drop | Cap->Draw p50/95 | Wait p50/p95 ms | JitterDev | Input p50/p95 ms')
    console.log('-------------------+-------+-------+-------+------+------------------+-----------------+-----------+-----------------')
    for (const r of rows) {
      const cap = `${r.capToDrawP50Ms.toFixed(1)} / ${r.capToDrawP95Ms.toFixed(1)}`
      const wait = `${r.waitP50Ms.toFixed(1)} / ${r.waitP95Ms.toFixed(1)}`
      const inp = r.inputP50Ms !== null && r.inputP95Ms !== null ? `${r.inputP50Ms.toFixed(1)} / ${r.inputP95Ms.toFixed(1)}` : '—'
      console.log(
        `${r.scenario.padEnd(18)} | ${r.mode.padEnd(5)} | ${r.fps.toFixed(1).padStart(5)} | ${String(r.drawn).padStart(5)} | ${String(r.dropped).padStart(4)} | ${cap.padStart(16)} | ${wait.padStart(15)} | ${`${r.jitterDevMs.toFixed(1)} ms`.padStart(9)} | ${inp.padStart(16)}`
      )
    }
    if (JSON_OUT) {
      writeFileSync(JSON_OUT, JSON.stringify({ sha, secs, rows }, null, 2))
      console.log(`\nWrote ${JSON_OUT}`)
    }
    return
  }
  if (!process.argv.includes('--takeover')) {
    console.error('Usage: bun scripts/e2e-screens-bench.ts --takeover [--presses 200] [--only screen|vm|box|desktop|real-box] | --smooth [--secs 4] [--real-box <dataDir>] [--json path]')
    process.exit(2)
  }
  const onlyIdx = process.argv.indexOf('--only')
  const only = onlyIdx > 0 ? process.argv[onlyIdx + 1] : null
  const results: PressStats[] = []
  const kinds = only === 'real-box' ? [] : only ? ([only] as ('screen' | 'vm' | 'box' | 'desktop')[]) : (['screen', 'vm', 'box', 'desktop'] as const)
  for (const kind of kinds) {
    console.error(`[bench ${sha}] running ${kind}...`)
    const res =
      kind === 'screen'
        ? await benchWholeScreen(PRESSES)
        : kind === 'vm'
          ? await benchBoxHosted('vm', PRESSES)
          : kind === 'box'
            ? await benchBoxHosted('box-browser', PRESSES)
            : await benchDesktopBrowser(PRESSES)
    results.push(res)
    console.error(`[bench ${sha}] ${res.kind}: ${res.succeeded}/${res.presses} (${res.successRatePct}%) btnRevert=${res.buttonReverts}`)
  }
  const realIdx = process.argv.indexOf('--real-box')
  const toolsDir = realIdx > 0 ? process.argv[realIdx + 1]! : process.env.TEMP_CODE_TEST_VIDEO_TOOLS ?? '/srv/agents/temp-code-data'
  if ((!only || only === 'real-box') && (realIdx > 0 || videoToolsAt(toolsDir))) {
    const realPresses = PRESSES
    console.error(`[bench ${sha}] running real-box-engine (${realPresses} presses against real Xorg + relay-engine)...`)
    const realRes = await benchRealBoxEngine(realPresses, toolsDir)
    if (realRes) {
      results.push(realRes)
      console.error(`[bench ${sha}] ${realRes.kind}: ${realRes.succeeded}/${realRes.presses} (${realRes.successRatePct}%) btnRevert=${realRes.buttonReverts}`)
    }
  }
  console.log(`\n=== Take over reliability benchmark (git ${sha}, stack=${HAS_TAKEOVER_SM ? 'takeOver-sm' : 'v1.0.541'}, faults=${CLEAN ? '0% (clean)' : '3-4% peer blips'}) ===`)
  console.log('Kind                                  | Success     | Rate   | BtnRev | Revert | Killed | NoInput | AgtRun | RpcErr | p50ms | p95ms')
  console.log('--------------------------------------+-------------+--------+--------+--------+--------+---------+--------+--------+-------+------')
  for (const r of results) {
    console.log(
      `${r.kind.padEnd(37)} | ${String(r.succeeded).padStart(4)}/${String(r.presses).padEnd(6)} | ${`${r.successRatePct}%`.padStart(6)} | ${String(r.buttonReverts).padStart(6)} | ${String(r.silentReverts).padStart(6)} | ${String(r.streamStoppedOrKilled).padStart(6)} | ${String(r.inputNeverArrived).padStart(7)} | ${String(r.agentNotStopped).padStart(6)} | ${String(r.rpcErrors).padStart(6)} | ${String(r.p50Ms).padStart(5)} | ${String(r.p95Ms).padStart(5)}`
    )
  }
  const walls = await checkWalls()
  console.log(`\nWalls check: ${walls.every((w) => w.ok) ? 'PASS' : 'FAIL'} (${walls.map((w) => `${w.name}=${w.ok ? 'ok' : 'FAIL'}`).join(', ')})`)
  if (JSON_OUT) {
    writeFileSync(JSON_OUT, JSON.stringify({ sha, stack: HAS_TAKEOVER_SM ? 'takeOver-sm' : 'v1.0.541', clean: CLEAN, presses: PRESSES, results, walls }, null, 2))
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
