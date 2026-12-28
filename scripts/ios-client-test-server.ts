/**
 * A real temp-code server for the iOS client's live tests (bun run
 * ios:test:client, scripts/ios-client-test.ts). Boots on a temp database
 * with the fixed-port listener on an ephemeral port, as scripts/e2e-remote.ts
 * does, seeds a workspace, a project and two threads (one with a tool output
 * past the remote profile's body line), makes one read-only app key, and
 * prints ONE JSON line on stdout with what the Swift tests need. The key is
 * in that line and nowhere else: the runner moves it into the test process
 * environment and never logs it.
 *
 * A second loopback http server is the tests' control panel:
 *   GET  /state                 → { sockets: [{ keyId, extensions }], clockOffsetMs }
 *   POST /pairing               → { link } a fresh pairing link for a key that may act (the glass set pairs late)
 *   POST /drop                  → terminates every live remote socket (a dropped link)
 *   POST /append { sessionId, count, big? }  → appends rows to a thread; answers { appended }
 *   POST /clock  { offsetMs }   → shifts the auth clock (31_000 expires every ticket)
 *   POST /revoke { keyId }      → revokes a key (the listener closes its sockets with 4001)
 *   POST /key                   → { keyId, key } a fresh read key, for a test that revokes one
 *   GET  /actions               → { actions: [{ kind, sessionId, at, … }] } the sends, stops, approvals,
 *                                 answers, creates, renames, archives and pins the stubs recorded
 *   POST /actions/clear         → forgets them
 *   POST /finish { sessionId, text? }  → ends a simulated turn: the reply, turn-complete, idle (and stops a /stream)
 *   POST /stream { sessionId?, cps?, seconds?, seed?, markup?, frames?, rows?, hold?, intervalMs?, asClaude? }  → plays a bursty
 *                                 streaming turn with a growing Edit and live edits into ios-streaming; 409 while
 *                                 one runs. `frames` ends the answer after that many deltas (no Edit), `rows` after
 *                                 that many rows; `hold` leaves the turn open; `intervalMs` paces the deltas (7);
 *                                 `asClaude` numbers the blocks as hosts up to 1.0.574 did for Claude: the thought and
 *                                 the reply in one message, the reply's pieces block 1 and its whole row block 0
 *   POST /video { thread, window? } → a live video source for that thread: `video.open` answers a stream that plays
 *                                 the box engine's recorded frames (fixtures/ios-test-server/box-stream.nsl1) at about
 *                                 120 a second, round and round, each pass a new generation; and `computer.sessions`
 *                                 lists the thread as driven in the box's browser as `browser:<thread>`, which
 *                                 `computer.drive` takes over: then `video.open` with `drive` answers a drive stream,
 *                                 and his input and pastes are counted. GET /video → { sent, acks, open, opened,
 *                                 inputs, pastes, driver }
 *   POST /video/driver { driver } → hands the page to `owner` or back to `agent`, as computer.drive does
 *   POST /quiet                 → stops the load and a stream that still plays (its turn ends: turn-complete, idle)
 *   POST /load { seconds, children? }  → the host's other traffic for that long (the perf fixtures, TC_TEST_PERF_SEEDS=1):
 *                                 metas at 10 a second on 12 sessions outside the perf project, events at 20 a second
 *                                 into 6 of them, one status flip in the perf project's sibling, and with `children`
 *                                 a stream into each of the perf master's 8 children
 *   POST /scenario { sessionId? }  → plays the no-jerk timeline (scripts/lib/soakScenarios.ts) as host events on a
 *                                chat at real speed, one at a time; answers { started, ms } (POST /finish stops it)
 *   POST /ask { sessionId, kind: 'approval' | 'question' | 'run-skip' }  → a fresh card on a thread, which waits
 *        (run-skip: a computer step held for the Mac, Run now and Skip)
 *   POST /push { frame }        → writes any push frame to every remote socket (a push with no
 *                                 machinery behind it here: macBridge.held, boot-resume, accounts)
 *   POST /batch-log { masterId, lines }  → appends lines to the master's running shell step (a streaming console)
 *   POST /notes { sessionId, text }      → writes a thread's notes.md (the `notes` push follows)
 *   POST /night-seen            → puts his seen mark on "Ship the offline mode" back at eight hours ago (the board
 *                                 set, before each launch: the phone's own look moves it)
 *   POST /night-live { sessionId?, text?, shift? }  → a change that arrives by itself while the board is open (the
 *                                 board set's motion proof): `text` is posted as that thread's status through
 *                                 post_status's own path (the master's when no thread is named: the head's new
 *                                 update); `shift` adds minutes to that thread's seeded finish, which its next
 *                                 digest carries (post a status with it, and its row's "Done by" moves)
 *   POST /night-summary { mode?, line?, afterMs?, waitMs? }  → how "Ship the offline mode" answers Summarize from now
 *                                 on (the board set; no model runs here, so this plays the master, and only once
 *                                 this is called): `answer` posts `line` as the summary `afterMs` after the press
 *                                 (4,000), through post_status's own path with the order's id; `silent` posts
 *                                 nothing and ends the host's wait `waitMs` after the press (60,000) in place of
 *                                 its three minutes; the press's own answer still says three, so the phone hears
 *                                 the shorter wait at its next read of the timeline (its renewal, inside 45 s) and
 *                                 reads again just after it ends: a `waitMs` under a minute may end before that
 *                                 read; `refuse` pauses the master, so the host refuses the press in its own
 *                                 words, until another mode resumes it
 *   POST /work-held { rows }   → writes held acts into the hold as it writes them (milestone 46's work set; a row's
 *                                 `outcomeUnknown: true` marks a failed send that may have gone);
 *                                 `forms` and `dashboards` write the rows behind a form's and a dashboard's item, and
 *                                 `tools: { ffmpeg: <dir> }` links that dir's ffmpeg and ffprobe in as the conversion tool (milestone 47);
 *                                 `tools: { libreoffice, pythonPptx }` link a deck's tools, `slidesOps` writes a deck's pending edits, and
 *                                 `docWrites` writes a .tcdoc through the Work service as docs_write does (TC_TEST_WORK_SERVICE=1; milestone 49)
 *   POST /work-tells { tells }  → writes tells into the digest's ledger, each waiting for the next digest (the digest set)
 *                                 `workTools: [{ sessionId, tool, args }]` runs Work tools as that thread's bridge runs them
 *                                 (`app.workCall` on this host's own socket with the thread's tokens), answering `{ ran }` (PF2's review seeds)
 *   POST /resources/remove { sessionId } → removes the thread's live resources; answers { results }
 *   POST /pad { inbox: 'healthy' | 'faults' }  → the pad set's Inbox (scripts/lib/ios-pad-seeds.ts): faults writes this
 *                                 host's own GitHub faults (unreachable, a read error per repository), healthy the
 *                                 seeded snapshot back; the startup snapshot is healthy either way
 *   POST /presence { environmentId, screen?, power? }  → flips a relayed host's screen or power (the relay seed)
 *   POST /second/stop           → stops the second host for good (the masters set's host out of reach)
 *   POST /hold { seconds }      → the host goes down for that long: every remote socket dropped and every
 *                                 upgrade refused until it ends (a draft opened while its host is away)
 *   POST /quit                  → closes everything
 *   POST /work-service/restart  → the in-process Work service ends and its supervisor starts it again
 *
 * TC_TEST_WORK_SERVICE=1 runs the Work service in this process (the work set: history and a form's answers
 * call it), as the app's utility process would; its hosted pages are not served.
 *
 * TC_TEST_PAD_SEEDS=1 (the pad set, scripts/ios-sim-proof-local.ts) adds what only that set's rows need: a second
 * turn of edits on "Why does the gateway refuse http for Codex?" (scripts/lib/ios-pad-seeds.ts). Every other set
 * runs without it, so their seeds are as they were.
 *
 * No provider CLI runs under this server (TC_TEST_NO_HARNESS, on unless set to 0; scripts/lib/noHarness.ts):
 * every built-in driver starts an idle in-process handle, no warm harness or catalog probe starts, and any other
 * start of `claude`, `codex`, `muse` and the rest is refused. Every set reads only what the seeds and the control
 * panel write. TC_TEST_NO_HARNESS=0 boots a real CLI behind each seeded thread, several GiB together, each with
 * the machine's MCP servers and, through a gateway with no saved account, the machine's own login.
 *
 * The seeds of the 2026-10-21/22 features (a master's batch mid-run, the
 * queued and stopped rows, a paused master, the project plan, notes, the
 * host's own rows, resources, a pinned account, a cross-host child, media,
 * a note for notes.search) come from scripts/lib/ios-seeds.ts; every id is
 * a key of the JSON line's `threads` map, which the runner exports as
 * TC_TEST_THREAD_<KEY>. The main host gets a fake MacDevices (two
 * simulators, one paired iPhone, Xcode-26, load 3.2 of 8) through
 * startServer's `devices` option, so host.devices answers on Linux.
 * scripts/ios-client-test-server.test.ts
 * checks every seeded id is used once.
 *
 * The relay seed (remote/relayLoopback.ts): four fake hosts reachable through
 * this server, one per state (Studio Mac available, Mac mini locked, MacBook
 * Air asleep and iMac unreachable since five minutes ago), listed in the JSON line as
 * `relayHosts`. A lane to the available or locked host
 * (`/ws?ticket=…&host=<id>`) lists this server's own seeded threads under
 * that host's id; the asleep one answers `unavailable: the Mac is asleep`;
 * the unreachable one is refused 503.
 * TC_TEST_NO_RELAY=1 (the work set) seeds none: each would serve this server's Work again.
 */
// First: decides TC_TEST_NO_HARNESS and fences provider CLIs before any server module loads.
import { idleDrivers, noHarness } from './lib/noHarness'
import { createServer, request as httpRequest, Server as HttpServer } from 'node:http'
import { execFileSync, fork, spawn, type Serializable } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { deflateSync } from 'node:zlib'
import { configure } from 'aliax-core'
import { startServer } from '../src/main/server/index'
import { asOwner, ownerKey } from './lib/ownerKey'
import { attachmentDir } from '../src/main/server/attachmentDir'
import { looksRowKey, type Look, type LookNote, type ThreadLooks } from '../src/shared/looks'
import { FABLE_FALLBACK_SETTING, LIMIT_RESUME_SETTING } from '../src/main/server/sessions'
import { appPostStatus, bridgeMcpConfig } from '../src/main/server/apptools'
import { freshRow } from '../src/main/server/batch'
import { FEED_SEEN_PREFIX } from '../src/main/server/batchTimeline'
import { SUMMARY_ASK_PREFIX } from '../src/main/server/statusSummary'
import { etas as hostEtas } from '../src/main/server/eta/host'
import { gateQueue } from '../src/main/server/gateQueue'
import { runPlans } from '../src/main/server/runPlan'
import { Sisters } from '../src/main/server/sister/open'
import { moveCause } from '../src/shared/etaWords'
import { runPhrase } from '../src/shared/runWords'
import type { AgentEta, BatchEta, ThreadEta } from '../src/shared/contract-eta'
import type { SessionMeta } from '../src/shared/events'
import type { ExecBrokerLink } from '../src/main/server/execBroker'
import { brokerPort, type BrokerPortLike } from '../src/main/server/execBrokerWire'
import { failAnswers } from '../src/main/server/answerSeams'
import { BUILT_IN_DRIVERS } from '../src/main/server/drivers'
import { emitLiveEdit } from '../src/main/server/livediff'
import { playScenarios, scenarioLength, uniqueScenarioIds } from './lib/soakScenarios'
import { MacDevices } from '../src/main/server/devices/hostDevices'
import { loadEnvironmentId } from '../src/main/server/remote/environment'
import { mediaUrl, serveMedia } from '../src/main/server/media'
import { projectPlanPathFor } from '../src/shared/projectPlan'
import { composeForward } from '../src/shared/forward'
import { injectHtmlRenderBootstrap } from '../src/shared/htmlRender'
import type { AccountsSnapshot } from '../src/shared/accounts'
import {
  batchRowMidRun,
  fakeMacDevicesDeps,
  notesFive,
  notesTwo,
  runSkipAsk,
  withShellLog,
  computerAwayRows,
  computerConfirmRows,
  computerHeldRows,
  answer,
  edit,
  read,
  shell,
  status,
  think,
  todos
} from './lib/ios-seeds'
import { CONFIG_LOADER, DARK_MODE, ORCHESTRATION, SLOW_QUERY, gatewayEditRows, isPadInbox, padInbox } from './lib/ios-pad-seeds'
import type { GithubInboxRepo } from '../src/shared/contract-github'
import { openDb, Store } from '../src/main/server/db'
import { DatabaseSync } from 'node:sqlite'
import { runAddonChild } from '../src/main/server/addons/addonChild'
import type { AddonWireMessage } from '../src/main/server/addons/addonWire'
import { wirePair } from '../src/main/server/addons/testWire'
import { heldLine } from '../src/main/server/work/outbox/words'
import { RunningBook } from '../src/main/server/running/book'
import type { RunningThing } from '../src/shared/running'
import { DigestStore } from '../src/main/server/work/digest/store'
import type { TellGroup, TellOpen } from '../src/shared/work/tell'
import { bridgeMcpConfig } from '../src/main/server/apptools'
import { serviceSeamsFor } from '../src/main/server/work/service/ctx'
import { servicePaths } from '../src/main/server/work/service/config'
import { startWorkService, type RunningService } from '../src/main/server/work/service/serve'
import type { ServiceChild } from '../src/main/server/work/service/supervisor'
import type { FromService, ToService } from '../src/main/server/work/service/wire'
import { FILES_FOLDER, FILES_THREAD, FILES_THREAD_TITLE, trailRows, writeTrailFiles } from './lib/ios-files-seeds'
import { PERF_CHILDREN, PERF_LOAD, PERF_SIBLING, PERF_THREADS, perfThread } from './lib/ios-perf-seeds'

// A proof set pairs some of these codes late: the features set pairs the
// second host after a Release compile, a Debug build and forty shots, past a
// code's ten-minute default. Two hours outlasts any set.
const PROOF_PAIRING_TTL_MS = 2 * 60 * 60_000
import { ENVIRONMENTS_PREFIX } from '../src/main/server/remote/environments'
import type { MacBridgeRequest } from '../src/shared/contract-macbridge'
import type { AgentEvent, FailureKind } from '../src/shared/events'
import type { GithubInboxItem } from '../src/shared/contract-github'
import type { ReviewNotice } from '../src/shared/review'
import { DEFAULT_PLAN_SETTINGS } from '../src/shared/plans'
import { DEFAULT_REVIEW_SETTINGS } from '../src/shared/review'
import { startLoopbackHosts } from '../src/main/server/remote/relayLoopback'
import { LoopFeed, recordedMessages } from './lib/videoLoopFeed'
import type { ComputerSessionRow } from '../src/shared/contract-computer'
import { configureComputerDrive, type ComputerDriver } from '../src/main/server/computer/drive'
import { FABLE_FALLBACK_MODEL } from '../src/shared/limitResume'

// `POST /hold`: while it lasts, every WebSocket upgrade on any listener of
// this process is refused at the socket (the listener's own handler never
// sees it), so a client reads the host as down and retries on its backoff.
let holdUpgradesUntil = 0
const emitServer = HttpServer.prototype.emit
HttpServer.prototype.emit = function (this: HttpServer, event: string | symbol, ...args: unknown[]): boolean {
  if (event === 'upgrade' && Date.now() < holdUpgradesUntil) {
    ;(args[1] as { destroy(): void }).destroy()
    return true
  }
  return emitServer.call(this, event, ...args)
} as typeof HttpServer.prototype.emit

