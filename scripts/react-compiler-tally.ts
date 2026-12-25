/**
 * What the React Compiler would and would not compile in the renderer.
 *
 *   bun scripts/react-compiler-tally.ts
 *
 * Runs babel-plugin-react-compiler over src/renderer/src/**\/*.{ts,tsx}
 * (tests, test stubs and ui:preview pages excluded) with the build's options plus a logger,
 * never writing a transformed byte, and tallies the compiler's own events:
 * CompileSuccess, CompileSkip (by reason), CompileError (by category and
 * reason) and PipelineError, per function and per file. The report lands in
 * scripts/.out/react-compiler/tally.md; nothing in the tree changes.
 *
 * A file compiled before, by the same compiler and this same script, is not
 * compiled again: its outcome is kept in the repo's git folder
 * (lib/compilerOutcomes.ts).
 */
import { transformAsync } from '@babel/core'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { relative, resolve } from 'path'
import { compilerStamp, openOutcomes, outcomesPathOf, type Outcome } from './lib/compilerOutcomes'
import { commonDirOf } from './lib/tscSeed'

const ROOT = resolve(import.meta.dir, '..')
/** `--only <dir>` tallies one folder of the renderer (`--only work`), `--only renderer` everything outside
 *  work/; `--check` compares its errors with that key of the ratchet. */
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null
const check = process.argv.includes('--check')
/** `renderer`: the renderer less work/, which has its own key. */
const outsideWork = only === 'renderer'
const SRC = resolve(ROOT, 'src/renderer/src', outsideWork ? '' : (only ?? ''))
const WORK_DIR = resolve(ROOT, 'src/renderer/src/work') + '/'
const OUT = resolve(ROOT, 'scripts/.out/react-compiler/tally.md')
/**
 * The ratchet (the Work performance pass, M12): functions under src/renderer/src/work the compiler refuses, at most
 * this many. A function it refuses is not memoised, so it renders whenever its parent does. Fix one and lower the
 * number; never raise it.
 */
const RATCHET = JSON.parse(readFileSync(resolve(ROOT, 'scripts/react-compiler-ratchet.json'), 'utf8')) as Record<string, number>
export const WORK_COMPILE_ERRORS_AT_MOST = Number(RATCHET.work)
/** The same ratchet for the renderer outside work/ (the idle pass, M8): the count it held when the key was made. */
export const RENDERER_COMPILE_ERRORS_AT_MOST = Number(RATCHET.renderer)
const AT_MOST = outsideWork ? RENDERER_COMPILE_ERRORS_AT_MOST : WORK_COMPILE_ERRORS_AT_MOST

type Fn = { file: string; name: string; line: number }
type Skip = Fn & { reason: string }
type Fail = Fn & { category: string; reason: string }

const ok: Fn[] = []
const skipped: Skip[] = []
const failed: Fail[] = []
const pipeline: { file: string; message: string }[] = []
const other = new Map<string, number>()

function fnName(ev: Record<string, unknown>): string {
  return typeof ev.fnName === 'string' && ev.fnName ? ev.fnName : '(anonymous)'
}
function fnLine(ev: Record<string, unknown>): number {
  const loc = ev.fnLoc as { start?: { line?: number } } | null | undefined
  return loc?.start?.line ?? 0
}

const files: string[] = []
for await (const p of new Bun.Glob('**/*.{ts,tsx}').scan({ cwd: SRC, absolute: true })) {
  if (/\.test\.tsx?$/.test(p) || /\.dom\.test\.tsx$/.test(p) || p.includes('/test/stubs/') || /\.preview\.tsx?$/.test(p)) continue
  if (outsideWork && p.startsWith(WORK_DIR)) continue
  files.push(p)
}
files.sort()

const commonDir = commonDirOf(ROOT)
const outcomes = openOutcomes(commonDir && outcomesPathOf(commonDir), compilerStamp(import.meta.path))
let compiledNow = 0

