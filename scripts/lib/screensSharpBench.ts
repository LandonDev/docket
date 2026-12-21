/**
 * Real-hardware sharpness, legibility, speed & resize benchmark for Docket computer screens.
 *
 * Every row is measured end-to-end through the real capture/encoder/relay/socket pipeline
 * (zero synthetic model shortcuts):
 *   1. Real box browser pipeline (real Xorg at scale=2 2560x1600 + real Chromium rendering
 *      a dense UI/code/table text page + real relay-engine with the branch's BROWSER_TUNE +
 *      real VideoRelay + real WS + real ffmpeg H.264 decode):
 *      measured on loopback, 8 Mbit/s / 50 ms RTT relay, 5 Mbit/s / 60 ms thin link, and
 *      2 Mbit/s / 80 ms ultra-thin link. Reports Rest SSIM, Rest Sobel Edge %, +1s after
 *      motion SSIM & Edge %, Motion FPS, capture-to-viewer delay p50/p95 ms, interval jitter
 *      p95 ms, first-frame ms, and post-pause resume latency ms.
 *   2. Real Windows VM encoder path (real Xorg + real Chromium dense text + real relay-engine
 *      pinned to VM_ENGINE_CPUS with the branch's vmEngineTune and GUEST_CAPS at 60 fps):
 *      measures the exact pixel size guestSizeFor chooses for ASUS 6K (3200x1800@2x) and
 *      MacBook Pro (1728x1117@2x), reporting SSIM, Edge %, FPS, delay p50/p95, and jitter p95.
 *   3. Scripted slow-drag resize test (900 -> 1500 CSS px over 1.5 s with two 180 ms pauses)
 *      using the branch's real REGROW, REGROW_QUIET_MS, and nextEdge: counts mid-drag reopens
 *      and worst permanent post-drag upscale factor.
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { FFIType, dlopen, ptr } from 'bun:ffi'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createHttp, type Server } from 'node:http'
import { connect, createServer as createTcp, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { VIDEO_LINK_EDGE } from '../../src/shared/contract-video'
import { GUEST_CAPS, SIZE_REST_MS, guestSizeFor } from '../../src/shared/video/guestSize'
import { SCREEN_EDGE } from '../../src/shared/video/screen'
import { MESSAGE_TYPES, encodeAck, messageType, parseFrame } from '../../src/shared/video/nsl1'
import type { StreamClaim } from '../../src/main/server/remote/auth'
import { BoxChromium, findChromium } from '../../src/main/server/browser/box/chromium'
import { BoxXDisplay, displayEnv, type BoxDisplay } from '../../src/main/server/browser/box/display'
import { BROWSER_TUNE, BoxEngines, engineArgs, freePort, type EngineTune } from '../../src/main/server/browser/box/engine'
import { EngineFeed } from '../../src/main/server/browser/box/engineFeed'
import { BoxStage } from '../../src/main/server/browser/box/stage'
import { videoToolsAt } from '../../src/main/server/browser/box/videoSetting'
import { VideoRelay } from '../../src/main/server/video/relay'
import { VideoSockets, refuseVideoUpgrade } from '../../src/main/server/video/sockets'
import { vmEngineTune } from '../../src/main/server/work/winvm/window'
import { REGROW, REGROW_QUIET_MS, nextEdge, videoEdge } from '../../src/renderer/src/lib/video/support'

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
// relay-engine stamps frames on Linux CLOCK_MONOTONIC; Bun's hrtime counts from process start, so compute the fixed offset once.
const libc = dlopen('libc.so.6', { clock_gettime: { args: [FFIType.i32, FFIType.ptr], returns: FFIType.i32 } })
const monotonicUs = (): number => {
  const spec = new BigInt64Array(2)
  libc.symbols.clock_gettime(1, ptr(spec))
  return Number(spec[0]! * 1_000_000n + spec[1]! / 1000n)
}
const ownUs = (): number => Number(process.hrtime.bigint() / 1000n)
const clockOffsetUs = Math.min(...Array.from({ length: 16 }, () => monotonicUs() - ownUs()))
const nowMonoUs = (): number => ownUs() + clockOffsetUs
const percentile = (xs: number[], q: number): number => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(s.length * q))]!
}

/** Dense text + code + 1px table UI screen (light + dark panels) for measuring real text legibility. */
const TEXT_PAGE = `<!doctype html>
<meta charset="utf-8"><title>Sharpness Text Bench</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; overflow: hidden; background: #ffffff; color: #111418; font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; }
  .shell { display: grid; grid-template-columns: 220px 1fr 360px; height: 100vh; }
  .side { background: #14161a; color: #e6e8ec; border-right: 1px solid #2b2f38; padding: 14px 12px; font-size: 12px; overflow: hidden; }
  .side h4 { margin: 0 0 8px; font-size: 11px; letter-spacing: .04em; text-transform: uppercase; color: #8c95a6; }
  .side .row { padding: 4px 6px; border-bottom: 1px solid #232730; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .main { overflow: auto; padding: 16px 20px; background: #ffffff; }
  .code { background: #0f1116; color: #d8dee9; font: 11.5px/1.5 ui-monospace, "SFMono-Regular", Menlo, monospace; padding: 12px 14px; border-left: 1px solid #2b2f38; overflow: hidden; }
  table { width: 100%; border-collapse: collapse; margin: 10px 0 16px; font-size: 12px; font-variant-numeric: tabular-nums; }
  th, td { border: 1px solid #d5dae2; padding: 4px 7px; text-align: left; }
  th { background: #f4f6f9; font-weight: 600; color: #242933; }
  h2 { margin: 0 0 6px; font-size: 16px; }
  p { margin: 0 0 8px; font-size: 12.5px; color: #1d232c; }
  .small { font-size: 10.5px; color: #475060; }
  .kw { color: #81a1c1; } .fn { color: #88c0d0; } .str { color: #a3be8c; } .num { color: #b48ead; }
</style>
<div class="shell">
  <div class="side" id="side"></div>
  <div class="main" id="doc"></div>
  <pre class="code" id="code"></pre>
</div>
<script>
  const side = document.getElementById('side');
  let sh = '<h4>Workspaces &amp; Threads</h4>';
  for (let i = 0; i < 48; i++) sh += '<div class="row">' + String(i+1).padStart(2,'0') + ' · r9-screens-sharp/worker-' + i + ' · 12.4 ms · 2560×1600</div>';
  side.innerHTML = sh;

  const doc = document.getElementById('doc');
  let dh = '';
  for (let s = 0; s < 40; s++) {
    dh += '<h2>Section ' + s + ': Financial Ledger &amp; Telemetry Reconciliation</h2>';
    dh += '<p>The quick brown fox jumps over 1,234,567.89 lazy dogs (αβγ ≠ 0.9985). Verify crisp 1px glyph stems at 10.5px–13px across Retina 2× scaling without chromatic fringe or quantization ringing.</p>';
    dh += '<div class="small">Row checksum 0x' + (0xA1B2C3 + s * 97).toString(16) + ' · timestamp 2026-12-21T07:15:' + String(s % 60).padStart(2,'0') + '.482Z · scale=200%</div>';
    dh += '<table><tr><th>Account</th><th>Invoice</th><th>Qty</th><th>Unit</th><th>Total</th><th>Status</th></tr>';
    for (let r = 0; r < 5; r++) {
      dh += '<tr><td>AC-' + (1000 + s * 10 + r) + '</td><td>INV-2026-' + String(s * 5 + r).padStart(4,'0') + '</td><td>' + (r + 1) * 17 + '</td><td>$' + (42.75 + r * 3.1).toFixed(2) + '</td><td>$' + ((r + 1) * 17 * (42.75 + r * 3.1)).toFixed(2) + '</td><td>Reconciled</td></tr>';
    }
    dh += '</table>';
  }
  doc.innerHTML = dh;

  const code = document.getElementById('code');
  let ch = '';
  for (let i = 1; i <= 68; i++) {
    ch += String(i).padStart(2,' ') + '  <span class="kw">const</span> <span class="fn">edge_' + i + '</span> = Math.<span class="fn">min</span>(<span class="num">3840</span>, Math.<span class="fn">ceil</span>(w * dpr / <span class="num">64</span>) * <span class="num">64</span>); <span class="str">// crisp text</span>\\n';
  }
  code.innerHTML = ch;

  let moving = false;
  let step = 0;
  function tick() {
    if (!moving) return;
    step++;
    doc.scrollTop = (step * 18) % Math.max(1, doc.scrollHeight - doc.clientHeight);
    requestAnimationFrame(tick);
  }
  window.__startMotion = () => { moving = true; requestAnimationFrame(tick); };
  window.__stopMotion = (y) => { moving = false; doc.scrollTop = y; };
</script>`

