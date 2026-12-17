/**
 * The desktop's viewer on the Mac (plan task 3.4, docs/agents/live-video.md "The proofs"): the viewer's own worker
 * (src/renderer/src/lib/video/video.worker.ts, bundled for the browser with `bun build`) in a real Chromium, an
 * Electron window of this checkout (scripts/lib/videoViewerElectron.cjs), on a stream of TC Probe's busy window from
 * the real tc-computer through the in-process host (scripts/lib/videoRig.ts). The page hands the worker a canvas
 * (`transferControlToOffscreen`) and posts `surface`, `open` and `bind` as streams.ts does; the worker's `drawn`,
 * `count` and `closed` come back through the page's console.
 *
 *  1. 10 s after 2 s: frames drawn a second (110 or more from a source that sends 119, or the screen's own rate
 *     when lower), no `closed`, and the viewer's wait from arrival to draw read at the host from the acks
 *  2. 10 s more with the page's main thread kept busy 8 ms of every 16: the worker's rate must not fall
 *  3. `VideoDecoder.isConfigSupported` for the stream's codec string, by default and with `prefer-hardware`
 *
 * `--screen` (docs/agents/live-video.md "A whole screen"): the Mac's whole display instead of a window, through the
 * box and the Mac as two hosts in this process (scripts/lib/screenRig.ts) with the real tc-computer, the same worker
 * in the same window, never shown. A stage window covers the main display above every other window, so the
 * screen moves only when the proof moves it. Watch only: it posts no input, and the box refuses a Take over.
 *
 *  1. a first frame, and the picture's long edge at most 1,920
 *  2. a watch stream on the box (scope `watch`, the screen's group), and the sign on the Mac says the whole screen
 *  3. 10 s with the stage's bar moving every refresh: 30 frames drawn a second or more
 *  4. 10 s with the stage still: 8 of its seconds with no frame from the service (a burst is something the stage
 *     cannot cover moving, such as the screen recording indicator; each is in the report)
 *  5. his Stop on the Mac: `closed` with `ended` (4100) at the viewer within 5 s
 *
 * It shows windows, so it starts only after five minutes with no input, waiting at most 45 minutes, and stops the
 * moment input returns. Nothing stays but report.json and trace.log under /tmp/tc-video-viewer-proof.
 *
 * Run on the Mac: bun run script:e2e-video-viewer [-- --screen] (esbuild → node).
 * For the isolated Linux latency comparison:
 * xvfb-run -a bun scripts/e2e-video-viewer.ts --latency <before-commit>
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { h264Codec, parseFrame } from '../src/shared/video/nsl1'
import { gateScreenSkip } from './lib/macScreen'
import { repoRoot } from './lib/repoRoot'
import { waitForComputerProof } from './lib/computerProofGate'
import { sweepComputerProofProcesses } from './lib/computerProofProcesses'
import { startVideoRig, type VideoRig } from './lib/videoRig'
import { SCREEN_PROOF_KEY, startScreenRig, type ScreenRig } from './lib/screenRig'
import { quietOf, type Quiet } from './lib/screenQuiet'
import { VIDEO_CLOSE } from '../src/shared/contract-video'
import { idleGate, InputReturned, percentile, watchInput } from './lib/videoProof'

if (process.argv[2] === '--latency') {
  const { viewerLatency } = await import('./lib/videoViewerLatency')
  await viewerLatency(repoRoot(), process.argv[3])
  process.exit(0)
}

if (process.platform !== 'darwin') {
  console.log('skipped: macOS only')
  process.exit(0)
}
const ROOT = repoRoot()
const SCREEN = process.argv.includes('--screen')
const screenSkip = gateScreenSkip(false, ROOT)
if (screenSkip) {
  console.log(screenSkip)
  process.exit(0)
}
await waitForComputerProof(console.log)
sweepComputerProofProcesses(console.log)

const WORK = '/tmp/tc-video-viewer-proof'
const REPORT = join(WORK, 'report.json')
const TRACE = join(WORK, 'trace.log')
const KEEP = new Set(['report.json', 'trace.log'])
const PROBE = join(WORK, 'computer-proof-probe')
rmSync(WORK, { recursive: true, force: true })
mkdirSync(WORK, { recursive: true })
writeFileSync(TRACE, '')

const report = {
  startedAt: new Date().toISOString(),
  finishedAt: '',
  screenHz: 0,
  load: [] as number[],
  loadMax: 0,
  idleAtStart: 0,
  codec: '',
  support: null as null | { default: boolean; preferHardware: boolean },
  checks: [] as { name: string; outcome: 'passed' | 'failed' | 'not run' | 'finding'; detail: string }[],
  phases: [] as Record<string, unknown>[],
  page: [] as string[]
}
const save = (): void => writeFileSync(REPORT, JSON.stringify({ ...report, finishedAt: new Date().toISOString() }, null, 2))
const check = (name: string, ok: boolean | 'finding' | 'not run', detail: string): void => {
  const outcome = ok === 'finding' || ok === 'not run' ? ok : ok ? 'passed' : 'failed'
  report.checks.push({ name, outcome, detail })
  console.log(`${outcome === 'passed' ? 'PASS' : outcome === 'failed' ? 'FAIL' : outcome === 'finding' ? 'FIND' : 'SKIP'}  ${name} — ${detail}`)
}
const loads = (): number[] => execFileSync('sysctl', ['-n', 'vm.loadavg'], { encoding: 'utf8' }).replace(/[{}]/g, '').trim().split(/\s+/).map(Number)

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>TC video viewer proof</title>
<style>html,body{margin:0;background:#111}canvas{width:640px;height:416px;display:block}</style></head>
<body><canvas id="c"></canvas><script>
const log = (kind, data) => console.log(JSON.stringify({ kind, at: Date.now(), ...data }))
const worker = new Worker('/page/worker.js')
worker.onmessage = (e) => log('worker', e.data)
worker.onerror = (e) => log('error', { message: String(e.message) })
const canvas = document.getElementById('c').transferControlToOffscreen()
worker.postMessage({ t: 'surface', surface: 1, canvas }, [canvas])
// as streams.ts does on video.open's answer: the stream opened and bound to the canvas
window.go = (url) => {
  worker.postMessage({ t: 'open', stream: 1, url })
  worker.postMessage({ t: 'bind', surface: 1, stream: 1 })
  log('go', {})
}
log('ready', {})
let burning = null
let burnt = 0
window.burn = (on) => {
  clearInterval(burning)
  burning = on ? setInterval(() => { const end = performance.now() + 8; while (performance.now() < end) {} burnt++ }, 16) : null
  log('burn', { on })
}
// the main thread's own frames, to show it is the one kept busy
let mainFrames = 0
const count = () => { mainFrames++; requestAnimationFrame(count) }
requestAnimationFrame(count)
setInterval(() => log('main', { frames: mainFrames, burnt }), 1000)
window.support = async (codec, w, h) => {
  const base = { codec, codedWidth: w, codedHeight: h }
  const plain = await VideoDecoder.isConfigSupported(base)
  const hard = await VideoDecoder.isConfigSupported({ ...base, hardwareAcceleration: 'prefer-hardware' })
  log('support', { default: plain.supported === true, preferHardware: hard.supported === true })
}
</script></body></html>`

let rig: VideoRig | null = null
let screenRig: ScreenRig | null = null
let electron: ChildProcess | null = null

interface PageLine { kind: string; at: number; t?: string; stream?: number; frames?: number; fps?: number; code?: number; fault?: string; width?: number; height?: number; on?: boolean; default?: boolean; preferHardware?: boolean; message?: string; burnt?: number }

/** The page in the inert Electron window, with the stage above the main display when one is given; null when the page never loaded. */
async function launchViewer(page: string, stage?: string): Promise<PageLine[] | null> {
  const lines: PageLine[] = []
  electron = spawn(join(ROOT, 'node_modules/.bin/electron'), [join(ROOT, 'scripts/lib/videoViewerElectron.cjs')], {
    cwd: ROOT,
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ELECTRON_RUN_AS_NODE')), TC_VIEWER_DATA: join(WORK, 'electron'), TC_VIEWER_PAGE: page, ...(stage ? { TC_VIEWER_STAGE: stage } : {}) },
    stdio: ['pipe', 'pipe', 'pipe']
  })
  createInterface({ input: electron.stdout! }).on('line', (line) => {
    if (line.startsWith('SCREEN ')) report.screenHz = Number(line.slice(7))
    else if (line.startsWith('PAGE ')) {
      try {
        const parsed = JSON.parse(line.slice(5)) as PageLine
        lines.push(parsed)
        if (parsed.kind !== 'main' && parsed.t !== 'count' && parsed.t !== 'probe') report.page.push(line.slice(5))
        if (parsed.t === 'probe') report.page.push(line.slice(5))
      } catch {
        report.page.push(line.slice(5))
      }
    } else if (line.trim()) report.page.push(line)
  })
  createInterface({ input: electron.stderr! }).on('line', (line) => /error/i.test(line) && !/disk_cache|simple_/.test(line) && report.page.push(`stderr: ${line}`))
  for (const until = Date.now() + 20_000; !lines.some((l) => l.kind === 'ready') && Date.now() < until; ) await watchInput.nap(50)
  if (lines.some((l) => l.kind === 'ready')) return lines
  check('the page loaded', false, report.page.slice(-3).join(' | '))
  return null
}

