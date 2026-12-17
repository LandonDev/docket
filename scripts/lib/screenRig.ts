/**
 * A Mac's whole screen across a link, for `scripts/e2e-video-viewer.ts --screen`: the box and the Mac as two hosts in
 * this process, as src/main/server/video/screen.test.ts has them, with the real tc-computer in place of the fake
 * service. "The Mac" is `ScreenVideo` over the real service (`capture.screen.start`, the main display, the pointer
 * drawn in), its Take over judge and the `VideoPublisher` that dials the box; "the box" is a loopback listener with
 * the real `RemoteAuth` (its own database under the proof's folder), relay, tickets, `VideoPublishing` and
 * `ScreenWheel`. A remote key named "MacBook Pro" asks `video.open { threadId: key, computer: key }` as a window on
 * his other computer does. Watch only: the wheel refuses every Take over, and nothing here posts input.
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { Principal } from '../../src/shared/capabilities'
import { VIDEO_PUBLISH_PATH } from '../../src/shared/contract-videopublish'
import { MESSAGE_TYPES, messageType } from '../../src/shared/video/nsl1'
import { screenKey } from '../../src/shared/video/screen'
import { ComputerService } from '../../src/main/server/computer/service'
import { ComputerSessions } from '../../src/main/server/computer/sessions'
import { ScreenDrive, ScreenVideo } from '../../src/main/server/computer/screenVideo'
import { setSessionTierGate, REFUSE_SESSION_TIER } from '../../src/main/server/computer/tierGate'
import { openDb } from '../../src/main/server/db'
import { RemoteAuth } from '../../src/main/server/remote/auth'
import { VideoPublishing } from '../../src/main/server/video/published'
import { VideoPublisher } from '../../src/main/server/video/publisher'
import { VideoRelay } from '../../src/main/server/video/relay'
import { VideoRpc } from '../../src/main/server/video/rpc'
import { ScreenWheel } from '../../src/main/server/video/screenWheel'
import { VideoSockets, refuseVideoUpgrade } from '../../src/main/server/video/sockets'
import { buildTcComputer } from './tcComputerBuild'
import { computerProofPolicy } from './computerProofGate'
import { COMPUTER_PROOF_ENV } from './computerProofProcesses'

const MAC_ENV = 'proof-mac'
const BOX_ENV = 'proof-box'
export const SCREEN_PROOF_KEY = screenKey(MAC_ENV)

export interface ScreenRig {
  port: number
  /** `video.open` of the Mac's screen from his other computer, through the box */
  open(maxEdge: number): Promise<{ stream: string; width: number; height: number; url: string }>
  /** the relay's streams on the box: scope and group */
  streams(): { scope: string; group: string | null }[]
  /** the sign on the Mac: who watches, and whether it is the whole screen */
  watchers(): { name: string; screen?: boolean; driving?: boolean }[]
  /** the frames the service sent, as the box saw them pass the Mac's feed (epoch ms) */
  frames: number[]
  /** his Stop on the Mac: every stream ends */
  stopOnMac(): void
  serve(name: string, type: string, body: string | Buffer): void
  close(): Promise<void>
}

