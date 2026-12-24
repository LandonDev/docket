/**
 * How long a caller waits for spawn_agent, app_start_thread and send_to_agent.
 *
 * Run: `bun --preload ./scripts/lib/electron-stub.ts scripts/perf/agent-starts-bench.ts [--rounds 10] [--files 6000] [--json]`
 *
 * The real registry and the real tool functions run in this process over an empty database, a scratch git repo and a
 * HOME of their own; no app, no account and no model. Only the harness is a stub, with fixed delays, so two runs of
 * two builds differ by the host's own waits:
 *   boot     BOOT_MS, and BOOT_SLOW_MS for one boot in ten (a harness that starts cold on a busy host)
 *   receipt  RECEIPT_MS from a message's hand-over to the harness saying it took it
 * It also reports when each agent's harness had its brief ("delivered"), so an answer that comes sooner cannot hide
 * work that now ends later.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const arg = (name: string, fallback: number): number => {
  const at = process.argv.indexOf(`--${name}`)
  return at < 0 ? fallback : Number(process.argv[at + 1])
}
const ROUNDS = arg('rounds', 10)
const FILES = arg('files', 6000)
const BATCH = 8
const BOOT_MS = 300
const BOOT_SLOW_MS = 3000
const RECEIPT_MS = 100

const root = realpathSync(mkdtempSync(join(tmpdir(), 'agent-starts-')))
// Before any import that reads it: worktrees, digests and packages go under this HOME, never his.
process.env.HOME = join(root, 'home')
process.env.NODE_ENV = 'test'
mkdirSync(process.env.HOME, { recursive: true })
const repo = join(root, 'repo')

function seedRepo(): void {
  for (let i = 0; i < FILES; i++) {
    const dir = join(repo, 'src', `d${i % 200}`)
    if (i < 200) mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `f${i}.ts`), `export const v${i} = ${i}\n`.repeat(60))
  }
  const git = (...args: string[]): void => void execFileSync('git', ['-C', repo, '-c', 'user.name=bench', '-c', 'user.email=bench@example.com', ...args], { stdio: 'ignore' })
  git('init', '-b', 'main')
  git('add', '-A')
  git('commit', '-m', 'seed')
}

const { BUILT_IN_DRIVERS } = await import('../../src/main/server/drivers')
const { openDb, Store } = await import('../../src/main/server/db')
const { SessionRegistry } = await import('../../src/main/server/sessions')
const { cancelMirrors } = await import('../../src/main/server/mirror')
const { orchSendToAgent, orchSpawnAgent, setOrchestrationRegistry } = await import('../../src/main/server/orchestration')
const { DEFAULT_RULES } = await import('../../src/shared/rules')
const { appStartThread, setAppToolsRegistry } = await import('../../src/main/server/apptools')
type Ctx = import('../../src/main/server/drivers/types').DriverCtx
type Handle = import('../../src/main/server/drivers/types').DriverHandle

let boots = 0
const delivered = new Map<string, number>()
const emits = new Map<string, Ctx['emit']>()
const emptyFolders: string[] = []
BUILT_IN_DRIVERS.claude = {
  ...BUILT_IN_DRIVERS.claude,
  start: async (ctx: Ctx): Promise<Handle> => {
    const id = ctx.session.id
    // The folder is whole before a harness starts in it, whenever the caller was answered.
    if (!existsSync(join(ctx.session.cwd, 'src', 'd199'))) emptyFolders.push(id)
    await sleep(++boots % 10 === 0 ? BOOT_SLOW_MS : BOOT_MS)
    emits.set(id, ctx.emit)
    return {
      send: async (_text, _files, opts) => {
        ctx.emit({ type: 'status', status: 'running' })
        await sleep(RECEIPT_MS)
        if (!delivered.has(id)) delivered.set(id, performance.now())
        if (opts?.steerId) ctx.emit({ type: 'steer', steerId: opts.steerId, state: 'received', how: 'in-turn' })
      },
      interrupt: () => {},
      alive: () => true,
      dispose: async () => {}
    }
  }
}

const db = openDb(join(root, 'bench.db'))
const store = new Store(db)
const registry = new SessionRegistry(store)
setOrchestrationRegistry(registry)
setAppToolsRegistry(registry)

type Row = { answer: number[]; delivered: number[] }
const rows: Record<string, Row> = {}
const row = (name: string): Row => (rows[name] ??= { answer: [], delivered: [] })
const until = async (is: () => boolean, ms = 180_000): Promise<void> => {
  const end = Date.now() + ms
  while (!is()) {
    if (Date.now() > end) throw new Error('the agent never had its message')
    await sleep(2)
  }
}
/** Time a call to its answer, then to the last of its agents having its brief. */
async function timed(name: string, call: () => Promise<string[]>): Promise<string[]> {
  const t0 = performance.now()
  const ids = await call()
  row(name).answer.push(performance.now() - t0)
  await until(() => ids.every((id) => delivered.has(id)))
  row(name).delivered.push(Math.max(...ids.map((id) => delivered.get(id)!)) - t0)
  return ids
}
const idle = async (id: string): Promise<void> => {
  emits.get(id)!({ type: 'status', status: 'idle' })
  await (registry as unknown as { dropHandle(id: string): Promise<void> }).dropHandle(id)
}
const parse = (text: string): { agentId?: string; agents?: { agentId: string }[] } => {
  if (!text.startsWith('{')) throw new Error(text)
  return JSON.parse(text)
}