/** The proof's gate and the worker, as both runs need them: false when the idle gate did not open. */
async function prepare(): Promise<boolean> {
  execFileSync('xcrun', ['swiftc', '-O', '-o', PROBE, join(ROOT, 'scripts/mac/computer-proof-probe.swift')], { stdio: 'pipe' })
  execFileSync('codesign', ['-s', '-', '--force', PROBE], { stdio: 'pipe' })
  // the worker for the browser, as the app's renderer bundles it
  // TC_VIEWER_PROBE=1: the same worker behind a shim that counts its clock, decoder and socket (lib/viewerProbe)
  const entry = process.env.TC_VIEWER_PROBE === '1' ? 'scripts/lib/viewerProbe/entry.ts' : 'src/renderer/src/lib/video/video.worker.ts'
  execFileSync('bun', ['build', join(ROOT, entry), '--target=browser', '--format=iife', `--outfile=${join(WORK, 'worker.js')}`], { cwd: ROOT, stdio: 'pipe' })
  const gate = await idleGate(() => probe<{ seconds: number }>('idle').seconds, console.log)
  report.idleAtStart = gate.idle
  if (!gate.ok) {
    check('the idle gate', 'not run', gate.why)
    return false
  }
  report.load = loads()
  watchInput.start(() => probe<{ seconds: number }>('idle').seconds)
  return true
}