const root = mkdtempSync(join(tmpdir(), 'tc-ios-client-'))
configure({
  dataDir: join(root, 'aliax'),
  fetch: async (url) => {
    throw new Error(`unexpected fetch ${url}`)
  },
  secrets: { mode: 'chromiumKey', keychainItem: 'Test Safe Storage' },
  appName: 'temp-code-e2e'
})
// The `/asset/file/*` mirror the phone loads attachments through: the media
// server alone (the Electron asset handler has no place under plain node),
// and `/asset/page/<sid>/<pid>.html`, the agent pages seeded under pagesDir.
const pagesDir = join(root, 'html-renders')
const assets = async (request: Request): Promise<Response> => {
  const url = new URL(request.url)
  if (url.host === 'file') return serveMedia(request)
  const page = url.host === 'page' ? /^\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)\.html$/.exec(url.pathname) : null
  if (!page) return new Response('not found', { status: 404 })
  try {
    return new Response(readFileSync(join(pagesDir, page[1]!, `${page[2]}.html`)), { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  } catch {
    return new Response('not found', { status: 404 })
  }
}
// ── a host's activity (iOS thread 21): what the host detail reads ───────
// A saved host "box" (admin caps, a route nobody answers: "not connected"
// on the sync lines, and the host the seeded Mac bridge calls belong to),
// written before boot so the peers read it with the rest. The deploy
// trigger directory holds a finished run (ref, 12 log lines, exit 0), so
// `host.deployStatus` is done and `host.log` has text.
export const SEED_BOX_ID = 'env_box_seed'
const dbPath = join(root, 'app.db')
{
  const db = openDb(dbPath)
  new Store(db).setSetting(
    `${ENVIRONMENTS_PREFIX}${SEED_BOX_ID}`,
    JSON.stringify({
      name: 'box',
      routes: [{ url: 'ws://127.0.0.1:9/ws', kind: 'lan' }],
      addedAt: Date.now() - 86_400_000,
      caps: ['read', 'operate', 'approve', 'admin'],
      keyName: 'the Mac',
      key: 'tc_seedbox.not-a-real-key'
    })
  )
  db.close()
}
const deployDir = join(root, 'deploy')
mkdirSync(deployDir, { recursive: true })
export const DEPLOY_LOG_LINES = 12
writeFileSync(join(deployDir, 'ref'), 'master\n')
writeFileSync(
  join(deployDir, 'log'),
  [
    'box-update: master requested',
    'stage 10: clone → /srv/agents/temp-code-builds/next',
    'stage 20: bun install --frozen-lockfile (node_modules hardlinked, bun.lock unchanged)',
    'stage 30: electron-vite build',
    'stage 40: trial boot on :7690',
    'stage 40: tc:ready in 2.1 s',
    'stage 50: snapshot /srv/agents/temp-code-data/app.db → VACUUM INTO',
    'stage 60: current → next',
    'stage 70: systemctl restart temp-code.service',
    'stage 80: service answered /api/hello in 4.3 s',
    'stage 85: launcher and library installed',
    'box-update: done (v1.0.312)'
  ].join('\n') + '\n'
)
writeFileSync(join(deployDir, 'exit'), '0\n')
process.env.TEMP_CODE_DEPLOY_DIR = deployDir
process.env.TEMP_CODE_E2E_SEED = '1'
// No CLI behind any thread unless TC_TEST_NO_HARNESS=0 asks for one (scripts/lib/noHarness.ts); the second host inherits it.
if (noHarness) idleDrivers(BUILT_IN_DRIVERS)
// The host's id is made in its data dir before the boot, so the fake devices gatherer can carry it.
const environmentId = loadEnvironmentId(root)
// Helper children from a small process of their own, as the app's host runs
// them (scripts/lib/ios-test-exec-broker.ts): in process, the guard's `ps`
// spawns held this loop for seconds at a time on a busy Mac.
const brokerEntry = process.env.TC_TEST_EXEC_BROKER
const spawnExecBroker = brokerEntry
  ? (): ExecBrokerLink => {
      const child = fork(brokerEntry, [], { serialization: 'advanced', stdio: ['ignore', 'ignore', 'inherit', 'ipc'], env: { ...process.env, TC_TEST_EXEC_MAIN_PID: String(process.pid) } })
      const port = {
        postMessage: (message: unknown) => void child.send(message as Serializable),
        on: (event: 'message' | 'close', fn: (e?: { data: unknown }) => void) =>
          event === 'message' ? child.on('message', (data) => fn({ data })) : child.on('disconnect', () => fn()),
        start: () => {},
        close: () => child.disconnect()
      } as unknown as BrokerPortLike
      return { wire: brokerPort(port), kill: () => void child.kill(), onExit: (fn) => void child.once('exit', (code) => fn(code)) }
    }
  : undefined
// Milestone 49: TC_TEST_WORK_SERVICE=1 runs the Work service in this process (the seam work/service/ctx.test.ts
// uses), where the app forks it as an Electron utility process, so the pillars that call it (history, a form's
// answers) answer under node. Its hosted pages are not built here: nothing hosted is served, unless
// TC_TEST_HOSTED_DIR names a built out/hosted (scripts/e2e-phone-hosted.ts opens the owner's hosted editor).
/** Ends the in-process Work service as a crash would (POST /work-service/restart): the supervisor starts it again. */
let restartWorkService: (() => Promise<void>) | null = null
if (process.env.TC_TEST_WORK_SERVICE === '1') {
  serviceSeamsFor.current = {
    hostedDir: process.env.TC_TEST_HOSTED_DIR || join(dirname(dbPath), 'hosted'),
    spawn: (): ServiceChild => {
      const onMessage: ((m: FromService) => void)[] = []
      const onExit: ((code: number | null) => void)[] = []
      const asked = new Map<number, (m: Extract<ToService, { t: 'jwt' }>) => void>()
      let running: RunningService | null = null
      let n = 0
      const emit = (m: FromService): void => queueMicrotask(() => onMessage.forEach((f) => f(m)))
      restartWorkService = async () => {
        const gone = running
        running = null
        await gone?.stop()
        onExit.forEach((f) => f(1))
      }
      return {
        post(m: ToService) {
          if (m.t === 'config')
            startWorkService(m.config, {
              jwt: () => new Promise((ok, bad) => (asked.set(++n, (a) => (a.jwt ? ok(a.jwt) : bad(new Error(a.error ?? 'no JWT')))), emit({ t: 'jwt?', id: n }))),
              log: (line) => emit({ t: 'log', line })
            }).then(
              (s) => ((running = s), emit({ t: 'ready', port: s.port })),
              (err: Error) => emit({ t: 'fault', message: err.stack ?? err.message })
            )
          else if (m.t === 'jwt') asked.get(m.id)?.(m)
          else if (m.t === 'links') running?.setLinks(m.links)
          else if (m.t === 'trusted') running?.setTrusted(m.trusted)
          else if (m.t === 'stop') void (running?.stop() ?? Promise.resolve()).then(() => (emit({ t: 'stopped' }), onExit.forEach((f) => f(0))))
        },
        onMessage: (f) => void onMessage.push(f),
        onExit: (f) => void onExit.push(f),
        kill: () => void running?.stop().catch(() => {})
      }
    }
  }
}
// TC_TEST_RUNNING_SEEDS=1: the billing thread runs a dev server and a build, and one command of it failed (the phone's
// sheet of a thread's things, ios/TempCode/Sources/Thread/ThreadThingsSheet.swift); every other thread runs nothing.
if (process.env.TC_TEST_RUNNING_SEEDS === '1') {
  const read = RunningBook.prototype.read
  RunningBook.prototype.read = async function (this: RunningBook, scope) {
    const report = await read.call(this, scope)
    const now = report.at
    const row = (id: string, kind: RunningThing['kind'], name: string, detail: RunningThing['detail'], minutes: number, more: Partial<RunningThing> = {}): RunningThing => ({
      id, kind, name, detail, threadId: 'ios-running', rootId: 'ios-running', threadTitle: 'Add the billing export', threadState: 'running', state: 'running',
      since: now - minutes * 60_000, cpu: 0.4, memory: 400_000_000, processes: 3, tail: true, taskId: id, stop: true, ...more
    })
    const things = scope && 'thread' in scope && scope.thread === 'ios-running' ? [
      row('seed-server', 'server', 'Vite dev server', { port: 5173, head: 'bun run dev' }, 42),
      row('seed-build', 'command', 'Build', { head: 'bun run build' }, 3),
      row('seed-types', 'command', 'Typecheck', { head: 'bun run typecheck' }, 9, { state: 'ended', stop: false, ended: { at: now - 2 * 60_000, how: 'failed', bad: true, reason: { kind: 'out-of-memory' } } })
    ] : []
    return { ...report, things }
  }
}

const server = await startServer(dbPath, {
  claimShim: false,
  remotePort: 0,
  ownerKey: ownerKey(),
  assets,
  spawnExecBroker,
  devices: new MacDevices(fakeMacDevicesDeps(environmentId, { session: (id) => (id === 'ios-resources' ? { title: 'Clean up after the simulator run', status: 'idle' } : null) })),
  // The work set (TC_TEST_ADDONS=1) runs its add-on: the add-on host's child in this process, as its own test runs it.
  ...(process.env.TC_TEST_ADDONS === '1'
    ? {
        spawnAddonHost: () => {
          const [main, other] = wirePair<AddonWireMessage>()
          runAddonChild(other, { watchMainMs: 0, exit: () => {} })
          return { wire: main, kill: () => {}, onExit: () => {} }
        }
      }
    : {})
})

// The video proof set's source (POST /video): the box engine's recorded frames as a live stream of a seeded thread,
// and that thread among the computers being driven, as the box's browser rows are.
const videoThreads = new Set<string>()
const videoRows: ComputerSessionRow[] = []
const videoRowListeners = new Set<() => void>()
const videoFeeds: LoopFeed[] = []
const videoPastes: string[] = []
let videoDriver: ComputerDriver = 'agent'
const videoMessages = existsSync(resolve(process.cwd(), 'scripts/fixtures/ios-test-server/box-stream.nsl1'))
  ? recordedMessages(resolve(process.cwd(), 'scripts/fixtures/ios-test-server/box-stream.nsl1'))
  : []
server.video.rpc.addSource({
  open: async (ask) => {
    if (!videoThreads.has(ask.thread) || !videoMessages.length) return null
    const feed = new LoopFeed(videoMessages)
    videoFeeds.push(feed)
    // the thread is its own pane here: its page is `browser:<thread>`
    const drive = ask.drive && videoDriver === 'owner'
    return { ok: true, feed, width: 1280, height: 800, fps: 120, scope: drive ? 'drive' : 'watch', group: ask.thread }
  },
  paste: async (_stream, text) => void videoPastes.push(text)
})
/** The page's wheel, as the box's browser hands it: the relay passes his input only while he is the driver, and the rows say who drives. */
function setVideoDriver(driver: ComputerDriver): void {
  videoDriver = driver
  for (const thread of videoThreads) server.video.relay.setDriver(thread, driver === 'owner')
  const now = Date.now()
  for (const row of videoRows) {
    if (driver === 'owner') {
      row.driver = 'owner'
      row.running = null
    } else {
      delete row.driver
      row.running = { tool: 'computer_act', words: 'Filling in the booking form', startedAt: now }
    }
  }
  for (const fn of videoRowListeners) fn()
}
server.computer.rpc.setBox({
  rows: () => videoRows,
  onRows: (fn) => (videoRowListeners.add(fn), () => void videoRowListeners.delete(fn)),
  stop: async () => false
})
if (!server.remote || server.remote.port === 0) throw new Error('the remote listener did not bind')
// No pass of the scheduler until the registry stubs below are in: a pass during the seeds ran the
// real startQueued on the queued seed, a real harness turn whose settle then woke the master into one.
const scheduler = server.registry.scheduler
const realSchedule = scheduler.schedule.bind(scheduler)
scheduler.schedule = () => {}

// ── the second host: the same project on another machine ───────────────
// Module-level state in the server (setMediaHost, the media tokens, the log
// sinks) means two startServer calls in one process would share it, so the
// second host is a child process of this script with TC_IOS_SECOND_HOST=1:
// its own temp root and database, a lighter seed, one read key and pairing.
// Both hosts' `ios-workspace` and its `ios-project` carry one link id each
// (what the Mac's linker stamps, src/main/server/remote/projectLinks.ts), so
// the phone folds the two copies into one workspace and one project row
// (ProjectPairs, HomeSections), and the cross-host child the primary's
// `ios-xhost` spawned lives here with the primary's thread as its parent
// (the way the Mac runs a box thread's subagent).
const gitInit = (dir: string): void => {
  execFileSync('git', ['-C', dir, 'init', '-q'])
  execFileSync('git', ['-C', dir, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.com', 'commit', '-q', '--allow-empty', '-m', 'init'])
}
const workspaceDir = (prefix: string): string => {
  const dir = join(mkdtempSync(join(tmpdir(), prefix)), 'ios-workspace')
  mkdirSync(dir)
  return dir
}
export const THREAD_CROSS_HOST = 'ios-xhost'
export const THREAD_CROSS_HOST_CHILD = 'ios-xhost-child'
export const WORKSPACE_LINK_ID = 'wl_iosTestWorkspace0000'
export const PROJECT_LINK_ID = 'pl_iosTestProject000000'
if (process.env.TC_IOS_SECOND_HOST === '1') {
  const secondRepo = workspaceDir('tc-ios-client-second-')
  gitInit(secondRepo)
  // The same file as the main host's, so a cross-host file search folds the two hits (search.project matches carry mtime).
  writeFileSync(join(secondRepo, 'fixture-search.txt'), '// Search fixture\nconst fixtureNeedle = true\n')
  const secondWorkspace = await server.registry.createWorkspace(secondRepo, 'ios-workspace')
  const secondProject = await server.registry.createProject(secondWorkspace.id, 'ios-project', 'local')
  server.registry.linkCatalog({ workspaces: [{ id: secondWorkspace.id, linkId: WORKSPACE_LINK_ID }], projects: [{ id: secondProject.id, linkId: PROJECT_LINK_ID }] })
  const talk = (id: string, user: string, assistant: string): void => {
    server.registry.append(id, { type: 'user-text', text: user })
    server.registry.append(id, { type: 'assistant-text', text: assistant, delta: false, msgId: `${id}-m1`, blockIndex: 0 })
    server.registry.append(id, { type: 'turn-complete' })
  }
  await server.registry.create({ id: 'ios-second-thread', provider: 'claude', model: 'claude-sonnet-5-5', reasoning: 'low', agentType: 'implementer', permission: 'edits', projectId: secondProject.id, threadType: 'implementation', title: 'Same project, other host' })
  talk('ios-second-thread', 'Check the clone on this host', 'The clone is at the same commit.')
  await server.registry.create({ id: THREAD_CROSS_HOST_CHILD, parentId: THREAD_CROSS_HOST, provider: 'claude', model: 'claude-sonnet-5-5', reasoning: 'low', agentType: 'explorer', permission: 'edits', projectId: secondProject.id, title: 'Map the Mac build' })
  talk(THREAD_CROSS_HOST_CHILD, 'Map the Mac build', 'Xcode 26 builds the app in 40 s.')
  // The masters set: a master at work on this host, which the phone keeps as last heard once this host stops.
  if (process.env.TC_TEST_MASTERS_SEEDS === '1') {
    const second = { provider: 'claude', model: 'claude-sonnet-5-5', reasoning: 'low', agentType: 'implementer', permission: 'edits', projectId: secondProject.id } as const
    await server.registry.create({ ...second, id: 'ios-second-master', threadType: 'chat', title: 'Mac build farm' })
    server.registry.setMaster('ios-second-master', true)
    server.registry.notes.write('ios-second-master', '## State\n\nSigning the last two builds\n', Date.now() - 5 * 60_000, 'tool')
    await server.registry.create({ ...second, id: 'ios-second-master-sign', threadType: 'implementation', title: 'Sign the builds', masterId: 'ios-second-master', startedBy: 'ios-second-master' })
    server.registry.append('ios-second-master-sign', { type: 'status', status: 'running' })
    // No harness behind it: the liveness sweep would stop the running thread after 20 s.
    const secondSweep = server.registry as unknown as { livenessTimer?: ReturnType<typeof setInterval> | null }
    if (secondSweep.livenessTimer) clearInterval(secondSweep.livenessTimer)
    secondSweep.livenessTimer = null
  }
  const secondKey = await server.remoteAuth.createKey({ name: 'ios-test-second', audience: 'client', caps: [], createdBy: 'local' })
  // TC_TEST_SECOND_OPERATE=1: the second host's phone key may start threads there too (a draft with two computers to pick from).
  const secondPairing = server.remoteAuth.createPairing({ name: 'ios-sim-second', audience: 'client', caps: process.env.TC_TEST_SECOND_OPERATE === '1' ? ['operate', 'approve'] : [], createdBy: 'local', ttlMs: PROOF_PAIRING_TTL_MS })
  const stop = (): void => {
    void server.close().then(() => process.exit(0))
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
  process.stdout.write(
    JSON.stringify({
      ready: true,
      baseUrl: `http://127.0.0.1:${server.remote.port}`,
      environmentId: server.environmentId,
      keyId: secondKey.key.id,
      key: secondKey.token,
      pairingLink: `http://127.0.0.1:${server.remote.port}/pair#${secondPairing.code}`,
      threadChild: THREAD_CROSS_HOST_CHILD,
      thread: 'ios-second-thread',
      workspaceId: secondWorkspace.id,
      projectId: secondProject.id
    }) + '\n'
  )
  await new Promise<never>(() => {})
}
type SecondHost = { baseUrl: string; environmentId: string; keyId: string; key: string; pairingLink: string; threadChild: string; thread: string; workspaceId: string; projectId: string }
const secondProcess = spawn(process.execPath, [process.argv[1]], { env: { ...process.env, TC_IOS_SECOND_HOST: '1' }, stdio: ['ignore', 'pipe', 'inherit'] })
const second = await new Promise<SecondHost>((resolveSecond, reject) => {
  let buffer = ''
  // TC_TEST_BOOT_MS: longer, for a Mac under heavy load.
  const bootMs = Number(process.env.TC_TEST_BOOT_MS) || 800_000
  const timer = setTimeout(() => reject(new Error(`the second host did not come up in ${bootMs / 1000} s`)), bootMs)
  secondProcess.stdout.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8')
    const line = buffer.split('\n').find((l) => l.startsWith('{') && l.includes('"ready":true'))
    if (!line) return
    clearTimeout(timer)
    resolveSecond(JSON.parse(line) as SecondHost)
  })
  secondProcess.on('exit', (code) => reject(new Error(`the second host exited with ${code}`)))
})

// ── seed ────────────────────────────────────────────────────────────────
// The host's own resume after a limit or a dropped turn is off (limitResume.ts): no CLI runs behind a seeded
// thread, and its 30 s tick would clear "ios-failed"'s verdict (errors-cleared) under whichever test reads it late.
server.store.setSetting(LIMIT_RESUME_SETTING, '0')
// The Fable fallback has a switch of its own, which moves a Fable stop to Opus 5.5 by itself: off, so the orders
// board's two Fable stops wait for his Resume as Opus.
server.store.setSetting(FABLE_FALLBACK_SETTING, '0')
const repo = workspaceDir('tc-ios-client-repo-')
execFileSync('git', ['-C', repo, 'init', '-q'])
execFileSync('git', ['-C', repo, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.com', 'commit', '-q', '--allow-empty', '-m', 'init'])
// One file for the phone's Files scope: the proof's `hello` query matches it through search.project.
writeFileSync(join(repo, 'README.md'), 'hello from the ios project\nsay hello to search\n')
writeFileSync(join(repo, 'fixture-search.txt'), '// Search fixture\nconst fixtureNeedle = true\n')
const workspace = await server.registry.createWorkspace(repo, 'ios-workspace')
const project = await server.registry.createProject(workspace.id, 'ios-project', 'local')
// The same link ids as the second host's copies: one workspace, one project across the two hosts.
server.registry.linkCatalog({ workspaces: [{ id: workspace.id, linkId: WORKSPACE_LINK_ID }], projects: [{ id: project.id, linkId: PROJECT_LINK_ID }] })
export const THREAD_A = 'ios-thread-a'
export const THREAD_B = 'ios-thread-b'
for (const [id, title] of [[THREAD_A, 'Thread A, with a long tool output'], [THREAD_B, 'Thread B, short']] as const) {
  await server.registry.create({
    id,
    provider: 'claude',
    model: 'claude-sonnet-5-5',
    reasoning: 'low',
    agentType: 'implementer',
    permission: 'edits',
    projectId: project.id,
    threadType: 'implementation',
    title
  })
}
const line = (i: number): string => `line ${String(i).padStart(3, '0')}: ${'x'.repeat(48)}`
const bigOutput = Array.from({ length: 100 }, (_, i) => line(i)).join('\n')
const seed: AgentEvent[] = [
  { type: 'user-text', text: 'Turn 1: say hello', model: 'claude-sonnet-5-5', reasoning: 'low', newPass: true },
  { type: 'thinking', text: 'A greeting is wanted.', delta: false, msgId: 'm1', blockIndex: 0 },
  { type: 'assistant-text', text: 'Hello from the live test server.', delta: false, msgId: 'm1', blockIndex: 1 },
  { type: 'turn-complete', costUsd: 0.01, inputTokens: 100, outputTokens: 12 },
  { type: 'user-text', text: 'Turn 2: run a long command' },
  { type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'seq 1 100', description: 'Count to one hundred' } },
  { type: 'tool-result', callId: 'c1', output: bigOutput, isError: false },
  { type: 'assistant-text', text: 'Done.', delta: false, msgId: 'm2', blockIndex: 0 },
  { type: 'turn-complete', inputTokens: 300, outputTokens: 20 }
]
for (const event of seed) server.registry.append(THREAD_A, event)
server.registry.append(THREAD_B, { type: 'user-text', text: 'Only one turn here' })
server.registry.append(THREAD_B, { type: 'assistant-text', text: 'And one short answer.', delta: false, msgId: 'b1', blockIndex: 0 })
server.registry.append(THREAD_B, { type: 'turn-complete' })

// ── a fuller shell for the simulator proof ──────────────────────────────
// Two workspaces, a project with live and archived threads, chats without a
// project, a pinned thread, a running thread with tasks, a subagent fleet,
// threads waiting on an approval and on a question, a failed one, a paused
// one, and an archived project. The live tests rely on THREAD_A and THREAD_B
// only, so everything here is extra.
const repo2 = mkdtempSync(join(tmpdir(), 'tc-ios-client-repo2-'))
execFileSync('git', ['-C', repo2, 'init', '-q'])
execFileSync('git', ['-C', repo2, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.com', 'commit', '-q', '--allow-empty', '-m', 'init'])
const workspace2 = await server.registry.createWorkspace(repo2, 'cosmic-web')
const project2 = await server.registry.createProject(workspace2.id, 'billing-page', 'local')
const retired = await server.registry.createProject(workspace.id, 'old-migration', 'local')
type CreateInput = Parameters<typeof server.registry.create>[0]
const base = { provider: 'claude', model: 'claude-sonnet-5-5', reasoning: 'low', agentType: 'implementer', permission: 'edits' } as const
const make = (id: string, extra: Partial<CreateInput>): Promise<unknown> => server.registry.create({ ...base, ...extra, id } as CreateInput)
const say = (id: string, user: string, assistant: string): void => {
  server.registry.append(id, { type: 'user-text', text: user })
  server.registry.append(id, { type: 'assistant-text', text: assistant, delta: false, msgId: `${id}-m1`, blockIndex: 0 })
  server.registry.append(id, { type: 'turn-complete' })
}

// Settled roots in the first project: one pinned, two archived.
await make('ios-pinned', { projectId: project.id, threadType: 'research', title: 'Compare vector databases' })
say('ios-pinned', 'Which vector database fits a 10M-row corpus?', 'Three candidates stand out.')
server.registry.setPinned('ios-pinned', true)
for (const [id, title] of [['ios-archived-1', 'Rename the config keys'], ['ios-archived-2', 'Drop the legacy importer']] as const) {
  await make(id, { projectId: project.id, threadType: 'implementation', title })
  say(id, 'Do it.', 'Done.')
  await server.registry.setArchived(id, true)
}

// A failed planning thread and a paused orchestration.
await make('ios-failed', { projectId: project.id, threadType: 'planning', title: 'Plan the move to passkeys' })
server.registry.append('ios-failed', { type: 'user-text', text: 'Plan the move to passkeys' })
server.registry.append('ios-failed', { type: 'status', status: 'running' })
server.registry.append('ios-failed', { type: 'error', message: 'The provider answered 429: rate limited\nRetry in a minute.' })
server.registry.append('ios-failed', { type: 'status', status: 'error' })
await make('ios-paused', { projectId: project.id, threadType: 'orchestration', agentType: 'orchestrator', title: 'Migrate the stats pipeline' })
server.registry.append('ios-paused', { type: 'user-text', text: 'Migrate every stats job to ClickHouse' })
server.registry.append('ios-paused', { type: 'status', status: 'running' })
server.registry.append('ios-paused', { type: 'status', status: 'paused' })

// The fleet switches, the queued and stopped roots, the paused master's
// batch and a thread with resources (thread iOS 20). Each seed is skipped
// when a sibling already made the id; the shapes are theirs then.
const has = (id: string): boolean => server.registry.get(id) !== null
if (!has('ios-master')) {
  await make('ios-master', { projectId: project.id, threadType: 'chat', title: 'Ship the stats pipeline' })
  say('ios-master', 'Run the stats batch to the end.', 'Four threads, landing as they finish.')
  ;(server.store as unknown as { db: DatabaseSync }).db.prepare('UPDATE sessions SET created_at = ? WHERE id = ?').run(Date.now() - 27 * 3_600_000, 'ios-master')
  server.registry.setMaster('ios-master', true)
}
if (!has('ios-queued')) {
  // A master's child waits for its `after` sibling: created, never booted. The status is appended the way
  // the paused seed appends paused; the scheduler's own line is set beside it so the row reads as the host's.
  await make('ios-queued', { projectId: project.id, threadType: 'implementation', title: 'Backfill the rollups', masterId: 'ios-master', after: 'ios-running' })
  server.registry.append('ios-queued', { type: 'user-text', text: 'Backfill the rollups once the export lands' })
  server.registry.append('ios-queued', { type: 'status', status: 'queued' })
  const lines = (server.registry as unknown as { queuedLines?: Map<string, string> }).queuedLines
  const queued = server.registry.get('ios-queued')
  if (lines && queued) {
    lines.set('ios-queued', 'Queued · waiting for Add the billing export')
    ;(server.registry as unknown as { notifyMeta: (meta: unknown) => void }).notifyMeta(queued)
  }
}
if (!has('ios-stopped')) {
  await make('ios-stopped', { projectId: project.id, threadType: 'chat', title: 'Rename the config keys again' })
  server.registry.append('ios-stopped', { type: 'user-text', text: 'Rename the config keys to the new scheme' })
  server.registry.append('ios-stopped', { type: 'status', status: 'running' })
  server.registry.append('ios-stopped', { type: 'status', status: 'stopped' })
}
if (!has('ios-master-paused')) {
  await make('ios-master-paused', { projectId: project.id, threadType: 'orchestration', agentType: 'orchestrator', title: 'Port the admin pages' })
  server.registry.setMaster('ios-master-paused', true)
  server.registry.append('ios-master-paused', { type: 'user-text', text: 'Port every admin page to the new shell' })
  server.registry.append('ios-master-paused', { type: 'status', status: 'running' })
  server.registry.append('ios-master-paused', { type: 'status', status: 'paused' })
  for (const [id, title] of [['ios-batch-a', 'Admin: users page'], ['ios-batch-b', 'Admin: billing page']] as const) {
    await make(id, { projectId: project.id, threadType: 'implementation', title, masterId: 'ios-master-paused' })
    server.registry.append(id, { type: 'user-text', text: title })
    server.registry.append(id, { type: 'status', status: 'running' })
    server.registry.append(id, { type: 'status', status: 'paused' })
  }
}
if (!has('ios-batch-a-run')) {
  // The live fleet test's own project: two running roots and one running subagent, so Pause all and
  // Resume all over it never touch the seeds the other live tests read.
  const fleetProject = await server.registry.createProject(workspace.id, 'ios-fleet-project', 'local')
  for (const [id, title] of [['ios-batch-a-run', 'Index the archive'], ['ios-batch-b-run', 'Rebuild the search']] as const) {
    await make(id, { projectId: fleetProject.id, threadType: 'implementation', title })
    server.registry.append(id, { type: 'user-text', text: title })
    server.registry.append(id, { type: 'status', status: 'running' })
  }
  await make('ios-batch-a-run-child', { parentId: 'ios-batch-a-run', projectId: fleetProject.id, agentType: 'explorer', title: 'Read the archive layout' })
  server.registry.append('ios-batch-a-run-child', { type: 'user-text', text: 'Read the archive layout' })
  server.registry.append('ios-batch-a-run-child', { type: 'status', status: 'running' })
}
if (!has('ios-resources')) {
  // Two worktrees and a simulator through the real detection path (threadResourcesParse.ts): a Bash call
  // paired with git's "Preparing worktree" line, and a simctl create paired with the UDID it printed.
  await make('ios-resources', { projectId: project.id, threadType: 'implementation', title: 'Build the share sheet' })
  server.registry.append('ios-resources', { type: 'user-text', text: 'Build the share sheet in its own worktree', newPass: true })
  server.registry.append('ios-resources', { type: 'status', status: 'running' })
  for (const [callId, branch] of [['r1', 'ios/share-a'], ['r2', 'ios/share-b']] as const) {
    server.registry.append('ios-resources', { type: 'tool-call', callId, name: 'Bash', input: { command: `git worktree add ../wt-${branch.split('/')[1]} -b ${branch}` } })
    server.registry.append('ios-resources', { type: 'tool-result', callId, output: `Preparing worktree (new branch '${branch}')\nHEAD is now at 1234abc init\n`, isError: false })
  }
  server.registry.append('ios-resources', { type: 'tool-call', callId: 'r3', name: 'Bash', input: { command: 'xcrun simctl create "TC iPhone" "iPhone 17"' } })
  server.registry.append('ios-resources', { type: 'tool-result', callId: 'r3', output: '9F1D2C3B-4A5E-4F60-8B7C-1D2E3F4A5B6C\n', isError: false })
  server.registry.append('ios-resources', { type: 'status', status: 'idle' })
  // A row on another host whose removal waits for its link: straight into the ledger, since no bridge runs here.
  const db = (server.store as unknown as { db?: { prepare: (sql: string) => { run: (...args: unknown[]) => unknown } } }).db
  if (db) {
    db.prepare(
      `INSERT OR IGNORE INTO thread_resources (id, session_id, environment_id, kind, identifier, label, branch, created_at, remove_requested_at, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('r-mac', 'ios-resources', 'env_mac_test', 'simulator', 'A0B1C2D3-E4F5-4607-8899-AABBCCDDEEFF', 'TC iPhone (Mac)', null, Date.now(), Date.now(), 'host offline, waiting for its link')
  }
}

// A chat waiting on an approval, and in the other project one waiting on a question.
await make('ios-waiting', { projectId: project.id, threadType: 'chat', title: 'Run the test suite' })
server.registry.append('ios-waiting', { type: 'user-text', text: 'Run the tests and fix what fails' })
server.registry.append('ios-waiting', { type: 'status', status: 'running' })
server.registry.append('ios-waiting', { type: 'approval-request', requestId: 'seed-approval', toolName: 'Bash', input: { command: 'bun test' }, title: 'run bun test', callId: 'c7' })
server.registry.append('ios-waiting', { type: 'status', status: 'waiting', detail: 'awaiting approval' })
// Computer use: a step held for the Mac (Run now and Skip), a safe-mode
// confirmation, and a held step the host allowed while the person was away.
await make('ios-computer-held', { projectId: project.id, threadType: 'chat', title: 'Save the draft in TextEdit' })
for (const row of computerHeldRows()) server.registry.append('ios-computer-held', row)
await make('ios-computer-confirm', { projectId: project.id, threadType: 'chat', permission: 'safe', title: 'Send the reply in Mail' })
for (const row of computerConfirmRows()) server.registry.append('ios-computer-confirm', row)
await make('ios-computer-away', { projectId: project.id, threadType: 'chat', title: 'Rename the folder in Finder' })
for (const row of computerAwayRows()) server.registry.append('ios-computer-away', row)
await make('ios-question', { projectId: project2.id, threadType: 'implementation', title: 'Fix the invoice totals' })
server.registry.append('ios-question', { type: 'user-text', text: 'Invoices round the wrong way', newPass: true })
server.registry.append('ios-question', { type: 'status', status: 'running' })
server.registry.append('ios-question', { type: 'question-request', requestId: 'seed-question', questions: [{ question: 'Round half up or to even?', header: 'Rounding', options: [{ label: 'Half up', description: 'Round 2.5 to 3 and -2.5 to -3, the rule the billing ledger already uses for invoices' }, { label: 'To even' }] }] })
server.registry.append('ios-question', { type: 'status', status: 'waiting', detail: 'awaiting an answer' })

// Send to thread… and Report to Docket… (the send set, docs/agents/send-to-thread.md): a thread with a finished reply
// to send on, two more masters besides ios-master for the picker and Also send to, and a thread holding a forward the
// host stamped as his, as forward.ts writes it.
if (!has('ios-send-source')) {
  const sendProject = await server.registry.createProject(workspace.id, 'rollups', 'local')
  await make('ios-send-source', { projectId: sendProject.id, threadType: 'chat', title: 'Why the rollups drift' })
  say('ios-send-source', 'Why do the hourly rollups drift from the raw counts?',
    'The hourly job reads the raw table before the late events land. Anything that arrives more than ten minutes after its hour is never counted again, so each hour comes up short by the late share, about 0.4 % on a normal day.\n\nThe fix is to rerun the last three hours on every pass, not only the one that just closed.')
  for (const [id, title] of [['ios-master-unify', 'Unification Master'], ['ios-master-lifeos', 'LifeOS Master']] as const) {
    await make(id, { projectId: sendProject.id, threadType: 'chat', title })
    say(id, 'Keep this batch moving.', 'On it.')
    server.registry.setMaster(id, true)
  }
  await make('ios-send-forwarded', { projectId: sendProject.id, threadType: 'chat', title: 'Rerun the late hours' })
  server.registry.append('ios-send-forwarded', {
    type: 'user-text',
    by: { kind: 'owner' },
    text: composeForward({
      words: 'Can you make the job do this?',
      quote: 'The hourly job reads the raw table before the late events land. Anything that arrives more than ten minutes after its hour is never counted again, so each hour comes up short by the late share, about 0.4 % on a normal day.\n\nThe fix is to rerun the last three hours on every pass, not only the one that just closed.',
      from: { title: 'Why the rollups drift', wrote: 'thread', ref: { threadId: 'ios-send-source', seq: 2 } }
    })
  })
  server.registry.append('ios-send-forwarded', { type: 'assistant-text', text: 'Yes. The pass will rerun the last three closed hours.', delta: false, msgId: 'ios-send-forwarded-m1', blockIndex: 0 })
  server.registry.append('ios-send-forwarded', { type: 'turn-complete' })
}

// Dynamic Type's proof (the features set's accessibility-large shot): a
// running chat whose transcript holds inline code in prose, a settled group
// of reads and a search (its table), and a live call under the working
// line, so the slot's timer shows above the composer too.
await make(CONFIG_LOADER.id, { projectId: project.id, threadType: CONFIG_LOADER.threadType, title: CONFIG_LOADER.title })
for (const row of CONFIG_LOADER.rows) server.registry.append(CONFIG_LOADER.id, row)

// A running implementation with tasks, and an orchestration fleet with a working explorer and a settled reviewer.
await make('ios-running', { projectId: project.id, threadType: 'implementation', title: 'Add the billing export' })
server.registry.append('ios-running', { type: 'user-text', text: 'Add a CSV export to the billing page', newPass: true })
server.registry.append('ios-running', { type: 'status', status: 'running' })
server.registry.append('ios-running', { type: 'tool-call', callId: 't1', name: 'TodoWrite', input: { todos: [
  { content: 'Read the billing page', status: 'completed', activeForm: 'Reading the billing page' },
  { content: 'Write the export endpoint', status: 'in_progress', activeForm: 'Writing the export endpoint' },
  { content: 'Add tests', status: 'pending', activeForm: 'Adding tests' }
] } })
server.registry.append('ios-running', { type: 'tool-result', callId: 't1', output: 'ok', isError: false })
server.registry.append('ios-running', { type: 'tool-call', callId: 't2', name: 'Edit', input: { file_path: 'src/billing/export.ts' } })

// The master, the one queued seed and the stopped root are thread 20's
// guarded seeds above (ios-master, ios-queued behind ios-running,
// ios-stopped); THREAD_QUEUED names the queued one for the board and the
// fleet hooks alike.
export const THREAD_QUEUED = 'ios-queued'
await make('ios-fleet', { projectId: project.id, threadType: 'orchestration', agentType: 'orchestrator', title: 'Port the sky plugins' })
server.registry.append('ios-fleet', { type: 'user-text', text: 'Port every sky plugin to the new core' })
server.registry.append('ios-fleet', { type: 'status', status: 'running' })
await make('ios-fleet-explorer', { parentId: 'ios-fleet', projectId: project.id, agentType: 'explorer', title: 'Map the plugin boundaries' })
server.registry.append('ios-fleet-explorer', { type: 'user-text', text: 'Map the plugin boundaries' })
server.registry.append('ios-fleet-explorer', { type: 'status', status: 'running' })
server.registry.append('ios-fleet-explorer', { type: 'tool-call', callId: 'e1', name: 'Read', input: { file_path: 'plugins/README.md' } })
await make('ios-fleet-reviewer', { parentId: 'ios-fleet', projectId: project.id, agentType: 'reviewer', model: 'claude-opus-5-5', title: 'Review the first port' })
say('ios-fleet-reviewer', 'Review the first port', 'Two findings, both minor.')
// A thread whose subagent runs on the second host (and one whose host nobody pairs).
await make(THREAD_CROSS_HOST, { projectId: project.id, threadType: 'orchestration', agentType: 'orchestrator', title: 'Build the phone on the Mac' })
server.registry.append(THREAD_CROSS_HOST, { type: 'user-text', text: 'Build the phone on the Mac and report the warnings' })
server.registry.append(THREAD_CROSS_HOST, { type: 'status', status: 'running' })
server.registry.append(THREAD_CROSS_HOST, { type: 'agent-spawned', childSessionId: THREAD_CROSS_HOST_CHILD, environmentId: second.environmentId })
server.registry.append(THREAD_CROSS_HOST, { type: 'agent-spawned', childSessionId: 'ios-ghost-child', environmentId: 'env_' + 'a'.repeat(22) })

// The thread screen's frame: a chat root with subagents, for the toolbar's agents button.
await make(SLOW_QUERY.id, { projectId: project.id, threadType: SLOW_QUERY.threadType, title: SLOW_QUERY.title })
for (const row of SLOW_QUERY.rows) server.registry.append(SLOW_QUERY.id, row)
for (const child of SLOW_QUERY.children) {
  await make(child.id, { parentId: SLOW_QUERY.id, projectId: project.id, agentType: child.agentType, ...(child.model ? { model: child.model } : {}), title: child.title })
  for (const row of child.rows) server.registry.append(child.id, row)
}

// Chats: one in the workspace with no project, one outside every workspace; a thread in the archived project.
await make('ios-chat-workspace', { workspaceId: workspace.id, threadType: 'chat', title: 'Why is the build slow?' })
say('ios-chat-workspace', 'Why is the build slow today?', 'The cache was cold.')
// An agent page (html_render) in the transcript: a small bar chart on the theme's variables.
{
  const pageId = 'buildtimes0001'
  mkdirSync(join(pagesDir, 'ios-chat-workspace'), { recursive: true })
  const bars = [['Mon', 212], ['Tue', 198], ['Wed', 431], ['Thu', 205], ['Fri', 189]] as const
  const html = `<!doctype html><html><head><style>
.chart{display:grid;gap:10px}.row{display:grid;grid-template-columns:36px 1fr 48px;align-items:center;gap:10px;font-size:13px}
.bar{height:14px;border-radius:4px;background:var(--chart-1)}.slow{background:var(--warning)}.label{color:var(--muted-foreground)}
.value{text-align:right;font-variant-numeric:tabular-nums}h2{font-size:15px;font-weight:600;margin:0 0 12px}
</style></head><body><h2>Build time this week</h2><div class="chart">${bars
    .map(([day, s]) => `<div class="row"><span class="label">${day}</span><div class="bar${s > 300 ? ' slow' : ''}" style="width:${Math.round((s / 431) * 100)}%"></div><span class="value">${s}s</span></div>`)
    .join('')}</div></body></html>`
  writeFileSync(join(pagesDir, 'ios-chat-workspace', `${pageId}.html`), injectHtmlRenderBootstrap(html))
  const htmlRender = { sessionId: 'ios-chat-workspace', pageId, title: 'Build time this week', height: 220, heights: [[320, 220], [400, 208], [864, 196]] }
  server.registry.append('ios-chat-workspace', { type: 'user-text', text: 'Chart the build times this week' })
  server.registry.append('ios-chat-workspace', { type: 'tool-call', callId: 'h1', name: 'mcp__app__html_render', input: { title: htmlRender.title, height: 220 } })
  // A read beside the page, in parallel: the page leads the run until it lands as its own row.
  server.registry.append('ios-chat-workspace', { type: 'tool-call', callId: 'h1-read', name: 'Read', input: { file_path: join(repo, 'package.json') } })
  server.registry.append('ios-chat-workspace', { type: 'tool-result', callId: 'h1-read', output: '{ "name": "temp-code" }', isError: false })
  server.registry.append('ios-chat-workspace', { type: 'tool-result', callId: 'h1', output: JSON.stringify({ htmlRender, message: 'Shown to the reader above your reply.' }), isError: false })
  server.registry.append('ios-chat-workspace', { type: 'assistant-text', text: 'Wednesday ran cold after the lockfile change.', delta: false, msgId: 'ios-chat-workspace-m2', blockIndex: 0 })
  server.registry.append('ios-chat-workspace', { type: 'turn-complete' })
}
await make('ios-chat-loose', { cwd: tmpdir(), threadType: 'chat', title: 'Regex for ISO dates' })
say('ios-chat-loose', 'A regex for ISO dates?', 'Use a date parser instead.')
await make('ios-retired', { projectId: retired.id, threadType: 'chat', title: 'Old migration notes' })
say('ios-retired', 'Keep these notes.', 'Kept.')
await server.registry.archiveProject(retired.id, true)
// The Search tab's notes hits: a thread's working notes (session.search answers a source: 'notes' row for "gateway") and an app note (notes.search).
server.registry.notes.write('ios-chat-workspace', '## Pointers\n\n- the gateway port is 8787\n', Date.now(), 'tool')
server.notes.upsert({ id: 'ios-note-gateway', title: 'Gateway notes', body: 'the gateway trace flag is TEMP_CODE_GATEWAY_TRACE', sourceCwd: repo })
// ── one thread per type, with realistic rows (the thread screens' proof) ──
const at = (id: string, events: AgentEvent[]): void => {
  for (const event of events) server.registry.append(id, event)
}
// The row builders (todos, edit, read, shell, answer, think, status) are scripts/lib/ios-seeds.ts's.

const makeTyped = async (id: string, threadType: 'chat' | 'planning' | 'project-plan' | 'implementation' | 'orchestration' | 'research', title: string, extra: Record<string, unknown> = {}) =>
  server.registry.create({ id, provider: 'claude', model: 'claude-sonnet-5-5', reasoning: 'medium', agentType: 'implementer', permission: 'edits', projectId: project.id, threadType, title, ...extra })

// Implementation: two passes, todos in every status, edits with stats, an undecided approval, a closing report.
export const THREAD_IMPL = 'ios-impl'
await makeTyped(THREAD_IMPL, DARK_MODE.threadType, DARK_MODE.title)
at(THREAD_IMPL, DARK_MODE.rows())

// The reviewer the review notice names, a settled child; the Reviewer pill pushes to it.
await make('ios-impl-review', { parentId: THREAD_IMPL, projectId: project.id, agentType: 'reviewer', provider: 'codex', model: 'gpt-6.1-sol', title: 'Review: ios/dark-mode → master' })
say('ios-impl-review', 'Review the diff of ios/dark-mode against master.', 'One minor finding, nothing blocking.')

// An implementation whose landing was held: a failed typecheck gate, then a
// review with one blocking finding, so the board shoots both failure rows.
export const THREAD_HELD = 'ios-held'
await makeTyped(THREAD_HELD, 'implementation', 'Rename the export flag')
at(THREAD_HELD, [
  { type: 'user-text', text: 'Rename the --csv flag to --export everywhere it is read.', newPass: true },
  todos('h1', [['Rename the flag in the parser', 'in_progress'], ['Update the two call sites', 'pending']]),
  ...edit('he1', 'src/cli/flags.ts', 2, 2, [
    { kind: 'del', number: 8, text: "  csv: { type: 'boolean' }," },
    { kind: 'add', number: 8, text: "  export: { type: 'boolean' }," }
  ]),
  todos('h2', [['Rename the flag in the parser', 'completed'], ['Update the two call sites', 'in_progress']]),
  ...edit('he2', 'src/cli/run.ts', 1, 1, [
    { kind: 'del', number: 40, text: '  if (flags.csv) exportCsv()' },
    { kind: 'add', number: 40, text: '  if (flags.export) exportCsv()' }
  ]),
  todos('h3', [['Rename the flag in the parser', 'completed'], ['Update the two call sites', 'completed']]),
  answer('h4', 'The flag is `--export` now; both call sites follow.'),
  { type: 'turn-complete', costUsd: 0.11, inputTokens: 6_200, outputTokens: 800 },
  { type: 'notice', kind: 'gate', message: 'Typecheck failed on ios/export-flag · 2 errors', gate: { step: 'typecheck', branch: 'ios/export-flag', ok: false, log: "$ bun run typecheck\nsrc/cli/report.ts(12,15): error TS2339: Property 'csv' does not exist on type 'Flags'.\nsrc/cli/report.test.ts(30,22): error TS2339: Property 'csv' does not exist on type 'Flags'.\n\nFound 2 errors in 2 files.\n", at: Date.now() - 300_000 } },
  { type: 'notice', kind: 'review', message: 'Reviewed by GPT-6.1 Sol: 1 blocking finding, merge held', review: { runId: 'r2', reviewerId: 'ios-held-review', provider: 'codex', model: 'gpt-6.1-sol', outcome: 'held', branch: 'ios/export-flag', target: 'master', blocking: [{ file: 'src/cli/report.ts', line: 12, summary: 'report.ts still reads flags.csv, so the report never exports', failure_scenario: 'Run with --export: the report step sees csv undefined and skips the write', verdict: 'CONFIRMED' }], minor: [{ file: 'docs/cli.md', line: 44, summary: 'The docs still name --csv', failure_scenario: 'A reader follows the docs and the flag is unknown' }], merged: false, pushed: false, minutes: 3.1 } },
  status('idle')
])
await make('ios-held-review', { parentId: THREAD_HELD, projectId: project.id, agentType: 'reviewer', provider: 'codex', model: 'gpt-6.1-sol', title: 'Review: ios/export-flag → master' })
say('ios-held-review', 'Review the diff of ios/export-flag against master.', 'One blocking finding: report.ts still reads flags.csv.')

// Implementation whose first edit is one big diff: 3,600 preview lines over
// 60 hunks with a long line in each, for the diff screen's virtualization,
// hunk navigation and per-hunk horizontal scroll. Past 2 KiB the host keeps
// the lines, so opening it fetches them behind the shimmer.
export const THREAD_BIG_DIFF = 'ios-big-diff'
await makeTyped(THREAD_BIG_DIFF, 'implementation', 'Rewrite the gateway router')
const bigLines: { kind: 'add' | 'del' | 'context'; text: string; number?: number }[] = []
let bigAdds = 0
let bigDels = 0
for (let h = 0; h < 60; h++) {
  for (let i = 0; i < 50; i++) {
    const n = h * 120 + i + 1
    const pick = (n * 7) % 5
    const long = i === 25 ? `  // ${'─'.repeat(120)} a long line that scrolls sideways` : ''
    if (pick === 1) {
      bigLines.push({ kind: 'del', number: n, text: `  const route${n} = legacy.match(path, ${n})${long}` })
      bigDels++
    }
    if (pick === 1 || pick === 3) {
      bigLines.push({ kind: 'add', number: n, text: `  const route${n} = router.resolve(path, { scope: ${n} })${long}` })
      bigAdds++
    } else {
      bigLines.push({ kind: 'context', number: n, text: `  forward(route${n}, request)${long}` })
    }
  }
}
at(THREAD_BIG_DIFF, [
  { type: 'user-text', text: 'Rewrite the gateway router on top of resolve().', model: 'claude-sonnet-5-5', reasoning: 'medium', newPass: true },
  todos('bt1', [['Rewrite the router', 'completed'], ['Run the gateway tests', 'in_progress']]),
  {
    type: 'tool-call',
    callId: 'be1',
    name: 'Edit',
    input: { file_path: 'src/main/server/gateway/router.ts', old_string: 'legacy.match', new_string: 'router.resolve' },
    preview: { kind: 'write', path: 'src/main/server/gateway/router.ts', fileName: 'router.ts', additions: bigAdds, deletions: bigDels, lines: bigLines }
  },
  { type: 'tool-result', callId: 'be1', output: 'The file src/main/server/gateway/router.ts has been updated.', isError: false },
  ...shell('bs1', 'bun test src/main/server/gateway', ' ✓ gateway (12 tests) 340ms\n'),
  status('running')
])

// Planning: a plan file on disk.
export const THREAD_PLAN = 'ios-plan'
const plan = await makeTyped(THREAD_PLAN, 'planning', 'Move the thread history onto the box')
at(THREAD_PLAN, [
  { type: 'user-text', text: 'Plan the move of the Mac\'s thread history onto the box, so the Mac becomes the Apple-only host.', newPass: true },
  ...think('p1', 'The history is one SQLite file plus checkpoints; the box already runs the server. Snapshot, copy, verify, cut over.'),
  answer('p2', 'The plan is written. Four tasks, with a rehearsal before the cutover.'),
  { type: 'turn-complete', costUsd: 0.11 },
  status('idle')
])
if (plan.planPath) {
  mkdirSync(dirname(plan.planPath), { recursive: true })
  writeFileSync(
    plan.planPath,
    [
      '# Move the thread history onto the box',
      '',
      'The Mac keeps the Apple-only work (signing, the simulator, Xcode). Everything else, the 4 GB database and the 17 GB of checkpoints, moves to the box, which already runs the server headless.',
      '',
      '## Overview',
      '',
      '1. Snapshot the database with `VACUUM INTO` so the live file is never copied.',
      '2. Copy the snapshot and the checkpoints over the tunnel with `restic`.',
      '3. Point the box at the restored data and run the remote proofs.',
      '',
      '| Host | Size | Keeps |',
      '| --- | ---: | --- |',
      '| Mac | 4 GB | signing, the simulator, Xcode |',
      '| Box | 17 GB | the database and the checkpoints |',
      '',
      '```sh',
      'sqlite3 app.db "VACUUM INTO \'snapshot.db\'"',
      'restic backup snapshot.db checkpoints/',
      '```',
      '',
      '## Tasks',
      '',
      '- [x] Snapshot the database with VACUUM INTO',
      '- [ ] Copy the snapshot and checkpoints to the box',
      '- [ ] Rehearse the cutover on a copy',
      '- [ ] Cut over and retire the Mac as a host',
      '',
      '## Risks',
      '',
      '- A checkpoint written during the copy: the rehearsal catches it.',
      '  - A second rehearsal if the first finds one.',
      '- The tunnel dropping mid-copy: restic resumes.',
      ''
    ].join('\n')
  )
}

// Project plan: a complete plan with seven milestones, three landed, kept as
// the project's plan; and the build that landed milestone 3, linked to it.
// The real projectPlan.* handlers serve the phone from this seed.
export const THREAD_PROJECT_PLAN = 'ios-project-plan'
const projectPlan = await makeTyped(THREAD_PROJECT_PLAN, 'project-plan', 'Project plan: the billing service')
at(THREAD_PROJECT_PLAN, [
  { type: 'user-text', text: 'Plan the billing service end to end.', newPass: true },
  ...think('pp1', 'Seven milestones: the data model first, the ledger on it, then the money paths, the admin screens and the cutover last.'),
  answer('pp2', 'The project plan is written: seven milestones, three already landed.'),
  { type: 'turn-complete', costUsd: 0.18 },
  status('idle')
])
if (projectPlan.planPath) {
  mkdirSync(dirname(projectPlan.planPath), { recursive: true })
  const milestone = (done: boolean, n: number, title: string, scope: string, deps: string, doneWhen: string): string[] => [
    `### [${done ? 'x' : ' '}] ${n}. ${title}`,
    `- Scope: ${scope}`,
    `- Dependencies: ${deps}`,
    `- Done when: ${doneWhen}`,
    ''
  ]
  writeFileSync(
    projectPlan.planPath,
    [
      '---',
      'status: complete',
      'completed: 2026-10-21T12:00:00.000Z',
      '---',
      '# The billing service — project plan',
      '',
      '## Goals',
      '',
      'Bill every account once a month from the ledger, with no hand-made invoice. Every charge and refund traces back to one ledger entry.',
      '',
      '## Current state',
      '',
      'The ledger schema and its API are in and the invoice totals land on the ledger. Nothing reaches a card yet.',
      '',
      '- Stripe is the only processor in scope.',
      '',
      '## Milestones',
      '',
      ...milestone(true, 1, 'Data model', 'accounts, ledger entries, invoices and their migrations', 'none', 'the schema tests pass on an empty database'),
      ...milestone(true, 2, 'Ledger API', 'post, reverse and list entries over the control API', '1', 'the ledger e2e passes'),
      ...milestone(true, 3, 'Invoice totals', 'the monthly roll-up of entries into an invoice per account', '1, 2', 'a generated invoice matches the fixture to the cent'),
      ...milestone(false, 4, 'Payments webhook', 'Stripe events into ledger entries, idempotent per event id', '3', 'a replayed event books nothing twice'),
      ...milestone(false, 5, 'Statements export', 'monthly statements as PDF and CSV from the invoice', '4', 'a statement renders for every seeded account'),
      ...milestone(false, 6, 'Admin screens', 'the invoice list, the ledger view and a refund button', '2, 5', 'an admin refunds a test charge from the screen'),
      ...milestone(false, 7, 'Cutover', 'the first real billing run with the old invoices frozen', '4, 5, 6', 'one month billed with no hand-made invoice'),
      '## Risks',
      '',
      '- A webhook delivered twice books a charge twice: the event id is the idempotency key.',
      '- The roll-up crosses a month boundary in the wrong zone: every date is UTC.',
      '',
      '## Open questions',
      '',
      '- Do refunds reopen a closed invoice or book a credit on the next one?',
      ''
    ].join('\n')
  )
}
export const THREAD_M3_BUILD = 'ios-m3-build'
await makeTyped(THREAD_M3_BUILD, 'implementation', 'M3 · Invoice totals')
at(THREAD_M3_BUILD, [
  { type: 'user-text', text: 'Implement the plan "M3 · Invoice totals".', newPass: true },
  todos('m3t', [['Roll entries up per account and month', 'completed'], ['Match the fixture to the cent', 'completed']]),
  answer('m3a', 'The roll-up is in and the fixture matches to the cent.'),
  { type: 'turn-complete', costUsd: 0.31 },
  status('idle')
])
// The link a landed build carries: milestone 3's tick in the file is the one that landing wrote.
server.store.setSetting(`projectPlan.milestone:${THREAD_M3_BUILD}`, JSON.stringify({ projectId: project.id, milestone: 3 }))
// Kept as the project's plan, so the chip on Home reads "Plan · 3/7".
server.store.setSetting(`projectPlan.pinned:${project.id}`, '1')

// Orchestration: three agents in different states.
export const THREAD_ORCH = 'ios-orch'
await makeTyped(THREAD_ORCH, ORCHESTRATION.threadType, ORCHESTRATION.title)
at(THREAD_ORCH, ORCHESTRATION.opening)
const agent = async (id: string, agentType: 'implementer' | 'reviewer' | 'explorer', title: string, events: AgentEvent[]) => {
  await server.registry.create({ id, parentId: THREAD_ORCH, provider: agentType === 'reviewer' ? 'codex' : 'claude', model: agentType === 'reviewer' ? 'gpt-6-astra' : 'claude-opus-5-5', reasoning: 'high', agentType, permission: 'edits', projectId: project.id, title })
  at(id, events)
}
for (const a of ORCHESTRATION.agents) await agent(a.id, a.agentType, a.title, a.rows)
// TC_TEST_FLEET=large: nine more children, so the phone's list reads as four groups
// (Running, Waiting, Queued, Done) with twelve agents. Off by default.
if (process.env.TC_TEST_FLEET === 'large') {
  for (let n = 4; n <= 12; n++) {
    const id = `ios-orch-a${n}`
    const title = `Port module ${n}`
    if (n === 11) {
      await agent(id, 'implementer', title, [{ type: 'user-text', text: `${title}.` }, { type: 'status', status: 'queued' }])
    } else if (n === 12) {
      await agent(id, 'implementer', title, [
        { type: 'user-text', text: `${title}.` },
        answer(`${id}s`, 'Halfway through the port.'),
        { type: 'status', status: 'stopped', detail: 'The harness behind this turn is gone' }
      ])
    } else {
      await agent(id, 'implementer', title, [
        { type: 'user-text', text: `${title}.` },
        answer(`${id}s`, `Module ${n} ported.`),
        { type: 'turn-complete', costUsd: Math.round((n - 3) * 5) / 100 },
        status('idle')
      ])
    }
  }
}
at(THREAD_ORCH, ORCHESTRATION.spawned)

// Research: a report with two angles.
export const THREAD_RESEARCH = 'ios-research'
const research = await makeTyped(THREAD_RESEARCH, 'research', 'SQLite on the phone: bun:sqlite or GRDB')
// The person's turn first, then the angles spawn inside it, as a real research turn orders them.
at(THREAD_RESEARCH, [
  { type: 'user-text', text: 'Compare bun:sqlite and GRDB for the phone\'s cache: write speed, migrations, and Swift ergonomics.', newPass: true },
  answer('r1', 'Two angles: the Bun side and the Swift side.')
])
for (const [id, title] of [['ios-research-a1', 'Angle: bun:sqlite'], ['ios-research-a2', 'Angle: GRDB']] as const) {
  await server.registry.create({ id, parentId: THREAD_RESEARCH, provider: 'claude', model: 'claude-sonnet-5-5', reasoning: 'low', agentType: 'explorer', permission: 'safe', projectId: project.id, title })
  at(id, [{ type: 'user-text', text: `Research ${title.slice(7)}` }, answer(`${id}s`, 'Findings written.'), { type: 'turn-complete' }, status('idle')])
}
at(THREAD_RESEARCH, [
  { type: 'research-source', callId: 'q1', query: 'bun sqlite write performance', agentId: 'ios-research-a1', agentLabel: 'Angle: bun:sqlite' },
  { type: 'research-source', callId: 's1', url: 'https://bun.sh/docs/api/sqlite', agentId: 'ios-research-a1', agentLabel: 'Angle: bun:sqlite', title: 'SQLite – Bun Docs' },
  { type: 'research-source', callId: 's1', url: 'https://bun.sh/docs/api/sqlite', agentId: 'ios-research-a1', agentLabel: 'Angle: bun:sqlite', claim: 'bun:sqlite ships built in and binds synchronously' },
  { type: 'research-source', callId: 'q2', query: 'GRDB swift sqlite value types', agentId: 'ios-research-a2', agentLabel: 'Angle: GRDB' },
  { type: 'research-source', callId: 's2', url: 'https://github.com/groue/GRDB.swift', agentId: 'ios-research-a2', agentLabel: 'Angle: GRDB', title: 'GRDB.swift: a toolkit for SQLite databases' },
  { type: 'research-source', callId: 'cite:1', url: 'https://github.com/groue/GRDB.swift', agentId: 'ios-research-a2', agentLabel: 'Angle: GRDB', claim: 'GRDB maps rows to Codable value types with no ORM layer' },
  { type: 'research-source', callId: 's3', url: 'https://www.sqlite.org/wal.html', agentId: 'ios-research-a2', agentLabel: 'Angle: GRDB', title: 'Write-Ahead Logging', claim: 'WAL lets one writer and many readers share the file' },
  // A real wait's result carries each agent's reply, so it passes 2 KiB and a remote socket gets its
  // head alone: the phone reads the first agent from the head and the second from its session.
  { type: 'tool-call', callId: 'rw1', name: 'mcp__orchestrator__wait_for_agent', input: { agentIds: ['ios-research-a1', 'ios-research-a2'], mode: 'all' } },
  {
    type: 'tool-result',
    callId: 'rw1',
    isError: false,
    output: JSON.stringify([
      { agentId: 'ios-research-a1', status: 'idle', reply: 'bun:sqlite binds synchronously and ships with Bun. '.repeat(30) },
      { agentId: 'ios-research-a2', status: 'idle', reply: 'GRDB maps rows to Codable value types with no ORM layer. '.repeat(30) }
    ])
  },
  answer('r2', 'The report is written: GRDB for the phone, bun:sqlite on the host.'),
  { type: 'turn-complete', costUsd: 0.27 },
  status('idle')
])
if (research.planPath) {
  mkdirSync(dirname(research.planPath), { recursive: true })
  writeFileSync(
    research.planPath,
    ['---', 'title: SQLite on the phone', 'status: complete', 'summary: GRDB on the phone, bun:sqlite on the host', '---', '# SQLite on the phone', '', 'Both wrap the same engine. The phone wants value types and a migration story; the host wants a synchronous binding with no build step.', '', '## Findings', '', '- GRDB maps rows to Codable value types [1].', '- bun:sqlite binds synchronously and ships with Bun [2].', '- WAL lets one writer and many readers share the file [3].', '', '## Sources', '', '1. [GRDB.swift](https://github.com/groue/GRDB.swift)', '2. [SQLite – Bun Docs](https://bun.sh/docs/api/sqlite)', '3. [Write-Ahead Logging](https://www.sqlite.org/wal.html)', ''].join('\n')
  )
}

// A real PNG for the chat's attachment: 8-bit RGB, one unfiltered IDAT.
const crc32 = (buf: Buffer): number => {
  let c = ~0
  for (const b of buf) {
    c ^= b
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return ~c >>> 0
}
const pngChunk = (type: string, data: Buffer): Buffer => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
const pngOf = (w: number, h: number, pixel: (x: number, y: number) => [number, number, number]): Buffer => {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const stride = w * 3 + 1
  const raw = Buffer.alloc(stride * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = pixel(x, y)
      const o = y * stride + 1 + x * 3
      raw[o] = r
      raw[o + 1] = g
      raw[o + 2] = b
    }
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))])
}

// A chat: thinking, a long omitted tool output, a failed tool, an image, a compaction, an error.
export const THREAD_CHAT = 'ios-chat'
await makeTyped(THREAD_CHAT, 'chat', 'Why does the gateway refuse http for Codex?')
const shot = join(repo, 'shot.png')
writeFileSync(shot, pngOf(320, 200, (x, y) => [40 + Math.round((x / 320) * 120), 90 + Math.round((y / 200) * 80), 200 - Math.round((x / 320) * 60)]))
at(THREAD_CHAT, [
  { type: 'user-text', text: 'Why does the gateway refuse http for Codex? Here is what I see.', attachments: [{ name: 'shot.png', mime: 'image/png', kind: 'image', path: shot }] },
  ...think('c1', 'Codex 0.158 keeps only the origin of an https base url, so a path scope is lost; the gateway gives each codex thread its own https port instead.'),
  answer('c2', 'Codex 0.158 and later refuse an `http` base url and keep only the **origin** of an `https` one, so the `~t=` path scope is dropped.\n\nThe gateway answers with one https port per thread:\n\n```ts\nconst url = await gateway.scopedCodexUrl(threadId)\n```\n\n1. the listener rewrites `/backend-api/*` into the scoped path\n2. WebSocket upgrades get a 426 so codex falls back to its HTTP stream\n3. the certificate is trusted through `CODEX_CA_CERTIFICATE`'),
  ...shell('c3', 'TEMP_CODE_GATEWAY_TRACE=1 bun run dev 2>&1 | head -100', bigOutput),
  { type: 'tool-call', callId: 'c4', name: 'Read', input: { file_path: 'src/main/server/gateway.md' }, preview: { kind: 'read', path: 'src/main/server/gateway.md', fileName: 'gateway.md' } },
  { type: 'tool-result', callId: 'c4', output: 'ENOENT: no such file or directory', isError: true },
  answer('c9', 'The port is minted in `scopedCodexUrl`; `endpoint.ts` only reads it.'),
  // Three settled reads in a row after the prose: the phone folds them
  // behind "+2 previous tool calls" (the shell and the failed read above
  // make a pair of their own); the last one's output is long enough to be
  // omitted on the wire, so the chip opens on a shimmer.
  ...read('c6', 'src/main/server/gateway.ts'),
  ...read('c7', 'src/main/server/endpoint.ts'),
  ...read('c8', 'src/main/server/upstream.ts', Array.from({ length: 1_400 }, (_, i) => `${String(i + 1).padStart(4)}  ${line(i % 100)}`).join('\n')),
  // An edit with a write preview: the card reads +2 −1 and opens the diff.
  ...edit('c10', 'src/main/server/endpoint.ts', 2, 1, [
    { kind: 'context', text: "export function routedEndpointFor(provider: Provider): Endpoint {", number: 40 },
    { kind: 'del', text: '  if (provider === "codex") return gateway.url', number: 41 },
    { kind: 'add', text: '  if (provider === "codex") return gateway.scopedCodexUrl(threadId)', number: 41 },
    { kind: 'add', text: '  // One https port per codex thread: the port is the scope.', number: 42 }
  ]),
  // A spawn naming a thread the fleet seeds, with no call to stand on: a step that links to it.
  { type: 'agent-spawned', childSessionId: 'ios-fleet-explorer' },
  // Its report and a background task that finished: steps of the same run.
  { type: 'agent-report', agentId: 'ios-fleet-explorer', title: 'Map the plugin boundaries', status: 'idle' },
  { type: 'background-task', taskId: 'lint', description: 'bun run lint', status: 'completed' },
  { type: 'compaction', phase: 'start', trigger: 'auto', preTokens: 142_000 },
  { type: 'compaction', phase: 'done', trigger: 'auto', preTokens: 142_000, postTokens: 38_000, durationMs: 2_400 },
  { type: 'error', message: 'The provider answered 429: rate limited for 20 s' },
  answer('c5', 'So the fix lives in the gateway, not in codex: see `routedEndpointFor` in endpoint.ts.'),
  { type: 'turn-complete', costUsd: 0.09, inputTokens: 9_000, outputTokens: 800 },
  status('idle')
])
// The pad set alone (TC_TEST_PAD_SEEDS=1): a second turn that edits four files, one twice, for the panel's Changes.
if (process.env.TC_TEST_PAD_SEEDS === '1') at(THREAD_CHAT, gatewayEditRows())

// The glide proof's thread (ios-sim-proof.sh `glide_set`): eight turns of
// prose around a group of four reads, so a multi-step group is on screen at
// the bottom and again 700 pt up.
export const THREAD_GROUPS = 'ios-groups'
await makeTyped(THREAD_GROUPS, 'chat', 'Where does the gateway pick an account?')
for (let i = 0; i < 8; i++) {
  at(THREAD_GROUPS, [
    { type: 'user-text', text: `Step ${i + 1}: where does the gateway read the account for a codex thread?` },
    answer(`gp${i}`, `Looking at the routing for pass ${i + 1}. The scope rides the port, so the reads start at the listener and follow the route into core.`),
    ...read(`g${i}a`, 'src/main/server/gateway.ts'),
    ...read(`g${i}b`, 'src/main/server/endpoint.ts'),
    ...read(`g${i}c`, 'src/main/server/upstream.ts'),
    ...read(`g${i}d`, 'src/main/server/accountScore.ts'),
    answer(`ga${i}`, `The account comes from \`chooseAccount\`: the scope names the thread, the registry names its route, and the forward swaps the credential in. Nothing in the CLI decides it.\n\nPass ${i + 1} found nothing new.`),
    { type: 'turn-complete', costUsd: 0.01, inputTokens: 1_000, outputTokens: 100 }
  ])
}
at(THREAD_GROUPS, [status('idle')])

// A chat with 2,000 rows, for the scroll proof.
export const THREAD_LONG = 'ios-long'
await makeTyped(THREAD_LONG, 'chat', '2,000 rows')
for (let i = 0; i < 500; i++) {
  at(THREAD_LONG, [
    { type: 'user-text', text: `Turn ${i + 1}: what does row ${i * 4 + 1} say?` },
    { type: 'tool-call', callId: `l${i}`, name: 'Read', input: { file_path: `src/row-${i}.ts` }, preview: { kind: 'read', path: `src/row-${i}.ts`, fileName: `row-${i}.ts` } },
    { type: 'tool-result', callId: `l${i}`, output: `row ${i}`, isError: false },
    answer(`lm${i}`, i % 7 === 0 ? `Row ${i} holds a **bold** claim and a list:\n\n- one\n- two\n\n\`\`\`ts\nconst row = ${i}\n\`\`\`` : `Row ${i} says \`${i * 4 + 1}\` and nothing more.`)
  ])
}
at(THREAD_LONG, [{ type: 'turn-complete' }, status('idle')])

// ── the host's own rows (thread 19): every notice kind, every failure kind, a preamble, a handoff ──
export const THREAD_NOTICES = 'ios-notices'
await makeTyped(THREAD_NOTICES, 'implementation', 'Land the export endpoint')
await make('ios-notices-reviewer', { parentId: THREAD_NOTICES, projectId: project.id, agentType: 'reviewer', model: 'gpt-6.1-sol', provider: 'codex', title: 'Review: ios/export → master' })
say('ios-notices-reviewer', 'Review the branch', 'Two blocking findings, one minor.')
const finding = (file: string, line: number, summary: string, failure_scenario: string, verdict?: 'CONFIRMED' | 'PLAUSIBLE'): ReviewNotice['blocking'][number] => ({ file, line, summary, failure_scenario, ...(verdict ? { verdict } : {}) })
const review = (over: Partial<ReviewNotice>): ReviewNotice => ({ runId: 'r1', provider: 'codex', model: 'gpt-6.1-sol', outcome: 'pass', branch: 'ios/export', target: 'master', blocking: [], minor: [], merged: true, pushed: true, ...over })
at(THREAD_NOTICES, [
  { type: 'user-text', text: 'Land the export endpoint on master.', newPass: true },
  { type: 'notice', kind: 'gate', message: 'Typecheck passed on ios/export', gate: { step: 'typecheck', branch: 'ios/export', ok: true, log: '', at: Date.now() } },
  { type: 'notice', kind: 'review', message: 'Reviewed by GPT-6.1 Sol: no blocking findings (1 minor)', review: review({ runId: 'r-pass', minor: [finding('src/export.ts', 12, 'The CSV header is built on every row', 'A 10,000-row export rebuilds the header string 10,000 times.')] }) },
  { type: 'notice', kind: 'batch', message: 'Merged by the batch: ios/export → master at 1a2b3c4d5e, pushed' },
  { type: 'user-text', text: 'Now the import side.', newPass: true },
  { type: 'notice', kind: 'gate', message: 'Typecheck failed on ios/import · 3 errors', gate: { step: 'typecheck', branch: 'ios/import', ok: false, log: "src/import.ts(14,7): error TS2322: Type 'string' is not assignable to type 'number'.\nsrc/import.ts(40,3): error TS2554: Expected 2 arguments, but got 1.\nsrc/import.ts(58,11): error TS2339: Property 'rows' does not exist on type 'Import'.\n\nFound 3 errors in 1 file.\n", at: Date.now() } },
  { type: 'notice', kind: 'review', message: 'Reviewed by GPT-6.1 Sol: 2 blocking findings, merge held', review: review({ runId: 'r-held', outcome: 'held', branch: 'ios/import', reviewerId: 'ios-notices-reviewer', merged: false, pushed: false, blocking: [finding('src/import.ts', 40, 'parseRow drops the last column when the line ends with a comma', 'A row "a,b," imports as two cells; the third, empty, is lost and every later column shifts left.', 'CONFIRMED'), finding('src/import.ts', 58, 'The import runs on the main thread', 'A 50 MB file freezes the window for the length of the parse.', 'PLAUSIBLE')], minor: [finding('src/import.ts', 3, 'Unused import of path', '')] }) },
  { type: 'notice', kind: 'review', message: 'Merged anyway: 1 blocking finding overridden', review: review({ runId: 'r-over', outcome: 'merged-anyway', branch: 'ios/import-2', blocking: [finding('src/import.ts', 9, 'Dead code after the early return', 'None at runtime; the branch is unreachable.', 'CONFIRMED')] }) },
  { type: 'notice', kind: 'review', message: 'Review by GPT-6.1 Sol timed out after 15 min, merged without it', review: review({ runId: 'r-time', outcome: 'timeout', minutes: 15 }) },
  { type: 'notice', kind: 'account-gone', account: 'work@example.com', message: 'Account work@example.com is gone from this host; routing automatically from here (09:14)' },
  status('idle')
])

export const THREAD_FAILURES = 'ios-failures'
await makeTyped(THREAD_FAILURES, 'chat', 'Every way a turn fails')
const fail = (kind: FailureKind, account: string | null, summary: string, cause: string): AgentEvent => ({ type: 'error', message: summary, failure: { kind, account, summary, cause } })
at(THREAD_FAILURES, [
  { type: 'user-text', text: 'Show me every failure kind.', newPass: true },
  fail('oauth_expired', 'landon@example.com', 'Anthropic session for landon@example.com expired and could not be refreshed', 'The stored sign-in lapsed and its refresh was refused; signing in again mints a new one.'),
  fail('account_unknown', 'work@example.com', 'Account work@example.com is no longer on file', 'The account was removed or cancelled, so there is no sign-in to route this thread under.'),
  fail('token_expired', 'landon@example.com', 'The token for landon@example.com expired on this instance', 'This instance does not own the gateway and never refreshes tokens; the owner renews it on its next use.'),
  fail('rate_limited', 'landon@example.com', 'landon@example.com hit its 5-hour limit', 'The usage window is spent until it resets; another account with room can take the thread.'),
  fail('quota', 'landon@example.com', 'landon@example.com is out of credits', 'The plan has nothing left to spend; top it up or route the thread to another account.'),
  fail('key_invalid', 'build-key', 'Meta refused the key build-key', 'The key was revoked or never valid; make a new one at dev.meta.ai and add it in Settings → Accounts.'),
  fail('model_unavailable', null, 'gpt-6.1-sol is not available on this host', 'The installed Codex CLI is older than the model needs (0.162.1 or newer), or the provider refused the model.'),
  fail('network', null, 'Could not reach Anthropic', 'The connection dropped or was refused: a network change here, or an outage on their side.'),
  fail('harness_crashed', null, 'The Claude Code process died mid-turn', 'Its stream ended before the turn finished; the conversation can pick up from its last message.'),
  fail('unknown', null, 'The turn failed', 'The harness gave no reason.'),
  { type: 'status', status: 'error' }
])

// One cap on a routed thread with room elsewhere: the card's three actions.
await makeTyped('ios-capped', 'chat', 'A capped turn')
at('ios-capped', [
  { type: 'user-text', text: 'Summarise the export.', newPass: true },
  fail('rate_limited', 'landon@example.com', 'landon@example.com hit its 5-hour limit', 'The usage window is spent until it resets; another account with room can take the thread.'),
  { type: 'status', status: 'error' }
])

export const THREAD_PREAMBLE = 'ios-preamble'
await makeTyped(THREAD_PREAMBLE, 'implementation', 'Rename the config keys (with rules)')
const rules = '- Work in your own git worktree: `git worktree add .claude/worktrees/rename-the-config-keys -b rename-the-config-keys master`.\n- Run typecheck and the tests you wrote; land with merge_branch.\n- Never touch /Applications/TempCode.app.'
at(THREAD_PREAMBLE, [
  { type: 'user-text', text: 'Rename every config key from camelCase to kebab-case.', preamble: { text: rules, words: rules.split(/\s+/).filter(Boolean).length }, newPass: true },
  answer('p1', 'Renamed 14 keys; the migration reads both forms for one release.'),
  { type: 'turn-complete' },
  status('idle')
])

export const THREAD_HANDOFF = 'ios-handoff'
await makeTyped(THREAD_HANDOFF, 'planning', 'Plan the passkey rollout')
await makeTyped('ios-handoff-build', 'implementation', 'Plan the passkey rollout')
say('ios-handoff-build', 'Build it from the plan.', 'Started.')
at(THREAD_HANDOFF, [
  { type: 'user-text', text: 'Plan the passkey rollout.', newPass: true },
  answer('h1', 'The plan is written.'),
  { type: 'plan-handoff', sessionId: 'ios-handoff-build', title: 'Plan the passkey rollout', how: 'auto' },
  { type: 'turn-complete' },
  status('idle')
])

// A chat for the streaming proof (POST /stream plays a turn into it): one
// settled turn of about 1,400 words, so `TC_TEST_SEGMENT=chat` opens on prose.
export const THREAD_STREAM = 'ios-streaming'
await makeTyped(THREAD_STREAM, 'chat', 'Streaming on the phone')
const streamParagraph = (n: number): string =>
  Array.from({ length: 6 }, (_, i) => `Sentence ${i + 1} of paragraph ${n} explains how the gateway forwards a request, swaps in the routed account and records the limit headers the answer carries.`).join(' ')
const streamSeedAnswer = [
  'The gateway sits between every harness and the provider. ' + streamParagraph(1),
  streamParagraph(2),
  streamParagraph(3),
  '- the plain-http port carries the thread scope on its path\n- one https port per codex thread keeps the origin\n- every answer feeds the headroom store',
  '```ts\nconst route = await gateway.scopedCodexUrl(threadId)\nconst answer = await forward(route, request)\n```',
  streamParagraph(4),
  streamParagraph(5),
  streamParagraph(6),
  streamParagraph(7),
  streamParagraph(8)
].join('\n\n')
at(THREAD_STREAM, [
  { type: 'user-text', text: 'Explain the gateway.', model: 'claude-sonnet-5-5', reasoning: 'medium', newPass: true },
  ...think('st0', 'The gateway has two listeners and a headroom store; three paragraphs each.'),
  answer('st0a', streamSeedAnswer),
  { type: 'turn-complete', costUsd: 0.12, inputTokens: 4_000, outputTokens: 1_900 },
  status('idle')
])

// Keep board tasks, rounds and sources outside a cold tail for the phone's
// history proof. A single merged block keeps the board itself readable.
for (const id of [THREAD_IMPL, THREAD_RESEARCH]) {
  at(id, [
    ...Array.from({ length: 650 }, (_, i): AgentEvent => ({ type: 'thinking', msgId: 'history-padding', blockIndex: 0, delta: true, text: ` ${i}` })),
    { type: 'thinking', msgId: 'history-padding', blockIndex: 0, delta: false, text: 'Earlier history replayed.' },
    status(id === THREAD_IMPL ? 'waiting' : 'idle')
  ])
}

// ── the performance proof's fixtures (TC_PROOF_SET=perf, scripts/lib/ios-perf-seeds.ts) ──
// Made only when asked: 16,000 rows more would slow every boot of the gate's client tests.
// TC_TEST_MANY_THREADS=<n>: a repo of its own with that many finished threads, for the nav set's long page.
const many = Number(process.env.TC_TEST_MANY_THREADS ?? 0)
if (many > 0) {
  const dir = join(mkdtempSync(join(tmpdir(), 'tc-ios-many-')), 'many-threads')
  mkdirSync(dir, { recursive: true })
  const place = await server.registry.createWorkspace(dir, 'many-threads')
  const long = await server.registry.createProject(place.id, 'many-threads', 'local')
  for (let i = 0; i < many; i++) await make(`ios-many-${i}`, { projectId: long.id, threadType: 'chat', title: `Finished thread ${i + 1}` })
}
// A project of their own holds the threads the runs open; the sessions `/load` moves sit
// in the second workspace, outside it.
if (process.env.TC_TEST_PERF_SEEDS === '1') {
  const perfProject = await server.registry.createProject(workspace.id, 'perf-project', 'local')
  for (const thread of Object.values(PERF_THREADS)) {
    await make(thread.id, { reasoning: 'medium', projectId: perfProject.id, threadType: thread.type, title: thread.title })
    at(thread.id, perfThread(thread.id, thread))
  }
  server.registry.setMaster(PERF_THREADS.master.id, true)
  for (const [i, id] of PERF_CHILDREN.entries()) {
    await make(id, { projectId: perfProject.id, threadType: 'implementation', title: `Perf child ${i + 1}`, masterId: PERF_THREADS.master.id, startedBy: PERF_THREADS.master.id })
    at(id, [{ type: 'user-text', text: `Build part ${i + 1}.`, newPass: true }, status('running')])
  }
  server.batches.seedRow(batchRowMidRun(PERF_THREADS.master.id, { landed: [], pending: PERF_CHILDREN }, Date.now()))
  await make(PERF_SIBLING, { projectId: perfProject.id, threadType: 'chat', title: 'Perf sibling' })
  say(PERF_SIBLING, 'Is the gate green?', 'It is.')
  for (const [i, id] of PERF_LOAD.entries()) {
    await make(id, { projectId: project2.id, threadType: 'chat', title: `Perf load ${i + 1}` })
    at(id, [{ type: 'user-text', text: `Keep busy ${i + 1}.`, newPass: true }, status('running')])
  }
}

// ── accounts: two Claude accounts with different headroom (thread 24's chip and menu) ──
const hour = 3_600_000
export const META_KEY = 'build-key'
const seededAccounts: AccountsSnapshot = {
  updatedAt: Date.now(),
  providers: {
    claude: {
      pinned: null,
      owner: null,
      profiles: [
        { name: 'work@example.com', email: 'work@example.com', nickname: 'nora', color: '#5b8def', createdAt: Date.now() - 30 * 24 * hour, active: true },
        { name: 'spare@example.com', email: 'spare@example.com', color: '#d97757', createdAt: Date.now() - 10 * 24 * hour, active: false }
      ],
      reports: [
        { profileName: 'work@example.com', windows: [{ label: '5h', usedPercent: 12, resetsAt: Date.now() + 3 * hour, periodMs: 5 * hour }, { label: 'Weekly', usedPercent: 40, resetsAt: Date.now() + 3 * 24 * hour, periodMs: 7 * 24 * hour }] },
        { profileName: 'spare@example.com', windows: [{ label: '5h', usedPercent: 91, resetsAt: Date.now() + 40 * 60_000, periodMs: 5 * hour }, { label: 'Weekly', usedPercent: 55, resetsAt: Date.now() + 2 * 24 * hour, periodMs: 7 * 24 * hour }] }
      ],
      headroom: {
        'work@example.com': { room: 0.8, ratePerMin: 3, seenAt: Date.now() },
        'spare@example.com': { room: 0.1, ratePerMin: 12, resetsAt: Date.now() + 40 * 60_000, seenAt: Date.now() }
      }
    },
    codex: { pinned: null, profiles: [], reports: [], owner: null },
    cursor: { pinned: null, profiles: [], reports: [], owner: null },
    // One Meta Model API key: static, pay as you go, no usage windows.
    meta: {
      pinned: null,
      owner: null,
      profiles: [{ name: META_KEY, color: '#0866ff', createdAt: Date.now() - 2 * 24 * hour, active: false, static: true, kind: 'key' }],
      reports: [{ profileName: META_KEY, windows: [], note: 'pay as you go' }]
    },
    muse: { pinned: null, profiles: [], reports: [], owner: null },
    // Antigravity logins are host-local: one signed in here, one on the second host. The phone lists only this host's.
    antigravity: {
      pinned: null,
      owner: null,
      profiles: [
        { name: `agy-1@${server.environmentId}`, nickname: 'studio', color: '#4285f4', createdAt: Date.now() - 3 * 24 * hour, active: true, host: server.environmentId },
        { name: `agy-1@${second.environmentId}`, nickname: 'second host', color: '#34a853', createdAt: Date.now() - 3 * 24 * hour, active: true, host: second.environmentId }
      ],
      reports: [{ profileName: `agy-1@${server.environmentId}`, windows: [{ label: '5h', usedPercent: 20, resetsAt: Date.now() + 2 * hour, periodMs: 5 * hour }, { label: 'Weekly', usedPercent: 35, resetsAt: Date.now() + 4 * 24 * hour, periodMs: 7 * 24 * hour }] }]
    }
  }
}
// The service has no vault here: hold the seeded snapshot in place of its rebuild (the poll would empty it).
const accountsService = server.accounts as unknown as { snap: AccountsSnapshot; built: boolean; rebuild: () => Promise<void>; listeners: Set<(s: AccountsSnapshot) => void> }
accountsService.rebuild = async () => {}
accountsService.snap = seededAccounts
accountsService.built = true
server.registry.setAccount('ios-pinned', 'work@example.com') // a thread on an account
server.registry.setProjectAccounts(project2.id, { claude: 'work@example.com' }) // ios-question reads "From project billing-page"

// Thread 25: the plan flow and project settings. A complete plan with its
// build started, a complete plan waiting for Start, a project with a
// preamble of its own, a workspace default and a review override.
if (!server.registry.get('ios-plan-built')) {
  const writePlan = (meta: { planPath: string | null }, title: string): void => {
    if (!meta.planPath) throw new Error('a planning thread has no plan path')
    mkdirSync(dirname(meta.planPath), { recursive: true })
    writeFileSync(meta.planPath, `# ${title}\n\n## Overview\n\nOne paragraph.\n\n## Tasks\n\n- [ ] First task\n- [ ] Second task\n`)
  }
  // The plan is live while the build is created, so linkPlanHandoff links both ways and lands the handoff row without archiving the plan.
  const built = await makeTyped('ios-plan-built', 'planning', 'Plan: Split the billing export')
  writePlan(built, 'Split the billing export')
  say('ios-plan-built', 'Plan the split of the billing export', 'The plan is written.')
  server.registry.append('ios-plan-built', { type: 'status', status: 'running' })
  await makeTyped('ios-plan-build', 'implementation', 'Split the billing export', { planPath: built.planPath })
  server.registry.append('ios-plan-build', { type: 'user-text', text: 'Implement the plan "Split the billing export".' })
  server.registry.append('ios-plan-built', { type: 'status', status: 'idle' })
  // Its project's plans override turns auto-start off, so completePlan stamps the plan and starts nothing.
  server.registry.setPlanSettings(project2.id, { ...DEFAULT_PLAN_SETTINGS, autoImplement: false })
  const waiting = await makeTyped('ios-plan-waiting', 'planning', 'Plan: Move invoices to the ledger', { projectId: project2.id })
  writePlan(waiting, 'Move invoices to the ledger')
  say('ios-plan-waiting', 'Plan the ledger move', 'The plan is ready.')
  await server.registry.completePlan('ios-plan-waiting')
  server.registry.setProjectPreamble(project2.id, '- Work in `{{worktree}}` on {{host}}.\n- Keep {{project}} green before you merge.', true)
  server.registry.setWorkspacePreamble(workspace.id, '- Commit often, plain prose.', true)
  server.registry.setReviewSettings(project.id, { ...DEFAULT_REVIEW_SETTINGS, beforeMerge: true, provider: 'claude', model: 'claude-sonnet-5-5', reasoning: 'medium', maxMinutes: 10 })
}

// ── the 2026-10-21/22 features (scripts/lib/ios-seeds.ts) ───────────────
// The master's batch: the master watching, four children of three types
// (one done, one running behind it, a complete plan whose build is the
// running one, an idle research), the batch row mid-run with a streaming
// shell step, and the queued child above.
export const THREAD_MASTER = 'ios-master'
server.registry.append(THREAD_MASTER, { type: 'status', status: 'watching' })
await make('ios-master-impl-a', { projectId: project.id, threadType: 'implementation', title: 'Rebuild the rollup writer', masterId: THREAD_MASTER, startedBy: THREAD_MASTER })
say('ios-master-impl-a', 'Rebuild the rollup writer.', 'Landed on master.')
server.registry.append('ios-master-impl-a', { type: 'status', status: 'done' })
await make('ios-master-impl-b', { projectId: project.id, threadType: 'implementation', title: 'Backfill the March rollups', masterId: THREAD_MASTER, after: 'ios-master-impl-a', startedBy: THREAD_MASTER })
server.registry.append('ios-master-impl-b', { type: 'user-text', text: 'Backfill every rollup since March.', newPass: true })
server.registry.append('ios-master-impl-b', { type: 'status', status: 'running' })
await make('ios-master-plan', { projectId: project.id, threadType: 'planning', title: 'Plan the backfill', masterId: THREAD_MASTER, startedBy: THREAD_MASTER })
say('ios-master-plan', 'Plan the backfill.', 'The plan is complete; the build has started.')
server.store.updateSession('ios-master-plan', { planCompletedAt: Date.now() - 600_000, implementationId: 'ios-master-impl-b' })
await make('ios-master-research', { projectId: project.id, threadType: 'research', agentType: 'explorer', title: 'Which rollups are read?', masterId: THREAD_MASTER, startedBy: THREAD_MASTER })
say('ios-master-research', 'Which rollups does the dashboard read?', 'Seven of the twelve.')
const MASTER_CHILDREN = { landed: ['ios-master-impl-a', 'ios-master-research'], pending: ['ios-master-impl-b', 'ios-master-plan', THREAD_QUEUED] }
// One thing the master raised, seeded on the row itself: the tool would send a notice to whatever phone this
// process's environment names.
server.batches.seedRow({ ...batchRowMidRun(THREAD_MASTER, MASTER_CHILDREN, Date.now()), needs: [{ id: 'n-publish', title: 'Press Publish once the tests pass', detail: 'Settings, This Mac, Publish', at: Date.now() - 4 * 60_000 }] })
// The board's head and its timeline: the master's status in its own words, and a night of facts written with
// their own times, as the engine and the Away switch would have written them.
server.registry.notes.write(THREAD_MASTER, ['## State', '', 'Two changes are merged and the tests are running.', ''].join('\n'))
const boardNow = Date.now()
const boardFact = (masterId: string, ago: number, entry: Record<string, unknown> & { kind: string; sessionId?: string }): void =>
  server.store.addBatchFact(masterId, boardNow - ago, entry.kind, entry.sessionId ?? null, JSON.stringify({ ...entry, at: boardNow - ago }))
const HOUR = 3_600_000
boardFact(THREAD_MASTER, 26 * HOUR, { kind: 'step', stepId: 'gate', title: 'Gate', stepStatus: 'failed', text: 'typecheck: src/rollup.ts(41,7): error TS2322' })
boardFact(THREAD_MASTER, 25 * HOUR, { kind: 'limited', sessionId: 'ios-master-impl-b', title: 'Backfill the March rollups', text: 'Usage cap' })
boardFact('', 7 * HOUR, { kind: 'away', text: 'code', on: true })
boardFact(THREAD_MASTER, 6 * HOUR, { kind: 'landed', sessionId: 'ios-master-research', title: 'Which rollups are read?' })
boardFact(THREAD_MASTER, 5 * HOUR, { kind: 'errored', sessionId: 'ios-master-impl-b', title: 'Backfill the March rollups', text: 'The network dropped' })
boardFact(THREAD_MASTER, 3 * HOUR, { kind: 'landed', sessionId: 'ios-master-impl-a', title: 'Rebuild the rollup writer' })
boardFact(THREAD_MASTER, 2 * HOUR, { kind: 'step', stepId: 'gate', title: 'Gate', stepStatus: 'passed', text: 'passed in 4m 12s' })
// Lane P1 of the Docket Philosophy batch: a second master whose board shows the orders and the limit rows (the
// proof's `orders` set). Two threads are in a review, two are stopped on Fable with Opus 5.5 free (Resume as Opus),
// one is stopped on a Sol window that has room again (Resume), one works and one has landed.
export const THREAD_ORDERS = 'ios-orders'
const STRIP_FABLE = 'claude-fable-5-2'
const STRIP_SOL = 'gpt-6.2-sol'
const stripNow = Date.now()
const fableBack = stripNow + 70 * 60_000
// The host stamps a stop's limit from its account picture every 30 s (sessions.ts restampLimits): the picture says
// what the seeds say, for these two models alone, so a stamp changes nothing and every other thread reads the
// real router.
const routerNow = server.registry.limits
if (routerNow) {
  server.registry.limits = Object.assign(Object.create(routerNow) as typeof routerNow, {
    hasRoom: (provider: Parameters<NonNullable<typeof routerNow.hasRoom>>[0], model: string | null, account: string | null): boolean =>
      model === STRIP_SOL ? true : model === STRIP_FABLE ? false : (routerNow.hasRoom?.(provider, model, account) ?? false),
    roomElsewhere: (provider: Parameters<NonNullable<typeof routerNow.roomElsewhere>>[0], model: string | null, account: string | null): boolean | null =>
      model === STRIP_FABLE ? false : model === FABLE_FALLBACK_MODEL && account === null ? true : (routerNow.roomElsewhere?.(provider, model, account) ?? null),
    opensRead: (provider: Parameters<NonNullable<typeof routerNow.opensRead>>[0], model: string | null): { at: number; asOf: number | null } | null =>
      model === STRIP_FABLE ? { at: fableBack, asOf: stripNow } : (routerNow.opensRead?.(provider, model) ?? null)
  })
}
await make(THREAD_ORDERS, { projectId: project.id, threadType: 'chat', title: 'Run the billing batch' })
say(THREAD_ORDERS, 'Run the billing batch to the end.', 'Seven threads are out.')
server.registry.setMaster(THREAD_ORDERS, true)
server.registry.append(THREAD_ORDERS, { type: 'status', status: 'watching' })
server.registry.notes.write(THREAD_ORDERS, ['## State', '', 'Two threads are in review and three wait on usage limits.', ''].join('\n'))
const order = (id: string, title: string, extra: Partial<CreateInput> = {}): Promise<unknown> =>
  make(id, { projectId: project.id, threadType: 'implementation', title, masterId: THREAD_ORDERS, startedBy: THREAD_ORDERS, ...extra })
const working = (id: string, ask: string, state: string): void => {
  at(id, [{ type: 'user-text', text: ask, newPass: true }, { type: 'status', status: 'running' }])
  server.registry.notes.write(id, ['## State', '', state, ''].join('\n'))
}
const limited = (id: string, ask: string, summary: string, limit: NonNullable<NonNullable<Extract<AgentEvent, { type: 'error' }>['failure']>['limit']>): void =>
  at(id, [
    { type: 'user-text', text: ask, newPass: true },
    { type: 'error', message: summary, failure: { kind: 'rate_limited', account: 'landon@example.com', summary, cause: 'The usage window is spent until it resets.', limit } },
    { type: 'status', status: 'error' }
  ])
await order('ios-orders-review-a', 'Invoice totals')
working('ios-orders-review-a', 'Round the invoice totals half up.', 'In review: two reviewers are reading the change')
await order('ios-orders-review-b', 'Tax lines')
working('ios-orders-review-b', 'Add the tax lines to the export.', 'In review, second pass: fixing one thing the reviewers found')
await order('ios-orders-work', 'Refund flow')
working('ios-orders-work', 'Build the refund flow.', 'Writing the refund tests')
await order('ios-orders-fable-a', 'Export to CSV', { model: STRIP_FABLE })
limited('ios-orders-fable-a', 'Export the ledger to CSV.', 'Fable is out of usage', { window: { model: 'Fable' }, resetsAt: fableBack, asOf: stripNow, room: false, fallback: true })
await order('ios-orders-fable-b', 'Receipt email', { model: STRIP_FABLE })
limited('ios-orders-fable-b', 'Send the receipt email.', 'Fable is out of usage', { window: { model: 'Fable' }, resetsAt: fableBack, asOf: stripNow, room: false, fallback: true })
await order('ios-orders-sol', 'Ledger import', { provider: 'codex', model: STRIP_SOL })
limited('ios-orders-sol', 'Import the old ledger.', 'The 5-hour window is spent', { window: '5h', resetsAt: stripNow - 5 * 60_000, asOf: stripNow, room: true })
await order('ios-orders-done', 'Currency table')
say('ios-orders-done', 'Add the currency table.', 'Landed on master.')
server.registry.append('ios-orders-done', { type: 'status', status: 'done' })
const ordersRow = batchRowMidRun(THREAD_ORDERS, { landed: ['ios-orders-done'], pending: ['ios-orders-review-a', 'ios-orders-review-b', 'ios-orders-work', 'ios-orders-fable-a', 'ios-orders-fable-b', 'ios-orders-sol'] }, stripNow)
// No step of this batch runs: its board is its threads and its limits.
server.batches.seedRow({ ...ordersRow, steps: ordersRow.steps.map((step) => (step.status === 'running' ? { ...step, status: 'pending', detail: '', at: null, log: [] } : step)) })

// Lane P2 of the Docket Philosophy batch: a master he left eight hours ago (the proof's `board` set). Its updates,
// his message and every thread's rows are real rows, appended through the host and then given their own past times
// in the store (`nightRows`); the timeline's facts are written with their times as the engine would have written
// them; his seen mark is the host's own setting. The host cannot be made to give fixed, late or missing times, a
// merge-queue place or a quiet command on demand, so those four are stubs laid between an object and its prototype
// (as P1 laid one over `registry.limits`), for these two masters' threads alone: the estimator's answers
// (`nightTimes`), the gate queue's `aheadOf` for "Conflict screen", and "Search offline"'s quiet on its busy line.
export const THREAD_NIGHT = 'ios-night'
export const THREAD_NIGHT_HELD = 'ios-night-held'
const NIGHT_WRITES = 'ios-night-writes'
const NIGHT_IPAD = 'ios-night-ipad'
const NIGHT_SEARCH = 'ios-night-search'
const NIGHT_CONFLICT = 'ios-night-conflict'
const NIGHT_SYNC_LOG = 'ios-night-sync-log'
const NIGHT_IPAD_EXPLORER = 'ios-night-ipad-explorer'
const NIGHT_IPAD_REVIEWER = 'ios-night-ipad-reviewer'
const MIN = 60_000
const nightAt = Date.now()
const nightDb = (server.store as unknown as { db: DatabaseSync }).db
/** Rows appended now, then moved to `ago` before now in the store: no reader has read them yet. */
const nightRows = (id: string, ago: number, write: () => void): void => {
  const from = server.store.lastSeq(id)
  write()
  server.store.flushEvents()
  nightDb.prepare('UPDATE events SET ts = ? WHERE session_id = ? AND seq > ?').run(nightAt - ago, id, from)
}
const nightThread = async (id: string, title: string, masterId: string, ago: number, extra: Partial<CreateInput> = {}): Promise<void> => {
  await make(id, { projectId: project.id, threadType: 'implementation', title, masterId, startedBy: masterId, ...extra })
  nightDb.prepare('UPDATE sessions SET created_at = ? WHERE id = ?').run(nightAt - ago, id)
}
const nightState = (id: string, ago: number, line: string): void =>
  nightRows(id, ago, () => void server.registry.notes.write(id, ['## State', '', line, ''].join('\n'), nightAt - ago, 'tool'))
// The master: created eleven hours ago, so its timeline reads back to its first fact.
await make(THREAD_NIGHT, { projectId: project.id, threadType: 'chat', title: 'Ship the offline mode' })
nightDb.prepare('UPDATE sessions SET created_at = ? WHERE id = ?').run(nightAt - 11 * HOUR, THREAD_NIGHT)
nightRows(THREAD_NIGHT, 10.5 * HOUR, () => say(THREAD_NIGHT, 'Ship the offline mode overnight.', 'Eight threads, landing as they finish.'))
// His updates through post_status's own path, oldest first, the three before his look and the seven after it. The
// master is marked one after them, so no reader holds a post's time from before it moved.
const NIGHT_POSTS: [number, string][] = [
  [9 * HOUR, 'Started six threads for offline mode; two are reading the sync code first.'],
  [8.6 * HOUR, 'The cache layer is in; offline reads come next.'],
  [8.2 * HOUR, 'Offline reads are underway; the first screen opens with no network.'],
  [7.5 * HOUR, 'Offline reads work on the phone; writes are next.'],
  [6.3 * HOUR, 'Two threads are done; the iPad layout is slower than planned.'],
  [5.1 * HOUR, 'The iPad layout failed once on the simulator and is running again.'],
  [4 * HOUR, 'Sync conflicts now ask which copy to keep.'],
  [2.75 * HOUR, 'Search offline is running its tests; the conflict screen waits its turn to merge.'],
  // Under an hour: the list says its age, not its clock time.
  [40 * MIN, 'Three threads are done; offline writes should finish within the hour.'],
  [25 * MIN, 'Offline writes are nearly done; the tests and the release come after.']
]
const NIGHT_LOOKED = 8 * HOUR
for (const [ago, line] of NIGHT_POSTS) {
  nightRows(THREAD_NIGHT, ago, () => {
    const answer = appPostStatus(server.registry, server.registry.get(THREAD_NIGHT)!, { status: line })
    if (!answer.startsWith('posted')) throw new Error(`ios-night post refused: ${answer}`)
  })
  // His one message, between the posts, as his own window writes it.
  if (ago === 8.2 * HOUR)
    nightRows(THREAD_NIGHT, 8.05 * HOUR, () => server.registry.append(THREAD_NIGHT, { type: 'user-text', text: 'Keep going overnight. Ask me only for the Apple code.', by: { kind: 'owner' } }))
}
server.registry.setMaster(THREAD_NIGHT, true)
server.registry.append(THREAD_NIGHT, { type: 'status', status: 'watching' })
// Its threads. Finished: three, one after his look.
for (const [id, title, ago] of [['ios-night-cache', 'Cache layer', 10 * HOUR], ['ios-night-reads', 'Offline reads', 8.8 * HOUR], ['ios-night-banner', 'Offline banner', 70 * MIN]] as const) {
  await nightThread(id, title, THREAD_NIGHT, 10.4 * HOUR)
  nightRows(id, ago + 40 * MIN, () => server.registry.append(id, { type: 'user-text', text: `Build the ${title.toLowerCase()}.`, newPass: true }))
  nightRows(id, ago, () => {
    server.registry.append(id, { type: 'assistant-text', text: 'Landed on master.', delta: false, msgId: `${id}-m1`, blockIndex: 0 })
    server.registry.append(id, { type: 'turn-complete' })
    server.registry.append(id, { type: 'status', status: 'done' })
  })
}
// Working: one with its own status after his look, one that slipped, one quiet in a long command.
await nightThread(NIGHT_WRITES, 'Offline writes', THREAD_NIGHT, 3 * HOUR)
nightRows(NIGHT_WRITES, 3 * HOUR, () => {
  say(NIGHT_WRITES, 'Queue writes on the phone and replay them when the network returns.', 'The queue is in; replay is next.')
  server.registry.append(NIGHT_WRITES, { type: 'user-text', text: 'Go on with the replay.', newPass: true })
  server.registry.append(NIGHT_WRITES, { type: 'status', status: 'running' })
})
// Its task list: the row's tally, under its percent.
nightRows(NIGHT_WRITES, 35 * MIN, () =>
  at(NIGHT_WRITES, [
    todos('nw-tasks', [
      ['Queue a write while offline', 'completed'],
      ['Keep the queue across a relaunch', 'completed'],
      ['Replay in order when the network returns', 'completed'],
      ['Drop a write the server already has', 'completed'],
      ['Show what is still queued', 'in_progress'],
      ['Tests for the replay', 'pending'],
      ['Docs', 'pending']
    ])
  ])
)
nightState(NIGHT_WRITES, 30 * MIN, 'Writes queue on the phone and replay when the network returns.')
await nightThread(NIGHT_IPAD, 'iPad layout', THREAD_NIGHT, 7 * HOUR)
nightRows(NIGHT_IPAD, 5 * HOUR, () => at(NIGHT_IPAD, [{ type: 'user-text', text: 'Lay the offline screens out for the iPad.', newPass: true }, { type: 'status', status: 'running' }]))
nightState(NIGHT_IPAD, 3.3 * HOUR, 'The split view works; the sidebar still jumps on rotation.')
// Two subagents of iPad layout, the first Working row, at work, each with a time (`nightTimes`, the stand-in's
// `agentTimes`): the row's timed agent lines, and each one's own "Done about …, NN%". Both run: one that waits on him
// moves the row under Needs you, where no time is drawn.
for (const [id, agentType, title, ask] of [
  [NIGHT_IPAD_EXPLORER, 'explorer', 'Read the split view code', 'Find where the split view lays out its sidebar on rotation.'],
  [NIGHT_IPAD_REVIEWER, 'reviewer', 'Review the rotation fix', 'Review the rotation fix for a sidebar that jumps.']
] as const) {
  await make(id, { parentId: NIGHT_IPAD, projectId: project.id, agentType, title })
  nightRows(id, 20 * MIN, () => at(id, [{ type: 'user-text', text: ask }, { type: 'status', status: 'running' }]))
}
await nightThread(NIGHT_SEARCH, 'Search offline', THREAD_NIGHT, 4 * HOUR)
const nightSuite = { callId: 'night-suite', command: 'bun run test', label: 'Run the whole suite' }
nightRows(NIGHT_SEARCH, 34 * MIN, () =>
  at(NIGHT_SEARCH, [
    { type: 'user-text', text: 'Make search work with no network.', newPass: true },
    { type: 'status', status: 'running' },
    { type: 'tool-call', callId: nightSuite.callId, name: 'Bash', input: { command: nightSuite.command, description: nightSuite.label } },
    // No harness keeps a live item for this call. Seed its item so the phone can ask the host for its output.
    {
      type: 'background-tasks',
      tasks: [nightSuite.label],
      items: [{ ...nightSuite, id: `call:${nightSuite.callId}`, kind: 'shell', startedAt: nightAt - 34 * MIN, foreground: true }]
    }
  ])
)
// Waiting: one in the merge queue, one queued behind "Offline writes".
await nightThread(NIGHT_CONFLICT, 'Conflict screen', THREAD_NIGHT, 6 * HOUR)
nightRows(NIGHT_CONFLICT, 50 * MIN, () => at(NIGHT_CONFLICT, [{ type: 'user-text', text: 'Ask which copy to keep when two edits clash.', newPass: true }, { type: 'status', status: 'running' }]))
await nightThread(NIGHT_SYNC_LOG, 'Sync log', THREAD_NIGHT, 9 * HOUR, { after: NIGHT_WRITES })
// Queued since it was made: a row of now would read as the batch moving after his newest update (a stale head).
nightRows(NIGHT_SYNC_LOG, 9 * HOUR, () => at(NIGHT_SYNC_LOG, [{ type: 'user-text', text: 'Show a log of what synced once the writes land' }, { type: 'status', status: 'queued' }]))
// The batch: land as they finish, then the stored Gate and Release; one thing he must do.
const nightRow = freshRow(THREAD_NIGHT, {
  land: 'as-they-finish',
  steps: [
    { id: 'land', name: 'Land', kind: 'land' },
    { id: 'gate', name: 'Gate', kind: 'gate' },
    { id: 'release', name: 'Release', kind: 'release' }
  ],
  then: 'notify',
  summary: 'Land as they finish, gate once, then release'
})
const nightLanded = ['ios-night-cache', 'ios-night-reads', 'ios-night-banner']
nightRow.steps = nightRow.steps.map((step) =>
  step.id === 'land' ? { ...step, status: 'running', detail: '3 of 8 branches landed', at: nightAt - 70 * MIN, startedAt: nightAt - 10 * HOUR, progress: { done: 3, total: 8 } } : step
)
server.batches.seedRow({
  ...nightRow,
  landed: nightLanded,
  branches: Object.fromEntries(nightLanded.map((id) => [id, `ios/${id}`])),
  subjects: Object.fromEntries(nightLanded.map((id) => [id, [`${id}: landed`]])),
  armed: false,
  needs: [{ id: 'n-apple-code', title: 'Enter the code Apple sent to your phone', detail: 'The release waits for this sign-in to App Store Connect', at: nightAt - 12 * MIN }]
})
// The held master: two threads at work, one with no estimate, so its batch has no finish.
await make(THREAD_NIGHT_HELD, { projectId: project.id, threadType: 'chat', title: 'Polish the widgets' })
nightDb.prepare('UPDATE sessions SET created_at = ? WHERE id = ?').run(nightAt - 2 * HOUR, THREAD_NIGHT_HELD)
nightRows(THREAD_NIGHT_HELD, 100 * MIN, () => say(THREAD_NIGHT_HELD, 'Polish the home screen widgets.', 'Two threads are out.'))
nightRows(THREAD_NIGHT_HELD, 15 * MIN, () => {
  const answer = appPostStatus(server.registry, server.registry.get(THREAD_NIGHT_HELD)!, { status: 'Both widget threads are building; no estimate for the iPad one yet.' })
  if (!answer.startsWith('posted')) throw new Error(`ios-night-held post refused: ${answer}`)
})
server.registry.setMaster(THREAD_NIGHT_HELD, true)
server.registry.append(THREAD_NIGHT_HELD, { type: 'status', status: 'watching' })
for (const [id, title] of [['ios-night-held-sizes', 'Widget sizes'], ['ios-night-held-ipad', 'iPad layout']] as const) {
  await nightThread(id, title, THREAD_NIGHT_HELD, 90 * MIN)
  nightRows(id, 90 * MIN, () => at(id, [{ type: 'user-text', text: `${title} for the widgets.`, newPass: true }, { type: 'status', status: 'running' }]))
}
const heldRow = freshRow(THREAD_NIGHT_HELD, { ...nightRow.rules, summary: 'Land as they finish, gate once, then release' })
server.batches.seedRow({ ...heldRow, armed: false })
// The facts between the updates. What the host recorded on its own as the rows went in (each thread's start and
// status) goes first: these are the night's facts, at their own times.
nightDb.prepare('DELETE FROM batch_timeline WHERE master_id IN (?, ?)').run(THREAD_NIGHT, THREAD_NIGHT_HELD)
const nightFact = (masterId: string, ago: number, entry: Record<string, unknown> & { kind: string; sessionId?: string }): void =>
  server.store.addBatchFact(masterId, nightAt - ago, entry.kind, entry.sessionId ?? null, JSON.stringify({ ...entry, at: nightAt - ago }))
nightFact(THREAD_NIGHT, 10 * HOUR, { kind: 'landed', sessionId: 'ios-night-cache', title: 'Cache layer' })
nightFact(THREAD_NIGHT, 8.8 * HOUR, { kind: 'landed', sessionId: 'ios-night-reads', title: 'Offline reads' })
nightFact(THREAD_NIGHT, 5.7 * HOUR, { kind: 'decision', sessionId: NIGHT_CONFLICT, title: 'Conflict screen', text: 'Kept both copies when the times match, so nothing is lost.' })
nightFact(THREAD_NIGHT, 5.25 * HOUR, { kind: 'errored', sessionId: NIGHT_IPAD, title: 'iPad layout', text: 'The simulator would not boot' })
nightFact(THREAD_NIGHT, 3.3 * HOUR, { kind: 'thread-status', sessionId: NIGHT_IPAD, title: 'iPad layout', text: 'The split view works; the sidebar still jumps on rotation.' })
nightFact(THREAD_NIGHT, 2 * HOUR, { kind: 'eta', sessionId: NIGHT_IPAD, title: 'iPad layout', eta: nightAt + 55 * MIN, was: nightAt + 35 * MIN, why: 'step-late', text: moveCause('step-late', 'Rotation') })
nightFact(THREAD_NIGHT, 70 * MIN, { kind: 'landed', sessionId: 'ios-night-banner', title: 'Offline banner' })
nightFact(THREAD_NIGHT, 62 * MIN, { kind: 'step', stepId: 'gate', title: 'Gate', stepStatus: 'passed', text: 'passed in 6m 40s' })
nightFact(THREAD_NIGHT, 50 * MIN, { kind: 'eta', eta: nightAt + 130 * MIN, was: nightAt + 85 * MIN, why: 'late', text: moveCause('late') })
nightFact(THREAD_NIGHT, 30 * MIN, { kind: 'thread-status', sessionId: NIGHT_WRITES, title: 'Offline writes', text: 'Writes queue on the phone and replay when the network returns.' })
// His seen mark: he last looked eight hours ago. `POST /night-seen` puts it back, so a launch's own look (the
// phone's dwell calls batch.seen) never changes what the next launch shows.
const seedNightSeen = (): Record<string, unknown> => {
  const seen = { at: nightAt - NIGHT_LOOKED, lookedAt: nightAt - NIGHT_LOOKED }
  server.store.setSetting(FEED_SEEN_PREFIX + THREAD_NIGHT, JSON.stringify(seen))
  server.store.setSetting(FEED_SEEN_PREFIX + THREAD_NIGHT_HELD, JSON.stringify({ at: nightAt - 2 * HOUR, lookedAt: nightAt - 2 * HOUR }))
  return seen
}
seedNightSeen()
// Summarize on the night's board. No model runs under this server, so the master's part is played here, once
// `POST /night-summary` has said how: the host's own order (statusSummary.ts) is read from where it keeps it.
const nightSummary = { mode: 'answer' as 'answer' | 'silent' | 'refuse', line: 'Three threads are done and offline writes are nearly there; only the Apple code waits on you.', afterMs: 4_000, waitMs: 60_000 }
const nightOrders = new Set<string>()
let nightSummaryWatch: ReturnType<typeof setInterval> | undefined
const nightOrder = (): { id: string; at: number; until: number } | null => {
  const raw = server.store.getSetting(SUMMARY_ASK_PREFIX + THREAD_NIGHT)
  return raw ? (JSON.parse(raw) as { id: string; at: number; until: number }) : null
}
const watchNightSummary = (): void => {
  nightSummaryWatch ??= setInterval(() => {
    const asked = nightOrder()
    if (!asked || nightOrders.has(asked.id)) return
    nightOrders.add(asked.id)
    if (nightSummary.mode === 'silent') {
      // The host's wait, cut short: the proof need not sit through its three minutes.
      server.store.setSetting(SUMMARY_ASK_PREFIX + THREAD_NIGHT, JSON.stringify({ ...asked, until: asked.at + nightSummary.waitMs }))
      return
    }
    setTimeout(() => {
      // Only the order that still stands (the host may not yet have forgotten one whose wait is over), and only
      // while the master is to answer.
      const meta = server.registry.get(THREAD_NIGHT)
      const stands = nightOrder()
      if (meta && nightSummary.mode === 'answer' && stands?.id === asked.id && Date.now() <= stands.until) appPostStatus(server.registry, meta, { status: nightSummary.line, summary: asked.id })
    }, nightSummary.afterMs).unref()
  }, 250)
  nightSummaryWatch.unref()
}
// The times, counted from the moment they are asked (to the minute), so a shot taken after a long build reads as
// one taken at boot: "in 40 min" stays 40.
const nightClock = (): number => Math.floor(Date.now() / MIN) * MIN
const nightEta = (now: number, inMin: number, extra: Partial<ThreadEta> = {}): ThreadEta => {
  const at = now + inMin * MIN
  return { at, low: Math.max(now, at - 10 * MIN), high: at + 15 * MIN, asOf: now, basis: { from: 'history', samples: 8 }, ...extra }
}
// Minutes added to a thread's seeded finish while the server runs (`POST /night-live { shift }`).
const nightShift = new Map<string, number>()
const shifted = (id: string, inMin: number): number => inMin + (nightShift.get(id) ?? 0)
// The open tasks of Offline writes in its list's order, each with its time: the open list says when each is done.
const nightSteps = (now: number): NonNullable<ThreadEta['steps']> => [
  { name: 'Show what is still queued', status: 'in_progress', at: now + 12 * MIN },
  { name: 'Tests for the replay', status: 'pending', at: now + 28 * MIN },
  { name: 'Docs', status: 'pending', at: now + 40 * MIN }
]
const nightTimes = (now: number): Map<string, ThreadEta | null> =>
  new Map<string, ThreadEta | null>([
    // The percent is the host's own (`progress`, etaPercent.ts): writes at 63 of a hundred with a task list under
    // it, the iPad layout at 41 with none; Search offline sends none, and has no figure.
    [NIGHT_WRITES, nightEta(now, shifted(NIGHT_WRITES, 40), { basis: { from: 'estimates', samples: 6, ratio: 1.2 }, step: { name: 'Replay queued writes', at: now + 25 * MIN }, progress: { worked: 63 * MIN, total: 100 * MIN, rate: 0 }, steps: nightSteps(now) })],
    [NIGHT_IPAD, nightEta(now, shifted(NIGHT_IPAD, 55), { slip: 20 * MIN, step: { name: 'Rotation', at: now + 30 * MIN }, progress: { worked: 41 * MIN, total: 100 * MIN, rate: 0 } })],
    [NIGHT_SEARCH, nightEta(now, shifted(NIGHT_SEARCH, 35))],
    // iPad layout's two subagents: 62 and 18 of a hundred, the bar yellow and red.
    [NIGHT_IPAD_EXPLORER, nightEta(now, 12, { progress: { worked: 62 * MIN, total: 100 * MIN, rate: 0 } })],
    [NIGHT_IPAD_REVIEWER, nightEta(now, 26, { progress: { worked: 18 * MIN, total: 100 * MIN, rate: 0 } })],
    [NIGHT_CONFLICT, nightEta(now, 50, { basis: { from: 'history', samples: 8, waits: [{ kind: 'gate-queue', ms: 20 * MIN, ahead: 2 }] } })],
    [NIGHT_SYNC_LOG, nightEta(now, 85, { startAt: now + 40 * MIN })],
    ['ios-night-held-sizes', nightEta(now, 30)],
    ['ios-night-held-ipad', null]
  ])
const nightBatches = (now: number): Map<string, BatchEta> =>
  new Map<string, BatchEta>([
    [
      THREAD_NIGHT,
      {
        finish: { ...nightEta(now, 130), slip: 45 * MIN },
        progress: { worked: 56 * MIN, total: 100 * MIN, rate: 0 },
        coming: [
          { kind: 'planned', id: 'night-plan-settings', title: 'Settings toggle', threadType: 'implementation', after: ['Conflict screen'], startAt: now + 50 * MIN, eta: nightEta(now, 80) },
          { kind: 'planned', id: 'night-plan-help', title: 'Help page', threadType: 'implementation', startAt: now + 85 * MIN, eta: nightEta(now, 110) },
          { kind: 'step', id: 'gate', title: 'Gate', stepKind: 'gate', startAt: now + 110 * MIN, eta: nightEta(now, 120) },
          { kind: 'step', id: 'release', title: 'Release', stepKind: 'release', startAt: now + 120 * MIN, eta: nightEta(now, 130) }
        ]
      }
    ],
    [
      THREAD_NIGHT_HELD,
      {
        heldBy: { title: 'iPad layout', more: 0, why: 'no-time' },
        coming: [
          { kind: 'step', id: 'gate', title: 'Gate', stepKind: 'gate' },
          { kind: 'step', id: 'release', title: 'Release', stepKind: 'release' }
        ]
      }
    ]
  ])
const NIGHT_THREAD_IDS = new Set(nightTimes(0).keys())
const NIGHT_MASTER_IDS = new Set(nightBatches(0).keys())
// The estimator: its board, a row's time, a thread's own, the batch's and the finish a brief reads, for these
// masters and their threads; its tick and its looks pass them by, so no real look pushes over the stub or tells the
// master a time moved. Every other master reads the real estimator.
const estimator = hostEtas()
if (estimator) {
  const real = Object.getPrototypeOf(estimator) as Record<string, (...args: unknown[]) => unknown>
  const pass = (self: unknown, name: string, ...args: unknown[]): unknown => real[name]!.apply(self, args)
  const threadTime = (self: unknown, name: string, meta: SessionMeta): unknown => (NIGHT_THREAD_IDS.has(meta.id) ? nightTimes(nightClock()).get(meta.id) : pass(self, name, meta))
  Object.setPrototypeOf(
    estimator,
    Object.assign(Object.create(real) as object, {
      eta(this: unknown, meta: SessionMeta) {
        return threadTime(this, 'eta', meta)
      },
      thread(this: unknown, meta: SessionMeta) {
        return threadTime(this, 'thread', meta)
      },
      metaEta(this: unknown, sessionId: string) {
        if (!NIGHT_THREAD_IDS.has(sessionId)) return pass(this, 'metaEta', sessionId)
        const eta = nightTimes(nightClock()).get(sessionId)
        return eta ? { at: eta.at, ...(eta.slip ? { slip: eta.slip } : {}), ...(eta.step ? { step: eta.step.name } : {}) } : null
      },
      agentTimes(this: unknown, meta: SessionMeta) {
        if (meta.id !== NIGHT_IPAD) return pass(this, 'agentTimes', meta)
        const times = nightTimes(nightClock())
        const short = (id: string): AgentEta | null => {
          const eta = times.get(id)
          return eta ? { at: eta.at, asOf: eta.asOf, ...(eta.progress ? { progress: eta.progress } : {}) } : null
        }
        const out = Object.fromEntries([NIGHT_IPAD_EXPLORER, NIGHT_IPAD_REVIEWER].flatMap((id) => (short(id) ? [[id, short(id)!]] : [])))
        return Object.keys(out).length ? out : null
      },
      finishAt(this: unknown, sessionId: string) {
        if (NIGHT_MASTER_IDS.has(sessionId)) return nightBatches(nightClock()).get(sessionId)?.finish?.at ?? null
        return NIGHT_THREAD_IDS.has(sessionId) ? (nightTimes(nightClock()).get(sessionId)?.at ?? null) : pass(this, 'finishAt', sessionId)
      },
      batch(this: unknown, masterId: string) {
        return NIGHT_MASTER_IDS.has(masterId) ? nightBatches(nightClock()).get(masterId) : pass(this, 'batch', masterId)
      },
      batchEta(this: unknown, masterId: string) {
        return NIGHT_MASTER_IDS.has(masterId) ? nightBatches(nightClock()).get(masterId) : pass(this, 'batchEta', masterId)
      },
      board(this: unknown, masterId: string) {
        if (!NIGHT_MASTER_IDS.has(masterId)) return pass(this, 'board', masterId)
        const now = nightClock()
        const times = nightTimes(now)
        return { threads: new Map(server.registry.batchChildren(masterId).map((c) => [c.id, times.get(c.id) ?? null])), batch: nightBatches(now).get(masterId) }
      },
      finishShown(this: unknown, masterId: string) {
        return NIGHT_MASTER_IDS.has(masterId) ? (nightBatches(nightClock()).get(masterId)?.finish ?? null) : pass(this, 'finishShown', masterId)
      },
      tickMaster(this: unknown, masterId: string, now: number) {
        if (!NIGHT_MASTER_IDS.has(masterId)) pass(this, 'tickMaster', masterId, now)
      },
      lookNow(this: unknown, masterId: string) {
        if (!NIGHT_MASTER_IDS.has(masterId)) pass(this, 'lookNow', masterId)
      }
    })
  )
}
// "Conflict screen" waits in the merge queue behind two runs.
{
  const queue = gateQueue()
  const real = Object.getPrototypeOf(queue) as { aheadOf(owner: string): number | null }
  Object.setPrototypeOf(
    queue,
    Object.assign(Object.create(real) as object, {
      aheadOf(this: unknown, owner: string) {
        return owner === NIGHT_CONFLICT ? 2 : real.aheadOf.call(this, owner)
      }
    })
  )
}
// "Search offline" runs the whole suite: its open Bash call is a real row, and the host words it as it words any
// command; what it cannot know with no harness writing the command's output is that the output stopped, so its busy
// line is given the quiet (11 minutes) and the start it would have read from the output file.
{
  const registry = server.registry as unknown as object
  const real = Object.getPrototypeOf(registry) as Record<string, (...args: unknown[]) => unknown>
  const { lead, about } = runPhrase('Run the whole suite')
  Object.setPrototypeOf(
    registry,
    Object.assign(Object.create(real) as object, {
      statusWordsOf(this: unknown, session: SessionMeta, ...rest: unknown[]) {
        const words = real.statusWordsOf!.call(this, session, ...rest) as Pick<SessionMeta, 'activity' | 'statusDetail' | 'busyWith'>
        if (session.id !== NIGHT_SEARCH || session.status !== 'running') return words
        const now = Date.now()
        // Keep the quiet time inside its minute while the phone's clock waits for the next tick.
        const quietAt = now - 11 * MIN - MIN / 2
        const line = words.busyWith?.line ?? `${lead} ${about}`
        return { activity: line, statusDetail: line, busyWith: { ...words.busyWith, line, since: now - 34 * MIN, lastOutputAt: quietAt, quietSince: quietAt } }
      }
    })
  )
  server.registry.refreshMeta([NIGHT_SEARCH])
}

// A set of two questions that each mark an option (Take all recommended), under a card his message answered.
await make('ios-questions', { projectId: project2.id, threadType: 'implementation', title: 'Pick the export options' })
at('ios-questions', [
  { type: 'user-text', text: 'Add the ledger export.', newPass: true },
  { type: 'status', status: 'running' },
  { type: 'question-request', requestId: 'seed-set-0', questions: [{ question: 'Which file format?', header: 'Format', options: [{ label: 'CSV (Recommended)' }, { label: 'Excel' }] }] },
  { type: 'user-text', text: 'CSV, and keep the header row.' },
  { type: 'question-resolved', requestId: 'seed-set-0', answers: [['CSV, and keep the header row.']], via: 'message' },
  {
    type: 'question-request',
    requestId: 'seed-set-1',
    questions: [
      { question: 'Which columns go in the export?', header: 'Columns', options: [{ label: 'Every column (Recommended)', description: 'Twelve columns, as the ledger stores them' }, { label: 'Totals only', description: 'Date, account and amount' }] },
      { question: 'How should dates be written?', header: 'Dates', options: [{ label: 'ISO 8601 (Recommended)', description: '2026-12-07' }, { label: 'US', description: '12/07/2026' }] }
    ]
  },
  { type: 'status', status: 'waiting', detail: 'awaiting an answer' }
])
// ── a master's page (the board set, TC_TEST_PLAN_SEEDS=1): what "Ship the offline mode" leads to beyond its threads, ──
// a thread and a subagent of it that ask him, one whose turn failed, and a batch of 200. The plan and the sister's
// answers are given at the two reads a phone makes, never filed: a plan on file would start its threads here.
if (process.env.TC_TEST_PLAN_SEEDS === '1') {
  const asks = async (id: string, title: string, events: Parameters<typeof at>[1]): Promise<void> => {
    await nightThread(id, title, THREAD_NIGHT, 2 * HOUR)
    nightRows(id, 20 * MIN, () => at(id, events))
  }
  await asks('ios-night-share', 'Share offline files', [
    { type: 'user-text', text: 'Let a file be shared with no network.', newPass: true },
    { type: 'question-request', requestId: 'night-share-ask', questions: [{ question: 'Keep a shared file on the phone after it is sent?', header: 'Files', options: [{ label: 'Keep it' }, { label: 'Remove it' }] }] },
    { type: 'status', status: 'waiting', detail: 'awaiting an answer' }
  ])
  await asks('ios-night-icons', 'Offline icons', [
    { type: 'user-text', text: 'Draw the offline icons.', newPass: true },
    { type: 'error', message: 'The network dropped', failure: { kind: 'network', account: null, summary: 'The network dropped', cause: 'The connection closed.' } },
    { type: 'status', status: 'error' }
  ])
  const ran = (sessionId: string): unknown[] => [{ sessionId, host: 'here', at: nightAt - 3 * HOUR }]
  const planned = (id: string, round: string, title: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, round, title, threadType: 'implementation', runs: [], ...extra })
  const nightPlan = {
    plan: {
      masterId: THREAD_NIGHT,
      rev: 3,
      seq: 7,
      note: 'Reads before writes, and nothing ships until both hold on a bad network.',
      itself: true,
      rounds: [
        { id: 'r1', name: 'Reads', begins: 'landed' },
        { id: 'r2', name: 'Writes and screens', begins: 'landed' },
        { id: 'r3', name: 'Release', begins: 'landed' }
      ],
      threads: [
        planned('p1', 'r1', 'Cache layer', { runs: ran('ios-night-cache') }),
        planned('p2', 'r1', 'Offline reads', { runs: ran('ios-night-reads') }),
        planned('p3', 'r2', 'Offline writes', { runs: ran(NIGHT_WRITES) }),
        planned('p4', 'r2', 'iPad layout', { runs: ran(NIGHT_IPAD) }),
        planned('p5', 'r2', 'Share offline files', { runs: ran('ios-night-share') }),
        planned('p6', 'r2', 'Sync log', { after: ['p3'], runs: ran(NIGHT_SYNC_LOG) }),
        planned('p7', 'r2', 'Storage settings', { after: ['p3', 'p6'] }),
        planned('p8', 'r3', 'Test on a slow network', { threadType: 'chat' }),
        planned('p9', 'r3', 'Release notes', { after: ['p8'] })
      ]
    },
    view: {
      state: 'running',
      threads: [
        { id: 'p1', state: 'landed', sessionId: 'ios-night-cache', host: 'here' },
        { id: 'p2', state: 'landed', sessionId: 'ios-night-reads', host: 'here' },
        { id: 'p3', state: 'running', sessionId: NIGHT_WRITES, host: 'here', status: 'running' },
        { id: 'p4', state: 'running', sessionId: NIGHT_IPAD, host: 'here', status: 'running' },
        { id: 'p5', state: 'running', sessionId: 'ios-night-share', host: 'here', status: 'waiting' },
        { id: 'p6', state: 'queued', sessionId: NIGHT_SYNC_LOG, host: 'here', status: 'queued' },
        { id: 'p7', state: 'waiting', waits: { after: ['p3', 'p6'] } },
        { id: 'p8', state: 'waiting' },
        { id: 'p9', state: 'waiting' }
      ],
      rounds: [{ id: 'r1', state: 'released', holding: [] }, { id: 'r2', state: 'released', holding: ['p3', 'p4', 'p5', 'p6', 'p7'] }, { id: 'r3', state: 'held', holding: [] }],
      toApprove: 0,
      held: 0
    },
    changes: [],
    begins: 'now',
    joined: [{ sessionId: 'ios-night-icons', host: 'here', title: 'Offline icons', threadType: 'implementation', round: 'r2', status: 'error' }],
    shown: 'night-1'
  }
  const plans = runPlans()
  if (plans) {
    const real = plans.get.bind(plans)
    plans.get = (masterId, since) => (masterId === THREAD_NIGHT ? (nightPlan as never) : real(masterId, since))
  }
  const answered = (id: number, ago: number, question: string, answer: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, question, askedAt: nightAt - ago, answer, state: 'done', firstWordAt: nightAt - ago, endedAt: nightAt - ago, model: null, sources: [], unknown: null, reading: null, error: null, ...extra })
  const nightSister = {
    masterId: THREAD_NIGHT,
    exists: true,
    refusal: null,
    exchanges: [
      answered(11, 5 * HOUR, 'Why is the iPad layout slow?', 'It failed once on the simulator at 1:40 AM and started again. The split view works now; **the sidebar still jumps when the iPad turns**.\n\n```page\n{"title":"Time in each part","parts":[{"table":{"columns":["Part","Minutes"],"rows":[["Split view",48],["Rotation",71]]}}]}\n```'),
      answered(14, 30 * MIN, 'What could still move the finish?', 'Two things:\n\n1. The Apple code. The release waits for it.\n2. The conflict screen, which waits its turn to merge behind two others.', { unknown: { settle: 'the first run of the tests on a slow network' } })
    ],
    more: false
  }
  const view = Sisters.prototype.viewAsync
  Sisters.prototype.viewAsync = function (this: Sisters, masterId, ...rest) {
    return masterId === THREAD_NIGHT ? Promise.resolve(nightSister as never) : view.call(this, masterId, ...rest)
  }
  // Two hundred threads under one master: the board that must scroll without a dropped frame.
  await make('ios-big', { projectId: project.id, threadType: 'chat', title: 'Move every screen over' })
  server.registry.setMaster('ios-big', true)
  server.registry.notes.write('ios-big', ['## State', '', 'Eighty screens are over; sixty are being moved now.', ''].join('\n'), nightAt - 5 * MIN, 'tool')
  for (let i = 0; i < 200; i++) {
    const id = `ios-big-${i}`
    await make(id, { projectId: project.id, threadType: 'implementation', title: `Screen ${i + 1}: move it to the new kit`, masterId: 'ios-big', startedBy: 'ios-big' })
    at(id, [{ type: 'user-text', text: 'Move this screen.', newPass: true }, { type: 'status', status: i < 80 ? 'done' : i < 140 ? 'running' : 'queued' }])
  }
  server.registry.append('ios-big', { type: 'status', status: 'watching' })
}

// ── the Masters page (the masters set, TC_TEST_MASTERS_SEEDS=1): one master of each kind `batch.masters` tells ──
// Beside ios-master (its raised item) and ios-master-paused: one that needs him (a raised item, a batch thread
// waiting on his answer, a failed gate), one at work with a fresh status, one at rest whose batch is blocked, one
// whose batch finished an hour ago with landings he has not seen, and a sub-master that asks under its master.
// Every other set runs without them, so their shots are as they were.
if (process.env.TC_TEST_MASTERS_SEEDS === '1') {
  const now = Date.now()
  const master = async (id: string, title: string): Promise<void> => {
    await make(id, { projectId: project.id, threadType: 'chat', title })
    server.registry.setMaster(id, true)
  }
  const child = async (id: string, title: string, masterId: string, state: string): Promise<void> => {
    await make(id, { projectId: project.id, threadType: 'implementation', title, masterId, startedBy: masterId })
    server.registry.append(id, { type: 'user-text', text: title, newPass: true })
    if (state !== 'done') server.registry.append(id, { type: 'status', status: state } as never)
    else server.registry.append(id, { type: 'turn-complete' })
  }
  const statusLine = (id: string, line: string, ago: number): void => {
    server.registry.notes.write(id, ['## State', '', line, ''].join('\n'), now - ago, 'tool')
  }
  // Needs him: a raised item, a thread waiting on his answer, and the gate failed.
  await master('ios-masters-billing', 'Billing export')
  statusLine('ios-masters-billing', 'Waiting on the price table before the last lane', 9 * 60_000)
  await child('ios-masters-billing-hooks', 'Stripe webhooks', 'ios-masters-billing', 'waiting')
  await child('ios-masters-billing-csv', 'CSV writer', 'ios-masters-billing', 'running')
  const billing = batchRowMidRun('ios-masters-billing', { landed: [], pending: ['ios-masters-billing-hooks', 'ios-masters-billing-csv'] }, now)
  billing.steps = billing.steps.map((step) =>
    step.id === 'gate' ? { ...step, status: 'failed', detail: 'typecheck', at: now - 3 * 60_000, endedAt: now - 3 * 60_000 } : step.id === 'smoke' ? { ...step, status: 'pending', detail: '', at: null, startedAt: null, log: [] } : step
  )
  server.batches.seedRow({ ...billing, needs: [{ id: 'n-prices', title: 'Approve the new price table', detail: 'Pricing.xlsx, tab Tiers', at: now - 6 * 60_000 }] })
  // At work, its status two minutes old.
  await master('ios-masters-search', 'Search reindex')
  statusLine('ios-masters-search', 'Three of five shards rebuilt; the last two run now', 2 * 60_000)
  await child('ios-masters-search-shard', 'Rebuild shards 4 and 5', 'ios-masters-search', 'running')
  // At rest, its batch blocked by a thread that was stopped, news he has not looked at.
  await master('ios-masters-icons', 'Icon refresh')
  await child('ios-masters-icons-set', 'Icon set', 'ios-masters-icons', 'stopped')
  server.batches.seedRow({ ...batchRowMidRun('ios-masters-icons', { landed: [], pending: ['ios-masters-icons-set'] }, now), blocked: { sessionId: 'ios-masters-icons-set', why: 'interrupted' } })
  // Finished an hour ago, with landings he has not seen.
  await master('ios-masters-onboarding', 'Onboarding emails')
  const landedIds = ['ios-masters-onb-a', 'ios-masters-onb-b', 'ios-masters-onb-c']
  for (const [i, title] of ['Welcome email', 'Trial reminder', 'Receipt template'].entries()) await child(landedIds[i]!, title, 'ios-masters-onboarding', 'done')
  server.batches.seedRow({ ...batchRowMidRun('ios-masters-onboarding', { landed: landedIds, pending: [] }, now), finishedAt: now - 60 * 60_000 })
  // A sub-master that asks, under a master at work.
  await master('ios-masters-release', 'Release train')
  statusLine('ios-masters-release', 'The watch app is the last piece before the build', 12 * 60_000)
  server.registry.append('ios-masters-release', { type: 'status', status: 'running' })
  await make('ios-masters-watch', { projectId: project.id, threadType: 'chat', title: 'Watch app', masterId: 'ios-masters-release', startedBy: 'ios-masters-release' })
  server.registry.setMaster('ios-masters-watch', true)
  server.registry.append('ios-masters-watch', { type: 'status', status: 'waiting' })
}

// New master from this… (the phone's sheet, TC_TEST_OPEN=new-master): ios-master keeps standing rules and its steps
// count as written (the seeded row stands in for his edit), so `session.successorPlan` answers what a real master's
// would: "Ship the stats pipeline 2", rules, steps and notes to carry, and the old one still running.
server.store.updateSession(THREAD_MASTER, { threadRules: { standing: { tests: 'suite', ask: 'never' } } })
const realStated = server.batches.stated.bind(server.batches)
server.batches.stated = (masterId) => masterId === THREAD_MASTER || realStated(masterId)
// Seeded running rows have no harness: the liveness sweep would flip them to
// `stopped` after 20 s and block the batch. The proofs assume they stay running.
const sweep = server.registry as unknown as { livenessTimer?: ReturnType<typeof setInterval> | null }
if (sweep.livenessTimer) clearInterval(sweep.livenessTimer)
sweep.livenessTimer = null

// ── a prototype's looks (lane P1; scripts/ios-sim-proof.sh `looks`) ──────
// Real PNG files of different shapes, each with a small copy, written where the host keeps a look's picture (the
// thread's attachment folder, `looks/`), and the thread's looks row written before anything reads it: two rounds
// (3 looks, then 4), notes sent and unsent (one pointing at a spot, as the desktop makes them), one pick in the
// first round. A second prototype in the project has picked, and the master's batch holds one showing its looks.
type LookDraw = { w: number; h: number; layout: 'cards' | 'list' | 'split' | 'hero' | 'phone'; accent: [number, number, number]; dark?: boolean }
const lookPixel = (d: LookDraw, w: number, h: number) => (x: number, y: number): [number, number, number] => {
  const u = x / w
  const v = y / h
  const ground: [number, number, number] = d.dark ? [22, 23, 26] : [246, 247, 249]
  const card: [number, number, number] = d.dark ? [36, 38, 42] : [255, 255, 255]
  const ink: [number, number, number] = d.dark ? [200, 202, 208] : [60, 64, 72]
  const bar = d.layout === 'phone' ? 0.09 : 0.08
  if (v < bar) return u > 0.04 && u < 0.3 && v > bar * 0.38 && v < bar * 0.62 ? ink : d.dark ? [14, 15, 17] : [32, 34, 38]
  const inner = (v - bar) / (1 - bar)
  switch (d.layout) {
    case 'split': {
      if (u < 0.24) return u > 0.03 && u < 0.2 && (inner * 12) % 1 < 0.4 && inner > 0.04 ? d.accent : d.dark ? [28, 30, 34] : [236, 238, 242]
      const cu = (u - 0.24) / 0.76
      if (cu > 0.05 && cu < 0.95 && inner > 0.06 && inner < 0.3) return d.accent
      if (cu > 0.05 && cu < 0.95 && inner > 0.36 && inner < 0.92) return (inner * 10) % 1 < 0.08 ? ink : card
      return ground
    }
    case 'cards': {
      const col = Math.floor(u * 3)
      const cu = u * 3 - col
      const row = Math.floor(inner * 2)
      const cv = inner * 2 - row
      if (cu > 0.08 && cu < 0.92 && cv > 0.1 && cv < 0.9) return cv < 0.32 ? (col === 1 && row === 0 ? d.accent : [d.accent[0] * 0.6 + 100, d.accent[1] * 0.6 + 100, d.accent[2] * 0.6 + 100].map(Math.round) as [number, number, number]) : cv > 0.7 && cv < 0.76 && cu < 0.6 ? ink : card
      return ground
    }
    case 'list': {
      const row = Math.floor(inner * 9)
      const cv = inner * 9 - row
      if (u > 0.05 && u < 0.95 && cv > 0.12 && cv < 0.88) {
        if (u < 0.1) return d.accent
        return cv > 0.4 && cv < 0.6 && u > 0.14 && u < 0.14 + 0.5 * ((row % 3) + 1) / 3 ? ink : card
      }
      return ground
    }
    case 'hero': {
      if (inner < 0.5 && u > 0.05 && u < 0.95 && inner > 0.06) return inner > 0.2 && inner < 0.26 && u > 0.12 && u < 0.6 ? card : d.accent
      if (inner > 0.58 && inner < 0.94) {
        const col = Math.floor(u * 4)
        const cu = u * 4 - col
        if (cu > 0.1 && cu < 0.9) return inner > 0.84 && inner < 0.87 ? ink : card
      }
      return ground
    }
    case 'phone': {
      if (inner > 0.03 && inner < 0.24 && u > 0.06 && u < 0.94) return d.accent
      const row = Math.floor((inner - 0.28) * 7)
      const cv = (inner - 0.28) * 7 - row
      if (inner > 0.28 && inner < 0.9 && u > 0.06 && u < 0.94 && cv > 0.12 && cv < 0.88) return cv > 0.4 && cv < 0.58 && u > 0.12 && u < 0.7 ? ink : card
      if (inner > 0.93 && (u * 4) % 1 > 0.4 && (u * 4) % 1 < 0.6 && inner < 0.98) return ink
      return ground
    }
  }
}
const writeLook = (dir: string, stem: string, d: LookDraw): { picture: string; thumb: string; width: number; height: number } => {
  mkdirSync(dir, { recursive: true })
  const picture = join(dir, `${stem}.png`)
  const thumb = join(dir, `${stem}.thumb.png`)
  writeFileSync(picture, pngOf(d.w, d.h, lookPixel(d, d.w, d.h)))
  const scale = 480 / Math.max(d.w, d.h)
  const tw = Math.round(d.w * scale)
  const th = Math.round(d.h * scale)
  writeFileSync(thumb, pngOf(tw, th, lookPixel(d, tw, th)))
  return { picture, thumb, width: d.w, height: d.h }
}
const seedLooks = (sessionId: string, looks: (Omit<Look, 'picture' | 'thumb' | 'width' | 'height' | 'at'> & { draw?: LookDraw; at: number })[], rest: Omit<ThreadLooks, 'sessionId' | 'looks'>): void => {
  const dir = join(attachmentDir({ id: sessionId, projectId: project.id, workspaceId: null }), 'looks')
  const doc: ThreadLooks = {
    sessionId,
    looks: looks.map(({ draw, ...look }) => ({ ...look, ...(draw ? writeLook(dir, `${look.id}-p1`, draw) : {}) })),
    ...rest
  }
  server.store.setSetting(looksRowKey(sessionId), JSON.stringify(doc))
}
const lookAgo = (minutes: number): number => Date.now() - minutes * 60_000
export const THREAD_PROTOTYPE = 'ios-prototype'
export const THREAD_PROTOTYPE_TWO = 'ios-prototype-two'
export const THREAD_PROTOTYPE_BUILD = 'ios-prototype-build'
export const THREAD_MASTER_PROTOTYPE = 'ios-master-prototype'
const note = (id: string, lookId: string, text: string, minutes: number, extra: Partial<LookNote> = {}): LookNote => ({ id, lookId, text, at: lookAgo(minutes), ...extra })
seedLooks(
  THREAD_PROTOTYPE,
  [
    { id: 'lk-r1a', round: 1, title: 'Sidebar and panes', note: 'Settings in a left rail, each section its own pane', branch: 'proto/settings', at: lookAgo(180), draw: { w: 1280, h: 800, layout: 'split', accent: [70, 120, 220] } },
    { id: 'lk-r1b', round: 1, title: 'One long page', note: 'Every setting on one scrolling page under its heading', at: lookAgo(178), draw: { w: 1280, h: 800, layout: 'list', accent: [40, 160, 120] } },
    { id: 'lk-r1c', round: 1, title: 'Cards', note: 'A card a section, opened in place', at: lookAgo(176), draw: { w: 1280, h: 800, layout: 'cards', accent: [200, 110, 40] } },
    { id: 'lk-r2a', round: 2, title: 'Rail, quieter', note: 'The rail from round 1 with the panes set at a reading measure', at: lookAgo(40), draw: { w: 1280, h: 800, layout: 'split', accent: [90, 110, 160] } },
    { id: 'lk-r2b', round: 2, title: 'Phone first', note: 'The same sections as a phone stack, the rail as a list', at: lookAgo(38), draw: { w: 390, h: 844, layout: 'phone', accent: [70, 120, 220] } },
    { id: 'lk-r2c', round: 2, title: 'Dark rail', note: 'Round 1 B in the dark theme with a hero for the account', at: lookAgo(36), draw: { w: 1200, h: 900, layout: 'hero', accent: [120, 90, 200], dark: true } },
    { id: 'lk-r2d', round: 2, title: 'Square summary', note: 'A summary grid that opens each section', at: lookAgo(34), draw: { w: 800, h: 800, layout: 'cards', accent: [30, 150, 170] } }
  ],
  {
    picks: [{ lookId: 'lk-r1b', threadId: THREAD_PROTOTYPE_BUILD, at: lookAgo(120) }],
    notes: [
      note('nt-1', 'lk-r1a', 'The rail is right; the panes are too wide.', 170, { sentAt: lookAgo(165) }),
      note('nt-2', 'lk-r1b', 'Headings need more room above them.', 168, { sentAt: lookAgo(165) }),
      note('nt-3', 'lk-r2a', 'Keep this measure, lose the second divider.', 20),
      note('nt-4', 'lk-r2a', 'The save button reads as a link here.', 18, { point: { x: 0.82, y: 0.14, what: 'the button "Save"' }, size: 'Desktop', theme: 'Light' })
    ]
  }
)
await make(THREAD_PROTOTYPE, { projectId: project.id, threadType: 'prototype', title: 'Settings page looks' })
say(THREAD_PROTOTYPE, 'Show me a few looks for the settings page.', 'Round 2 has four looks: B is the phone stack; I would pick A.')
await make(THREAD_PROTOTYPE_BUILD, { projectId: project.id, threadType: 'implementation', title: 'Build One long page', startedBy: THREAD_PROTOTYPE })
say(THREAD_PROTOTYPE_BUILD, 'Build look B, "One long page".', 'Building it.')
seedLooks(
  THREAD_PROTOTYPE_TWO,
  [
    { id: 'lk-two-a', round: 1, title: 'Inline totals', note: 'Totals under each column', at: lookAgo(300), draw: { w: 1280, h: 800, layout: 'list', accent: [180, 80, 80] } },
    { id: 'lk-two-b', round: 1, title: 'Summary first', note: 'A summary row above the table', at: lookAgo(298), draw: { w: 1280, h: 800, layout: 'hero', accent: [60, 140, 90] } }
  ],
  { picks: [{ lookId: 'lk-two-a', threadId: THREAD_PROTOTYPE_BUILD, at: lookAgo(250) }], notes: [] }
)
await make(THREAD_PROTOTYPE_TWO, { projectId: project.id, threadType: 'prototype', title: 'Billing table looks' })
say(THREAD_PROTOTYPE_TWO, 'Two looks for the billing table.', 'A keeps totals inline; B leads with a summary.')
seedLooks(
  THREAD_MASTER_PROTOTYPE,
  [
    { id: 'lk-m-a', round: 1, title: 'Dense rows', note: 'The rollup list at one line a row', at: lookAgo(12), draw: { w: 1280, h: 800, layout: 'list', accent: [70, 120, 220] } },
    { id: 'lk-m-b', round: 1, title: 'Grouped by day', note: 'Rollups under day headings', at: lookAgo(11), draw: { w: 1280, h: 800, layout: 'split', accent: [40, 160, 120] } },
    { id: 'lk-m-c', round: 1, title: 'On the phone', note: 'The list as the phone shows it', at: lookAgo(10), draw: { w: 390, h: 844, layout: 'phone', accent: [200, 110, 40] } }
  ],
  { picks: [], notes: [] }
)
await make(THREAD_MASTER_PROTOTYPE, { projectId: project.id, threadType: 'prototype', title: 'Rollup list looks', masterId: THREAD_MASTER, startedBy: THREAD_MASTER })
say(THREAD_MASTER_PROTOTYPE, 'Three looks for the rollup list.', 'Three looks pinned; I would pick A.')

// The paused master is thread 20's guarded seed (ios-master-paused with ios-batch-a and ios-batch-b).
export const THREAD_MASTER_PAUSED = 'ios-master-paused'

// The project plan is thread 17's seed above (seven milestones, three
// landed, pinned, milestone 3's build linked); this adds the "Plan the next
// milestone" thread, linked to milestone 4.
export const PROJECT_PLAN_PATH = projectPlan.planPath ?? projectPlanPathFor(project.cwd)
await make('ios-project-plan-m4', { projectId: project.id, threadType: 'planning', title: 'M4 · Payments webhook', startedBy: THREAD_PROJECT_PLAN })
say('ios-project-plan-m4', 'Plan milestone 4: the payments webhook.', 'Four tasks.')
server.projectPlans.link('ios-project-plan-m4', { projectId: project.id, milestone: 4 })

// Notes: every section filled, and only two.
export const THREAD_NOTES_FIVE = 'ios-notes-five'
export const THREAD_NOTES_TWO = 'ios-notes-two'
await make(THREAD_NOTES_FIVE, { projectId: project.id, threadType: 'chat', title: 'Thread notes on the phone' })
say(THREAD_NOTES_FIVE, 'Keep notes as you go.', 'Notes kept.')
server.registry.notes.write(THREAD_NOTES_FIVE, notesFive())
await make(THREAD_NOTES_TWO, { projectId: project.id, threadType: 'chat', title: 'A thread that just started' })
say(THREAD_NOTES_TWO, 'Start the notes.', 'Started.')
server.registry.notes.write(THREAD_NOTES_TWO, notesTwo())

// Resources are thread 20's guarded seed (two worktrees through the real
// detection path, a simulator, a row on another host waiting for its link).
export const THREAD_RESOURCES = 'ios-resources'

// A thread on a pinned account, in a project pinned to it.
export const THREAD_PINNED_ACCOUNT = 'ios-pinned-account'
await make(THREAD_PINNED_ACCOUNT, { projectId: project.id, threadType: 'chat', title: 'On the work account' })
say(THREAD_PINNED_ACCOUNT, 'Which account is this?', 'The pinned one.')
server.registry.setAccount(THREAD_PINNED_ACCOUNT, 'work@example.com')
server.store.setProjectAccounts(project.id, { claude: 'work@example.com' })

// A Meta thread: Muse Wonder under the claude harness, on the seeded Meta key.
export const THREAD_META = 'ios-meta'
await make(THREAD_META, { projectId: project.id, threadType: 'chat', title: 'On Muse Wonder', model: 'muse-wonder-1.0' })
say(THREAD_META, 'Which account is this?', 'The build key.')
server.registry.setAccount(THREAD_META, META_KEY)

// An Antigravity thread on this host's login (no driver runs under this server; the thread is only read).
export const THREAD_ANTIGRAVITY = 'ios-antigravity'
await make(THREAD_ANTIGRAVITY, { projectId: project.id, threadType: 'chat', title: 'On Antigravity', provider: 'antigravity', model: 'gemini-3.5-pro' })
say(THREAD_ANTIGRAVITY, 'Which account is this?', 'The studio login.')
server.registry.setAccount(THREAD_ANTIGRAVITY, `agy-1@${server.environmentId}`)

// A note for notes.search ("fixtureNeedle"), beside the file of the same word on both hosts.
export const SEARCH_NOTE = 'ios-search-note'
server.notes.upsert({ id: SEARCH_NOTE, title: 'Cutover checklist', body: 'Before the cutover: run the proofs, then grep for fixtureNeedle on both hosts.' })

// Accounts are thread 24's seed above (two Claude accounts with different headroom, held in place of the poll).

// ── the key, and a pairing link for the simulator rehearsal ─────────────
const created = await server.remoteAuth.createKey({ name: 'ios-test', audience: 'client', caps: [], createdBy: 'local' })
const pairing = server.remoteAuth.createPairing({ name: 'ios-sim', audience: 'client', caps: [], createdBy: 'local', ttlMs: PROOF_PAIRING_TTL_MS })
// A second key and pairing that may act: the action tests and the proof's
// steering shots use these; the read-only ones show the disabled states.
const operate = await server.remoteAuth.createKey({ name: 'ios-test-operate', audience: 'client', caps: ['operate', 'approve'], createdBy: 'local' })
const operatePairing = server.remoteAuth.createPairing({ name: 'ios-sim-operate', audience: 'client', caps: ['operate', 'approve'], createdBy: 'local', ttlMs: PROOF_PAIRING_TTL_MS })
// A key that operates but never approves: the forbidden path of the approval card.
const operateOnly = await server.remoteAuth.createKey({ name: 'ios-test-operate-only', audience: 'client', caps: ['operate'], createdBy: 'local' })
// An admin key and pairing: the host detail's deploy row, log sheet and sync lines (iOS thread 21).
const admin = await server.remoteAuth.createKey({ name: 'ios-test-admin', audience: 'client', caps: ['operate', 'approve', 'admin'], createdBy: 'local' })
// The work sets run as the box (TEMP_CODE_HEADLESS): a job is made only there or by one of his own computers, so the
// seeds' key is the giver's, said on the local socket as its owner.
if (process.env.TEMP_CODE_HEADLESS === '1')
  await new Promise<void>((done, fail) => {
    const ws = asOwner(new WebSocket(`ws://127.0.0.1:${server.port}/`))
    ws.addEventListener('open', () => ws.send(JSON.stringify({ id: 'giver', method: 'devices.setGiver', params: { keyId: admin.key.id, name: 'Test Mac' } })))
    ws.addEventListener('message', (event) => {
      const frame = JSON.parse(String(event.data)) as { id?: string; ok?: boolean; error?: string }
      if (frame.id !== 'giver') return
      ws.close()
      if (frame.ok) done()
      else fail(new Error(`devices.setGiver: ${frame.error}`))
    })
    ws.addEventListener('error', () => fail(new Error('devices.setGiver: the local socket did not open')))
  })
const adminPairing = server.remoteAuth.createPairing({ name: 'ios-sim-admin', audience: 'client', caps: ['operate', 'approve', 'admin'], createdBy: 'local', ttlMs: PROOF_PAIRING_TTL_MS })

// ── the Mac bridge's calls for the host detail (iOS thread 21) ──────────
// Two of the saved host's calls past the prompt, as a Mac lists them in
// `macBridge.activity`: one running, one held on the load guard with its
// standing. Seeded rows only (TEMP_CODE_E2E_SEED); Stop on them does nothing.
const seededCall = (over: Partial<MacBridgeRequest> & Pick<MacBridgeRequest, 'id' | 'status' | 'command' | 'createdAt'>): MacBridgeRequest => ({
  environmentId: SEED_BOX_ID,
  hostName: 'box',
  sessionId: THREAD_IMPL,
  threadTitle: 'Composer, working strip, approval actions',
  kind: 'run',
  method: 'mac.run',
  cwd: '/Users/landon/IdeaProjects/temp-code',
  expiresAt: Number.MAX_SAFE_INTEGER,
  ...over
})
export const MAC_CALL_RUNNING = 'mb_seed_running'
export const MAC_CALL_HELD = 'mb_seed_held'
server.macBridge.seed([
  seededCall({ id: MAC_CALL_RUNNING, status: 'running', command: 'bun run ios:test:client', createdAt: Date.now() - 95_000 }),
  seededCall({
    id: MAC_CALL_HELD,
    status: 'held',
    command: 'xcodebuild test -scheme TempCode',
    createdAt: Date.now() - 20_000,
    sessionId: THREAD_PLAN,
    threadTitle: 'Planning thread: the plan document',
    held: { reason: 'load', position: 3, load: 12.3, limit: 8, cores: 4, maxRunning: 4, running: 4 }
  })
])

// ── the relay seed: four fake hosts, one per state, each under a name of its own (the state is the row's
// detail line's to say, never the name's) ──
const relayId = (word: string): string => `env_relay${word}`.padEnd(26, '0')
const relayRow = { platform: 'darwin', link: 'up' as const, since: Date.now(), screen: 'unlocked' as const, power: 'awake' as const, lastSeenAt: Date.now(), build: null }
const relaySeed = [
  { environmentId: relayId('Available'), name: 'Studio Mac', state: 'available', row: relayRow },
  { environmentId: relayId('Locked'), name: 'Mac mini', state: 'locked', row: { ...relayRow, screen: 'locked' as const } },
  { environmentId: relayId('Asleep'), name: 'MacBook Air', state: 'asleep', row: { ...relayRow, power: 'asleep' as const } },
  { environmentId: relayId('Unreachable'), name: 'iMac', state: 'unreachable', row: { ...relayRow, link: 'down' as const, since: Date.now() - 5 * 60_000 } }
]
// The work set (TC_TEST_NO_RELAY=1) seeds none: a relayed host here is this server under another id, so it would list the same Outbox again.
const relayed = process.env.TC_TEST_NO_RELAY === '1' ? [] : relaySeed
const relayHosts = startLoopbackHosts({
  carrierId: server.environmentId,
  carrierName: 'iOS test server',
  relay: server.relay,
  attach: (socket, principal) => server.attach(socket as never, principal),
  facade: () => ({ registry: server.registry, origin: null }),
  hosts: relayed
})

// ── the auth clock, shiftable for ticket expiry ─────────────────────────
let clockOffsetMs = 0
;(server.remoteAuth as unknown as { now: () => number }).now = () => Date.now() + clockOffsetMs

// ── actions: recorded, and acted out without a harness ──────────────────
// The seeded threads have no harness behind them, so the registry's action
// methods are stood in for: each one is recorded for the tests and the proof
// to read back (GET /actions), and plays out the rows a real run would push
// (the user turn and a running status, the resolved card, the stopped line).
// A simulated turn runs until /stop or POST /finish ends it. Creates,
// renames, archives and pins are the real thing, recorded on the way.
type Recorded = { kind: string; sessionId: string; at: number } & Record<string, unknown>
const actions: Recorded[] = []
const record = (kind: string, sessionId: string, extra: Record<string, unknown> = {}): void => {
  actions.push({ kind, sessionId, at: Date.now(), ...extra })
}
type Registry = typeof server.registry
const registry = server.registry
const stub = <K extends keyof Registry>(key: K, fn: Registry[K]): void => {
  ;(registry as unknown as Record<K, Registry[K]>)[key] = fn
}
const realCreate = registry.create.bind(registry)
const realRename = registry.rename.bind(registry)
const realSetArchived = registry.setArchived.bind(registry)
const realSetPinned = registry.setPinned.bind(registry)
// A send whose text is HELD_START_TEXT echoes at once and starts its turn
// HELD_START_MS later, the gap a real host has between the user row and
// `starting`: the proof's two frames inside it show the composer still busy.
const HELD_START_TEXT = 'Hold the start'
const HELD_START_MS = 4_000
stub('send', async (sessionId, text, opts) => {
  record('send', sessionId, { text, newPass: opts?.newPass ?? null, provider: opts?.provider ?? null, model: opts?.model ?? null, reasoning: opts?.reasoning ?? null })
  registry.append(sessionId, { type: 'user-text', text, model: opts?.model, reasoning: opts?.reasoning, newPass: opts?.newPass })
  // As the real send: the first row is stored, so startWith's hook runs (a build's plan handoff, linkPlanHandoff).
  opts?.onStored?.()
  if (text === HELD_START_TEXT) {
    setTimeout(() => registry.append(sessionId, { type: 'status', status: 'running' }), HELD_START_MS)
    return
  }
  registry.append(sessionId, { type: 'status', status: 'running' })
})
// The composer's long press (and a paused thread's tap): the message waits for the next turn.
// A steer (`steer: true`, the composer's tap mid-turn) is handed over as the
// host's steerLive does: the user row with its steerId, then its `steer`
// rows, Sent at once and Received STEER_RECEIVED_MS later (the model read it),
// each recorded so the proof reads both back.
const STEER_RECEIVED_MS = 12_000
stub('queueAdd', (sessionId, text, opts) => {
  if (opts?.steer && !opts.attachments?.length) {
    const steerId = `steer-${actions.length + 1}`
    record('steer', sessionId, { text, steerId })
    registry.append(sessionId, { type: 'user-text', text, steerId })
    registry.append(sessionId, { type: 'steer', steerId, state: 'sent' })
    record('steer-sent', sessionId, { steerId })
    setTimeout(() => {
      registry.append(sessionId, { type: 'steer', steerId, state: 'received', how: 'in-turn' })
      record('steer-received', sessionId, { steerId })
    }, STEER_RECEIVED_MS)
    return { kind: 'steered', id: steerId }
  }
  record('queue', sessionId, { text })
  return { kind: 'queued', item: { id: `q${actions.length}`, text, ts: Date.now() } }
})
// TC_TEST_RUNNING_SEEDS: the billing thread holds two of his messages for its next turns (WaitingMessagesView.swift).
if (process.env.TC_TEST_RUNNING_SEEDS === '1')
  stub('queueList', (sessionId) =>
    sessionId === 'ios-running'
      ? [
          { id: 'seed-q1', text: 'Then name the columns the way the invoice page does', ts: Date.now() - 90_000 },
          { id: 'seed-q2', text: 'When that is in, run the export against last month and tell me the row count', ts: Date.now() - 40_000 }
        ]
      : []
  )
stub('stopRun', async (sessionId) => {
  record('stop', sessionId)
  registry.append(sessionId, { type: 'error', message: 'Stopped', stopped: true })
  registry.append(sessionId, { type: 'status', status: 'idle' })
})
stub('approve', async (sessionId, requestId, allow) => {
  record('approve', sessionId, { requestId, allow })
  registry.append(sessionId, { type: 'approval-resolved', requestId, allow })
  registry.append(sessionId, { type: 'status', status: 'running' })
})
stub('answer', async (sessionId, requestId, answers) => {
  record('answer', sessionId, { requestId, answers })
  registry.append(sessionId, { type: 'question-resolved', requestId, answers })
  registry.append(sessionId, { type: 'status', status: 'running' })
  // As the real answer: true when the question was open, so session.answer settles.
  return true
})
stub('pauseRun', async (sessionId) => {
  record('pause', sessionId)
  registry.append(sessionId, { type: 'status', status: 'paused' })
})
stub('resumePausedRun', async (sessionId) => {
  record('resume', sessionId)
  // As the real resumePausedSession: the row leaves paused first (append drops a status on a paused row).
  server.store.updateSession(sessionId, { status: 'running', pausedAt: null, frozenActiveElapsed: null })
  registry.append(sessionId, { type: 'status', status: 'running' })
})
// The seeds have no harness, so the liveness sweep would mark every running one stopped after 20 s.
stub('sweepLiveness', () => [])
stub('resumeStopped', async (sessionId) => {
  // The harness is gone: a fresh one on the same transcript, running.
  record('resume', sessionId, { stopped: true })
  registry.append(sessionId, { type: 'status', status: 'running' })
  return true
})
stub('startQueued', async (sessionId) => {
  // Start now: the queued thread's held first message goes, the user row stays, the turn runs.
  record('start', sessionId)
  registry.append(sessionId, { type: 'status', status: 'running' })
  return true
})
// The internal options pass through: a phone's own create is his pick (`hisPick`), which his lowest effort leaves alone.
stub('create', async (raw, internal) => {
  const meta = await realCreate(raw, internal)
  record('create', meta.id, {
    threadType: raw.threadType ?? null,
    agentType: raw.agentType ?? null,
    provider: raw.provider ?? null,
    model: raw.model ?? null,
    reasoning: raw.reasoning ?? null,
    projectId: raw.projectId ?? null,
    workspaceId: raw.workspaceId ?? null,
    cwd: raw.cwd ?? null,
    planPath: raw.planPath ?? null,
    goal: raw.goal ?? null,
    title: raw.title ?? null,
    permission: raw.permission ?? null
  })
  return meta
})
stub('rename', async (sessionId, title) => {
  record('rename', sessionId, { title })
  await realRename(sessionId, title)
})
stub('setArchived', async (sessionId, archived) => {
  record('archive', sessionId, { archived })
  await realSetArchived(sessionId, archived)
})
stub('setPinned', (sessionId, pinned) => {
  record('pin', sessionId, { pinned })
  realSetPinned(sessionId, pinned)
})
// The master board's actions (iOS 16/27): the pin, and Stop on the seeded smoke step (which then reads failed).
const realSetMaster = registry.setMaster.bind(registry)
stub('setMaster', (sessionId, master) => {
  record('setMaster', sessionId, { master })
  realSetMaster(sessionId, master)
})
const realStopStep = server.batches.stopStep.bind(server.batches)
server.batches.stopStep = async (masterId, stepId) => {
  record('stopStep', masterId, { stepId })
  if (masterId !== THREAD_MASTER) return realStopStep(masterId, stepId)
  const row = batchRowMidRun(masterId, MASTER_CHILDREN, Date.now())
  const step = row.steps.find((s) => s.id === stepId)
  if (!step || step.status !== 'running') return { stopped: false }
  step.status = 'failed'
  step.detail = 'stopped after 12s'
  step.endedAt = Date.now()
  step.log = [...step.log, '✗ stopped']
  server.batches.seedRow(row)
  return { stopped: true }
}
// The stubs are in: the scheduler may run its passes again (a start now goes to the stub).
scheduler.schedule = realSchedule
scheduler.schedule()

// ── a GitHub inbox for the simulator proof ──────────────────────────────
// Two repositories' worth of pull requests and issues in every state the
// row can show, stored the way a refresh stores them (`github.inbox` reads
// SQLite only). The detail screen shells out to `gh`; TEMP_CODE_GH_BIN points
// it at a script here that answers the four calls the detail makes from
// fixtures, so the proof can screenshot a loaded pull request without a
// token. The live tests never touch any of this.
const inboxNow = Date.now()
const agoIso = (minutes: number): string => new Date(inboxNow - minutes * 60_000).toISOString()
const person = (login: string, id: number): { login: string; avatarUrl: string } => ({ login, avatarUrl: `https://avatars.githubusercontent.com/u/${id}?v=4` })
const inboxItem = (
  over: Partial<GithubInboxItem> & Pick<GithubInboxItem, 'kind' | 'repo' | 'number' | 'title' | 'updatedAt'>
): GithubInboxItem => ({
  url: `https://github.com/${over.repo}/${over.kind === 'pr' ? 'pull' : 'issues'}/${over.number}`,
  state: 'open',
  draft: false,
  author: person('landon', 1),
  assignees: [],
  labels: [],
  reviewDecision: '',
  headRefName: '',
  baseRefName: '',
  checks: null,
  reviewRequested: [],
  ...over
})
export const INBOX_PR = 412
// The two repositories' snapshot rows, kept: `POST /pad {"inbox": "healthy"}` writes them back as they are here.
const inboxRepos: GithubInboxRepo[] = [{
  repo: 'landon/temp-code',
  fetchedAt: inboxNow,
  error: null,
  items: [
    inboxItem({ kind: 'pr', repo: 'landon/temp-code', number: INBOX_PR, title: 'Inbox rows read like Mail: avatars, unread weight, state as color', updatedAt: agoIso(4), author: person('mira-ok', 583231), reviewDecision: 'REVIEW_REQUIRED', headRefName: 'ios/inbox', baseRefName: 'master', checks: 'SUCCESS', reviewRequested: ['landon'], labels: [{ name: 'ios', color: '1d76db' }] }),
    inboxItem({ kind: 'pr', repo: 'landon/temp-code', number: 409, title: 'Gateway: refuse WebSocket upgrades on the per-thread https port', updatedAt: agoIso(38), author: person('tobias-r', 9919), reviewDecision: 'CHANGES_REQUESTED', headRefName: 'gateway-ws', baseRefName: 'master', checks: 'SUCCESS' }),
    inboxItem({ kind: 'pr', repo: 'landon/temp-code', number: 405, title: 'Static tokens renew through the stored claude.ai session', updatedAt: agoIso(60 * 3), author: person('landon', 1), reviewDecision: 'APPROVED', headRefName: 'static-renew', baseRefName: 'master', checks: 'SUCCESS' }),
    inboxItem({ kind: 'pr', repo: 'landon/temp-code', number: 401, title: 'Box: restic snapshots the database with VACUUM INTO', updatedAt: agoIso(60 * 7), author: person('mira-ok', 583231), headRefName: 'box-backup', baseRefName: 'master', checks: 'FAILURE' }),
    inboxItem({ kind: 'pr', repo: 'landon/temp-code', number: 398, title: 'Draft: move the fold cache into the session store', updatedAt: agoIso(60 * 26), draft: true, author: person('anika', 7712), headRefName: 'fold-cache', baseRefName: 'master', checks: 'PENDING' }),
    inboxItem({ kind: 'issue', repo: 'landon/temp-code', number: 396, title: 'Search results lose their quoted row after a reconnect', updatedAt: agoIso(60 * 30), author: person('tobias-r', 9919), labels: [{ name: 'bug', color: 'd73a4a' }] }),
    inboxItem({ kind: 'pr', repo: 'landon/temp-code', number: 390, title: 'Thread header keeps its host after a relaunch', updatedAt: agoIso(60 * 52), state: 'merged', author: person('landon', 1), headRefName: 'host-chip', baseRefName: 'master', checks: 'SUCCESS' })
  ]
}, {
  repo: 'landon/cosmic-web',
  fetchedAt: inboxNow,
  error: null,
  items: [
    inboxItem({ kind: 'issue', repo: 'landon/cosmic-web', number: 88, title: 'Billing page: the invoice table overflows on a phone', updatedAt: agoIso(60 * 9), author: person('anika', 7712), labels: [{ name: 'design', color: 'c5def5' }] }),
    inboxItem({ kind: 'pr', repo: 'landon/cosmic-web', number: 86, title: 'Stats: ClickHouse rollups for the raid timeline', updatedAt: agoIso(60 * 24 * 3), state: 'closed', author: person('tobias-r', 9919), headRefName: 'stats-rollups', baseRefName: 'main', checks: 'SUCCESS' })
  ]
}]
for (const row of inboxRepos) server.store.putGithubInboxRepo(row)
server.store.setSetting('github.inbox.viewer', 'landon')
server.store.setSetting('github.inbox.fetchedAt', String(inboxNow))

const ghDir = join(root, 'gh-fixtures')
mkdirSync(ghDir, { recursive: true })
const ghFixture = (name: string, value: unknown): void => writeFileSync(join(ghDir, name), typeof value === 'string' ? value : JSON.stringify(value))
ghFixture('pr-details.json', {
  body: [
    'The inbox tab reads like Mail now: an avatar with a hairline outline, the title carries the weight while a row is unread, the repository and number sit dim under it, and the state is a word in the one color that means it.',
    '',
    '## What changed',
    '',
    '- `InboxView.swift`: the row, the seen store, swipe actions, pull to refresh',
    '- `InboxItemView.swift`: the header, the conversation, the diff by file and hunk',
    '',
    'Closes #396.'
  ].join('\n'),
  author: { login: 'mira-ok' },
  baseRefName: 'master',
  headRefName: 'ios/inbox',
  reviewDecision: 'REVIEW_REQUIRED'
})
ghFixture('issue-details.json', { body: 'After the socket drops and comes back, every search hit shows its thread title but the quoted row is gone until the search runs again.\n\nSteps: search, toggle airplane mode, toggle it back.', author: { login: 'tobias-r' } })
ghFixture('pr-diff-meta.json', {
  additions: 31,
  deletions: 9,
  files: [
    { path: 'ios/TempCode/Sources/Shell/InboxView.swift', additions: 24, deletions: 6 },
    { path: 'ios/TempCode/Sources/Shell/InboxItemView.swift', additions: 7, deletions: 3 }
  ]
})
ghFixture(
  'pr-diff.patch',
  [
    'diff --git a/ios/TempCode/Sources/Shell/InboxView.swift b/ios/TempCode/Sources/Shell/InboxView.swift',
    'index 3f1c2aa..b8e0d41 100644',
    '--- a/ios/TempCode/Sources/Shell/InboxView.swift',
    '+++ b/ios/TempCode/Sources/Shell/InboxView.swift',
    '@@ -118,12 +118,30 @@ struct InboxRow: View {',
    '     let entry: InboxEntry',
    '     let showHost: Bool',
    '+    let unread: Bool',
    ' ',
    '     var body: some View {',
    '         let item = entry.item',
    '-        VStack(alignment: .leading, spacing: 3) {',
    '-            HStack(spacing: 6) {',
    '-                Image(systemName: item.kind.rawValue == "pr" ? "arrow.triangle.pull" : "circle.circle")',
    '-                    .font(.caption2)',
    '-                    .foregroundStyle(.tertiary)',
    '+        HStack(alignment: .top, spacing: 12) {',
    '+            Avatar(url: item.author?.avatarUrl, name: item.author?.login ?? "", size: 36)',
    '+            VStack(alignment: .leading, spacing: 2) {',
    '+                HStack(alignment: .firstTextBaseline, spacing: 8) {',
    '+                    Text(item.title)',
    '+                        .font(.subheadline.weight(unread ? .semibold : .regular))',
    '+                        .lineLimit(2)',
    '+                    Spacer(minLength: 0)',
    '+                    Text(TimeFormat.ago(entry.updatedMs))',
    '+                        .font(.caption)',
    '+                        .monospacedDigit()',
    '+                        .foregroundStyle(.tertiary)',
    '+                }',
    '+                InboxRowMeta(entry: entry, showHost: showHost)',
    '             }',
    '         }',
    '-        .padding(.vertical, 8)',
    '+        .padding(.vertical, 10)',
    '         .accessibilityElement(children: .combine)',
    '     }',
    ' }',
    'diff --git a/ios/TempCode/Sources/Shell/InboxItemView.swift b/ios/TempCode/Sources/Shell/InboxItemView.swift',
    'index 91ab2e0..7c4d0f3 100644',
    '--- a/ios/TempCode/Sources/Shell/InboxItemView.swift',
    '+++ b/ios/TempCode/Sources/Shell/InboxItemView.swift',
    '@@ -70,9 +70,13 @@ struct InboxItemView: View {',
    '                 if let diff {',
    '-                    ScrollView(.horizontal) {',
    '-                        Text(diff.patch)',
    '-                            .font(.caption.monospaced())',
    '+                    ForEach(PatchFile.parse(diff), id: \\.path) { file in',
    '+                        DiffFileView(file: file)',
    '                     }',
    '+                    if diff.truncated {',
    '+                        Text("The patch is too large to show; the files are listed without it.")',
    '+                            .font(.footnote)',
    '+                            .foregroundStyle(.tertiary)',
    '+                    }',
    '                 }',
    ''
  ].join('\n')
)
const ghNode = (id: string, login: string, body: string, minutesAgo: number, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, author: { login }, body, createdAt: agoIso(minutesAgo), url: `https://github.com/landon/temp-code/pull/${INBOX_PR}#issuecomment-${id}`, ...extra })
ghFixture('pr-thread.json', {
  data: {
    repository: {
      pullRequest: {
        reviewDecision: 'REVIEW_REQUIRED',
        baseRefName: 'master',
        headRefName: 'ios/inbox',
        comments: { totalCount: 2, nodes: [
          ghNode('c1', 'landon', 'Looks right on the 15 Pro. Does the outline hold up on a white avatar in light mode?', 52, { isMinimized: false }),
          ghNode('c2', 'mira-ok', 'Yes: black at 10 % over white reads as a hairline, and the dark mode one is white at 10 %. Screenshots in the description.', 31, { isMinimized: false })
        ] },
        reviews: { totalCount: 1, nodes: [
          { id: 'r1', author: { login: 'tobias-r' }, body: 'One question on the seen store, otherwise good.', state: 'COMMENTED', submittedAt: agoIso(20), url: `https://github.com/landon/temp-code/pull/${INBOX_PR}#pullrequestreview-r1` }
        ] },
        reviewThreads: { totalCount: 1, nodes: [
          { id: 't1', isResolved: false, path: 'ios/TempCode/Sources/Shell/InboxView.swift', comments: { totalCount: 2, nodes: [
            { id: 'rc1', author: { login: 'tobias-r' }, body: 'Should the first snapshot seed everything as seen, as the desktop does?', createdAt: agoIso(20), url: '', path: 'ios/TempCode/Sources/Shell/InboxView.swift', line: 126, originalLine: 126 },
            { id: 'rc2', author: { login: 'mira-ok' }, body: 'Everything older than a day. The last day stays unread so the first open shows what is new.', createdAt: agoIso(6), url: '', path: 'ios/TempCode/Sources/Shell/InboxView.swift', line: 126, originalLine: 126 }
          ] } }
        ] }
      }
    }
  }
})
ghFixture('issue-thread.json', {
  data: { repository: { issue: { comments: { totalCount: 1, nodes: [
    { id: 'i1', author: { login: 'landon' }, body: 'Reproduced. The resume path replays the hits without their `row` field.', createdAt: agoIso(60 * 28), url: 'https://github.com/landon/temp-code/issues/396#issuecomment-i1', isMinimized: false }
  ] } } } }
})
const ghScript = join(ghDir, 'gh')
writeFileSync(
  ghScript,
  [
    '#!/bin/sh',
    `dir='${ghDir}'`,
    'case "$1 $2" in',
    '  "repo view") echo \'{"nameWithOwner":"landon/temp-code"}\' ;;',
    '  "pr diff") cat "$dir/pr-diff.patch" ;;',
    '  "pr view") case "$*" in *files*) cat "$dir/pr-diff-meta.json" ;; *) cat "$dir/pr-details.json" ;; esac ;;',
    '  "issue view") cat "$dir/issue-details.json" ;;',
    '  "api graphql") case "$*" in *pullRequest*) cat "$dir/pr-thread.json" ;; *) cat "$dir/issue-thread.json" ;; esac ;;',
    '  *) echo "fixture gh: unknown call $*" >&2; exit 1 ;;',
    'esac',
    ''
  ].join('\n'),
  { mode: 0o755 }
)
process.env.TEMP_CODE_GH_BIN = ghScript

