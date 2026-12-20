#!/usr/bin/env bun
/**
 * A stand-in for `tc-computer aim` (docs/computer-protocol.md §32.7), for a
 * proof on a computer with no engine (docs/agents/capture.md "Proving it").
 * Docket starts it as TEMP_CODE_AIM_ENGINE with the engine's own arguments.
 * It says `ready`, and at `begin` plays a recorded aim line by line
 * (AIM_STANDIN_LINES, default src/main/aim/fixtures/two-marks.jsonl) up to
 * its `done`; `end {send: true}` writes the pictures the `done` names into
 * `--out` and says it, `end {send: false}` says `cancelled`. Every line it
 * reads is kept in AIM_STANDIN_LOG, so a proof can see what Docket told the
 * engine (its pids, the sheet's frame, the end).
 */
import { appendFileSync, copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const args = process.argv.slice(2)
const out = args[args.indexOf('--out') + 1] ?? '/tmp/tc-aim'
const root = resolve(import.meta.dirname, '..')
const lines = readFileSync(process.env.AIM_STANDIN_LINES ?? join(root, 'src/main/aim/fixtures/two-marks.jsonl'), 'utf8').split('\n').filter(Boolean)
const picture = process.env.AIM_STANDIN_PICTURE ?? join(root, 'src/main/server/computer/fixtures/apps/textedit/save-sheet/window.jpg')
const log = process.env.AIM_STANDIN_LOG
const say = (line: string): void => void process.stdout.write(`${line}\n`)
const note = (line: string): void => {
  if (log) appendFileSync(log, `${line}\n`)
}

mkdirSync(out, { recursive: true, mode: 0o700 })
note(`args ${JSON.stringify(args)}`)
say(lines.find((l) => l.includes('"type":"ready"')) ?? '{"accessibility":true,"displays":1,"screenRecording":true,"type":"ready"}')

let aiming = false
const play = lines.filter((l) => !l.includes('"type":"ready"') && !l.includes('"type":"done"'))
const done = lines.find((l) => l.includes('"type":"done"'))

createInterface({ input: process.stdin }).on('line', (line) => {
  note(line)
  let msg: { type?: string; send?: boolean }
  try {
    msg = JSON.parse(line)
  } catch {
    return
  }
  if (msg.type === 'begin' && !aiming) {
    aiming = true
    // a mark every 150 ms, as a quick hand places them
    play.forEach((l, i) => setTimeout(() => aiming && say(l), 150 * i))
  } else if (msg.type === 'end' && aiming) {
    aiming = false
    if (!msg.send || !done) return say('{"type":"cancelled","why":"end"}')
    const said = done.replaceAll('$OUT', out)
    const parsed = JSON.parse(said) as { picture: { path: string }; crops: { path: string }[] }
    for (const path of [parsed.picture.path, ...parsed.crops.map((c) => c.path)]) copyFileSync(picture, path)
    say(said)
  }
}).on('close', () => process.exit(0))