const probe = <T>(command: string): T => JSON.parse(execFileSync(PROBE, command.split(' '), { encoding: 'utf8', timeout: 10_000 })) as T

async function run(): Promise<void> {
  if (!(await prepare())) return
  rig = await startVideoRig({ root: ROOT, work: WORK, trace: TRACE, probe: PROBE, frontmost: () => probe('frontmost') })
  rig.serve('worker.js', 'text/javascript', readFileSync(join(WORK, 'worker.js')))
  rig.serve('viewer.html', 'text/html', PAGE)

  const lines = await launchViewer(`http://127.0.0.1:${rig.port}/page/viewer.html`)
  if (!lines) return

  // video.open, and the viewer's socket at once, as the app's viewer does; the codec string from the first keyframe
  const conn = await rig.service.connection()
  let codec = ''
  const off = conn.onBytes((_stream, message) => {
    if (codec) return
    try {
      const frame = parseFrame(message)
      if (frame.keyframe) codec = h264Codec(frame.data)
    } catch {
      /* an ack or a frame without its SPS */
    }
  })
  const opened = await rig.open(3_840)
  electron!.stdin!.write(`eval window.go(${JSON.stringify(opened.url)})\n`)
  for (const until = Date.now() + 5_000; !codec && Date.now() < until; ) await watchInput.nap(25)
  off()
  report.codec = codec
  electron!.stdin!.write(`eval window.support(${JSON.stringify(codec)}, ${opened.width}, ${opened.height})\n`)

  const loadSeen: number[] = []
  const sampler = setInterval(() => loadSeen.push(loads()[0]), 1_000)
  for (const until = Date.now() + 10_000; !lines.some((l) => l.t === 'drawn') && Date.now() < until; ) await watchInput.nap(50)
  if (!lines.some((l) => l.t === 'drawn')) {
    clearInterval(sampler)
    return check('the worker drew the stream', false, `nothing drawn in 10 s; page: ${JSON.stringify(lines.slice(-5))} ${report.page.slice(-3).join(' | ')}`)
  }
  await watchInput.nap(2_000)
  const phase = async (name: string): Promise<Record<string, number | string>> => {
    const from = Date.now()
    await watchInput.nap(10_000)
    const to = Date.now()
    const counts = lines.filter((l) => l.t === 'count' && l.at >= from && l.at <= to)
    const before = [...lines].reverse().find((l) => l.t === 'count' && l.at < from)
    const drawn = (counts.at(-1)?.frames ?? 0) - (before?.frames ?? 0)
    const seconds = ((counts.at(-1)?.at ?? to) - (before?.at ?? from)) / 1000
    const waits = rig!.waits.filter((w) => w.at >= from && w.at <= to).map((w) => w.micros / 1000)
    const main = lines.filter((l) => l.kind === 'main' && l.at >= from && l.at <= to)
    const span = main.length > 1 ? (main.at(-1)!.at - main[0].at) / 1000 : 0
    const mainFps = span ? (main.at(-1)!.frames! - main[0].frames!) / span : 0
    // the 8 ms burns the page's timer made a second: about 62 when it holds its 16 ms beat
    const burns = span ? (main.at(-1)!.burnt! - main[0].burnt!) / span : 0
    const out = { name, drawn, seconds, fps: drawn / seconds, waitP50: percentile(waits, 0.5), waitP95: percentile(waits, 0.95), acks: waits.length, mainFps, burns }
    report.phases.push(out)
    return out
  }
  const calm = await phase('calm')
  electron!.stdin!.write('eval window.burn(true)\n')
  await watchInput.nap(500)
  const busy = await phase('main thread busy 8 ms of every 16')
  electron!.stdin!.write('eval window.burn(false)\n')
  clearInterval(sampler)
  report.loadMax = Math.max(...loadSeen, loads()[0])
  const closed = lines.filter((l) => l.t === 'closed')
  const support = [...lines].reverse().find((l) => l.kind === 'support')
  report.support = support ? { default: support.default === true, preferHardware: support.preferHardware === true } : null

  const f = (n: number, d = 1): string => Number(n).toFixed(d)
  const hz = report.screenHz
  const want = Math.min(110, hz > 0 ? hz - 2 : 110)
  if (report.loadMax >= 12) check('measured on a quiet Mac', 'not run', `the 1-minute load reached ${f(report.loadMax)} during the windows (another job): the rates are void`)
  else {
    check(`frames drawn a second, ${want} or more (screen ${hz} Hz)`, Number(calm.fps) >= want, `${f(Number(calm.fps))} fps (${calm.drawn} drawn in ${f(Number(calm.seconds), 2)} s)`)
    check(`with the page's main thread busy the worker's rate holds`, Number(busy.fps) >= want && Number(busy.fps) >= Number(calm.fps) - 5, `${f(Number(busy.fps))} fps against ${f(Number(calm.fps))} calm; the main thread burnt 8 ms ${f(Number(busy.burns))} times a second (${f(Number(busy.burns) * 0.8)}% of it) and drew ${f(Number(busy.mainFps))} frames a second against ${f(Number(calm.mainFps))}`)
  }
  check('the viewer\'s wait from arrival to draw (the acks, read at the host)', 'finding', `calm p50 ${f(Number(calm.waitP50), 2)} ms, p95 ${f(Number(calm.waitP95), 2)} ms; busy p50 ${f(Number(busy.waitP50), 2)} ms, p95 ${f(Number(busy.waitP95), 2)} ms`)
  check('the stream never closed', closed.length === 0, closed.length ? JSON.stringify(closed) : 'no closed message')
  check(`VideoDecoder.isConfigSupported for ${codec || 'the codec'}`, report.support ? (report.support.default ? true : false) : false, report.support ? `default ${report.support.default}, prefer-hardware ${report.support.preferHardware}` : 'no answer from the page')
}