// ── a bursty streaming turn (POST /stream) ──────────────────────────────
// Plays a scripted turn on timers: 1.5 s of thinking deltas, then an answer
// at `cps` chars/s as a bursty stream (a delta every 7 ms of 1–5 chars, a
// 250 ms stall every 2 s, one 400 ms stall at 6 s: the shape of the desktop
// smoothText tests), a partial Edit call from 4 s whose new_string grows 12
// lines every 100 ms to 420 lines (the first three partials carry a
// truncated file_path, so the chip's target types in), a live edit for the
// same file every 100 ms (the coalescer's previews lane), then the final
// call and result, the whole answer, turn-complete and idle. The same LCG
// as smoothText.test.ts, seeded, so a run repeats.
const sleep = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms))
let streamRun: { sessionId: string; stopped: boolean } | null = null
/** The no-jerk timeline playing (POST /scenario): its thread and its stop. */
let scenarioRun: { sessionId: string; stop: () => void } | null = null
/** How many times the timeline has been played, for its per-play ids. */
let scenarioPlays = 0
/** `markup`: the answer opens on a paragraph of inline spans, so a proof can shoot them open mid-stream. */
const STREAM_MARKUP = 'Read **the routing table** first, then `gateway.scopedCodexUrl(threadId)` and [the gateway notes](https://example.com/gateway) before you ~~guess~~ _measure_ the headroom.'
const streamAnswer = (length: number, markup = false): string => {
  const parts = [
    'The gateway forwards every request a harness makes and swaps in the account the thread is routed to. ' + streamParagraph(1),
    '- the plain-http port carries the thread scope\n- one https port per codex thread\n- every answer feeds the headroom store',
    '```ts\nconst url = await gateway.scopedCodexUrl(threadId)\n```',
    streamParagraph(2),
    streamParagraph(3)
  ]
  let text = markup ? STREAM_MARKUP : ''
  for (let i = 0; text.length < length; i++) text += (i === 0 && !markup ? '' : '\n\n') + parts[i % parts.length]
  return text.slice(0, length)
}
/** What cuts a stream short: `frames` answer deltas (and no Edit), `rows` rows in all; `hold` leaves the turn open. */
type StreamLimits = { frames?: number; rows?: number; hold?: boolean; intervalMs?: number; asClaude?: boolean }
/** How many streams have played: each takes its own message and call ids, so a second one on a thread folds into nothing of the first. */
let streamPlays = 0
async function playStream(sessionId: string, cps: number, seconds: number, seed: number, markup = false, limits: StreamLimits = {}): Promise<void> {
  const run = { sessionId, stopped: false }
  streamRun = run
  const play = ++streamPlays
  const tag = play === 1 ? '' : `-${play}`
  const interval = limits.intervalMs ?? 7
  const thinkId = limits.asClaude ? `st-message${tag}` : `st-think${tag}`
  const answerId = limits.asClaude ? thinkId : `st-answer${tag}`
  let frames = 0
  let rows = 0
  const emit = (event: AgentEvent): void => {
    registry.append(sessionId, event)
    rows++
  }
  const capped = (): boolean => (limits.frames != null && frames >= limits.frames) || (limits.rows != null && rows >= limits.rows)
  const live = (): boolean => !run.stopped
  let s = seed >>> 0
  const rand = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
  const cwd = repo
  const path = 'src/gateway/route.ts'
  const answer = streamAnswer(Math.max(Math.round(cps * seconds), (limits.frames ?? limits.rows ?? 0) * 5), markup)
  try {
    emit({ type: 'user-text', text: 'Explain the gateway in detail' })
    emit({ type: 'status', status: 'running' })
    // 1. thinking for 1.5 s
    const thought = 'Two listeners, one headroom store, and the warm harness in front: describe each, then the routing.'
    for (let i = 0; i < 10 && live(); i++) {
      emit({ type: 'thinking', text: thought.slice(Math.floor((i * thought.length) / 10), Math.floor(((i + 1) * thought.length) / 10)), delta: true, msgId: thinkId, blockIndex: 0 })
      await sleep(150)
    }
    if (!live()) return
    emit({ type: 'thinking', text: thought, delta: false, msgId: thinkId, blockIndex: 0 })
    const started = Date.now()
    // 2. the answer, bursty
    const answerLoop = async (): Promise<number> => {
      let at = 0
      let owed = 0
      let nextStall = 2_000
      let longStalled = false
      while (at < answer.length && live() && !capped()) {
        const elapsed = Date.now() - started
        if (!longStalled && elapsed >= 6_000) {
          longStalled = true
          await sleep(400)
        } else if (elapsed >= nextStall) {
          nextStall += 2_000
          await sleep(250)
        }
        owed += (cps * 7) / 1000
        const chars = Math.min(5, Math.max(1, Math.round(owed * (0.5 + rand()))))
        owed -= chars
        emit({ type: 'assistant-text', text: answer.slice(at, at + chars), delta: true, msgId: answerId, blockIndex: limits.asClaude ? 1 : 0 })
        at += chars
        frames++
        await sleep(interval)
      }
      return at
    }
    // 3 + 4. the growing edit and its live diff, from 4 s
    const editLoop = async (): Promise<void> => {
      // A stream cut by frames is the answer alone: the same work for every thread it plays into.
      if (limits.frames != null || limits.hold) return
      await sleep(Math.max(0, 4_000 - (Date.now() - started)))
      if (capped()) return
      const oldString = 'export const route = (req: Request) => forward(req)'
      const lines: string[] = []
      let diff = ''
      for (let push = 0; push < 35 && live(); push++) {
        for (let i = 0; i < 12; i++) lines.push(`  const step${lines.length + 1} = await forward(req, { hop: ${lines.length + 1} })`)
        diff = `@@ -1,1 +1,${lines.length + 1} @@\n-${oldString}\n+export const route = async (req: Request) => {\n${lines.map((l) => '+' + l).join('\n')}\n`
        const filePath = push === 0 ? 'src/ga' : push === 1 ? 'src/gateway/ro' : path
        emit({ type: 'tool-call', callId: `st-edit${tag}`, name: 'Edit', input: { file_path: filePath, old_string: oldString, new_string: `export const route = async (req: Request) => {\n${lines.join('\n')}` }, partial: true })
        emitLiveEdit({ push: 'live-edit', cwd, sessionIds: [sessionId], edit: { path, kind: 'changed', adds: lines.length, dels: 3, diff, settled: push === 34 || undefined, ts: Date.now() } })
        await sleep(100)
      }
      if (!live()) return
      const previewLines = [{ kind: 'del' as const, number: 1, text: oldString }, { kind: 'add' as const, number: 1, text: 'export const route = async (req: Request) => {' }, ...lines.map((text, i) => ({ kind: 'add' as const, number: i + 2, text }))]
      emit({ type: 'tool-call', callId: `st-edit${tag}`, name: 'Edit', input: { file_path: path, old_string: oldString, new_string: `export const route = async (req: Request) => {\n${lines.join('\n')}` }, preview: { kind: 'write', path, fileName: 'route.ts', additions: 420, deletions: 3, lines: previewLines } })
      emit({ type: 'tool-result', callId: `st-edit${tag}`, output: `The file ${path} has been updated.`, isError: false })
    }
    const [said] = await Promise.all([answerLoop(), editLoop()])
    if (!live() || limits.hold) return
    // 5. the final row (what was said, when the stream was cut short), turn-complete, idle
    emit({ type: 'assistant-text', text: answer.slice(0, said), delta: false, msgId: answerId, blockIndex: 0 })
    emit({ type: 'turn-complete', costUsd: 0.2, inputTokens: 6_000, outputTokens: 1_200 })
    emit({ type: 'status', status: 'idle' })
  } finally {
    if (streamRun === run) streamRun = null
  }
}

