/**
 * A batch's gate and its release, end to end on a scratch repo with a bare
 * origin: the real gate.ts, release.ts and code-pack.ts, run by the real
 * batch engine (batch_gate) and by hand, in the app's own checkout made by the
 * real `treeAt`. Only the rows are stand-ins: each notes its name and the
 * folder it ran in, and the build writes a small out/. Nothing leaves the
 * scratch folder but release.ts's read of the public feed. Proves:
 *   1. batch_gate: every row the release needs runs once, in the gate step,
 *      the publish tier's among them; the tag reaches origin, and the
 *      code-only update is that gate's out/; a stray untracked .ts at the
 *      shared checkout's root changes none of it;
 *   2. a gate that did not ask for the publish tier: the release runs the
 *      rows it lacks, there, and no other;
 *   3. a red row among those releases nothing and leaves no record;
 *   4. --full, no record, another commit, a checkout that moved, a changed
 *      out/, an untracked source in it, a changed bun.lock: the whole gate, in
 *      the project checkout.
 * Run: bun run script:e2e-release-record
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { Batches, type BatchesDeps } from '../src/main/server/batch'
import { runGateStep, type GateRunOptions } from '../src/main/server/gateRun'
import { branchOf, revParse, treeAt } from '../src/main/server/mergeBranch'
import type { SessionMeta } from '../src/shared/events'
import { readRowsGreen, STEPS } from './gate'
import { readRecord } from './lib/gateRecord'

let failures = 0
const check = (name: string, got: unknown, want: unknown): void => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`}`)
  if (!ok) failures++
}

const REPO = resolve(import.meta.dir, '..')
const env = Object.fromEntries(
  Object.entries({ ...process.env, GIT_CONFIG_NOSYSTEM: '1' }).filter(([k]) => !k.startsWith('GIT_') && k !== 'TEMP_CODE_GATE_DIR' && k !== 'TEMP_CODE_GATE_STUB')
) as Record<string, string>
const roots: string[] = []

/** A script and every file of this repo it imports by a relative path. */
function closure(entries: string[]): string[] {
  const seen = new Set<string>()
  const walk = (file: string): void => {
    if (seen.has(file)) return
    seen.add(file)
    for (const [, spec] of readFileSync(join(REPO, file), 'utf8').matchAll(/from '(\.[^']+)'/g)) {
      const base = join(REPO, dirname(file), spec)
      const hit = [base, `${base}.ts`, join(base, 'index.ts')].find((p) => /\.\w+$/.test(p) && existsSync(p))
      if (hit) walk(relative(REPO, hit))
    }
  }
  entries.forEach(walk)
  return [...seen]
}

/** What each row's command is here: it notes the row and its folder, and does the little the gate reads back. */
const ROW = (log: string): string => `
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const [script, ...args] = process.argv.slice(2)
// One script serves several rows (the soaks): its arguments say which.
const rows: Record<string, string> = ${JSON.stringify(Object.fromEntries(STEPS.map((s) => [s.args.slice(s.args[0] === 'run' ? 1 : 0).filter((a) => a !== '--').join(' '), s.name])))}
const name = rows[[script, ...args].join(' ')] ?? script
appendFileSync(${JSON.stringify(log)}, name + ' ' + process.cwd() + '\\n')
if (existsSync('red-' + name)) process.exit(1)
if (name === 'vitest') {
  const file = args.find((a) => a.startsWith('--outputFile='))!.slice(13)
  const files = args.filter((a) => /\\.test\\.tsx?$/.test(a))
  writeFileSync(file, JSON.stringify({ success: true, testResults: files.map((f) => ({ name: process.cwd() + '/' + f, status: 'passed', assertionResults: [{ status: 'passed' }] })) }))
}
if (name === 'build') {
  const { codeBase } = await import('./scripts/lib/codeBase')
  for (const d of ['main', 'preload', 'renderer']) mkdirSync('out/' + d, { recursive: true })
  for (const f of ['main/index.js', 'main/boot.js', 'main/gateway.js', 'preload/index.js', 'renderer/index.html']) writeFileSync('out/' + f, process.cwd())
  const git = (...a: string[]) => execFileSync('git', a, { encoding: 'utf8' }).trim()
  writeFileSync('out/bundle-map.json', JSON.stringify({ head: { sha: git('rev-parse', 'HEAD'), clean: git('status', '--porcelain', '--untracked-files=no') === '' } }))
  writeFileSync('out/code-base.json', JSON.stringify({ v: 1, ...codeBase('.') }))
}
`

