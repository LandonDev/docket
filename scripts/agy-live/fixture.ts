/**
 * A live tee log (scripts/agy-live/tee.mjs) as a fixture transcript in the
 * form drivers/fixtures/antigravity/README.md gives, every line scrubbed
 * (./scrub.ts). Refuses to write a line that still holds an email.
 *
 *   bun scripts/agy-live/fixture.ts <tee log> <fixture.jsonl>
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { scrub } from './scrub'

type Logged = { t: number; dir: 'args' | 'in' | 'out' | 'err' | 'exit'; line: string }

export function fixtureLines(log: string): string[] {
  const steps: string[] = []
  for (const raw of log.split('\n')) {
    if (!raw.trim()) continue
    const { dir, line } = JSON.parse(raw) as Logged
    const clean = scrub(line)
    if (dir === 'args') continue
    if (dir === 'exit') {
      steps.push(JSON.stringify({ dir: 'exit', code: Number(clean) }))
      continue
    }
    if (dir === 'err') {
      steps.push(JSON.stringify({ dir: 'stderr', text: clean }))
      continue
    }
    let frame: unknown
    try {
      frame = JSON.parse(clean)
    } catch {
      steps.push(JSON.stringify({ dir: 'text', text: clean }))
      continue
    }
    steps.push(JSON.stringify({ dir: dir === 'in' ? 'client' : 'agent', frame }))
  }
  for (const step of steps) if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/.test(step)) throw new Error('a step still holds an email')
  return steps
}

if (import.meta.main) {
  const [from, to] = process.argv.slice(2)
  writeFileSync(to, `${fixtureLines(readFileSync(from, 'utf8')).join('\n')}\n`)
}