// ── the host's other traffic (POST /load) ───────────────────────────────
// What a busy host sends a phone that is looking at one thread: metas for
// sessions it does not show, events into threads it has not opened, a
// sibling's status. On a 50 ms tick: one delta into one of six load threads
// (20 a second), a context level on one of the twelve every other tick (10
// metas a second), and with `children` a delta into each of the perf
// master's eight children. The sibling runs from 2 s in until the end.
let loadRun: { stopped: boolean } | null = null
let loadPlays = 0
async function playLoad(seconds: number, children: boolean): Promise<void> {
  const run = { stopped: false }
  loadRun = run
  const play = ++loadPlays
  const end = Date.now() + seconds * 1_000
  const flip = setTimeout(() => registry.markStatusForProof(PERF_SIBLING, 'running'), 2_000)
  try {
    for (let tick = 0; Date.now() < end && !run.stopped; tick++) {
      const quiet = PERF_LOAD[tick % 6]!
      registry.append(quiet, { type: 'assistant-text', text: ` w${tick}`, delta: true, msgId: `load-${play}-${tick % 6}`, blockIndex: 0 })
      if (tick % 2 === 0) registry.append(PERF_LOAD[(tick / 2) % PERF_LOAD.length]!, { type: 'context', tokens: 10_000 + tick * 10, window: 200_000 })
      if (children) for (const [i, child] of PERF_CHILDREN.entries()) registry.append(child, { type: 'assistant-text', text: ` c${tick}`, delta: true, msgId: `load-${play}-child-${i}`, blockIndex: 0 })
      await sleep(50)
    }
  } finally {
    clearTimeout(flip)
    registry.markStatusForProof(PERF_SIBLING, 'idle')
    if (loadRun === run) loadRun = null
  }
}

