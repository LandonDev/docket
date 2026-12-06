import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'

/**
 * The public meeting pages' first load holds to 200 KiB gzip (the plan's §11, docs/DESIGN.md "The public meeting
 * pages"): what a stranger's phone fetches before the page can draw, which is the meet entry's index.html, the
 * scripts, stylesheets and module preloads that HTML names, every module those scripts import statically, and
 * public/scheme.js. The poll, the booking page and the details are lazy parts and do not count.
 *
 * It reads a hosted build where one is: `TEMP_CODE_HOSTED_OUT` when set, else out/hosted. Build one with
 *   TEMP_CODE_HOSTED_OUT=<dir> node node_modules/vite/bin/vite.js build --config scripts/hosted.vite.config.ts
 * then run `NODE_ENV=test TEMP_CODE_HOSTED_OUT=<dir> bunx vitest run scripts/hostedBudget.test.ts`. With no build
 * there, the guard says "skipped: no hosted build" and is skipped; the measure itself is always proven on a made tree.
 */

export const MEET_FIRST_LOAD_BUDGET = 200 * 1024

const gz = (bytes: Buffer) => gzipSync(bytes, { level: 9 }).length

/** Each file of the first load, raw and gzip, from a hosted build's root (the folder served at /w/hosted/). */
export function firstLoad(root: string, page = 'meet', base = '/w/hosted/'): { file: string; raw: number; gzip: number }[] {
  const html = join(root, page, 'index.html')
  const out = new Map<string, Buffer>()
  out.set(`${page}/index.html`, readFileSync(html))
  const local = (url: string) => (url.startsWith(base) ? url.slice(base.length) : url.replace(/^\//, ''))
  const text = readFileSync(html, 'utf8')
  const named = [
    ...[...text.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]!),
    ...[...text.matchAll(/<link\b[^>]*\brel="(?:stylesheet|modulepreload)"[^>]*\bhref="([^"]+)"/g)].map((m) => m[1]!),
    ...[...text.matchAll(/<link\b[^>]*\bhref="([^"]+)"[^>]*\brel="(?:stylesheet|modulepreload)"/g)].map((m) => m[1]!)
  ]
  const queue = named.map(local)
  while (queue.length) {
    const file = queue.shift()!
    if (out.has(file)) continue
    const bytes = readFileSync(join(root, file))
    out.set(file, bytes)
    if (!file.endsWith('.js')) continue
    // a static import (`import"./x.js"`, `from"./x.js"`), never a lazy one (`import("./x.js")`)
    for (const m of bytes.toString('utf8').matchAll(/(?:\bfrom\s*|\bimport\s*)["'](\.{1,2}\/[^"']+\.js)["']/g)) queue.push(join(dirname(file), m[1]!).replace(/\\/g, '/'))
  }
  return [...out].map(([file, bytes]) => ({ file, raw: bytes.length, gzip: gz(bytes) }))
}

const total = (files: { gzip: number }[]) => files.reduce((n, f) => n + f.gzip, 0)

describe('the meet entry’s first load', () => {
  it('counts the HTML, what it names and their static imports, never a lazy part', () => {
    const root = mkdtempSync(join(tmpdir(), 'hosted-budget-'))
    try {
      mkdirSync(join(root, 'meet'))
      mkdirSync(join(root, 'assets'))
      writeFileSync(join(root, 'meet/index.html'), '<script src="/w/hosted/scheme.js"></script><script type="module" crossorigin src="/w/hosted/assets/meet-a.js"></script><link rel="modulepreload" crossorigin href="/w/hosted/assets/shared-b.js"><link rel="stylesheet" crossorigin href="/w/hosted/assets/meet-c.css">')
      writeFileSync(join(root, 'scheme.js'), 'x')
      writeFileSync(join(root, 'assets/meet-a.js'), 'import{a}from"./shared-b.js";import"./side-d.js";const p=()=>import("./PollPage-e.js")')
      writeFileSync(join(root, 'assets/shared-b.js'), 'export const a=1')
      writeFileSync(join(root, 'assets/side-d.js'), 'console.log(1)')
      writeFileSync(join(root, 'assets/PollPage-e.js'), 'x'.repeat(100_000))
      writeFileSync(join(root, 'assets/meet-c.css'), 'a{}')
      const files = firstLoad(root).map((f) => f.file).sort()
      expect(files).toEqual(['assets/meet-a.js', 'assets/meet-c.css', 'assets/shared-b.js', 'assets/side-d.js', 'meet/index.html', 'scheme.js'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  const root = resolve(process.env.TEMP_CODE_HOSTED_OUT || 'out/hosted')
  const built = existsSync(join(root, 'meet/index.html'))
  it.skipIf(!built)(built ? `holds to 200 KiB gzip (${root})` : 'skipped: no hosted build', () => {
    const files = firstLoad(root)
    const sum = total(files)
    const lines = files.map((f) => `${f.file}: ${f.raw} B, ${f.gzip} B gzip`).join('\n')
    expect(sum, `the meet entry's first load is ${(sum / 1024).toFixed(1)} KiB gzip, past ${MEET_FIRST_LOAD_BUDGET / 1024} KiB:\n${lines}`).toBeLessThanOrEqual(MEET_FIRST_LOAD_BUDGET)
  })
})