export async function startScreenRig(opts: { root: string; work: string; trace: string }): Promise<ScreenRig> {
  const { root, work, trace } = opts
  const log = (line: string): void => appendFileSync(trace, `${new Date().toISOString()} ${line}\n`)
  const build = buildTcComputer({ root, require: true })
  log(`tc-computer: ${build.built ? `built in ${build.ms} ms` : build.skipped}`)
  const bin = join(root, 'resources/native/tc-computer')
  const grants = JSON.parse(execFileSync(bin, ['permissions'], { encoding: 'utf8' })) as { accessibility: boolean; screenRecording: boolean }
  if (!grants.screenRecording) throw new Error(`the screen proof needs Screen Recording for the session holder (${JSON.stringify(grants)}); it asks for none`)
  const policy = computerProofPolicy(false, grants)

  // ── the Mac: its service, its screen, its Take over judge, and the publisher ──
  const service = new ComputerService({
    dataDir: join(work, 'mac'),
    env: { ...process.env, ...COMPUTER_PROOF_ENV, TEMP_CODE_COMPUTER_TRACE: '1' },
    trace: true,
    bin: () => bin,
    log: (line) => {
      if (!/ [→←] /.test(line)) log(line)
    }
  })
  setSessionTierGate(REFUSE_SESSION_TIER)
  const settings = new Map<string, string>(policy.settings)
  const sessions = new ComputerSessions({
    service,
    registry: { get: () => null, requestApproval: async () => true, awayFor: () => false },
    store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)), settingsWithPrefix: (p) => new Map([...settings].filter(([k]) => k.startsWith(p))) },
    dataDir: join(work, 'mac'),
    landing: (id) => join(work, 'landing', id),
    resolveApp: () => null,
    log
  })
  // watch only: no Take over holds here, whatever asks
  const drive = new ScreenDrive({ name: () => 'Proof Mac', locked: () => false, idleS: () => 0, allowWhileHere: () => false, watch: () => true })
  const screen = new ScreenVideo({ service, sessions, remote: () => true, envId: MAC_ENV, drive, log })
  let port = 0
  const publisher = new VideoPublisher({
    remote: () => true,
    watch: () => true,
    source: screen,
    drive,
    urlOf: (envId) => (envId === BOX_ENV ? `ws://127.0.0.1:${port}/ws` : null),
    link: () => null,
    log
  })

  // ── the box ──
  const db = openDb(join(work, 'box', 'app.db'))
  const auth = new RemoteAuth(db, { resolveHost: async () => [] })
  const relay = new VideoRelay()
  const rpc = new VideoRpc(relay, auth, () => false, { kindOfKey: () => ({ kind: 'giver' }) })
  const sockets = new VideoSockets(relay, auth)
  const frames: number[] = []
  const publishing = new VideoPublishing({
    auth,
    call: async (_mac, args) => publisher.publish(BOX_ENV, args),
    macOf: () => null,
    kindOf: () => 'own',
    joinMs: 5_000
  })
  const wheel = new ScreenWheel({
    call: async () => {
      throw new Error('the screen proof is watch only')
    },
    relay
  })
  const pages = new Map<string, { type: string; body: string | Buffer }>()
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const page = pages.get((req.url ?? '').split('?')[0].replace(/^\/page\//, ''))
    if (!page) return void res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': page.type, 'Cache-Control': 'no-store' }).end(page.body)
  })
  server.on('upgrade', (req, socket, head) => {
    const path = (req.url ?? '').split('?')[0]
    const refused = path.startsWith(VIDEO_PUBLISH_PATH) ? publishing.upgrade(req, socket, head) : sockets.upgrade(req, socket, head, 'remote')
    if (refused !== null) refuseVideoUpgrade(socket, refused)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port

  // the frames as the Mac's service sends them, counted where they leave it
  const conn = await service.connection()
  if (!conn.video || !conn.features.has('screen')) throw new Error(`the service has no whole-screen video (video ${conn.video}, features ${[...conn.features].join(', ')})`)
  conn.onBytes((_stream, message) => {
    if (messageType(message) === MESSAGE_TYPES.frame) frames.push(Date.now())
  })

  // ── his other Mac's window: a key that may watch ──
  const created = await auth.createKey({ name: 'MacBook Pro', audience: 'client', caps: ['read', 'approve'], createdBy: 'local' })
  const desk = (await auth.verifyToken(created.token)) as Principal & { kind: 'remote' }
  const me = { principal: desk, connection: {}, connectionId: 'proof-desk' }

  return {
    get port() {
      return port
    },
    frames,
    async open(maxEdge) {
      const answer = await rpc.open({ threadId: SCREEN_PROOF_KEY, computer: SCREEN_PROOF_KEY, maxEdge }, me, (ask) => wheel.open(MAC_ENV, ask, publishing))
      if (!answer.ok) throw new Error(`video.open refused: ${answer.reason}`)
      return { stream: answer.stream, width: answer.width, height: answer.height, url: `ws://127.0.0.1:${port}/video/${answer.stream}?ticket=${answer.ticket}` }
    },
    streams: () => relay.list().map((s) => ({ scope: s.scope, group: s.group })),
    watchers: () => publisher.watchers(),
    stopOnMac: () => publisher.stop(),
    serve: (name, type, body) => void pages.set(name, { type, body }),
    async close() {
      publisher.closeAll()
      publishing.close()
      sockets.close()
      relay.shutdown()
      await new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r())))
      await service.close().catch(() => undefined)
      db.close()
    }
  }
}