try {
  seedRepo()
  const workspace = await registry.createWorkspace(repo, 'bench')
  const project = await registry.createProject(workspace.id, 'bench', 'local')
  // Not a chat: a chat that starts a thread pins itself as a master, which is no part of this.
  const parent = await registry.create({ projectId: project.id, provider: 'claude', threadType: 'implementation', title: 'Parent' })
  // His caps are not what is timed.
  registry.setOrchestrationRules(null, { ...DEFAULT_RULES, conduct: { ...DEFAULT_RULES.conduct, maxAgents: 0, maxParallel: 0 } })
  store.setSetting('admission.maxRunning', '64')
  const me = (): typeof parent => registry.get(parent.id)!
  for (let i = 0; i < ROUNDS; i++) {
    // Each round's agents end before the next one's start, so the host's running cap never holds one.
    for (const id of await timed('spawn one, own worktree', async () => [parse(await orchSpawnAgent(me(), { task: `one ${i}` })).agentId!])) await idle(id)
    const [child] = await timed('spawn one, no worktree', async () => [parse(await orchSpawnAgent(me(), { task: `plain ${i}`, useWorktree: false })).agentId!])
    const batch = await timed(`spawn a batch of ${BATCH}`, async () =>
      parse(await orchSpawnAgent(me(), { task: '', agents: Array.from({ length: BATCH }, (_, n) => ({ task: `batch ${i}.${n}` })) })).agents!.map((a) => a.agentId))
    for (const id of batch) await idle(id)
    const [thread] = await timed('start a thread', async () => {
      const started = await appStartThread(registry, me(), { threadType: 'implementation', provider: 'claude', title: `Thread ${i}`, firstMessage: 'go' } as Parameters<typeof appStartThread>[2])
      if (typeof started === 'string') throw new Error(started)
      return [started.threadId]
    })
    await idle(thread!)
    delivered.delete(child!)
    await timed('send to a busy thread', async () => (await orchSendToAgent(me(), child!, `busy ${i}`), [child!]))
    await idle(child!)
    delivered.delete(child!)
    await timed('send to an idle thread', async () => (await orchSendToAgent(me(), child!, `idle ${i}`), [child!]))
    await idle(child!)
  }
  const at = (list: number[], q: number): number => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.ceil(q * list.length) - 1)]!
  const out = Object.entries(rows).map(([name, r]) => ({
    call: name,
    'answer median': Math.round(at(r.answer, 0.5)),
    'answer p90': Math.round(at(r.answer, 0.9)),
    'delivered median': Math.round(at(r.delivered, 0.5)),
    'delivered p90': Math.round(at(r.delivered, 0.9))
  }))
  if (process.argv.includes('--json')) console.log(JSON.stringify(out))
  else {
    console.log(`${ROUNDS} rounds, ${FILES} files, boot ${BOOT_MS} ms (one in ten ${BOOT_SLOW_MS}), receipt ${RECEIPT_MS} ms; milliseconds`)
    console.table(out)
  }
  if (emptyFolders.length) throw new Error(`${emptyFolders.length} harnesses started in a folder that was not whole`)
} finally {
  cancelMirrors()
  await registry.close()
  db.close()
  rmSync(root, { recursive: true, force: true })
}
process.exit(0)