// ── control ─────────────────────────────────────────────────────────────
const readJson = (req: import('node:http').IncomingMessage): Promise<Record<string, unknown>> =>
  new Promise((resolve) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
      } catch {
        resolve({})
      }
    })
  })
let appended = 0
const batchLogLines: string[] = []
const control = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? '/', 'http://x')
    const answer = (status: number, body: unknown): void => {
      const text = JSON.stringify(body)
      res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) })
      res.end(text)
    }
    if (url.pathname === '/state') {
      const sockets: { keyId: string; extensions: string }[] = []
      for (const [keyId, set] of server.remote?.sockets ?? []) for (const ws of set) sockets.push({ keyId, extensions: ws.extensions })
      return answer(200, { sockets, clockOffsetMs })
    }
    if (url.pathname === '/actions') return answer(200, { actions })
    if (url.pathname === '/video' && req.method !== 'POST') {
      return answer(200, {
        sent: videoFeeds.reduce((n, f) => n + f.sent, 0),
        acks: videoFeeds.reduce((n, f) => n + f.acks, 0),
        open: videoFeeds.filter((f) => !f.closed).length,
        opened: videoFeeds.length,
        inputs: videoFeeds.reduce((n, f) => n + f.inputs, 0),
        pastes: videoPastes.length,
        driver: videoDriver
      })
    }
    if (req.method !== 'POST') return answer(404, { error: 'not found' })
    const body = await readJson(req)
    switch (url.pathname) {
      // A fresh acting pairing for a set that pairs late, minted at the ask.
      case '/pairing': {
        const fresh = server.remoteAuth.createPairing({ name: 'ios-sim-operate', audience: 'client', caps: ['operate', 'approve'], createdBy: 'local', ttlMs: PROOF_PAIRING_TTL_MS })
        return answer(200, { link: `http://127.0.0.1:${server.remote?.port}/pair#${fresh.code}` })
      }
      // The Work service ended and started again by its supervisor (scripts/e2e-phone-hosted.ts: a pass's page then ends).
      case '/work-service/restart': {
        if (!restartWorkService) return answer(404, { error: 'no Work service in this process (TC_TEST_WORK_SERVICE=1)' })
        await restartWorkService()
        return answer(200, { restarted: true })
      }
      case '/drop': {
        let count = 0
        for (const set of server.remote?.sockets.values() ?? []) for (const ws of set) {
          ws.terminate()
          count++
        }
        return answer(200, { dropped: count })
      }
      case '/fail': {
        // The next `count` requests of `method` answer an error (a host that erred, its link still open).
        const method = String(body.method ?? 'catalog.get')
        const count = Math.max(1, Number(body.count ?? 1))
        failAnswers.add(method, count)
        return answer(200, { method, count })
      }
      case '/second/stop': {
        // The masters set: the second host goes away for good, so the phone keeps its masters as last heard.
        secondProcess.kill('SIGTERM')
        return answer(200, { stopped: true })
      }
      case '/hold': {
        holdUpgradesUntil = Date.now() + Math.max(0, Number(body.seconds ?? 8)) * 1000
        let count = 0
        for (const set of server.remote?.sockets.values() ?? []) for (const ws of set) {
          ws.terminate()
          count++
        }
        return answer(200, { dropped: count, until: holdUpgradesUntil })
      }
      case '/append': {
        const sessionId = String(body.sessionId ?? THREAD_A)
        const count = Number(body.count ?? 1)
        for (let i = 0; i < count; i++) {
          appended++
          const text = body.big ? `appended ${appended}\n${bigOutput}` : `appended ${appended}`
          server.registry.append(sessionId, { type: 'assistant-text', text, delta: false, msgId: `a${appended}`, blockIndex: 0 })
        }
        return answer(200, { appended: count })
      }
      case '/ask': {
        // A fresh card to decide: an approval or a question on a thread, which then waits.
        const sessionId = String(body.sessionId ?? THREAD_A)
        appended++
        const requestId = `ask-${appended}`
        if (body.kind === 'run-skip') {
          registry.append(sessionId, { type: 'status', status: 'running' })
          registry.append(sessionId, { type: 'tool-call', callId: requestId, name: 'mcp__app__computer_act', input: { action: 'left_click', element: 3 } })
          registry.append(sessionId, runSkipAsk(requestId, requestId))
          registry.append(sessionId, { type: 'status', status: 'waiting', detail: 'awaiting approval' })
        } else if (body.kind === 'question') {
          registry.append(sessionId, { type: 'question-request', requestId, questions: [{ question: String(body.question ?? 'Which way?'), header: 'Choice', allowFreeform: true, options: [{ label: 'This way', description: 'The short road' }, { label: 'That way', description: 'The scenic one' }] }] })
          registry.append(sessionId, { type: 'status', status: 'waiting', detail: 'awaiting an answer' })
        } else {
          registry.append(sessionId, { type: 'approval-request', requestId, toolName: 'Bash', input: { command: String(body.command ?? 'rm -rf node_modules') }, title: String(body.title ?? 'remove node_modules'), callId: requestId })
          registry.append(sessionId, { type: 'status', status: 'waiting', detail: 'awaiting approval' })
        }
        return answer(200, { requestId })
      }
      case '/actions/clear':
        actions.length = 0
        return answer(200, { ok: true })
      case '/finish': {
        // Ends a simulated turn the way a real one ends: the reply, turn-complete, idle.
        const sessionId = String(body.sessionId ?? THREAD_A)
        if (streamRun?.sessionId === sessionId) streamRun.stopped = true
        if (scenarioRun?.sessionId === sessionId) {
          scenarioRun.stop()
          scenarioRun = null
        }
        appended++
        registry.append(sessionId, { type: 'assistant-text', text: String(body.text ?? 'Done.'), delta: false, msgId: `f${appended}`, blockIndex: 0 })
        registry.append(sessionId, { type: 'turn-complete' })
        registry.append(sessionId, { type: 'status', status: 'idle' })
        return answer(200, { finished: sessionId })
      }
      case '/accounts/headroom': {
        // A usage change on one account: the 5h window moves and the accounts push goes out.
        const name = String(body.name ?? 'work@example.com')
        const report = seededAccounts.providers.claude.reports.find((r) => r.profileName === name)
        const window = report?.windows.find((w) => w.label === '5h')
        if (!window) return answer(404, { error: `no 5h window for ${name}` })
        window.usedPercent = Number(body.usedPercent ?? window.usedPercent)
        seededAccounts.updatedAt = Date.now()
        for (const l of accountsService.listeners) l(seededAccounts)
        return answer(200, { name, usedPercent: window.usedPercent })
      }
      case '/video': {
        const thread = String(body.thread ?? '')
        if (!thread) return answer(400, { error: 'thread is required' })
        videoThreads.add(thread)
        // Take Over and Hand Back of its page (computer.drive), in the Work browser's place
        configureComputerDrive('browser', {
          holds: (pane) => (threadId) => threadId === pane,
          async drive(pane, driver) {
            if (!videoThreads.has(pane)) throw new Error(`refused: there is no computer browser:${pane} to drive here`)
            setVideoDriver(driver)
            return { driver }
          }
        })
        const now = Date.now()
        videoRows.push({
          threadId: thread, since: now, lastCallAt: now, tier: 'ax', computer: `browser:${thread}`,
          apps: [{ name: 'Chromium', bundleId: 'org.chromium.Chromium', window: String(body.window ?? 'Arena booking') }],
          running: { tool: 'computer_act', words: 'Filling in the booking form', startedAt: now }
        })
        for (const fn of videoRowListeners) fn()
        return answer(200, { thread })
      }
      case '/video/driver': {
        const driver = body.driver === 'owner' ? 'owner' : 'agent'
        setVideoDriver(driver)
        return answer(200, { driver })
      }
      case '/push': {
        // Any push to every remote socket: for a push with no machinery behind it here.
        const frame = JSON.stringify(body.frame ?? {})
        let count = 0
        for (const set of server.remote?.sockets.values() ?? []) for (const ws of set) {
          ws.send(frame)
          count++
        }
        return answer(200, { sent: count })
      }
      case '/batch-log': {
        const masterId = String(body.masterId ?? THREAD_MASTER)
        const lines = Array.isArray(body.lines) ? body.lines.map(String) : [String(body.lines ?? 'smoke: still checking')]
        const row = batchRowMidRun(masterId, MASTER_CHILDREN, Date.now())
        batchLogLines.push(...lines)
        server.batches.seedRow(withShellLog(row, batchLogLines))
        return answer(200, { lines: batchLogLines.length })
      }
      case '/work-held': {
        // Milestone 46's proof: held acts written into this host's hold as `ctx.held.create` writes them
        // (no model turn runs here). An add-on call takes its add-on's spec digest from the rule the owner set.
        const db = new DatabaseSync(dbPath)
        try {
          const rows = Array.isArray(body.rows) ? (body.rows as Record<string, unknown>[]) : []
          const now = Date.now()
          for (const [i, r] of rows.entries()) {
            const payload = { ...(r.payload as Record<string, unknown>) }
            if (r.kind === 'addon.call' && typeof payload.addonId === 'string') {
              // And the tool's own digest, as the hold seals it (a call held without one never runs or takes a grant).
              const rule = db
                .prepare('SELECT spec_digest, tool_digest FROM work_outbox_tool_rules WHERE addon_id = ? ORDER BY tool = ? DESC LIMIT 1')
                .get(payload.addonId, String(payload.tool ?? '')) as { spec_digest?: string; tool_digest?: string } | undefined
              if (rule?.spec_digest) payload.specDigest = rule.spec_digest
              if (rule?.tool_digest) payload.toolDigest = rule.tool_digest
            }
            const at = typeof r.createdAt === 'number' ? r.createdAt : now - (rows.length - i) * 60_000
            db.prepare(
              `INSERT INTO work_held_acts (id, workspace_id, session_id, sector, kind, origin, why, summary, verb, account, payload, state, run_key, error, outcome_unknown, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 'ios-proof', 'rule', ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`
            ).run(String(r.id), r.workspaceId == null ? null : String(r.workspaceId), r.sessionId == null ? null : String(r.sessionId), r.sector == null ? null : String(r.sector), String(r.kind), String(r.summary), String(r.verb ?? 'Send'), JSON.stringify(payload), String(r.state ?? 'held'), `ios-proof-${String(r.id)}`, r.error == null ? null : String(r.error), r.outcomeUnknown === true ? 1 : 0, at, at)
          }
          // Outbox 2 (M6): a send he timed (its schedule as `later` writes it, never armed: the timer reads at boot),
          // and a thread's request for his press as `outbox_request` stores it (the word check is the host's own and
          // runs on a real ask; here the row alone). An item asked with `changed` was asked at an older revision.
          for (const r of rows) {
            if (typeof r.scheduleAt === 'number') db.prepare('UPDATE work_held_acts SET schedule_at = ?, schedule_zone = ?, schedule_by = ? WHERE id = ?').run(r.scheduleAt, 'America/Chicago', 'owner', String(r.id))
          }
          const requests = Array.isArray(body.requests) ? (body.requests as { id: string; sessionId: string; workspaceId: string; sector: string; quote: string; items: { heldId: string; do: string; at?: number; changed?: boolean }[] }[]) : []
          for (const [i, q] of requests.entries()) {
            const items = q.items.map((a) => {
              const row = db.prepare('SELECT updated_at FROM work_held_acts WHERE id = ?').get(a.heldId) as { updated_at: number } | undefined
              return { ref: { at: 'host', id: a.heldId }, do: a.do, ...(a.at !== undefined ? { at: a.at } : {}), rev: Number(row?.updated_at ?? 0) - (a.changed ? 1 : 0) }
            })
            db.prepare(
              `INSERT INTO work_outbox_requests (id, session_id, root_id, workspace_id, sector, quote, source_seq, clause_digest, items, state, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'ios-proof', ?, 'open', ?, ?)`
            ).run(q.id, q.sessionId, q.sessionId, q.workspaceId, q.sector, q.quote, 900 + i, JSON.stringify(items), now - 2 * 60_000, now + 23 * 3_600_000)
          }
          // A held call as the thread saw it (the host's own answer), and Results the thread wrote. A row with
          // `request` is the thread's `outbox_request` call and its answer, which the phone draws as the request's card.
          const transcript = Array.isArray(body.transcript) ? (body.transcript as { sessionId: string; heldId?: string; request?: string; tool: string }[]) : []
          for (const [i, t] of transcript.entries()) {
            if (t.request) {
              const callId = `asked-${i}`
              const card = { outboxRequest: { id: t.request, host: server.environmentId } }
              server.registry.append(t.sessionId, { type: 'tool-call', callId, name: t.tool, input: {} })
              server.registry.append(t.sessionId, { type: 'tool-result', callId, output: JSON.stringify({ ...card, message: 'Asked: it waits for the owner\'s press on the card; nothing has been sent.' }), isError: false })
              continue
            }
            if (!t.heldId) continue
            const held = db.prepare('SELECT rowid AS n, summary FROM work_held_acts WHERE id = ?').get(t.heldId) as { n: number; summary: string } | undefined
            if (!held) continue
            const callId = `held-${i}`
            server.registry.append(t.sessionId, { type: 'tool-call', callId, name: t.tool, input: {} })
            server.registry.append(t.sessionId, { type: 'tool-result', callId, output: heldLine({ n: held.n, summary: held.summary, why: 'rule' }), isError: false })
          }
          const results = Array.isArray(body.results) ? (body.results as Record<string, unknown>[]) : []
          for (const r of results) {
            // A batch's row carries its acts as the host's `batched` writes them (`ref: {batch, last}`).
            db.prepare('INSERT INTO work_results (id, session_id, root_id, workspace_id, kind, summary, account, ref, undo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
              String(r.id), String(r.sessionId), String(r.sessionId), r.workspaceId == null ? null : String(r.workspaceId), String(r.kind ?? 'cells'), String(r.summary), r.account == null ? null : String(r.account), r.ref == null ? null : JSON.stringify(r.ref), r.undo == null ? null : JSON.stringify(r.undo), now - 5 * 60_000
            )
          }
          // Milestone 47: a form's and a dashboard's row behind their canvas items, as `form_create` and
          // `dashboard_create` write them (a model tool each; no model turn runs here).
          const forms = Array.isArray(body.forms) ? (body.forms as { itemId: string; sessionId: string; body: unknown }[]) : []
          for (const f of forms) {
            db.prepare(`INSERT OR REPLACE INTO work_forms (item_id, session_id, rev, body, updated_at) VALUES (?, ?, 0, ?, ?)`).run(f.itemId, f.sessionId, JSON.stringify(f.body), now)
          }
          const dashboards = Array.isArray(body.dashboards) ? (body.dashboards as { itemId: string; sessionId: string; title: string; blocks: unknown[] }[]) : []
          for (const d of dashboards) {
            db.prepare(`INSERT OR REPLACE INTO work_dashboards (item_id, session_id, rev, title, blocks, as_of, updated_at) VALUES (?, ?, 1, ?, ?, NULL, ?)`).run(d.itemId, d.sessionId, d.title, JSON.stringify(d.blocks), now)
          }
          // Milestone 47: this machine's own ffmpeg as the host's installed conversion tool (what Settings →
          // Work → Conversion tools would install), linked into <data>/work-tools so the media pillar can probe.
          // Milestone 49: a deck's tools the same way, `libreoffice` (the folder holding LibreOffice.app) and
          // `pythonPptx` (a venv with python-pptx); each call adds to the tools an earlier one linked.
          const asked = (body.tools ?? {}) as { ffmpeg?: unknown; libreoffice?: unknown; pythonPptx?: unknown }
          const toolsDir = join(dirname(dbPath), 'work-tools')
          const linked: Record<string, unknown> = {}
          const at = Date.now()
          const base = { version: 'host', licence: '', licenceNote: '', ok: true, at }
          if (typeof asked.ffmpeg === 'string') {
            const dir = join(toolsDir, 'ffmpeg-host')
            mkdirSync(dir, { recursive: true })
            for (const name of ['ffmpeg', 'ffprobe']) {
              rmSync(join(dir, name), { force: true })
              symlinkSync(join(asked.ffmpeg, name), join(dir, name))
            }
            linked.ffmpeg = { ...base, name: 'ffmpeg', pillar: 'media', licence: 'LGPL', dir: 'ffmpeg-host', bin: 'ffmpeg', bins: { ffprobe: 'ffprobe' } }
          }
          // A folder linked whole, so the program finds its own bundle (soffice) or its venv's pyvenv.cfg (python).
          const linkDir = (name: string, target: string): void => {
            mkdirSync(toolsDir, { recursive: true })
            rmSync(join(toolsDir, name), { force: true })
            symlinkSync(target, join(toolsDir, name))
          }
          if (typeof asked.libreoffice === 'string') {
            linkDir('libreoffice-host', asked.libreoffice)
            linked.libreoffice = { ...base, name: 'libreoffice', pillar: 'toolchain', dir: 'libreoffice-host', bin: 'LibreOffice.app/Contents/MacOS/soffice' }
          }
          if (typeof asked.pythonPptx === 'string') {
            linkDir('pptx-host', asked.pythonPptx)
            linked['python-pptx'] = { ...base, name: 'python-pptx', pillar: 'slides', dir: 'pptx-host', bin: 'bin/python' }
          }
          if (Object.keys(linked).length > 0) {
            const statePath = join(toolsDir, 'state.json')
            let prior: Record<string, unknown> = {}
            try {
              prior = (JSON.parse(readFileSync(statePath, 'utf8')) as { tools?: Record<string, unknown> }).tools ?? {}
            } catch {
              prior = {}
            }
            writeFileSync(statePath, JSON.stringify({ platform: `${process.platform}-${process.arch}`, at, tools: { ...prior, ...linked } }))
          }
          // Milestone 49: edits an agent proposed to a deck, as slides_edit writes them in suggest mode.
          const slidesOps = Array.isArray(body.slidesOps) ? (body.slidesOps as { itemId: string; sessionId: string; by: string; ops: { slide: number; op: unknown }[] }[]) : []
          for (const d of slidesOps) {
            const next = ((db.prepare('SELECT max(seq) AS n FROM work_slides_ops WHERE item_id = ?').get(d.itemId) as { n: number | null }).n ?? 0) + 1
            for (const [i, o] of d.ops.entries()) {
              db.prepare('INSERT INTO work_slides_ops (id, item_id, session_id, seq, slide, op, by, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(`${d.itemId}-op${next + i}`, d.itemId, d.sessionId, next + i, o.slide, JSON.stringify(o.op), d.by, now)
            }
            db.prepare("INSERT INTO work_slides_items (item_id, session_id, updated_at) VALUES (?, ?, ?) ON CONFLICT (item_id) DO UPDATE SET updated_at = excluded.updated_at").run(d.itemId, d.sessionId, now)
          }
          // Milestone 49: a thread's write to a .tcdoc as docs_write makes it (the owner asked), through the Work
          // service's internal route, so history has a version before it and the live document after.
          const docWrites = Array.isArray(body.docWrites) ? (body.docWrites as { path: string; markdown: string; principal: string }[]) : []
          const wrote: unknown[] = []
          for (const w of docWrites) {
            const secret = readFileSync(servicePaths(dirname(dbPath)).secretFile, 'utf8').trim()
            const payload = JSON.stringify({ file: w.path, shared: false, fence: { sectors: 'all' }, markdown: w.markdown, because: 'asked', principal: w.principal })
            wrote.push(
              await new Promise((ok, bad) => {
                const req = httpRequest({ socketPath: servicePaths(dirname(dbPath)).socketPath, path: '/internal/docs/write', method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` } }, (res) => {
                  const chunks: Buffer[] = []
                  res.on('data', (c: Buffer) => chunks.push(c))
                  res.on('end', () => ((res.statusCode ?? 0) < 300 ? ok(JSON.parse(Buffer.concat(chunks).toString() || '{}')) : bad(new Error(`${res.statusCode}: ${Buffer.concat(chunks).toString()}`))))
                })
                req.on('error', bad)
                req.end(payload)
              })
            )
          }
          // PF2: an agent's comment, suggestion or cell change made as its tool makes it, by the thread's own bridge door.
          const workTools = Array.isArray(body.workTools) ? (body.workTools as { sessionId: string; tool: string; args: unknown }[]) : []
          if (workTools.length > 0) return answer(200, { written: rows.length, ran: await runWorkTools(workTools) })
          if (docWrites.length > 0) return answer(200, { written: rows.length, wrote })
          return answer(200, { written: rows.length })
        } finally {
          db.close()
        }
      }
      case '/work-tells': {
        // The digest's proof: tells written into the ledger as `ctx.tell` keeps them (no pillar runs here). Each
        // waits; the host's own look makes the day at the digest's time.
        const db = new DatabaseSync(dbPath)
        try {
          const store = new DigestStore(db, server.environmentId)
          const rows = Array.isArray(body.tells) ? (body.tells as Record<string, unknown>[]) : []
          const now = Date.now()
          for (const t of rows) {
            // A key the host already told stands: the work seeds' own rows tell themselves (a held mail, a failed send).
            if (t.key && db.prepare('SELECT 1 FROM work_digest_tells WHERE key = ?').get(String(t.key))) continue
            store.put({
              id: randomUUID(),
              host: server.environmentId,
              kind: String(t.kind),
              group: String(t.group) as TellGroup,
              workspaceId: t.workspaceId == null ? null : String(t.workspaceId),
              sector: t.sector == null ? null : String(t.sector),
              title: String(t.title),
              ...(t.detail ? { detail: String(t.detail) } : {}),
              ...(t.open ? { open: t.open as TellOpen } : {}),
              ...(typeof t.by === 'number' ? { by: t.by } : {}),
              ...(t.key ? { key: String(t.key) } : {}),
              at: typeof t.at === 'number' ? t.at : now,
              how: 'waiting',
              day: null,
              toldAt: null,
              due: false
            })
          }
          return answer(200, { written: rows.length })
        } finally {
          db.close()
        }
      }
      // The board set: his seen mark on "Ship the offline mode" back at eight hours ago, before each launch.
      case '/night-seen':
        return answer(200, seedNightSeen())
      // The board set's motion proof: a status posted, a finish moved, while the phone's board is open.
      case '/night-live': {
        const id = String(body.sessionId ?? THREAD_NIGHT)
        const meta = server.registry.get(id)
        if (!meta) return answer(404, { error: `no thread ${id}` })
        if (typeof body.shift === 'number') nightShift.set(id, body.shift)
        const posted = typeof body.text === 'string' ? appPostStatus(server.registry, meta, { status: body.text }) : null
        return answer(200, { posted, shift: nightShift.get(id) ?? 0 })
      }
      // The board set's Summarize: how the night's master answers the press.
      case '/night-summary': {
        const mode = body.mode ?? 'answer'
        if (mode !== 'answer' && mode !== 'silent' && mode !== 'refuse') return answer(400, { error: 'mode: answer, silent or refuse' })
        nightSummary.mode = mode
        if (typeof body.line === 'string') nightSummary.line = body.line
        if (typeof body.afterMs === 'number') nightSummary.afterMs = body.afterMs
        if (typeof body.waitMs === 'number') nightSummary.waitMs = body.waitMs
        watchNightSummary()
        // A paused master refuses the order in the host's own words; any other mode has it watching again.
        const paused = server.registry.get(THREAD_NIGHT)?.status === 'paused'
        if (mode === 'refuse' && !paused) server.registry.append(THREAD_NIGHT, { type: 'status', status: 'paused' })
        if (mode !== 'refuse' && paused) {
          await server.registry.resumePausedRun(THREAD_NIGHT)
          server.registry.append(THREAD_NIGHT, { type: 'status', status: 'watching' })
        }
        return answer(200, { mode, status: server.registry.get(THREAD_NIGHT)?.status })
      }
      case '/notes': {
        const doc = server.registry.notes.write(String(body.sessionId ?? THREAD_NOTES_FIVE), String(body.text ?? ''))
        return answer(200, { updatedAt: doc.updatedAt })
      }
      case '/resources/remove': {
        const results = await server.resources.remove(String(body.sessionId ?? THREAD_RESOURCES))
        return answer(200, { results })
      }
      // The pad set's Inbox (scripts/lib/ios-pad-seeds.ts `padInbox`): healthy is the seeded snapshot as it was,
      // faults this host's own GitHub faults, one warning line each. Nothing calls it at startup.
      case '/pad': {
        if (!isPadInbox(body.inbox)) return answer(400, { error: 'inbox: healthy or faults' })
        const next = padInbox(body.inbox, inboxRepos)
        for (const row of next.repos) server.store.putGithubInboxRepo(row)
        server.store.setSetting('github.inbox.auth', JSON.stringify(next.auth))
        return answer(200, { inbox: body.inbox })
      }
      case '/presence': {
        const patch: { screen?: 'locked' | 'unlocked'; power?: 'asleep' | 'awake' } = {}
        if (body.screen === 'locked' || body.screen === 'unlocked') patch.screen = body.screen
        if (body.power === 'asleep' || body.power === 'awake') patch.power = body.power
        const row = relayHosts.setPresence(String(body.environmentId ?? ''), patch)
        return row ? answer(200, row) : answer(404, { error: 'no such relayed host' })
      }
      case '/clock':
        clockOffsetMs = Number(body.offsetMs ?? 0)
        return answer(200, { clockOffsetMs })
      case '/key': {
        const minted = await server.remoteAuth.createKey({ name: 'ios-test-revoke', audience: 'client', caps: [], createdBy: 'local' })
        return answer(200, { keyId: minted.key.id, key: minted.token })
      }
      case '/revoke':
        return answer(200, { ok: server.remoteAuth.revokeKey(String(body.keyId ?? '')) })
      case '/stream': {
        // A bursty streaming turn into a thread; one at a time.
        if (streamRun) return answer(409, { error: `a stream is running on ${streamRun.sessionId}` })
        const sessionId = String(body.sessionId ?? THREAD_STREAM)
        const count = (value: unknown): number | undefined => (value == null ? undefined : Number(value))
        const limits: StreamLimits = { frames: count(body.frames), rows: count(body.rows), hold: body.hold === true, intervalMs: count(body.intervalMs), asClaude: body.asClaude === true }
        void playStream(sessionId, Number(body.cps ?? 300), Number(body.seconds ?? 12), Number(body.seed ?? 1), body.markup === true, limits).catch((err) => console.error('[stream]', err))
        return answer(200, { started: sessionId })
      }
      case '/quiet': {
        // Between perf runs: the load and a stream the last run started stop, so the next run
        // measures its own traffic alone. A stream cut short ends its turn as a turn ends.
        // Both slots free at once: a stopped run emits nothing more, though a stream may sleep 4 s before it returns.
        const stream = streamRun
        if (loadRun) loadRun.stopped = true
        loadRun = null
        streamRun = null
        if (stream && !stream.stopped) {
          stream.stopped = true
          registry.append(stream.sessionId, { type: 'turn-complete' })
          registry.append(stream.sessionId, { type: 'status', status: 'idle' })
        }
        return answer(200, { quiet: true })
      }
      case '/load': {
        // The perf fixtures' other traffic; one at a time.
        if (process.env.TC_TEST_PERF_SEEDS !== '1') return answer(400, { error: 'the load needs the perf fixtures (TC_TEST_PERF_SEEDS=1)' })
        if (loadRun) return answer(409, { error: 'a load is playing' })
        void playLoad(Number(body.seconds ?? 10), body.children === true).catch((err) => console.error('[load]', err))
        return answer(200, { started: true })
      }
      case '/scenario': {
        // The desktop soak's no-jerk timeline, as host events at real speed; one at a time.
        if (scenarioRun || streamRun) return answer(409, { error: `a run is playing on ${(scenarioRun ?? streamRun)!.sessionId}` })
        const sessionId = String(body.sessionId ?? THREAD_STREAM)
        const ms = scenarioLength()
        // Each play its own ids: a second play on the same thread would otherwise fold its
        // messages, calls and steers into the first play's rows (same msgId, callId, steerId).
        const play = ++scenarioPlays
        const run = {
          sessionId,
          stop: playScenarios(
            (event) => registry.append(sessionId, uniqueScenarioIds(event, play)),
            (step) => console.log(`[scenario] ${step.at}ms ${step.label}`),
            undefined,
            () => registry.markStatusForProof(sessionId, 'running')
          )
        }
        scenarioRun = run
        setTimeout(() => {
          if (scenarioRun === run) scenarioRun = null
        }, ms + 100)
        return answer(200, { started: sessionId, ms })
      }
      case '/quit':
        answer(200, { ok: true })
        setTimeout(() => void shutdown(), 50)
        return
      default:
        return answer(404, { error: 'not found' })
    }
  })().catch((err) => {
    res.writeHead(500)
    res.end(String(err))
  })
})
await new Promise<void>((ok) => control.listen(0, '127.0.0.1', ok))
const controlPort = (control.address() as { port: number }).port

async function shutdown(): Promise<void> {
  relayHosts.close()
  control.close()
  secondProcess.kill('SIGTERM')
  await server.close()
  process.exit(0)
}
process.on('SIGTERM', () => void shutdown())
process.on('SIGINT', () => void shutdown())

// Thread notes (iOS 18): every section filled on the implementation thread; Goal and State alone on the waiting chat, so Home's needs-you row shows its State line.
server.registry.notes.write(
  THREAD_IMPL,
  [
    '## Goal', '', 'Dark mode on the settings screen, behind one toggle.', '',
    '## Decisions', '', '- One `theme(mode)` function, no second palette file.', '- The toggle lives under Appearance.', '',
    '## State', '', '- Done: `Theme.ts`, the toggle, four tests.', '- In flight: nothing.', '',
    '## Pointers', '', '- src/settings/Theme.ts', '- `bun test src/settings`', '',
    '## Open questions', '', '- Should the system setting win over the toggle?', ''
  ].join('\n'),
  Date.now(),
  'tool'
)
server.registry.notes.write('ios-waiting', '## Goal\n\nRun the suite and fix what fails.\n\n## State\n\n- Blocked: `bun test` needs your approval\n', Date.now(), 'tool')

// The context meter under the composer (iOS A11): the chat a fifth full, the stopped root past 85 % (amber;
// no harness runs there to report over it). A level is never persisted, so it is reported on every boot.
server.registry.append(THREAD_CHAT, { type: 'context', tokens: 38_000, window: 200_000 })
server.registry.append('ios-stopped', { type: 'context', tokens: 176_000, window: 200_000 })

// The files-anywhere set (TC_TEST_FILES_SEEDS=1): a folder of every kind of file, the thread that names them, and what
// the billing master made: a page it showed, and a picture set and a guide it filed.
if (process.env.TC_TEST_FILES_SEEDS === '1') {
  // By its real path: a Mac's temp folder is behind a link, which a thread may not file through.
  const folder = join(realpathSync(project.cwd), FILES_FOLDER)
  writeTrailFiles(folder, resolve(import.meta.dirname, '../..'), pngOf)
  const drawPage = (sessionId: string, pageId: string, title: string): void => {
    mkdirSync(join(pagesDir, sessionId), { recursive: true })
    const bars = [['Oak gate', 62], ['Mill bridge', 88], ['Lookout', 41]] as const
    writeFileSync(
      join(pagesDir, sessionId, `${pageId}.html`),
      injectHtmlRenderBootstrap(`<!doctype html><html><head><style>.row{display:grid;grid-template-columns:96px 1fr;gap:12px;align-items:center;margin:10px 0}.bar{height:14px;border-radius:4px;background:var(--chart-1)}h2{font-size:15px;margin:0 0 12px}</style></head><body><h2>${title}</h2>${bars.map(([name, w]) => `<div class="row"><span>${name}</span><div class="bar" style="width:${w}%"></div></div>`).join('')}</body></html>`)
    )
  }
  drawPage(FILES_THREAD, 'trailpage0001', 'Stops by length')
  await make(FILES_THREAD, { projectId: project.id, threadType: 'chat', title: FILES_THREAD_TITLE })
  for (const row of trailRows(folder, { pageId: 'trailpage0001', title: 'Stops by length' })) server.registry.append(FILES_THREAD, row)
  drawPage(THREAD_MASTER, 'trailpage0002', 'Where the rollups stand')
  server.registry.append(THREAD_MASTER, { type: 'tool-call', callId: 'trail-m1', name: 'mcp__app__html_render', input: { title: 'Where the rollups stand', height: 240 } })
  server.registry.append(THREAD_MASTER, { type: 'tool-result', callId: 'trail-m1', output: JSON.stringify({ htmlRender: { sessionId: THREAD_MASTER, pageId: 'trailpage0002', title: 'Where the rollups stand', height: 240, heights: [[400, 220]] }, message: 'Shown to the reader above your reply.' }), isError: false })
  const file = async (sessionId: string, args: Record<string, unknown>): Promise<void> => {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}`)
    await new Promise<void>((ok, bad) => { ws.addEventListener('open', () => ok(), { once: true }); ws.addEventListener('error', () => bad(new Error('the app socket did not open')), { once: true }) })
    const said = await new Promise<{ ok: boolean; error?: string }>((done) => {
      ws.addEventListener('message', (ev) => { const frame = JSON.parse(String(ev.data)) as { id?: string; ok: boolean; error?: string }; if (frame.id === 'trail') done(frame) })
      ws.send(JSON.stringify({ id: 'trail', method: 'app.resource', params: { sessionId, appToken: (bridgeMcpConfig(sessionId)?.env as Record<string, string> | undefined)?.TEMP_CODE_APP_TOKEN, call: { tool: 'resource_file', args } } }))
    })
    ws.close()
    console.error(`files seeds: ${String(args.title)}: ${said.ok ? 'filed' : said.error}`)
  }
  for (const sessionId of [FILES_THREAD, THREAD_MASTER]) {
    await file(sessionId, { paths: [join(folder, 'photos/bridge.png'), join(folder, 'photos/gate.png')], title: 'Trail photos', kind: 'pictures', note: 'The bridge and the gate' })
    await file(sessionId, { path: join(folder, 'README.md'), title: 'Trail guide', kind: 'report' })
    await file(sessionId, { path: join(folder, 'budget.xlsx'), title: 'Trail budget', kind: 'file' })
    await file(sessionId, { path: join(folder, 'handbook.pdf'), title: 'Field handbook', kind: 'file' })
  }
}

// A runner that stopped reading (the proof ended) must not turn a late log line into a crash.
process.stdout.on('error', () => {})
// The one line the runner reads. The key appears here and nowhere else.
process.stdout.write(
  JSON.stringify({
    ready: true,
    baseUrl: `http://127.0.0.1:${server.remote.port}`,
    controlUrl: `http://127.0.0.1:${controlPort}`,
    environmentId: server.environmentId,
    keyId: created.key.id,
    key: created.token,
    operateKeyId: operate.key.id,
    operateKey: operate.token,
    operateOnlyKeyId: operateOnly.key.id,
    operateOnlyKey: operateOnly.token,
    adminKeyId: admin.key.id,
    adminKey: admin.token,
    adminPairing: `http://127.0.0.1:${server.remote.port}/pair#${adminPairing.code}`,
    seedBoxId: SEED_BOX_ID,
    deployLogLines: DEPLOY_LOG_LINES,
    pairingLinkOperate: `http://127.0.0.1:${server.remote.port}/pair#${operatePairing.code}`,
    planPath: plan.planPath ?? null,
    pairingLink: `http://127.0.0.1:${server.remote.port}/pair#${pairing.code}`,
    threadA: THREAD_A,
    threadB: THREAD_B,
    threadCrossHost: THREAD_CROSS_HOST,
    second,
    localPort: server.port,
    shot,
    threads: {
      implementation: THREAD_IMPL,
      planning: THREAD_PLAN,
      orchestration: THREAD_ORCH,
      research: THREAD_RESEARCH,
      chat: THREAD_CHAT,
      long: THREAD_LONG,
      held: THREAD_HELD,
      queued: THREAD_QUEUED,
      stopped: 'ios-stopped',
      page: 'ios-chat-workspace',
      notices: THREAD_NOTICES,
      failures: THREAD_FAILURES,
      preamble: THREAD_PREAMBLE,
      handoff: THREAD_HANDOFF,
      streaming: THREAD_STREAM,
      master: THREAD_MASTER,
      pausedMaster: THREAD_MASTER_PAUSED,
      prototype: THREAD_PROTOTYPE,
      prototypeTwo: THREAD_PROTOTYPE_TWO,
      masterPrototype: THREAD_MASTER_PROTOTYPE,
      projectPlan: THREAD_PROJECT_PLAN,
      m3Build: THREAD_M3_BUILD,
      notesFive: THREAD_NOTES_FIVE,
      notesTwo: THREAD_NOTES_TWO,
      resources: THREAD_RESOURCES,
      pinned: THREAD_PINNED_ACCOUNT,
      meta: THREAD_META,
      crossHost: THREAD_CROSS_HOST,
      media: THREAD_CHAT,
      searchNotes: SEARCH_NOTE
    },
    masterId: THREAD_MASTER,
    projectPlanPath: PROJECT_PLAN_PATH,
    mediaUrl: mediaUrl(shot, { kind: 'image', mime: 'image/png' }, Date.now()),
    projectId: project.id,
    workspaceId: workspace.id,
    links: { workspace: WORKSPACE_LINK_ID, project: PROJECT_LINK_ID },
    relayHosts: relayed.map(({ environmentId, name, state }) => ({ environmentId, name, state }))
  }) + '\n'
)

/** Work tools run as a thread's bridge runs them (scripts/app-mcp-bridge.mjs): one local socket, `app.workCall` with the thread's app and Work tokens. A thread with no Work tools answers why. */
async function runWorkTools(calls: { sessionId: string; tool: string; args: unknown }[]): Promise<unknown[]> {
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}`)
  await new Promise<void>((ok, bad) => {
    ws.addEventListener('open', () => ok(), { once: true })
    ws.addEventListener('error', () => bad(new Error('the app socket did not open')), { once: true })
  })
  const waiting = new Map<string, (frame: { ok: boolean; result?: unknown; error?: string }) => void>()
  ws.addEventListener('message', (ev) => {
    const frame = JSON.parse(String(ev.data)) as { id?: string; ok: boolean; result?: unknown; error?: string }
    if (frame.id) waiting.get(frame.id)?.(frame)
  })
  const ran: unknown[] = []
  try {
    for (const [i, c] of calls.entries()) {
      const env = (bridgeMcpConfig(c.sessionId) as { env?: Record<string, string> } | null)?.env
      if (!env?.TEMP_CODE_WORK_TOKEN) {
        ran.push({ tool: c.tool, error: 'that thread has no Work tools' })
        continue
      }
      const id = `tool-${i}`
      const frame = await new Promise<{ ok: boolean; result?: unknown; error?: string }>((done) => {
        waiting.set(id, done)
        ws.send(JSON.stringify({ id, method: 'app.workCall', params: { call: i + 1, tool: c.tool, args: c.args ?? {}, token: env.TEMP_CODE_WORK_TOKEN, sessionId: c.sessionId, appToken: env.TEMP_CODE_APP_TOKEN } }))
      })
      waiting.delete(id)
      ran.push(frame.ok ? { tool: c.tool, result: frame.result } : { tool: c.tool, error: frame.error })
    }
  } finally {
    ws.close()
  }
  return ran
}
