// A stand-in `agy acp` for the driver tests: it plays one transcript from
// fixtures/antigravity, line by line, over newline JSON-RPC on stdio. Nothing
// here reaches Google or a model.
//
//   { "dir": "client", "frame": {…} }   wait for the client's next frame: a call
//                                       by its method, an answer by its id
//   { "dir": "agent",  "frame": {…} }   write the frame (an answer's id is the
//                                       id the client really used for that call)
//   { "dir": "text",   "text": "…" }    write a stdout line that is no frame
//   { "dir": "stderr", "text": "…" }    write a stderr line
//   { "dir": "exit",   "code": 1 }      die
//   { "dir": "wait",   "ms": 100 }     let that long pass
//   { "dir": "include", "file": "…" }   play another transcript here
//
// A recorded path under the scrubbed profile, `/profile/…`, is played as the
// same path under the `--gemini-dir` this process was given, so a test's real
// profile folder holds what the transcript names.
// A frame the transcript did not expect ends the play with exit code 3 and one
// stderr line that names both. FAKE_AGY_SEEN, when set, gets one line saying
// how the process was started (its arguments, cwd and the environment names a
// test asks about), then every client frame, so a test can read what was
// really sent.
import { appendFileSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { createInterface } from 'node:readline'

function load(path) {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .flatMap((line) => {
      const step = JSON.parse(line)
      return step.dir === 'include' ? load(resolve(dirname(path), step.file)) : [step]
    })
}

const geminiDir = process.argv[process.argv.indexOf('--gemini-dir') + 1]
const steps = load(process.env.FAKE_AGY_TRANSCRIPT)
const ids = new Map()
const inbox = []
let wake = null

const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  if (!line.trim()) return
  inbox.push(JSON.parse(line))
  wake?.()
})
rl.on('close', () => process.exit(0))

if (process.env.FAKE_AGY_SEEN) {
  const env = Object.fromEntries(['SSH_CONNECTION', 'GEMINI_HOME', 'AGY_CLI_DISABLE_AUTO_UPDATE', 'GEMINI_API_KEY', 'GOOGLE_API_KEY'].map((k) => [k, process.env[k] ?? null]))
  appendFileSync(process.env.FAKE_AGY_SEEN, JSON.stringify({ started: { args: process.argv.slice(2), cwd: process.cwd(), env } }) + '\n')
}

const out = (frame) => process.stdout.write(JSON.stringify(frame) + '\n')
const name = (frame) => (frame.method !== undefined ? frame.method : `the answer to #${frame.id}`)

for (const step of steps) {
  if (step.dir === 'client') {
    while (!inbox.length) await new Promise((resolve) => (wake = resolve))
    const got = inbox.shift()
    const want = step.frame
    if (process.env.FAKE_AGY_SEEN) appendFileSync(process.env.FAKE_AGY_SEEN, JSON.stringify(got) + '\n')
    const same = want.method !== undefined ? got.method === want.method : got.method === undefined && String(got.id) === String(want.id)
    if (!same) {
      process.stderr.write(`fake agy: the transcript expected ${name(want)}, the client sent ${name(got)}\n`)
      process.exit(3)
    }
    if (want.method !== undefined && want.id !== undefined) ids.set(want.id, got.id)
  } else if (step.dir === 'agent') {
    const frame = process.argv.includes('--gemini-dir') ? JSON.parse(JSON.stringify(step.frame).replaceAll('"/profile/', JSON.stringify(geminiDir + '/').slice(0, -1))) : { ...step.frame }
    if (frame.method === undefined && ids.has(frame.id)) frame.id = ids.get(frame.id)
    out(frame)
  } else if (step.dir === 'text') process.stdout.write(step.text + '\n')
  else if (step.dir === 'stderr') process.stderr.write(step.text + '\n')
  else if (step.dir === 'wait') await new Promise((resolve) => setTimeout(resolve, step.ms))
  else if (step.dir === 'exit') {
    // Let what was written leave the pipes before the process does.
    await new Promise((resolve) => setTimeout(resolve, 20))
    process.exit(step.code ?? 1)
  }
}
// The transcript is played: stay, as agy does, until the client hangs up.
