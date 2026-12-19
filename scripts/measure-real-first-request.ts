/**
 * A real thread's first request by part, from the record its own harness
 * keeps (scripts/lib/realFirstRequest.ts; docs/agents/prompt-overhead.md,
 * "A real thread"). Read-only: no thread is started, no request sent, and
 * the app's database is never opened.
 *
 * Run:   bun run script:measure-real-first-request -- <label>=<file>[@window] ...
 *        [--out <file.md>]
 * <file> is a Claude Code transcript (<config dir>/projects/<cwd>/<session>.jsonl)
 * or a Codex rollout (~/.codex/sessions/Y/M/D/rollout-…-<session>.jsonl): the
 * thread row's `native_id` is the session. `@window` is the thread's window in
 * tokens (200000, 1000000), for the share line. Several files give one table
 * each and a table of all of them side by side. `--budget` holds each Claude
 * thread to REAL_REQUEST_BUDGET and REAL_REQUEST_TOKENS (src/shared/promptBudget.ts)
 * and exits 1 with the parts that passed theirs: run it on a thread started
 * after a change to what a first request carries.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { REAL_REQUEST_BUDGET, REAL_REQUEST_TOKENS } from '../src/shared/promptBudget'
import { compareMarkdown, overBudget, realFirstRequest, realMarkdown, type RealRequest } from './lib/realFirstRequest'

const args = process.argv.slice(2)
const outAt = args.indexOf('--out')
const out = outAt >= 0 ? args[outAt + 1] : undefined
const specs = args.filter((a, i) => !a.startsWith('--') && (outAt < 0 || i !== outAt + 1))
if (!specs.length) {
  console.error('usage: measure-real-first-request <label>=<transcript or rollout>[@window] ... [--out file.md]')
  process.exit(2)
}
const rows: { label: string; request: RealRequest }[] = []
const sections: string[] = []
for (const spec of specs) {
  const eq = spec.indexOf('=')
  const label = eq > 0 ? spec.slice(0, eq) : spec
  const [file, window] = (eq > 0 ? spec.slice(eq + 1) : spec).split('@')
  const request = realFirstRequest(readFileSync(file, 'utf8').split('\n'))
  if (!request) {
    sections.push(`### ${label}\n\nNo first request in ${file}.\n`)
    continue
  }
  rows.push({ label, request })
  sections.push(realMarkdown(label, request, window ? Number(window) : null))
}
const body = [...(rows.length > 1 ? [compareMarkdown(rows)] : []), ...sections].join('\n')
console.log(body)
if (out) writeFileSync(out, body)
let held = true
if (args.includes('--budget'))
  for (const { label, request } of rows) {
    if (request.harness !== 'claude') continue
    const over = overBudget(request, REAL_REQUEST_BUDGET, REAL_REQUEST_TOKENS)
    console.log(over.length ? `OVER  ${label}: ${over.join('; ')}` : `ok    ${label}: every part inside its budget`)
    if (over.length) held = false
  }
process.exit(rows.length === specs.length && held ? 0 : 1)