// --screen: the stage over the main display, one dark page with a bar that moves a step every refresh while `move(true)` holds, and asks for no frame while still
const STAGE = `<!doctype html><html><head><meta charset="utf-8"><title>TC screen proof stage</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#161616;cursor:none}#bar{position:absolute;top:0;left:0;width:120px;height:100%;background:#d97a2b;will-change:transform}</style></head>
<body><div id="bar"></div><script>
const bar = document.getElementById('bar')
let on = false, x = 0
// still asks for no frame at all
const step = () => { if (!on) return; x = (x + 11) % Math.max(1, innerWidth - 120); bar.style.transform = 'translateX(' + x + 'px)'; requestAnimationFrame(step) }
window.move = (v) => { const was = on; on = v; if (v && !was) requestAnimationFrame(step) }
</script></body></html>`

const STILL_QUIET_SECONDS = 8

/** The Mac's whole screen through the box to the viewer's worker: watch only, see the head of this file. */
async function runScreen(): Promise<void> {
  if (!(await prepare())) return
  screenRig = await startScreenRig({ root: ROOT, work: WORK, trace: TRACE })
  screenRig.serve('worker.js', 'text/javascript', readFileSync(join(WORK, 'worker.js')))
  screenRig.serve('viewer.html', 'text/html', PAGE)
  screenRig.serve('stage.html', 'text/html', STAGE)
  const base = `http://127.0.0.1:${screenRig.port}/page`
  const lines = await launchViewer(`${base}/viewer.html`, `${base}/stage.html`)
  if (!lines) return
  // the stage up and painted before the first frame is asked
  await watchInput.nap(1_500)

  const loadSeen: number[] = []
  const sampler = setInterval(() => loadSeen.push(loads()[0]), 1_000)
  const asked = Date.now()
  const opened = await screenRig.open(1_920)
  electron!.stdin!.write(`eval window.go(${JSON.stringify(opened.url)})\n`)
  for (const until = Date.now() + 10_000; !lines.some((l) => l.t === 'drawn') && Date.now() < until; ) await watchInput.nap(25)
  const first = lines.find((l) => l.t === 'drawn')
  const edge = Math.max(opened.width, opened.height)
  check('a first frame drawn', !!first, first ? `${first.at - asked} ms from video.open to the worker's first draw, ${first.width}×${first.height}` : `nothing drawn in 10 s; ${report.page.slice(-3).join(' | ')}`)
  if (!first) return void clearInterval(sampler)
  check('the long edge at most 1,920', edge <= 1_920 && Math.max(first.width ?? 0, first.height ?? 0) <= 1_920, `video.open answered ${opened.width}×${opened.height}, the worker drew ${first.width}×${first.height}`)
  const streams = screenRig.streams()
  const watchers = screenRig.watchers()
  check(
    'watch only: a watch stream on the box, the sign on the Mac',
    streams.length === 1 && streams[0].scope === 'watch' && streams[0].group === SCREEN_PROOF_KEY && watchers.length === 1 && watchers[0].screen === true && !watchers[0].driving,
    `relay ${JSON.stringify(streams)}; sign ${JSON.stringify(watchers)}`
  )

  const drawnBy = (at: number): number => [...lines].reverse().find((l) => l.t === 'count' && l.at <= at)?.frames ?? 0
  const phase = async (name: string, moving: boolean): Promise<{ drawnFps: number; sentFps: number; drawn: number; sent: number; seconds: number; quiet: Quiet }> => {
    electron!.stdin!.write(`stage window.move(${moving})\n`)
    // the last moving frames land, or the first moving ones start
    await watchInput.nap(2_000)
    const from = Date.now()
    await watchInput.nap(10_000)
    const to = Date.now()
    const seconds = (to - from) / 1000
    const drawn = drawnBy(to) - drawnBy(from)
    const sent = screenRig!.frames.filter((at) => at >= from && at < to).length
    const quiet = quietOf(screenRig!.frames, from, to)
    const out = { name, drawn, sent, seconds, drawnFps: drawn / seconds, sentFps: sent / seconds, quiet }
    report.phases.push(out)
    return out
  }
  const moving = await phase('the stage moving', true)
  const still = await phase('the stage still', false)
  clearInterval(sampler)
  report.loadMax = Math.max(...loadSeen, loads()[0])

  const f = (n: number, d = 1): string => Number(n).toFixed(d)
  check(`frames drawn while the screen moves, 30 a second or more (screen ${report.screenHz} Hz)`, moving.drawnFps >= 30, `${f(moving.drawnFps)} fps drawn (${moving.drawn} in ${f(moving.seconds)} s); the service sent ${f(moving.sentFps)} a second`)
  const bursts = still.quiet.bursts.map((b) => `${b.frames} at ${f(b.atMs / 1000)} s over ${b.ms} ms`).join('; ')
  check(
    `silence while it is still, ${STILL_QUIET_SECONDS} of the 10 seconds with no frame`,
    still.quiet.quietSeconds >= STILL_QUIET_SECONDS,
    `${still.quiet.quietSeconds} of ${still.quiet.seconds} s with no frame; ${still.sent} sent and ${still.drawn} drawn in ${f(still.seconds)} s${bursts ? ` (bursts: ${bursts})` : ''}`
  )
  check('no input posted', true, 'the proof sends no input record, and the box refuses a Take over')

  // his Stop on the Mac
  const stopped = Date.now()
  screenRig.stopOnMac()
  for (const until = Date.now() + 5_000; !lines.some((l) => l.t === 'closed') && Date.now() < until; ) await watchInput.nap(25)
  const closed = lines.filter((l) => l.t === 'closed')
  check(
    '`ended` at the viewer when the Mac stops',
    closed.length === 1 && closed[0].code === VIDEO_CLOSE.ended,
    closed.length ? `closed ${closed.map((c) => c.code).join(', ')} ${closed[0].at - stopped} ms after the Stop` : 'no closed message in 5 s'
  )
  if (report.loadMax >= 12) check('measured on a quiet Mac', 'finding', `the 1-minute load reached ${f(report.loadMax)} during the run`)
}

