// The live proof's agy: runs the real one with the same arguments and writes
// every line it reads and says to <proof>/tee/<time>-<pid>.jsonl, for
// recording fixtures (docs/agents/antigravity.md, "Live proof"). A `--login`
// run is passed through unlogged: its stdin carries his code.
//
//   node scripts/agy-live/tee.mjs <proof root> <agy arguments...>
//
// The log stays in the proof folder (0700); fixtures are cut from it by
// scripts/agy-live/fixture.ts, which scrubs it first.
import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const [root, ...args] = process.argv.slice(2)
const child = spawn(join(root, 'bin', 'agy'), args, { stdio: ['pipe', 'pipe', 'pipe'] })
const quiet = args.includes('--login')
const logDir = join(root, 'tee')
mkdirSync(logDir, { recursive: true, mode: 0o700 })
const log = join(logDir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}.jsonl`)
const start = Date.now()
const write = (dir, line) => {
  if (!quiet) appendFileSync(log, `${JSON.stringify({ t: Date.now() - start, dir, line })}\n`, { mode: 0o600 })
}
write('args', args.join(' '))

const lines = (stream, dir, out) => {
  let buf = ''
  stream.on('data', (chunk) => {
    out?.write(chunk)
    buf += String(chunk)
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      write(dir, buf.slice(0, i))
      buf = buf.slice(i + 1)
    }
  })
  stream.on('end', () => buf && write(dir, buf))
}
lines(process.stdin, 'in', child.stdin)
lines(child.stdout, 'out', process.stdout)
lines(child.stderr, 'err', process.stderr)
process.stdin.on('end', () => child.stdin.end())
child.stdin.on('error', () => undefined)
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => child.kill(sig))
child.on('exit', (code, signal) => {
  write('exit', `${code ?? signal}`)
  process.exit(code ?? 1)
})