/** A project checkout at release-5 with one commit since, its bare origin, and the folder the app's own checkout goes in. */
function scratch(changed: Record<string, string> = { 'src/a.ts': 'export const a = 2\n' }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'tc-release-record-')))
  roots.push(root)
  const dir = join(root, 'repo')
  const ran = join(root, 'ran.log')
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' }).trim()
  const put = (path: string, text: string): void => {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  mkdirSync(dir)
  for (const f of closure(['scripts/gate.ts', 'scripts/release.ts', 'scripts/code-pack.ts', 'src/main/boot.ts'])) {
    mkdirSync(dirname(join(dir, f)), { recursive: true })
    cpSync(join(REPO, f), join(dir, f))
  }
  for (const f of ['src/main/compileCache.ts', 'src/main/dataMove.ts', 'src/main/freshMove.ts']) if (!existsSync(join(dir, f))) put(f, '')
  put('row.ts', ROW(ran))
  const scripts: Record<string, string> = {}
  for (const s of STEPS) {
    if (s.args[0] === 'run') scripts[s.args[1]] = `bun row.ts ${s.args[1]}`
    else if (/\.ts$/.test(s.args[0])) put(s.args[0], `process.argv.splice(2, 0, ${JSON.stringify(s.args[0])})\nawait import('../row')\n`)
    else if (/\.sh$/.test(s.args[0])) put(s.args[0], `bun row.ts ${s.args[0]}\n`)
  }
  put('package.json', JSON.stringify({ name: 'x', version: '1.0.5', private: true, scripts }, null, 2) + '\n')
  put('release.json', JSON.stringify({ n: 5, notes: 'x', ts: 1 }, null, 2) + '\n')
  put('bun.lock', 'lock 1\n')
  put('.gitignore', 'node_modules\nout\ndist\n')
  for (const f of ['resources/a', 'electron-builder.yml', 'build/entitlements.mac.plist', 'native/tc-computer/a']) put(f, 'x\n')
  put('scripts/lib/tcComputerBuild.ts', '\n')
  put('scripts/box/tc-local.mjs', '')
  put('src/a.ts', 'export const a = 1\n')
  for (const [bin, name] of [['vitest', 'vitest'], ['electron-vite', 'build']]) {
    put(`node_modules/.bin/${bin}`, `#!/bin/sh\nexec bun row.ts ${name} "$@"\n`)
    chmodSync(join(dir, 'node_modules/.bin', bin), 0o755)
  }
  // src/shared/gate.ts reads it
  symlinkSync(realpathSync(join(REPO, 'node_modules/zod')), join(dir, 'node_modules/zod'))
  put('node_modules/electron/package.json', '{"version":"1.2.3"}')
  // A host "runs here", so the code-only update is packed.
  const data = join(root, 'data')
  mkdirSync(data)
  writeFileSync(join(data, 'server.json'), '{}')
  git('init', '-q', '-b', 'master')
  for (const [k, v] of [['user.email', 't@example.com'], ['user.name', 'T'], ['commit.gpgsign', 'false'], ['core.hooksPath', '/dev/null']]) git('config', k, v)
  git('add', '.')
  git('commit', '-q', '-m', 'release: v5 — x')
  git('tag', 'release-5')
  for (const [f, text] of Object.entries(changed)) put(f, text)
  git('add', '.')
  git('commit', '-q', '-m', 'a change')
  const origin = join(root, 'origin.git')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'master', origin], { env })
  git('remote', 'add', 'origin', origin)
  git('push', '-q', 'origin', 'master')
  const head = git('rev-parse', 'HEAD')
  const tree = join(root, 'trees', 'batch-gate')
  const own = { ...env, TEMP_CODE_USER_DATA: data }
  return {
    dir, git, put, head, tree, data,
    treeDir: () => join(dir, '.git/worktrees/batch-gate/temp-code-gate'),
    /** the rows run since the last ask, each with where */
    ran: (): string[] => {
      const lines = existsSync(ran) ? readFileSync(ran, 'utf8').trim().split('\n').filter(Boolean) : []
      rmSync(ran, { force: true })
      // vitest is the guards row's command
      return lines.map((l) => l.replace(/^vitest /, 'guards ').replace(tree, 'tree').replace(dir, 'here')).sort()
    },
    gate: async (...args: string[]) => {
      await treeAt(dir, tree, head, dir)
      return spawnSync('bun', ['scripts/gate.ts', '--tier', 'commit', ...args], { cwd: tree, env: own, encoding: 'utf8' })
    },
    release: (...args: string[]) =>
      spawnSync('bun', ['scripts/release.ts', 'notes', '--push', '--box-version', 'none', '--expect', `master@${head}`, '--green-from', tree, ...args], { cwd: dir, env: own, encoding: 'utf8' }),
    onOrigin: (): string => execFileSync('git', ['--git-dir', origin, 'for-each-ref', '--format=%(refname:short)'], { env, encoding: 'utf8' }).trim(),
    packedFrom: (): string => {
      const at = join(dir, 'dist/code-update', head, 'code.tar.gz')
      return existsSync(at) ? execFileSync('tar', ['-xzOf', at, 'out/main/index.js'], { encoding: 'utf8' }) : 'no pack'
    }
  }
}

