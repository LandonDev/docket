/**
 * Guards at every landing, on this repo's own code (docs/agents/review-before-merge.md "Guards at every landing").
 * An isolated registry with its own database (no Electron, no window, a scratch TEMP_CODE_USER_DATA and Aliax dir), a
 * scratch clone of this repo with no origin (nothing can be pushed), the branch under test checked out in a worktree
 * of the clone, and the real `MergeReviews` with the real runner: `bun run typecheck` and `bun run guards` in the
 * app's own checkout of the commit. The batch holds every landing (`hold`), so nothing merges and the same branch
 * lands again and again. It times:
 *   1. a batch thread's landing as it was (typecheck alone), the checkout cold and then warm;
 *   2. the same landing with the guards beside the typecheck, warm and then cold again;
 * and proves, with the real guards row:
 *   3. a branch that puts CLAUDE.md over its byte budget is HELD by the test's name, with the lines that matter;
 *   4. the same branch with the bytes taken out lands (is held by the batch, which is a pass).
 * Heavy: two cold typechecks of this repo (about 5 GB each, minutes on a busy box). Never part of the gate.
 * Run: bun run script:e2e-landing-guards [--branch <name>]
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const here = resolve(import.meta.dir, '..')
const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name)
  return i > 0 ? process.argv[i + 1] : undefined
}
const root = mkdtempSync(join(tmpdir(), 'tc-landing-guards-'))
// Its own data and its own vault, and no key of the live host's: set before any server module loads.
process.env.TEMP_CODE_USER_DATA = join(root, 'data')
process.env.WINVM_DIR = join(root, 'winvm')
process.env.TEMP_CODE_ALIAX_DATA_DIR = join(root, 'aliax')
for (const key of Object.keys(process.env)) if (/^TEMP_CODE_(HUB|APNS)_/.test(key) || key === 'TEMP_CODE_GATE_STUB') delete process.env[key]
mkdirSync(process.env.TEMP_CODE_USER_DATA, { recursive: true })
mkdirSync(process.env.TEMP_CODE_ALIAX_DATA_DIR, { recursive: true })

const { openDb, Store } = await import('../src/main/server/db')
const { SessionRegistry } = await import('../src/main/server/sessions')
const { MergeReviews } = await import('../src/main/server/mergeReview')
const { GateQueue } = await import('../src/main/server/gateQueue')
const { declaresGuards } = await import('../src/main/server/gateRun')

let failures = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}
const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 'proof', GIT_AUTHOR_EMAIL: 'proof@example.invalid', GIT_COMMITTER_NAME: 'proof', GIT_COMMITTER_EMAIL: 'proof@example.invalid' }
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: gitEnv, maxBuffer: 64 * 1024 * 1024 }).trim()
const secs = (ms: number): string => `${(ms / 1000).toFixed(1)}s`
const load = (): string => readFileSync('/proc/loadavg', 'utf8').split(' ').slice(0, 1).join('')

try {
  // ── the scratch clone: master at the branch's fork point, the branch in a worktree, no origin ──
  const branch = arg('--branch') ?? git(here, 'rev-parse', '--abbrev-ref', 'HEAD')
  const head = git(here, 'rev-parse', branch)
  const base = git(here, 'merge-base', branch, 'origin/master')
  check('the branch under test has commits of its own', head !== base, `${branch} ${head.slice(0, 10)} on ${base.slice(0, 10)}`)
  const repo = join(root, 'repo')
  // Shared objects (alternates): nothing of the repo's history is copied, and the clone is gone with the proof.
  execFileSync('git', ['clone', '-q', '--shared', '--no-checkout', git(here, 'rev-parse', '--path-format=absolute', '--git-common-dir'), repo], { env: gitEnv })
  git(repo, 'remote', 'remove', 'origin')
  git(repo, 'checkout', '-q', '-B', 'master', base)
  const modules = join(here, 'node_modules')
  symlinkSync(modules, join(repo, 'node_modules'))
  const worktree = (name: string, at: string): string => {
    const dir = join(root, name)
    git(repo, 'worktree', 'add', '-q', '-B', name, dir, at)
    symlinkSync(modules, join(dir, 'node_modules'))
    return dir
  }
  worktree('landing', head)
  check('the clone has no origin: nothing here can be pushed', git(repo, 'remote') === '')

  // ── the isolated registry and merge_branch's engine ──
  const store = new Store(openDb(join(process.env.TEMP_CODE_USER_DATA!, 'app.db')))
  const registry = new SessionRegistry(store)
  registry.hostName = () => 'landing-guards-proof'
  const ws = await registry.createWorkspace(repo, 'landing-guards')
  const project = await registry.createProject(ws.id, 'Landing guards', 'local')
  check('the project is the clone, on master', project.cwd === repo && project.branch === 'master', `${project.cwd} ${project.branch}`)
  const spec = { provider: 'claude' as const, model: 'claude-fable-5-2', reasoning: 'high' as const, permission: 'auto' as const, projectId: project.id, parentId: null }
  const master = await registry.create({ ...spec, agentType: 'orchestrator', threadType: 'chat', title: 'Landing guards proof' })
  registry.setMaster(master.id, true)
  const thread = await registry.create({ ...spec, agentType: 'implementer', threadType: 'implementation', masterId: master.id, title: 'A batch thread' })
  check('the thread is a batch thread', thread.masterId === master.id)

  const trees = join(root, 'trees')
  /** Held by the batch after its checks passed: nothing merges, so the branch lands again. */
  const held: string[] = []
  /** Off: the landing as it was before the guards (no repo declares any). On: this repo's own package.json decides. */
  let guardsOn = false
  const reviews = new MergeReviews({
    registry,
    store,
    queue: new GateQueue(),
    treesRoot: trees,
    declaresGuards: (tree) => guardsOn && declaresGuards(tree),
    hold: async (_s, h) => {
      held.push(h.head)
      return `HELD for the proof: ${h.branch} at ${h.head.slice(0, 10)} passed its checks; nothing is merged here.`
    }
  })
  const rows = (): string[] =>
    registry
      .eventsAfter(thread.id, 0)
      .map((r) => r.event)
      .filter((e) => e.type === 'notice' && e.kind === 'gate')
      .map((e) => (e as { message: string }).message)
  const timings: string[] = []
  const land = async (label: string, guards: boolean, name = 'landing'): Promise<{ text: string; ms: number }> => {
    const began = Date.now()
    const before = load()
    guardsOn = guards
    const text = await reviews.mergeBranch(thread, { branch: name, push: false })
    const ms = Date.now() - began
    const line = `${label}: ${secs(ms)} (load ${before} → ${load()})`
    timings.push(line)
    console.log(`TIME  ${line}`)
    console.log(text.split('\n').map((l) => `      ${l}`).join('\n'))
    return { text, ms }
  }
  /** The kept checkout's build info gone: its next typecheck checks everything, as a repo's first landing on a host does. */
  const cool = (): void => {
    const tree = join(trees, readdirSync(trees)[0], 'gate')
    rmSync(join(git(tree, 'rev-parse', '--path-format=absolute', '--git-dir'), 'temp-code-tsc'), { recursive: true, force: true })
  }

  // ── 1. as it was: typecheck alone ──
  const cold = await land('before, cold: typecheck alone', false)
  check('as it was: a cold landing passes on typecheck alone and says nothing of guards', /Typecheck passed on landing/.test(cold.text) && !/guards/i.test(cold.text))
  const warm = await land('before, warm: typecheck alone', false)
  check('as it was: a warm landing passes on typecheck alone', /Typecheck passed on landing/.test(warm.text) && !/guards/i.test(warm.text))

  // ── 2. with the guards beside it ──
  const withWarm = await land('after, warm: typecheck and guards', true)
  check('with guards: the landing passes on both, in one answer', /Typecheck and guards passed on landing/.test(withWarm.text), withWarm.text.split('\n')[0])
  check('the typecheck row says the guards passed beside it; no row claims the gate ran', rows().at(-1) === 'Typecheck passed on landing' && !rows().some((r) => /^Gate /.test(r)))
  cool()
  const withCold = await land('after, cold: typecheck and guards', true)
  check('with guards, cold: passes on both', /Typecheck and guards passed on landing/.test(withCold.text))
  check('every pass was held by the batch at the branch head, and nothing merged', held.length === 4 && held.every((h) => h === head) && git(repo, 'rev-parse', 'master') === base)

  // ── 3. a real red guard: CLAUDE.md over its byte budget ──
  const over = worktree('over-budget', head)
  const claude = join(over, 'CLAUDE.md')
  const original = readFileSync(claude, 'utf8')
  appendFileSync(claude, `\n- **A subject too many** — ${'one more entry that the index has no room for. '.repeat(12)}\n`)
  git(over, 'commit', '-q', '-am', 'over-budget: an entry too many')
  const red = await land('a red guard: typecheck and guards', true, 'over-budget')
  check('a red guard holds the landing by the test\'s name', /^HELD: guards failed on over-budget: scripts\/claudeMdBudget\.test\.ts > /.test(red.text), red.text.split('\n')[0])
  check('the answer quotes the lines that matter and says to fix and call again', /failed tests \(vitest's report\):/.test(red.text) && /call merge_branch again/.test(red.text))
  check('the red row is the gate\'s, failed at guards', rows().at(-1) === 'Gate failed on over-budget, at guards')
  check('a red guard made no hold', held.length === 4)

  // ── 4. fixed: the bytes taken out, it lands ──
  writeFileSync(claude, original)
  git(over, 'commit', '-q', '-am', 'over-budget: the entry taken out')
  const fixed = await land('fixed: typecheck and guards', true, 'over-budget')
  check('fixed, the next call passes both and is held by the batch', /Typecheck and guards passed on over-budget/.test(fixed.text) && held.length === 5)

  console.log('\nTimes:')
  for (const line of timings) console.log(`  ${line}`)
} catch (err) {
  console.error(err)
  failures++
} finally {
  rmSync(root, { recursive: true, force: true })
}
console.log(failures ? `\n${failures} FAILED` : '\nall passed')
process.exit(failures ? 1 : 0)
