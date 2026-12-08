import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * boot.js shares no module with index.js (docs/agents/code-only-updates.md, CLAUDE.md "Code-only updates"): boot
 * judges and chooses which out/ runs before any app code is loaded, so nothing it loads may be a chunk the app's
 * code loads too. On 2026-12-08 a change on index's side imported from codeChoice.ts, the bundler made codeChoice a
 * chunk both load, and only the Mac's packaged proof (scripts/e2e-code-update.ts) caught it, after two releases
 * were signed. This is that proof's check, run on the box's build by the commit tier's `boot-built` row.
 */

/** The relative modules a built file requires, as written (`./chunks/x.js`). */
export function relativeRequires(source: string): string[] {
  return [...source.matchAll(/require\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g)].map((m) => m[1].replace(/^\.\//, ''))
}

/** Null when out/main/boot.js stands alone; else why not, in the packaged proof's words. */
export function bootSharesWithIndex(outMain: string): string | null {
  const bootPath = join(outMain, 'boot.js')
  const indexPath = join(outMain, 'index.js')
  if (!existsSync(bootPath)) return `boot.js is missing from ${outMain}`
  const boot = relativeRequires(readFileSync(bootPath, 'utf8'))
  const chunks = boot.filter((m) => m.startsWith('chunks/'))
  if (chunks.length) return `boot.js requires no shared chunk: out/main/boot.js requires ${chunks.map((c) => `./${c}`).join(', ')}`
  const index = new Set(existsSync(indexPath) ? relativeRequires(readFileSync(indexPath, 'utf8')) : [])
  const shared = boot.filter((m) => index.has(m))
  if (shared.length) return `boot.js shares no module with index.js: both require ${shared.map((c) => `./${c}`).join(', ')}`
  return null
}