/** The batch engine over that repo: one master with nothing in his batch, its reports kept, its steps run for real. */
function engine(s: ReturnType<typeof scratch>) {
  const m = { id: 'm', title: 'M', projectId: 'p1', isMaster: true, archived: false, createdAt: 1, status: 'idle', threadType: 'chat' } as unknown as SessionMeta
  const settings = new Map<string, string>()
  const reports: { status: string; text: string }[] = []
  const steps: GateRunOptions[] = []
  const deps: BatchesDeps = {
    registry: {
      lastActivityAt: () => 1, batchChildren: () => [], get: (id: string) => (id === 'm' ? m : null),
      getProject: () => ({ id: 'p1', workspaceId: 'w1', name: 'p', mode: 'local', branch: 'master', cwd: s.dir, archived: false, createdAt: 1 }),
      append: () => {}, hasCompletedTurn: () => true, setArchived: async () => {}, markUnread: () => {}, onMeta: () => () => {}, onRemoved: () => () => {}, setBatchMembership: () => {},
      deliverAgentReport: (_to: string, r: { status: string; text: string }) => void reports.push(r),
      batch: async () => ({ attempted: [], succeeded: [], failed: [] })
    } as unknown as BatchesDeps['registry'],
    store: {
      getSetting: (k) => settings.get(k) ?? null,
      setSetting: (k, v) => void (v === null ? settings.delete(k) : settings.set(k, v)),
      settingsWithPrefix: (p) => new Map([...settings].filter(([k]) => k.startsWith(p)))
    },
    branchOf, revParse,
    runGate: (o) => (steps.push(o), runGateStep(o)),
    releaseTagAt: async () => 'release-5',
    gateTree: async (cwd, sha) => (await treeAt(cwd, s.tree, sha, cwd), s.tree)
  }
  const b = new Batches(deps)
  return {
    steps,
    gate: async () => {
      b.landed({ session: { ...m, id: 'a', isMaster: false, masterId: 'm' } as SessionMeta, branch: 'br', target: 'master', sha: s.head, subjects: ['a change'] })
      const answer = await b.gate(m, {})
      if (!answer.startsWith('Started')) return { status: 'refused', text: answer }
      while (!reports.length) await new Promise((r) => setTimeout(r, 50))
      return reports[0]
    }
  }
}

const COMMIT_ROWS = ['boot-built', 'build', 'bundle-size', 'guards', 'sheet-typing', 'typecheck']
const at = (where: string, rows: string[]): string[] => rows.map((r) => `${r} ${where}`).sort()
/** The publish rows a change of the add-on host pulls in on this computer: all but those that wait to be asked for. */
const PUBLISH_ROWS = STEPS.filter((s) => s.tier === 'publish' && !s.screen && !s.onlyAtPublish && (!s.mac || process.platform === 'darwin')).map((s) => s.name)
const ADDON = { 'src/main/server/addons/a.ts': '1\n' }
const STRAY = 'const never: read = by anyone\n'

