/**
 * Repeatable Sister open & send/stream benchmark over a simulated Mac-to-box
 * relay (`HIS_JITTER`: 60 ms RTT, 10 Mbit/s, 1-in-8 50–90 ms late chunks).
 *
 * Run: `bun scripts/perf/sister-bench.ts`
 *
 * Seeds a real `startServer` with a 194-child master batch and a 20-exchange
 * sister history (~3,200 rows including thinking and large tool-result bodies),
 * then times:
 *   1. Open-to-content cold, under concurrent burst (520 KB batch.board + writes),
 *      and warm revisits.
 *   2. Send-to-settled split into window, relay, host and fixed model times:
 *      (a) press -> his message received
 *      (b) press -> her first working row (tool-call step)
 *      (c) press -> first word of her answer
 *      (d) press -> answer settled
 *   3. Streaming wire cost (pushes, bytes, intervals, host DB event reads).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { configure } from 'aliax-core'
import { BUILT_IN_DRIVERS } from '../../src/main/server/drivers'
import type { DriverCtx, DriverHandle } from '../../src/main/server/drivers/types'
import { startServer, type RunningServer } from '../../src/main/server/index'
import { withSources } from '../../src/shared/sister'
import type { SisterExchange, SisterView } from '../../src/shared/contract-sister'
import { HIS_JITTER, startSlowLink } from '../lib/slowLink'
import { remoteSocketUrl } from '../lib/connectProbe'

const CHILDREN = 194
const HISTORY_EXCHANGES = 20
// Simulated Claude CLI + model timings (fixed across before/after so host/relay/window deltas are exact).
const MODEL_COLD_CLI_BOOT_MS = 1200
const MODEL_FIRST_TOOL_MS = 180
const MODEL_TOOL_EXEC_MS = 35
const MODEL_FIRST_WORD_MS = 140
const MODEL_DELTAS = 60
const MODEL_DELTA_EVERY_MS = 12

type Frame = { id?: string; ok?: boolean; result?: unknown; error?: string; push?: string; masterId?: string; exchange?: SisterExchange; view?: SisterView; delta?: string; firstWordAt?: number | null }

interface Client {
  request<T>(method: string, params: Record<string, unknown>, lane?: 'ui'): Promise<{ result: T; ms: number; bytes: number }>
  onPush(fn: (frame: Frame, bytes: number, at: number) => void): () => void
  close(): void
}

async function openWs(url: string): Promise<Client> {
  const ws = new WebSocket(url)
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true })
    ws.addEventListener('error', (e) => reject(e), { once: true })
  })
  let seq = 0
  const pending = new Map<string, { t0: number; resolve: (v: { result: unknown; ms: number; bytes: number }) => void; reject: (e: Error) => void }>()
  const pushListeners = new Set<(frame: Frame, bytes: number, at: number) => void>()
  ws.addEventListener('message', (ev) => {
    const raw = String(ev.data)
    const at = performance.now()
    const msg = JSON.parse(raw) as Frame
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id)!
      pending.delete(msg.id)
      if (msg.ok) p.resolve({ result: msg.result, ms: at - p.t0, bytes: raw.length })
      else p.reject(new Error(msg.error ?? 'rpc failed'))
      return
    }
    if (msg.push) for (const fn of pushListeners) fn(msg, raw.length, at)
  })
  return {
    request<T>(method: string, params: Record<string, unknown>, lane?: 'ui') {
      return new Promise((resolve, reject) => {
        const id = String(++seq)
        pending.set(id, { t0: performance.now(), resolve: resolve as never, reject })
        ws.send(JSON.stringify({ id, method, params, ...(lane ? { lane } : {}) }))
      })
    },
    onPush(fn) {
      pushListeners.add(fn)
      return () => pushListeners.delete(fn)
    },
    close() {
      ws.close()
    }
  }
}

async function seed(server: RunningServer, root: string): Promise<{ masterId: string; sisterId: string; childIds: string[] }> {
  const repo = join(root, 'repo')
  mkdirSync(repo, { recursive: true })
  const ws = await server.registry.createWorkspace(repo, 'Alpha')
  const master = await server.registry.create({
    threadType: 'chat',
    workspaceId: ws.id,
    provider: 'claude',
    model: 'claude-fable-5-2',
    reasoning: 'high',
    title: 'Bench Master',
    master: true
  })
  const childIds: string[] = []
  for (let i = 0; i < CHILDREN; i++) {
    const c = await server.registry.create(
      {
        threadType: 'implementation',
        workspaceId: ws.id,
        provider: 'claude',
        model: 'claude-fable-5-2',
        reasoning: 'high',
        title: `Task ${i + 1}`,
        masterId: master.id
      },
      { eager: false, handoff: false }
    )
    childIds.push(c.id)
    // Mark most children done/landed, ~20 running, matching the real master's shape.
    server.store.updateSession(c.id, { status: i < 20 ? 'running' : 'done' })
  }
  const sister = await server.registry.create(
    {
      title: 'Sister',
      threadType: 'chat',
      agentType: 'explorer',
      provider: 'claude',
      model: 'claude-fable-5-2',
      reasoning: 'high',
      context1m: true,
      workspaceId: ws.id
    },
    { sisterOf: master.id, eager: false, handoff: false, cwd: master.cwd }
  )
  // Seed HISTORY_EXCHANGES exchanges (~160 rows each = ~3,200 rows, ~1.5 MB tool-result payloads).
  const bigOutput = withSources(
    Array.from({ length: 12 }, (_, k) => ({ kind: 'thread' as const, id: childIds[k]!, name: `Task ${k + 1}`, changedAt: 1_000_000 })),
    'x'.repeat(8500)
  )
  for (let ex = 0; ex < HISTORY_EXCHANGES; ex++) {
    server.store.appendEvent(sister.id, { type: 'user-text', text: `Question ${ex + 1}: where is slice ${ex + 1}?`, model: 'claude-fable-5-2' })
    for (let t = 0; t < 20; t++) server.store.appendEvent(sister.id, { type: 'thinking', text: `Thinking step ${t} `.repeat(8) })
    for (let s = 0; s < 5; s++) {
      const callId = `ex${ex}-c${s}`
      server.store.appendEvent(sister.id, { type: 'tool-call', callId, name: 'mcp__sister__thread_read', input: { thread: childIds[s]! } })
      server.store.appendEvent(sister.id, { type: 'tool-result', callId, output: bigOutput, isError: false })
    }
    for (let d = 0; d < 100; d++) {
      server.store.appendEvent(sister.id, { type: 'assistant-text', text: `word${d} `, delta: true, msgId: `m${ex}`, blockIndex: 0 })
    }
    server.store.appendEvent(sister.id, { type: 'assistant-text', text: `Answer ${ex + 1}: `.padEnd(1800, 'status details '), delta: false, msgId: `m${ex}`, blockIndex: 0 })
    server.store.appendEvent(sister.id, { type: 'turn-complete' })
  }
  server.store.updateSession(sister.id, { status: 'idle' })
  server.store.flushEvents()
  return { masterId: master.id, sisterId: sister.id, childIds }
}

async function main() {
  const root = mkdtempSync(join(tmpdir(), 'tc-sister-bench-'))
  process.env.TEMP_CODE_WARM_HARNESS = '0'
  configure({
    dataDir: join(root, 'aliax'),
    fetch: async () => {
      throw new Error('no network in bench')
    },
    secrets: { mode: 'chromiumKey', keychainItem: 'Test Safe Storage' },
    appName: 'temp-code-bench'
  })
  mkdirSync(join(root, 'out', 'renderer'), { recursive: true })
  writeFileSync(join(root, 'out', 'renderer', 'index.html'), '<!doctype html><html><body></body></html>')

  // Track exact host timings inside our simulated Claude driver.
  let cliBoots = 0
  let lastSendToDriverAt = 0
  let lastFirstToolEmitAt = 0
  let lastFirstWordEmitAt = 0
  let lastDoneEmitAt = 0
  const origClaude = BUILT_IN_DRIVERS.claude
  BUILT_IN_DRIVERS.claude = {
    ...origClaude,
    start: async (ctx: DriverCtx): Promise<DriverHandle> => {
      cliBoots++
      await sleep(MODEL_COLD_CLI_BOOT_MS)
      return {
        confirmsSteers: true,
        send: async (_text: string) => {
          lastSendToDriverAt = performance.now()
          ctx.emit({ type: 'status', status: 'running' })
          void (async () => {
            await sleep(MODEL_FIRST_TOOL_MS)
            lastFirstToolEmitAt = performance.now()
            ctx.emit({ type: 'tool-call', callId: 'live-c1', name: 'mcp__sister__batch_now', input: {} })
            await sleep(MODEL_TOOL_EXEC_MS)
            ctx.emit({ type: 'tool-result', callId: 'live-c1', output: withSources([{ kind: 'board', id: 'm', name: 'the board', changedAt: Date.now() }], 'board rows '.repeat(400)), isError: false })
            ctx.emit({ type: 'tool-call', callId: 'live-c2', name: 'mcp__sister__log', input: {} })
            await sleep(MODEL_TOOL_EXEC_MS)
            ctx.emit({ type: 'tool-result', callId: 'live-c2', output: withSources([{ kind: 'log', id: 'm', name: 'the work log', changedAt: Date.now() }], 'log rows '.repeat(400)), isError: false })
            await sleep(MODEL_FIRST_WORD_MS)
            lastFirstWordEmitAt = performance.now()
            let whole = ''
            for (let i = 0; i < MODEL_DELTAS; i++) {
              const chunk = `Sentence ${i + 1} reports the live status cleanly. `
              whole += chunk
              ctx.emit({ type: 'assistant-text', text: chunk, delta: true, msgId: 'live-m1', blockIndex: 0 })
              await sleep(MODEL_DELTA_EVERY_MS)
            }
            ctx.emit({ type: 'assistant-text', text: whole, delta: false, msgId: 'live-m1', blockIndex: 0 })
            lastDoneEmitAt = performance.now()
            ctx.emit({ type: 'turn-complete' })
            ctx.emit({ type: 'status', status: 'idle' })
          })()
        },
        whisper: async () => true,
        interrupt: () => {},
        alive: () => true,
        dispose: async () => {}
      }
    }
  }

  let server: RunningServer | null = null
  let relay: Awaited<ReturnType<typeof startSlowLink>> | null = null
  try {
    server = await startServer(join(root, 'app.db'), { claimShim: false, remotePort: 0, appPath: root })
    const { masterId, sisterId, childIds } = await seed(server, root)
    const key = (await server.remoteAuth.createKey({ name: 'sister-bench', audience: 'client', caps: ['operate'], createdBy: 'local' })).token

    // Count BOTH sync `store.events` and interactive async `store.sisterEventsAsync` reads during sister operations.
    let syncDbReads = 0
    let asyncDbReads = 0
    const origEvents = server.store.events.bind(server.store)
    server.store.events = ((...args: Parameters<typeof origEvents>) => {
      if (args[0] === sisterId) syncDbReads++
      return origEvents(...args)
    }) as typeof origEvents
    const origSisterAsync = server.store.sisterEventsAsync.bind(server.store)
    server.store.sisterEventsAsync = ((...args: Parameters<typeof origSisterAsync>) => {
      if (args[0] === sisterId) asyncDbReads++
      return origSisterAsync(...args)
    }) as typeof origSisterAsync

    relay = await startSlowLink({ listen: 0, target: server.remote!.port, shape: { delayMs: 30, rateMbit: 10, jitter: HIS_JITTER } })
    const wsUrl = await remoteSocketUrl(`http://127.0.0.1:${relay.port}`, key)
    const directUrl = `ws://127.0.0.1:${server.port}/ws?token=${encodeURIComponent(server.token)}`

    const direct = await openWs(directUrl)
    const remote = await openWs(wsUrl)

    // 1. Cold sister.get over relay FIRST (genuinely cold host RAM cache — must hit worker DB read).
    syncDbReads = 0
    asyncDbReads = 0
    const coldRelay = await remote.request<SisterView>('sister.get', { masterId }, 'ui')
    const coldRelaySyncReads = syncDbReads
    const coldRelayAsyncReads = asyncDbReads

    // Warm RAM-backed direct read after cold relay hydrated the host RAM folder.
    syncDbReads = 0
    asyncDbReads = 0
    const warmDirect = await direct.request<SisterView>('sister.get', { masterId }, 'ui')
    const warmDirectSyncReads = syncDbReads
    const warmDirectAsyncReads = asyncDbReads

    // 2. sister.get under concurrent master-open burst (batch.board + active writes)
    const writer = setInterval(() => {
      server!.store.appendEvent(childIds[0]!, { type: 'assistant-text', text: 'stream ', delta: true, msgId: 'w', blockIndex: 0 })
    }, 5)
    syncDbReads = 0
    asyncDbReads = 0
    const boardP = remote.request('batch.board', { masterId })
    const burstRelay = await remote.request<SisterView>('sister.get', { masterId }, 'ui')
    await boardP
    clearInterval(writer)
    const burstSyncReads = syncDbReads
    const burstAsyncReads = asyncDbReads

    // 3. Repeated warm sister.get over relay (simulating reopen > 5s)
    const warmTimes: number[] = []
    for (let i = 0; i < 5; i++) {
      const r = await remote.request<SisterView>('sister.get', { masterId }, 'ui')
      warmTimes.push(r.ms)
    }
    warmTimes.sort((a, b) => a - b)

    // 4. Send-to-settled over relay (PRE-WARMED + DELTAS vs WARM + DELTAS)
    async function measureSend(label: string, opts: { warm?: boolean; deltas?: boolean }) {
      const cliBefore = cliBoots
      if (opts.warm || opts.deltas) {
        await remote.request<SisterView>('sister.get', { masterId, ...(opts.warm ? { warm: true } : {}), ...(opts.deltas ? { deltas: true } : {}) }, 'ui').catch(() =>
          remote.request<SisterView>('sister.get', { masterId })
        )
        if (opts.warm) await sleep(MODEL_COLD_CLI_BOOT_MS + 150)
      }
      syncDbReads = 0
      asyncDbReads = 0
      let pushCount = 0
      let deltaCount = 0
      let pushBytes = 0
      const pushAts: number[] = []
      let msgDrawnAt = 0
      let firstWorkAt = 0
      let firstWordAt = 0
      let settledAt = 0
      let liveId: number | null = null
      let doneResolve!: () => void
      const doneP = new Promise<void>((r) => (doneResolve = r))

      const off = remote.onPush((frame, bytes, at) => {
        if ((frame.push !== 'sister' && frame.push !== 'sister.delta') || frame.masterId !== masterId) return
        pushCount++
        pushBytes += bytes
        pushAts.push(at)
        if (frame.push === 'sister.delta') {
          deltaCount++
          if (!firstWordAt) firstWordAt = at
          return
        }
        const ex = frame.exchange
        if (!ex) return
        if (ex.question.startsWith(`Bench ${label}:`)) {
          liveId = ex.id
          if (!msgDrawnAt) msgDrawnAt = at
          if (!firstWorkAt && (ex.steps?.length || ex.reading)) firstWorkAt = at
          if (!firstWordAt && ex.answer.length > 0) firstWordAt = at
          if (ex.state === 'done' && !settledAt) {
            settledAt = at
            doneResolve()
          }
        }
      })

      const pressAt = performance.now()
      const openP = remote.request<{ ok: true }>('sister.open', { masterId, text: `Bench ${label}: what is live?` }, 'ui')
      const openRes = await openP
      await doneP
      off()

      const intervals = pushAts.slice(1).map((t, i) => t - pushAts[i]!)
      const maxInterval = intervals.length ? Math.max(...intervals) : 0
      const hostBeforeModel = Math.round(lastSendToDriverAt - pressAt)
      return {
        label,
        cliBootsDuringTurn: cliBoots - cliBefore,
        rpcReturnMs: Math.round(openRes.ms),
        a_msgDrawnMs: Math.round(msgDrawnAt - pressAt),
        b_firstWorkMs: Math.round(firstWorkAt - pressAt),
        c_firstWordMs: Math.round(firstWordAt - pressAt),
        d_settledMs: Math.round(settledAt - pressAt),
        split: {
          pressToDriverSendMs: hostBeforeModel,
          firstToolEmitToWindowMs: Math.round(firstWorkAt - lastFirstToolEmitAt),
          firstWordEmitToWindowMs: Math.round(firstWordAt - lastFirstWordEmitAt),
          doneEmitToWindowMs: Math.round(settledAt - lastDoneEmitAt)
        },
        stream: {
          pushCount,
          deltaCount,
          pushBytes,
          maxPushGapMs: Math.round(maxInterval),
          syncDbReads,
          asyncDbReads,
          liveId
        }
      }
    }

    // Measure first turn AFTER opening Sister face (`warm: true` pre-boots idle harness while reading/typing) + `deltas: true`.
    const sendPrewarmed = await measureSend('prewarmed-deltas', { warm: true, deltas: true })
    // Measure second turn with handle already live + `deltas: true`.
    const sendWarm = await measureSend('warm-deltas', { deltas: true })

    console.log(
      JSON.stringify(
        {
          open: {
            coldRelayMs: Math.round(coldRelay.ms),
            coldRelayBytes: coldRelay.bytes,
            coldRelaySyncDbReads: coldRelaySyncReads,
            coldRelayAsyncDbReads: coldRelayAsyncReads,
            warmDirectMs: Math.round(warmDirect.ms),
            warmDirectBytes: warmDirect.bytes,
            warmDirectSyncDbReads: warmDirectSyncReads,
            warmDirectAsyncDbReads: warmDirectAsyncReads,
            burstRelayMs: Math.round(burstRelay.ms),
            burstRelaySyncDbReads: burstSyncReads,
            burstRelayAsyncDbReads: burstAsyncReads,
            warmRelayP50Ms: Math.round(warmTimes[2]!),
            warmRelayMaxMs: Math.round(warmTimes[4]!)
          },
          sendPrewarmed,
          sendWarm
        },
        null,
        2
      )
    )

    direct.close()
    remote.close()
  } finally {
    BUILT_IN_DRIVERS.claude = origClaude
    await relay?.close().catch(() => {})
    await server?.close().catch(() => {})
    rmSync(root, { recursive: true, force: true })
  }
}

void main()