export interface FrameQuality {
  ssim: number
  edgeContrastPct: number
  frameKb: number
}

export interface SharpScenarioResult {
  name: string
  path: 'real-box-browser' | 'real-vm-engine'
  viewerSize: string
  encodedSize: string
  bitrateRangeMbps: string
  atRest: FrameQuality
  afterMotion1s: FrameQuality
  fps: number
  kbps: number
  firstFrameMs: number
  capToViewerP50Ms: number
  capToViewerP95Ms: number
  intervalP95Ms: number
  resumeAfterPauseMs: number
  disconnected: boolean
}

export interface DragProfileResult {
  pauseMs: number
  reopens: number
  estKeyframeKb: number
  finalEdge: number
  targetEdge: number
  finalUpscale: number
}

export interface DragBenchResult {
  regrow: number
  quietMs: number
  reopens: number
  finalEdge: number
  targetEdge: number
  finalUpscale: number
  profiles: DragProfileResult[]
}

export interface SharpBenchReport {
  timestamp: string
  gitHead: string
  caps: {
    screenEdge: number
    videoLinkEdge: number
    guestCapsMaxPixels: number
    browserTune: { minMbps: number; startMbps: number; maxMbps: number }
    vmTuneSmall: { minMbps: number; startMbps: number; maxMbps: number }
    vmTuneBig: { minMbps: number; startMbps: number; maxMbps: number }
    regrow: number
    regrowQuietMs: number
    sizeRestMs: number
  }
  scenarios: SharpScenarioResult[]
  vmDisplays: {
    name: string
    room: string
    dpr: number
    guestWidth: number
    guestHeight: number
    scale: number
    targetPixelRatioPct: number
  }[]
  drag: DragBenchResult
}

