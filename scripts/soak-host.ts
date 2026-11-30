/**
 * The renderer soak's synthetic host as a process (scripts/lib/soakHost.ts):
 * one JSON line with the address, the seeded ids and an operate key, then
 * the load until SIGTERM, SIGINT or stdin closes. scripts/measure-renderer-soak.ts
 * starts it under bun with the electron stub on Linux, and on macOS bundled
 * by esbuild under node (the Mac's bun has no node:sqlite), as
 * scripts/ios-client-test.ts runs its server.
 */
import { createInterface } from 'node:readline'
import { RECONNECT_CUT_MS } from './lib/soakReconnect'
import { startSoakHost } from './lib/soakHost'
import type { SoakDriver } from './lib/soakLoad'

// `--scene chat`: one plain chat thread instead of the master's batch;
// `--scene typing`: the batch with the master's own churn and its live edits;
// `--scene switch`: the batch and a second workspace to switch to;
// `--scene send --history <rows>`: the batch with the master's history grown long;
// `--scene scroll --history <rows>`: the same, with the rail and the column grown past a screen;
// `--burst <ms>`: its deltas leave in bursts (soakLoad.ts BurstCadence).
// `--thought`: the chat scene's focused stream is one long thought (thinking deltas, no calls).
// `--scene scenarios`: one quiet chat that plays the no-jerk timeline when a
// line "go" arrives on stdin, writing `{"step": label, "at": ms, "clicks"?}` per
// step (the clicks are the soak's to perform in the window).
// `--scene idle`, `long`, `day`: a settled chat on screen beside forty running threads (soakHost.ts);
// idle answers a line "meta" with one meta change of the thread no screen shows, `{"meta": n}`, and long
// answers "stream <ms>" by streaming into its long thread's live turn that long, `{"streamed": {…}}`.
// A line "pause" or "resume" holds or restarts every stream of the load,
// answered `{"paused": true}` or `{"resumed": true}` once it holds.
const argAfter = (name: string): string | undefined => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined)
const named = argAfter('--scene')
const host = await startSoakHost(named === 'chat' || named === 'typing' || named === 'switch' || named === 'send' || named === 'scroll' || named === 'scenarios' || named === 'reconnect' || named === 'idle' || named === 'long' || named === 'day' || named === 'nav' ? named : 'board', { history: Number(argAfter('--history') ?? 5_000), thought: process.argv.includes('--thought') })
const started = Date.now()
let driver: SoakDriver | null = null
if (host.scene !== 'scenarios') {
  const burstMs = Number(argAfter('--burst') ?? 0)
  driver = host.startLoad(undefined, burstMs > 0 ? { everyMs: burstMs } : null)
}
// The controls stay in this process. The window receives the seed and key.
const { reconnect, metaOffscreen, streamLong, ...ready } = host
process.stdout.write(JSON.stringify({ ready: true, ...ready }) + '\n')
const answer = (line: object): boolean => process.stdout.write(JSON.stringify(line) + '\n')
createInterface({ input: process.stdin }).on('line', (line) => {
  const command = line.trim()
  const cut = /^cut (\d+)$/.exec(command)
  if (reconnect && (cut || command === 'relaunch')) {
    const phase = cut ? 'cut' : 'relaunch'
    // --still: the load pauses once the socket is back and runs again after the window.
    const still = process.argv.includes('--still')
    const start = reconnect.begin(phase, cut ? Number(cut[1]) : RECONNECT_CUT_MS, (wire) => {
      if (still) driver?.resume()
      answer({ wire })
    }, still ? () => driver?.pause() : undefined)
    answer({ began: phase, start })
  } else if (command === 'meta' && metaOffscreen) {
    answer({ meta: metaOffscreen() })
  } else if (/^stream \d+$/.test(command) && streamLong) {
    void streamLong(Number(command.split(' ')[1])).then((streamed) => answer({ streamed }))
  } else if (command === 'go' && host.scene === 'scenarios') {
    host.playScenarios((step) => answer({ step: step.label, at: Date.now() - started, clicks: step.clicks }))
  } else if (command === 'pause' && driver) {
    driver.pause()
    answer({ paused: true })
  } else if (command === 'resume' && driver) {
    driver.resume()
    answer({ resumed: true })
  }
})
let closing = false
const quit = (): void => {
  if (closing) return
  closing = true
  void host.close().finally(() => process.exit(0))
}
process.on('SIGTERM', quit)
process.on('SIGINT', quit)
process.stdin.on('end', quit)
process.stdin.resume()