for (const file of files) {
  const rel = relative(ROOT, file)
  const code = await Bun.file(file).text()
  const outcome = outcomes.get(rel, code) ?? (await compile(file, rel, code))
  for (const [name, line] of outcome.ok) ok.push({ file: rel, name, line })
  for (const [name, line, reason] of outcome.skipped) skipped.push({ file: rel, name, line, reason })
  for (const [name, line, category, reason] of outcome.failed) failed.push({ file: rel, name, line, category, reason })
  for (const kind of outcome.other) other.set(kind, (other.get(kind) ?? 0) + 1)
}
outcomes.save()

/** Runs the compiler over one file. An outcome with a pipeline error is not kept: the next run tries the file again. */
async function compile(file: string, rel: string, code: string): Promise<Outcome> {
  compiledNow += 1
  const outcome: Outcome = { ok: [], skipped: [], failed: [], other: [] }
  const errors: string[] = []
  const logger = {
    logEvent(_filename: string | null, ev: Record<string, unknown>) {
      const kind = String(ev.kind)
      if (kind === 'CompileSuccess') outcome.ok.push([fnName(ev), fnLine(ev)])
      else if (kind === 'CompileSkip') outcome.skipped.push([fnName(ev), fnLine(ev), String(ev.reason ?? '')])
      else if (kind === 'CompileError') {
        const d = (ev.detail ?? {}) as Record<string, unknown>
        const opts = (d.options ?? d) as Record<string, unknown>
        outcome.failed.push([
          fnName(ev),
          fnLine(ev),
          String(opts.category ?? opts.severity ?? 'Unknown'),
          String(opts.reason ?? d.reason ?? '').split('\n')[0]
        ])
      } else if (kind === 'PipelineError') errors.push(String(ev.data ?? ''))
      else outcome.other.push(kind)
    }
  }
  try {
    await transformAsync(code, {
      filename: file,
      configFile: false,
      babelrc: false,
      code: false,
      ast: false,
      parserOpts: { plugins: file.endsWith('.tsx') ? ['typescript', 'jsx'] : ['typescript'] },
      plugins: [
        [
          'babel-plugin-react-compiler',
          { target: '19', compilationMode: 'infer', panicThreshold: 'none', logger }
        ]
      ]
    })
  } catch (e) {
    errors.push((e as Error).message.split('\n')[0])
  }
  if (errors.length) pipeline.push(...errors.map((message) => ({ file: rel, message })))
  else outcomes.put(rel, code, outcome)
  return outcome
}

// ── report ───────────────────────────────────────────────────────────────

const byKey = <T>(xs: T[], key: (x: T) => string): [string, number][] => {
  const m = new Map<string, number>()
  for (const x of xs) m.set(key(x), (m.get(key(x)) ?? 0) + 1)
  return [...m].sort((a, b) => b[1] - a[1])
}
const fileSet = (xs: Fn[]) => new Set(xs.map((x) => x.file))
const rows = (xs: [string, number][]) => xs.map(([k, n]) => `| ${k} | ${n} |`).join('\n')

const perFile = new Map<string, { ok: number; skip: Skip[]; fail: Fail[] }>()
const slot = (f: string) => {
  let s = perFile.get(f)
  if (!s) perFile.set(f, (s = { ok: 0, skip: [], fail: [] }))
  return s
}
for (const f of ok) slot(f.file).ok += 1
for (const s of skipped) slot(s.file).skip.push(s)
for (const f of failed) slot(f.file).fail.push(f)
const refused = [...perFile].filter(([, s]) => s.skip.length || s.fail.length)
refused.sort((a, b) => b[1].skip.length + b[1].fail.length - (a[1].skip.length + a[1].fail.length))