const cleanup = async (): Promise<void> => {
  watchInput.stop()
  if (electron && electron.exitCode === null) {
    electron.stdin?.write('quit\n')
    await new Promise((r) => setTimeout(r, 1_000))
    if (electron.exitCode === null) electron.kill('SIGKILL')
  }
  electron = null
  const cleaned = (await rig?.close().catch(() => [])) ?? []
  rig = null
  await screenRig?.close().catch(() => undefined)
  screenRig = null
  if (cleaned.length) console.log(`cleanup: ${cleaned.join('; ')}`)
  save()
  for (const name of readdirSync(WORK)) if (!KEEP.has(name)) rmSync(join(WORK, name), { recursive: true, force: true })
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void cleanup().finally(() => process.exit(1)))

try {
  await (SCREEN ? runScreen() : run())
} catch (e) {
  if (e instanceof InputReturned) check('the run', 'not run', e.message)
  else check('the run finished', false, ((e as Error).stack ?? String(e)).split('\n').slice(0, 4).join(' '))
} finally {
  await cleanup()
}
const failed = report.checks.filter((c) => c.outcome === 'failed').length
console.log(`\n${report.checks.filter((c) => c.outcome === 'passed').length} passed, ${failed} failed; report ${REPORT}`)
process.exit(failed ? 1 : 0)
