#!/usr/bin/env node
// Links this worker to the home box (docs/agents/linux-workers.md): asks for the setup link Docket made on the Mac,
// says the three words, and waits for Allow there and for the accounts. Run by root or the agents user.
//   docket-join            asks for the link at a prompt that shows nothing, or reads one line from stdin
//   docket-join --status   how the setup stands
// The link is a secret: it is never taken as an argument, never printed, and no log or environment holds it.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'

const NAMES = { link: 'Link', allow: 'Allow', accounts: 'Accounts' }
const WAIT_MS = Number(process.env.DOCKET_JOIN_WAIT_MS || 20 * 60_000)
const args = process.argv.slice(2)
const fail = (why, code = 1) => {
  console.error(why)
  process.exit(code)
}
if (args.some((a) => a !== '--status')) fail('docket-join takes no link as an argument: other programs can read a command line. Run it alone and paste the link when it asks.', 2)

const dataDir = process.env.TEMP_CODE_USER_DATA || '/srv/agents/temp-code-data'
let port
try {
  port = JSON.parse(readFileSync(join(dataDir, 'server.json'), 'utf8')).port
} catch {
  fail(`Docket does not run here yet (no server.json in ${dataDir}).`)
}

/** One call on the host's local socket. An error never repeats what was sent. */
function call(method, params = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/`)
    const timer = setTimeout(() => (ws.close(), reject(new Error(`no answer to ${method}`))), 60_000)
    const end = (fn, value) => (clearTimeout(timer), ws.close(), fn(value))
    ws.addEventListener('open', () => ws.send(JSON.stringify({ id: 'join', method, params })))
    ws.addEventListener('error', () => end(reject, new Error('Docket does not answer on this machine')))
    ws.addEventListener('message', (event) => {
      const frame = JSON.parse(String(event.data))
      if (frame.id !== 'join') return
      if (frame.ok) end(resolve, frame.result ?? null)
      else end(reject, new Error(String(frame.error)))
    })
  })
}

/** The first line typed, unseen, or the first line of a pipe. */
function readLink() {
  return new Promise((resolve) => {
    const tty = process.stdin.isTTY === true
    if (tty) process.stdout.write('Setup link (it does not show): ')
    const rl = createInterface({ input: process.stdin, output: new Writable({ write: (_c, _e, done) => done() }), terminal: tty })
    let line = ''
    rl.once('line', (text) => {
      line = text
      rl.close()
    })
    rl.once('close', () => {
      if (tty) process.stdout.write('\n')
      resolve(line.trim())
    })
  })
}

// `state.done` is the whole checklist's, projects and sign-ins too, which goes on in Computers on the Mac.
const linked = (state) => state.steps.length > 0 && state.steps.every((r) => r.state === 'done')
const stepsWords = (state) => state.steps.map((r) => `${NAMES[r.step] ?? r.step}: ${r.state}${r.reason ? ` (${r.reason})` : ''}`).join(', ')

if (args.includes('--status')) {
  const state = await call('devices.setup.state').catch((err) => fail(err.message))
  if (!state) fail('Not linked yet: run docket-join.')
  console.log(`${linked(state) ? 'Linked' : 'Being linked'} with ${state.giver}. ${stepsWords(state)}`)
  process.exit(linked(state) ? 0 : 3)
}

const link = await readLink()
if (!link) fail('No link was given.', 2)
try {
  const from = await call('devices.setup.peek', { link })
  console.log(`From ${from.giver}, by ${new URL(from.origin).host}.`)
  await call('devices.setup.start', { link })
} catch (err) {
  fail(String(err.message).split(link).join('the link'))
}

let said = ''
const until = Date.now() + WAIT_MS
for (;;) {
  const state = await call('devices.setup.state').catch(() => null)
  if (state) {
    if (state.words && !said) console.log(`The words here: ${state.words.join(' ')}\nPress Allow on ${state.giver} when it shows the same three.`)
    const now = stepsWords(state)
    if (now !== said) console.log(now)
    said = now
    if (linked(state)) {
      console.log('Linked.')
      process.exit(0)
    }
    if (state.steps.some((r) => r.state === 'failed')) process.exit(1)
  }
  if (Date.now() > until) fail('Still waiting. The setup goes on by itself; see it with: docket-join --status', 3)
  await new Promise((r) => setTimeout(r, 1_500))
}