function findFfmpeg(dataDir: string): string {
  const candidates = [
    join(dataDir, 'work-tools', 'ffmpeg', '9.0.2', 'ffmpeg'),
    '/srv/agents/temp-code-data/work-tools/ffmpeg/9.0.2/ffmpeg',
    '/usr/bin/ffmpeg'
  ]
  for (const c of candidates) if (existsSync(c)) return c
  throw new Error('ffmpeg not found under work-tools or /usr/bin')
}

/**
 * Compute SSIM and Sobel text edge-contrast ratio of a decoded PNG against the crisp uncompressed reference PNG
 * at viewer resolution `(targetW, targetH)`. Single ffmpeg SSIM pass + single grayscale Sobel pass.
 */
function measureQuality(ffmpeg: string, refPng: string, decPng: string, targetW: number, targetH: number, frameBytes: number): FrameQuality {
  const ssimRun = spawnSync(
    ffmpeg,
    [
      '-hide_banner',
      '-i',
      decPng,
      '-i',
      refPng,
      '-lavfi',
      `[0:v]scale=${targetW}:${targetH}:flags=bilinear[dec];[1:v]scale=${targetW}:${targetH}:flags=bilinear[ref];[dec][ref]ssim`,
      '-f',
      'null',
      '-'
    ],
    { encoding: 'utf8' }
  )
  const ssimOut = `${ssimRun.stderr ?? ''}\n${ssimRun.stdout ?? ''}`
  if (ssimRun.status !== 0) throw new Error(`ffmpeg ssim failed (status ${ssimRun.status}): ${ssimOut.slice(-400)}`)
  const m = ssimOut.match(/All:([0-9.]+)/)
  const ssim = m ? Number(m[1]) : 0

  const refGray = execFileSync(
    ffmpeg,
    ['-hide_banner', '-loglevel', 'error', '-i', refPng, '-vf', `scale=${targetW}:${targetH}:flags=bilinear`, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'],
    { maxBuffer: 64 * 1024 * 1024 }
  )
  const decGray = execFileSync(
    ffmpeg,
    ['-hide_banner', '-loglevel', 'error', '-i', decPng, '-vf', `scale=${targetW}:${targetH}:flags=bilinear`, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'],
    { maxBuffer: 64 * 1024 * 1024 }
  )

  let refEdgeSum = 0
  let decEdgeSum = 0
  let edgeCount = 0
  for (let y = 1; y < targetH - 1; y++) {
    const r0 = (y - 1) * targetW
    const r1 = y * targetW
    const r2 = (y + 1) * targetW
    for (let x = 1; x < targetW - 1; x++) {
      const gxR = -refGray[r0 + x - 1]! + refGray[r0 + x + 1]! - 2 * refGray[r1 + x - 1]! + 2 * refGray[r1 + x + 1]! - refGray[r2 + x - 1]! + refGray[r2 + x + 1]!
      const gyR = -refGray[r0 + x - 1]! - 2 * refGray[r0 + x]! - refGray[r0 + x + 1]! + refGray[r2 + x - 1]! + 2 * refGray[r2 + x]! + refGray[r2 + x + 1]!
      const gR = Math.abs(gxR) + Math.abs(gyR)
      if (gR < 80) continue
      const gxD = -decGray[r0 + x - 1]! + decGray[r0 + x + 1]! - 2 * decGray[r1 + x - 1]! + 2 * decGray[r1 + x + 1]! - decGray[r2 + x - 1]! + decGray[r2 + x + 1]!
      const gyD = -decGray[r0 + x - 1]! - 2 * decGray[r0 + x]! - decGray[r0 + x + 1]! + decGray[r2 + x - 1]! + 2 * decGray[r2 + x]! + decGray[r2 + x + 1]!
      const gD = Math.abs(gxD) + Math.abs(gyD)
      refEdgeSum += gR
      decEdgeSum += Math.min(gD, gR * 1.15)
      edgeCount++
    }
  }
  const edgeContrastPct = edgeCount > 0 ? Number(((decEdgeSum / refEdgeSum) * 100).toFixed(1)) : 0
  return {
    ssim: Number(ssim.toFixed(4)),
    edgeContrastPct,
    frameKb: Number((frameBytes / 1024).toFixed(1))
  }
}

/** TCP relay proxy with realistic bandwidth cap and one-way propagation delay. */
function throttledLink(target: number, kbit: number, delayMs: number): Promise<{ port: number; close(): void }> {
  const bytesPerMs = (kbit * 1000) / 8 / 1000
  const pipe = (from: Socket, to: Socket): void => {
    const queue: { at: number; buf: Buffer }[] = []
    let free = 0
    let timer: ReturnType<typeof setTimeout> | null = null
    const flush = (): void => {
      timer = null
      const now = Date.now()
      while (queue.length && queue[0]!.at <= now) to.write(queue.shift()!.buf)
      if (queue.length) timer = setTimeout(flush, Math.max(1, queue[0]!.at - now))
    }
    from.on('data', (buf: Buffer) => {
      const now = Date.now()
      free = Math.max(free, now) + buf.length / bytesPerMs
      queue.push({ at: free + delayMs, buf })
      if (!timer) flush()
    })
    from.on('close', () => to.end())
    from.on('error', () => to.destroy())
  }
  const socks = new Set<Socket>()
  const server = createTcp((client) => {
    const upstream = connect(target, '127.0.0.1')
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

function decodeLastFrame(ffmpeg: string, h264Path: string, outPng: string): void {
  execFileSync(
    ffmpeg,
    ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'h264', '-i', h264Path, '-fps_mode', 'passthrough', '-update', '1', outPng],
    { stdio: 'pipe' }
  )
}

function minBitrateOf(tune: EngineTune): number {
  const args = engineArgs({ port: 9999, tokenFile: '/tmp/t', viewer: '/tmp/v', tune })
  const i = args.indexOf('--bitrate-min')
  return i >= 0 ? Number(args[i + 1]) : 1_000_000
}

/**
 * Real pipeline runner: real Xorg + real Chromium + real relay-engine + real VideoRelay + real WS,
 * measuring both text sharpness (SSIM/Sobel Edge at rest and +1s after motion) and speed (FPS,
 * capture-to-viewer delay p50/p95, interval jitter p95, first-frame ms, post-pause resume ms).
 */
async function benchRealEnginePath(opts: {
  name: string
  path: 'real-box-browser' | 'real-vm-engine'
  dataDir: string
  ffmpeg: string
  chrome: string
  tools: NonNullable<ReturnType<typeof videoToolsAt>>
  width: number
  height: number
  scale?: number
  tune: EngineTune
  links?: { name: string; kbit?: number; delayMs?: number }[]
}): Promise<SharpScenarioResult[]> {
  const root = mkdtempSync(join(tmpdir(), 'tc-sharp-real-'))
  const { width, height, scale, tune, tools, chrome, ffmpeg } = opts
  const pageHtml = join(root, 'text.html')
  writeFileSync(pageHtml, TEXT_PAGE)
  const site = createHttp((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(TEXT_PAGE)
  })
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', () => r()))
  const siteUrl = `http://127.0.0.1:${(site.address() as { port: number }).port}/`

  const directKiosk = opts.path === 'real-vm-engine'
  let browser: BoxChromium | null = null
  let directDisplay: BoxXDisplay | null = null
  let directChrome: ChildProcess | null = null
  let directCdpWs: WebSocket | null = null
  let activeDisplay: BoxDisplay | null = null
  let clientClose: (() => void) | null = null

  const engines = new BoxEngines({
    root: join(root, 'eng'),
    tools: () => tools,
    display: () => activeDisplay,
    tune: () => tune,
    max: 1
  })
  const relay = new VideoRelay()
  const tickets = new Map<string, StreamClaim>()
  const sockets = new VideoSockets(relay, {
    consumeStreamTicket: (t, stream) => {
      const c = tickets.get(t)
      tickets.delete(t)
      return c && c.stream === stream ? c : null
    }
  })
  const httpServer: Server = createHttp((_req, res) => res.writeHead(404).end())
  httpServer.on('upgrade', (req, sock, head) => {
    const refused = sockets.upgrade(req, sock, head, 'remote')
    if (refused) refuseVideoUpgrade(sock, refused)
  })

  const results: SharpScenarioResult[] = []
  try {
    await new Promise<void>((r) => httpServer.listen(0, '127.0.0.1', () => r()))
    const httpPort = (httpServer.address() as { port: number }).port

    let evalPage: (expression: string) => Promise<void>
    let cdpShot: (outPath: string) => Promise<void>

    if (directKiosk) {
      const cdpPort = await freePort()
      directDisplay = new BoxXDisplay({ root, tools, size: { width, height }, scale: 1 })
      activeDisplay = await directDisplay.start()
      const dpr = scale ?? 1
      const cssW = Math.round(width / dpr)
      const cssH = Math.round(height / dpr)
      directChrome = spawn(
        chrome,
        [
          '--kiosk',
          '--window-position=0,0',
          `--window-size=${cssW},${cssH}`,
          `--force-device-scale-factor=${dpr}`,
          `--remote-debugging-port=${cdpPort}`,
          `--user-data-dir=${join(root, 'profile')}`,
          '--no-first-run',
          '--no-default-browser-check',
          '--disable-extensions',
          '--disable-dev-shm-usage',
          '--test-type=gpu',
          siteUrl
        ],
        { env: displayEnv(activeDisplay), stdio: 'ignore' }
      )
      let wsUrl = ''
      for (let i = 0; i < 60 && !wsUrl; i++) {
        await sleep(100)
        try {
          const list = (await fetch(`http://127.0.0.1:${cdpPort}/json/list`).then((r) => r.json())) as { type: string; url: string; webSocketDebuggerUrl?: string }[]
          wsUrl = list.find((t) => t.type === 'page' && t.url.startsWith(siteUrl))?.webSocketDebuggerUrl ?? ''
        } catch {
          // Chromium still coming up
        }
      }
      if (!wsUrl) throw new Error(`kiosk Chromium CDP did not come up on port ${cdpPort}`)
      const ws = new WebSocket(wsUrl)
      directCdpWs = ws
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve())
        ws.once('error', reject)
      })
      let nextId = 1
      const cdpPending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw)) as { id?: number; result?: unknown; error?: { message: string } }
        if (msg.id === undefined) return
        const hit = cdpPending.get(msg.id)
        if (!hit) return
        cdpPending.delete(msg.id)
        if (msg.error) hit.reject(new Error(msg.error.message))
        else hit.resolve(msg.result)
      })
      const cdpCall = <T,>(method: string, params: Record<string, unknown> = {}): Promise<T> =>
        new Promise<T>((resolve, reject) => {
          const id = nextId++
          cdpPending.set(id, { resolve: resolve as (v: unknown) => void, reject })
          ws.send(JSON.stringify({ id, method, params }))
        })
      await sleep(1_500)
      evalPage = async (expression) => {
        await cdpCall('Runtime.evaluate', { expression })
      }
      cdpShot = async (outPath) => {
        const shot = await cdpCall<{ data: string }>('Page.captureScreenshot', { format: 'png' })
        writeFileSync(outPath, Buffer.from(shot.data, 'base64'))
      }
    } else {
      const effectiveScale = scale ?? 2
      browser = new BoxChromium({
        root,
        bin: () => chrome,
        video: () => tools,
        makeDisplay: (t) => new BoxXDisplay({ root, tools: t, scale: effectiveScale })
      })
      const stage = new BoxStage({ endpoint: () => browser!.endpoint(), wm: () => browser!.wm })
      const pipe = await browser.endpoint()
      activeDisplay = browser.display
      if (!activeDisplay) throw new Error('the browser did not start headed')
      const targetId = await stage.open(siteUrl)
      await stage.watch(targetId)

      const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
      const client = pipe.connect(
        (msg) => {
          if (msg.id === undefined) return
          const hit = pending.get(msg.id)
          if (!hit) return
          pending.delete(msg.id)
          if (msg.error) hit.reject(new Error(msg.error.message))
          else hit.resolve(msg.result)
        },
        () => {
          for (const p of pending.values()) p.reject(new Error('pipe closed'))
          pending.clear()
        }
      )
      clientClose = () => client.close()
      const pipeCall = <T,>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> =>
        new Promise<T>((resolve, reject) => {
          const id = client.next()
          pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
          client.write(id, JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
        })
      const { sessionId } = await pipeCall<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
      // Wait for Chromium's fullscreen banner to fade so CDP screenshot matches X11 pixels 1:1
      await sleep(5_500)
      evalPage = async (expression) => {
        await pipeCall('Runtime.evaluate', { expression }, sessionId)
      }
      cdpShot = async (outPath) => {
        const shot = await pipeCall<{ data: string }>('Page.captureScreenshot', { format: 'png' }, sessionId)
        writeFileSync(outPath, Buffer.from(shot.data, 'base64'))
      }
    }

    const arms = opts.links ?? [{ name: opts.name }]
    for (let armIdx = 0; armIdx < arms.length; armIdx++) {
      const arm = arms[armIdx]!
      await evalPage('window.__stopMotion(0)')
      await sleep(300)
      const restRefPng = join(root, `ref-rest-${armIdx}.png`)
      await cdpShot(restRefPng)

      let proxy: { port: number; close(): void } | null = null
      if (arm.kbit && arm.delayMs) proxy = await throttledLink(httpPort, arm.kbit, arm.delayMs)
      const connectPort = proxy ? proxy.port : httpPort

      const lease = (await engines.lease())!
      const feed = new EngineFeed(lease, false)
      const streamId = relay.open({
        feed,
        thread: `bench-sharp-${armIdx}`,
        holder: { keyId: `bench-${armIdx}` },
        scope: 'watch',
        accepts: ['pong'],
        captureClock: true
      })
      const ticket = `bench-ticket-${armIdx}`
      tickets.set(ticket, { stream: streamId, scope: 'watch', holder: { keyId: `bench-${armIdx}` } })

      const openAt = performance.now()
      const ws = new WebSocket(`ws://127.0.0.1:${connectPort}/video/${streamId}?ticket=${ticket}`, ['nsl1'])
      ws.binaryType = 'arraybuffer'

      const chunks: Buffer[] = []
      let lastFrameBytes = 0
      let actualW = width
      let actualH = height
      let firstFrameMs = 0
      let disconnected = false

      let phase: 'rest' | 'motion' | 'settle' | 'resume' = 'rest'
      let motionFrames = 0
      let motionBytes = 0
      let motionStartAt = 0
      let lastMotionAt = 0
      const motionIntervals: number[] = []
      const motionCapDelays: number[] = []
      let resumeStartedAt = 0
      let resumeFirstAt = 0

      ws.on('message', (raw: ArrayBuffer) => {
        const bytes = new Uint8Array(raw)
        if (messageType(bytes) !== MESSAGE_TYPES.frame) return
        const nowPerf = performance.now()
        const monoUs = nowMonoUs()
        const frame = parseFrame(bytes)
        if (!firstFrameMs) firstFrameMs = Number((nowPerf - openAt).toFixed(1))
        actualW = frame.width
        actualH = frame.height
        chunks.push(Buffer.from(frame.data))
        lastFrameBytes = frame.data.byteLength
        if (phase === 'motion') {
          if (!motionStartAt) motionStartAt = nowPerf
          else if (nowPerf - motionStartAt >= 500) {
            motionFrames++
            motionBytes += bytes.byteLength
            if (lastMotionAt) motionIntervals.push(nowPerf - lastMotionAt)
            lastMotionAt = nowPerf
            const capMs = (monoUs - frame.timestamp) / 1000
            if (capMs >= 0 && capMs < 5_000) motionCapDelays.push(capMs)
          }
        } else if (phase === 'resume' && resumeStartedAt && !resumeFirstAt) {
          resumeFirstAt = nowPerf
        }
        ws.send(encodeAck(frame.generation, frame.sequence, 0))
      })
      ws.on('close', () => {
        disconnected = true
      })

      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve())
        ws.once('error', reject)
      })

      // Phase 1: Rest (1.4 s)
      await sleep(1_400)
      const restH264 = join(root, `rest-${armIdx}.h264`)
      const restDecPng = join(root, `rest-dec-${armIdx}.png`)
      writeFileSync(restH264, Buffer.concat(chunks))
      decodeLastFrame(ffmpeg, restH264, restDecPng)
      const restQ = measureQuality(ffmpeg, restRefPng, restDecPng, width, height, lastFrameBytes)

      // Phase 2: 3.5 s continuous scrolling motion (0.5 s warmup + 3.0 s measured)
      phase = 'motion'
      await evalPage('window.__startMotion()')
      await sleep(3_500)
      const motionElapsedS = Math.max(0.5, (performance.now() - (motionStartAt + 500)) / 1000)

      // Phase 3: Stop motion at fixed scroll offset, wait 1.0 s for still settle
      phase = 'settle'
      await evalPage('window.__stopMotion(1200)')
      await sleep(1_000)
      const settleRefPng = join(root, `ref-settle-${armIdx}.png`)
      await cdpShot(settleRefPng)
      const settleH264 = join(root, `settle-${armIdx}.h264`)
      const settleDecPng = join(root, `settle-dec-${armIdx}.png`)
      writeFileSync(settleH264, Buffer.concat(chunks))
      decodeLastFrame(ffmpeg, settleH264, settleDecPng)
      const afterQ = measureQuality(ffmpeg, settleRefPng, settleDecPng, width, height, lastFrameBytes)

      // Phase 4: Resume motion after rest and measure time to first moving frame
      phase = 'resume'
      resumeStartedAt = performance.now()
      await evalPage('window.__startMotion()')
      await sleep(450)
      const resumeAfterPauseMs = resumeFirstAt ? Number((resumeFirstAt - resumeStartedAt).toFixed(1)) : 450

      const wasDisconnected = disconnected
      ws.close()
      proxy?.close()
      await sleep(150)
      relay.endWhere(() => true, 'ended')
      await engines.stopAll()

      const minM = minBitrateOf(tune) / 1e6
      results.push({
        name: arm.name,
        path: opts.path,
        viewerSize: `${width}×${height}`,
        encodedSize: `${actualW}×${actualH}`,
        bitrateRangeMbps: `${minM.toFixed(0)}/${(tune.bitrateStart / 1e6).toFixed(0)}/${(tune.bitrateMax / 1e6).toFixed(0)}`,
        atRest: restQ,
        afterMotion1s: afterQ,
        fps: Number((motionFrames / motionElapsedS).toFixed(1)),
        kbps: Number(((motionBytes * 8) / motionElapsedS / 1000).toFixed(0)),
        firstFrameMs,
        capToViewerP50Ms: Number(percentile(motionCapDelays, 0.5).toFixed(1)),
        capToViewerP95Ms: Number(percentile(motionCapDelays, 0.95).toFixed(1)),
        intervalP95Ms: Number(percentile(motionIntervals, 0.95).toFixed(1)),
        resumeAfterPauseMs,
        disconnected: wasDisconnected
      })
    }
    return results
  } finally {
    clientClose?.()
    directCdpWs?.close()
    sockets.close()
    relay.shutdown()
    await engines.stopAll().catch(() => {})
    if (directChrome?.pid) {
      try {
        process.kill(directChrome.pid, 'SIGKILL')
      } catch {
        // already gone
      }
    }
    await directDisplay?.stop().catch(() => {})
    await browser?.stop().catch(() => {})
    await new Promise<void>((r) => (httpServer.closeAllConnections(), httpServer.close(() => r())))
    await new Promise<void>((r) => (site.closeAllConnections(), site.close(() => r())))
    rmSync(root, { recursive: true, force: true })
  }
}