console.log("[1] batch_gate's gate and release")
{
  const s = scratch(ADDON)
  s.put('.stray.ts', STRAY)
  process.env.TEMP_CODE_USER_DATA = s.data
  delete process.env.TEMP_CODE_GATE_DIR
  delete process.env.TEMP_CODE_GATE_STUB
  const e = engine(s)
  const report = await e.gate()
  check('the report', [report.status, /passed on .*release-6/s.test(report.text)], ['done', true])
  if (report.status !== 'done') console.log(report.text)
  check('the gate step takes --since, the release the gate\'s checkout', e.steps.map((o) => [o.step, o.since ?? null, o.greenFrom ?? null]), [['gate', 'release-5', null], ['release', null, s.tree]])
  check('every row ran once, in the gate\'s checkout', s.ran(), at('tree', [...COMMIT_ROWS, ...PUBLISH_ROWS]))
  check('origin has the tag', s.onOrigin(), 'master\nrelease-6')
  check('the release was made on the judged commit', s.git('rev-parse', 'release-6^'), s.head)
  check("the code-only update is that gate's out/", s.packedFrom(), s.tree)
  check('nothing was built in the shared checkout', existsSync(join(s.dir, 'out')), false)
}

console.log('[2] a gate without --since')
{
  const s = scratch(ADDON)
  s.put('.stray.ts', STRAY)
  check('the gate passes', (await s.gate()).status, 0)
  // By hand, with no --since, the Windows service's row runs too.
  check('the commit tier alone', s.ran(), at('tree', [...COMMIT_ROWS, 'computer-win']))
  check('the release passes', s.release().status, 0)
  check('it ran the publish rows alone, there', s.ran(), at('tree', PUBLISH_ROWS))
  check("their passes count for a publish from the shared checkout", Object.keys(readRowsGreen(join(s.dir, '.git/temp-code-gate'))).sort(), [...PUBLISH_ROWS].sort())
}

console.log('[3] a red row the record lacks')
{
  const s = scratch({ ...ADDON, 'red-e2e-addons': '' })
  check('the gate passes', (await s.gate()).status, 0)
  check('the release fails', s.release().status === 0, false)
  check('nothing reached origin', s.onOrigin(), 'master')
  check('no record is left', readRecord(s.treeDir()), null)
}

console.log('[4] the whole gate, in the shared checkout')
const cases: [string, string, (s: ReturnType<typeof scratch>) => void, string[]][] = [
  ['--full', '', () => {}, ['--full']],
  ['no record', 'the gate left no record there', (s) => rmSync(join(s.treeDir(), 'record.json')), []],
  ['another commit', 'its record is of ', (s) => writeFileSync(join(s.treeDir(), 'record.json'), JSON.stringify({ ...readRecord(s.treeDir()), commit: 'f'.repeat(40) })), []],
  ['a checkout that moved', 'its checkout is at ', (s) => void execFileSync('git', ['checkout', '-q', '--detach', 'release-5'], { cwd: s.tree, env }), []],
  ['a changed out/', 'out/ is not the build its gate left', (s) => writeFileSync(join(s.tree, 'out/main/index.js'), 'other'), []],
  ['an untracked source', 'its checkout is not the commit: it holds what its commit does not (src/new.ts)', (s) => writeFileSync(join(s.tree, 'src/new.ts'), ''), []],
  ['a changed bun.lock', "bun.lock here is not the gate's", (s) => writeFileSync(join(s.tree, 'bun.lock'), 'lock 2\n'), []]
]
for (const [name, why, change, args] of cases) {
  const s = scratch()
  s.put('.stray.ts', STRAY)
  await s.gate('--since', 'release-5')
  s.ran()
  change(s)
  const out = s.release(...args)
  check(`${name}: released, and said why`, [out.status, out.stdout.includes(why)], [0, true])
  // --full runs the whole vitest suite too, by the same command as the guards row.
  check(`${name}: every row ran here`, [...new Set(s.ran())], at('here', COMMIT_ROWS))
  check(`${name}: this checkout's out/ was packed`, s.packedFrom(), s.dir)
}

for (const d of roots) rmSync(d, { recursive: true, force: true })
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS')
process.exit(failures ? 1 : 0)