const md = `# React Compiler tally — ${new Date().toISOString().slice(0, 10)}

babel-plugin-react-compiler 1.0.0, \`target: '19'\`, \`compilationMode: 'infer'\`, \`panicThreshold: 'none'\`,
over ${files.length} files under src/renderer/src (tests, test/stubs and previews excluded). Nothing was written.

## Totals

| outcome | functions | files |
|---|---|---|
| compiled | ${ok.length} | ${fileSet(ok).size} |
| skipped | ${skipped.length} | ${fileSet(skipped).size} |
| errored (bailed out) | ${failed.length} | ${fileSet(failed).size} |
| pipeline errors | ${pipeline.length} | ${new Set(pipeline.map((p) => p.file)).size} |
| files with any refusal | | ${refused.length} |
${other.size ? `\nOther logger events: ${[...other].map(([k, n]) => `${k} ${n}`).join(', ')}\n` : ''}
## Skips by reason

| reason | functions |
|---|---|
${rows(byKey(skipped, (s) => s.reason || '(none)'))}

## Errors by category

| category | functions |
|---|---|
${rows(byKey(failed, (f) => f.category))}

## Errors by reason

| reason | functions |
|---|---|
${rows(byKey(failed, (f) => f.reason || '(none)'))}

## Per file (files the compiler refused something in)

${refused
  .map(
    ([file, s]) =>
      `### ${file} — compiled ${s.ok}, skipped ${s.skip.length}, errored ${s.fail.length}\n` +
      [
        ...s.fail.map((f) => `- error L${f.line} ${f.name}: [${f.category}] ${f.reason}`),
        ...s.skip.map((k) => `- skip L${k.line} ${k.name}: ${k.reason}`)
      ].join('\n')
  )
  .join('\n\n')}
${pipeline.length ? `\n## Pipeline errors\n\n${pipeline.map((p) => `- ${p.file}: ${p.message}`).join('\n')}\n` : ''}`

// Cross-check against eslint-plugin-react-hooks: scripts/.out/react-compiler/
// lint-files.json (a sorted array of files its compiler-class rules flag,
// exhaustive-deps and set-state-in-effect excluded) when present.
let notes = ''
const lintPath = resolve(OUT, '..', 'lint-files.json')
if (existsSync(lintPath)) {
  const lint = new Set(JSON.parse(readFileSync(lintPath, 'utf8')) as string[])
  const refusedSet = new Set(refused.map(([f]) => f))
  const unflagged = [...refusedSet].filter((f) => !lint.has(f)).sort()
  const compiledAnyway = [...lint].filter((f) => !refusedSet.has(f)).sort()
  notes = `\n## Cross-check with lint (${lint.size} files flagged)\n\n` +
    `Refused by the compiler, not flagged by lint (${unflagged.length}):\n` +
    unflagged.map((f) => `- ${f}: ${perFile.get(f)!.fail.map((x) => x.category).filter((c, i, a) => a.indexOf(c) === i).join(', ')}`).join('\n') +
    `\n\nFlagged by lint, nothing refused (${compiledAnyway.length}):\n` +
    compiledAnyway.map((f) => `- ${f}`).join('\n') + '\n'
}

mkdirSync(resolve(OUT, '..'), { recursive: true })
writeFileSync(OUT, md + notes)
console.log(
  `files ${files.length} · compiled ${ok.length} · skipped ${skipped.length} · errored ${failed.length} · pipeline ${pipeline.length} · files with a refusal ${refused.length} · compiled now ${compiledNow} of ${files.length} files`
)
console.log(`wrote ${relative(ROOT, OUT)}`)

if (check) {
  const errors = failed.length
  if (errors > AT_MOST) {
    console.error(`react-compiler: ${errors} functions under ${only} are refused, more than the ratchet's ${AT_MOST}. See ${relative(ROOT, OUT)}.`)
    process.exit(1)
  }
  if (errors < AT_MOST) console.log(`react-compiler: ${errors} refused under ${only}; lower scripts/react-compiler-ratchet.json to ${errors}.`)
}