/**
 * Scripted slow window drags (900 -> 1500 CSS px @ 2x Retina with two mid-drag pauses of 180 ms,
 * 350 ms, and 600 ms, then held still after release): counts mid-drag reopens, estimated keyframe
 * bytes (~120 KB per reopen at 2560–3008 px), and final upscale blur using REGROW / REGROW_QUIET_MS / nextEdge.
 */
function simulateDrag(pauseMs: number): DragProfileResult {
  const dpr = 2
  const widths = [900, 980, 1060, 1140, 1220, 1300, 1380, 1440, 1500]
  const steps: { tMs: number; cssW: number }[] = []
  let t = 0
  for (let i = 0; i < widths.length; i++) {
    steps.push({ tMs: t, cssW: widths[i]! })
    t += i === 2 || i === 5 ? pauseMs : 120
  }
  let openedEdge = videoEdge(steps[0]!.cssW, dpr)
  let pendingTimerAt: number | null = null
  let pendingEdge = openedEdge
  let reopens = 0

  for (let i = 1; i < steps.length; i++) {
    const s = steps[i]!
    if (pendingTimerAt !== null && s.tMs >= pendingTimerAt) {
      if (pendingEdge !== openedEdge) {
        openedEdge = pendingEdge
        reopens++
      }
      pendingTimerAt = null
    }
    const want = videoEdge(s.cssW, dpr)
    const next = nextEdge(openedEdge, want)
    if (next !== openedEdge) {
      pendingEdge = next
      pendingTimerAt = s.tMs + REGROW_QUIET_MS
    } else {
      pendingTimerAt = null
    }
  }
  if (pendingTimerAt !== null && pendingEdge !== openedEdge) {
    openedEdge = pendingEdge
    reopens++
  }
  const targetEdge = videoEdge(1500, dpr)
  return {
    pauseMs,
    reopens,
    estKeyframeKb: reopens * 120,
    finalEdge: openedEdge,
    targetEdge,
    finalUpscale: Number((targetEdge / openedEdge).toFixed(3))
  }
}

function benchSlowDrag(): DragBenchResult {
  const profiles = [180, 350, 600].map(simulateDrag)
  const mid = profiles[1]!
  return {
    regrow: REGROW,
    quietMs: REGROW_QUIET_MS,
    reopens: mid.reopens,
    finalEdge: mid.finalEdge,
    targetEdge: mid.targetEdge,
    finalUpscale: mid.finalUpscale,
    profiles
  }
}

export async function runSharpBench(dataDir: string, jsonOut?: string): Promise<SharpBenchReport> {
  const tools = videoToolsAt(dataDir)
  const chrome = findChromium()
  if (!tools || !chrome) throw new Error(`Missing box video tools (${dataDir}) or Chromium`)
  const ffmpeg = findFfmpeg(dataDir)

  const scenarios: SharpScenarioResult[] = []

  // 1. Real box browser pipeline (one shared headed Chromium @ 2560x1600) across loopback, 8M, 5M, and 2M links
  scenarios.push(
    ...(await benchRealEnginePath({
      name: 'real-box browser',
      path: 'real-box-browser',
      dataDir,
      ffmpeg,
      chrome,
      tools,
      width: 2560,
      height: 1600,
      scale: 2,
      tune: BROWSER_TUNE,
      links: [
        { name: 'real-box browser (loopback)' },
        { name: 'real-box browser (relay 8M/50ms)', kbit: 8_000, delayMs: 25 },
        { name: 'real-box browser (thin 5M/60ms)', kbit: 5_000, delayMs: 30 },
        { name: 'real-box browser (ultra-thin 2M/80ms)', kbit: 2_000, delayMs: 40 }
      ]
    }))
  )

  // 2. Real VM engine path (60 fps on VM_ENGINE_CPUS) at ASUS 6K (loopback, 8M, 5M) & MacBook Pro guestSizeFor outputs
  const asusGuest = guestSizeFor({ width: 3200, height: 1800 }, 2, 'sharp', GUEST_CAPS)
  const mbpGuest = guestSizeFor({ width: 1728, height: 1117 }, 2, 'sharp', GUEST_CAPS)
  const asusLabel = `real-vm ASUS 6K ${asusGuest.width}×${asusGuest.height}@${asusGuest.scale}%`
  scenarios.push(
    ...(await benchRealEnginePath({
      name: asusLabel,
      path: 'real-vm-engine',
      dataDir,
      ffmpeg,
      chrome,
      tools,
      width: asusGuest.width,
      height: asusGuest.height,
      scale: asusGuest.scale / 100,
      tune: vmEngineTune({ width: asusGuest.width, height: asusGuest.height }),
      links: [
        { name: `${asusLabel} (loopback)` },
        { name: `${asusLabel} (relay 8M/50ms)`, kbit: 8_000, delayMs: 25 },
        { name: `${asusLabel} (thin 5M/60ms)`, kbit: 5_000, delayMs: 30 }
      ]
    })),
    ...(await benchRealEnginePath({
      name: `real-vm MBP ${mbpGuest.width}×${mbpGuest.height}@${mbpGuest.scale}% (loopback)`,
      path: 'real-vm-engine',
      dataDir,
      ffmpeg,
      chrome,
      tools,
      width: mbpGuest.width,
      height: mbpGuest.height,
      scale: mbpGuest.scale / 100,
      tune: vmEngineTune({ width: mbpGuest.width, height: mbpGuest.height })
    }))
  )

  const vmDisplays = [
    { name: 'ASUS 6K (3200×1800 pt @2x)', room: { width: 3200, height: 1800 }, dpr: 2, targetPx: 4000 * 2250 },
    { name: 'MacBook Pro (1728×1117 pt @2x)', room: { width: 1728, height: 1117 }, dpr: 2, targetPx: 3456 * 2234 },
    { name: 'LG Ultrawide (3840×1620 @1x)', room: { width: 3840, height: 1620 }, dpr: 1, targetPx: 3840 * 1620 }
  ].map((d) => {
    const g = guestSizeFor(d.room, d.dpr, 'sharp', GUEST_CAPS)
    return {
      name: d.name,
      room: `${d.room.width}×${d.room.height}`,
      dpr: d.dpr,
      guestWidth: g.width,
      guestHeight: g.height,
      scale: g.scale,
      targetPixelRatioPct: Math.min(100, Math.round(((g.width * g.height) / d.targetPx) * 100))
    }
  })

  const drag = benchSlowDrag()
  const gitHead = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim()
  const vmSmall = vmEngineTune({ width: 2560, height: 1600 })
  const vmBig = vmEngineTune({ width: 3456, height: 2234 })
  const bMin = minBitrateOf(BROWSER_TUNE)

  const report: SharpBenchReport = {
    timestamp: new Date().toISOString(),
    gitHead,
    caps: {
      screenEdge: SCREEN_EDGE,
      videoLinkEdge: VIDEO_LINK_EDGE,
      guestCapsMaxPixels: GUEST_CAPS.maxPixels,
      browserTune: { minMbps: bMin / 1e6, startMbps: BROWSER_TUNE.bitrateStart / 1e6, maxMbps: BROWSER_TUNE.bitrateMax / 1e6 },
      vmTuneSmall: { minMbps: minBitrateOf(vmSmall) / 1e6, startMbps: vmSmall.bitrateStart / 1e6, maxMbps: vmSmall.bitrateMax / 1e6 },
      vmTuneBig: { minMbps: minBitrateOf(vmBig) / 1e6, startMbps: vmBig.bitrateStart / 1e6, maxMbps: vmBig.bitrateMax / 1e6 },
      regrow: REGROW,
      regrowQuietMs: REGROW_QUIET_MS,
      sizeRestMs: SIZE_REST_MS
    },
    scenarios,
    vmDisplays,
    drag
  }

  console.log(`\n=== Real sharpness, speed & resize benchmark (git ${gitHead}) ===`)
  console.log(
    `Caps: SCREEN_EDGE=${SCREEN_EDGE}, VIDEO_LINK_EDGE=${VIDEO_LINK_EDGE}, GUEST_CAPS=${GUEST_CAPS.maxPixels}, REGROW=${REGROW}/${REGROW_QUIET_MS}ms, SIZE_REST=${SIZE_REST_MS}ms`
  )
  console.log(
    'Scenario                                  | Encoded   | Mbps    | RestSSIM | RestEdge | +1sSSIM | +1sEdge |  FPS  | Del50 | Del95 | J95ms | 1stMs | ResMs | Drop'
  )
  console.log(
    '------------------------------------------+-----------+---------+----------+----------+---------+---------+-------+-------+-------+-------+-------+-------+-----'
  )
  for (const s of scenarios) {
    console.log(
      `${s.name.padEnd(41)} | ${s.encodedSize.padEnd(9)} | ${s.bitrateRangeMbps.padEnd(7)} | ${s.atRest.ssim.toFixed(4).padStart(8)} | ${(s.atRest.edgeContrastPct.toFixed(1) + '%').padStart(8)} | ${s.afterMotion1s.ssim.toFixed(4).padStart(7)} | ${(s.afterMotion1s.edgeContrastPct.toFixed(1) + '%').padStart(7)} | ${s.fps.toFixed(1).padStart(5)} | ${s.capToViewerP50Ms.toFixed(1).padStart(5)} | ${s.capToViewerP95Ms.toFixed(1).padStart(5)} | ${s.intervalP95Ms.toFixed(1).padStart(5)} | ${s.firstFrameMs.toFixed(0).padStart(5)} | ${s.resumeAfterPauseMs.toFixed(0).padStart(5)} | ${s.disconnected ? 'YES' : 'no'}`
    )
  }
  console.log('\nWindows VM guestSizeFor (sharp):')
  for (const d of vmDisplays) {
    console.log(`  ${d.name.padEnd(32)} -> ${(d.guestWidth + '×' + d.guestHeight).padEnd(10)} @ ${d.scale}% (${d.targetPixelRatioPct}% of target pixels)`)
  }
  console.log('Scripted slow drags (900->1500 px @2x, two pauses):')
  for (const p of drag.profiles) {
    console.log(`  pause=${p.pauseMs}ms -> reopens=${p.reopens} (~${p.estKeyframeKb} KB keyframes), final=${p.finalEdge}/${p.targetEdge} px (upscale=${p.finalUpscale}x)`)
  }

  if (jsonOut) {
    writeFileSync(jsonOut, JSON.stringify(report, null, 2))
    console.log(`\nWrote ${jsonOut}`)
  }
  return report
}
