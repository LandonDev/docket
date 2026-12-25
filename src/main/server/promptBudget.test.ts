import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { beforeHere } from './playbook/facts'
import { FACT_IDS } from '@shared/playbook/facts'
import { withRepoInstructions } from './drivers/claude'
import { formatRepoInstructions, setOneKindSource } from './work/oneKind'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { SessionMeta } from '@shared/events'
import { z } from 'zod'
import { PROMPT_BUDGET, type PromptPart } from '@shared/promptBudget'
import { DS_ADDON_MAX, DS_COMMAND_MAX, DS_DOCS_MAX, DS_LABEL_MAX, DS_NAME_MAX, DS_PATH_MAX, DS_SIZES_MAX, DS_THEMES_MAX, type DesignSystem } from '@shared/designSystem'
import { BATCH_INDEX_MAX, batchContext } from './batchContext'
import { batchNow, type SisterReadDeps } from './sister/reads'
import { HeadStarts } from './sister/headStart'
import { sisterPrompt } from './sister/prompt'
import { sisterServer } from './sister/tools'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import { storeWorkspaceKeys } from './workspaceKeys'
import { DEFAULT_RULES } from '@shared/rules'
import { chatSpawnPrompt, implementerSpawnPrompt, MASTER_MECHANICS, masterMechanicsFor, orchestratorMcp, orchestratorPrompt, planningSpawnPrompt, prototypeSpawnPrompt, researchSpawnPrompt, setOrchestrationRegistry } from './orchestration'
import { appToolsMcp, setAppBridge, setAppToolsRegistry } from './apptools'
import { systemPromptMechanics, threadPreamble } from './threads'
import { HOUSE_PREAMBLE } from './projectPreamble'
import { bareBrief, jobBrief, roleWords, subBrief } from './eta/brief'
import { cancelMirrors } from './mirror'
import { SKILL_NOTES_LINE } from './slash'
import { notesAfterCompaction } from './notesPrompts'
import { boundNotes, NOTES_AFTER_COMPACTION_MAX } from '@shared/notes'
import { firstGrant } from '../../../scripts/lib/firstGrant'
import { listedTools } from '../../../scripts/app-mcp-bridge.mjs'
import { loadClaudeSdk } from './claudeSdk'
import { CHAPTERS } from '@shared/playbook/chapters'
import { browserHooks } from './browser/hooks'
import { browserTools } from './browser/tools'
import { browserBridgeList } from './browser/bridgeTools'
import { FAR_WORDS } from './browser/remote'
import { serverToolList } from './servers/tools'
import { SERVERS_GUIDE, serversLine } from './servers/toolShapes'

vi.mock('./drivers', () => ({ BUILT_IN_DRIVERS: {} }))

/**
 * The parts of every prompt the host writes, measured from the real code
 * and held to src/shared/promptBudget.ts. A window that the fixed overhead
 * fills thrashes (docs/agents/prompt-overhead.md); these keep the host's
 * share from growing unnoticed. A failure prints the whole table.
 */

let root: string
let db: ReturnType<typeof openDb>
let registry: SessionRegistry
const measured = new Map<PromptPart, number>()
/** A tool as an MCP server lists it. A request carries it whole unless it is marked for tool search (addons/exposure.ts `deferredTool`). */
type Listed = { name: string; inputSchema?: unknown; _meta?: Record<string, unknown> }
const loaded = (t: Listed): boolean => t._meta?.['anthropic/alwaysLoad'] !== false
/** The app's and the orchestrator's tools by thread kind: the names a request carries whole, and the ones found by search. */
const loadedNames = new Map<string, string[]>()
let spawnSchema: unknown
/** The bridge parts' widest variant, named in the table. */
const widest = new Map<PromptPart, string>()
/** The same parts with a saved rules row, which prints the Routing table. */
const withRouting = new Map<PromptPart, number>()
const withPlaybook = new Map<PromptPart, number>()
/** The same with a design system at every cap the setting allows: the longest words a workspace can add. */
const atCaps = new Map<PromptPart, number>()
const FULLEST: DesignSystem = {
  name: 'N'.repeat(DS_NAME_MAX),
  docs: Array.from({ length: DS_DOCS_MAX }, (_, i) => `${i}${'p'.repeat(DS_PATH_MAX - 1)}`),
  addon: 'a'.repeat(DS_ADDON_MAX),
  preview: 'c'.repeat(DS_COMMAND_MAX),
  sizes: Array.from({ length: DS_SIZES_MAX }, (_, i) => ({ name: `${i}${'s'.repeat(DS_LABEL_MAX - 1)}`, width: 3840, height: 2400 })),
  themes: Array.from({ length: DS_THEMES_MAX }, (_, i) => ({ name: `${i}${'t'.repeat(DS_LABEL_MAX - 1)}`, scheme: 'dark' as const }))
}
/** The first messages with a workspace's design system set, as this repo's would be. */
const withDesign = new Map<PromptPart, number>()
const DESIGN: DesignSystem = {
  name: 'Kobra on Base UI',
  docs: ['docs/DESIGN.md', 'src/renderer/src/components/README.md'],
  addon: 'kobra',
  preview: 'bun run ui:preview',
  sizes: [
    { name: 'Desktop', width: 1280, height: 800 },
    { name: 'Phone', width: 390, height: 844 }
  ],
  themes: [
    { name: 'Light', scheme: 'light' },
    { name: 'Dark', scheme: 'dark' }
  ]
}
const bytes = (text: string): number => Buffer.byteLength(text)

beforeAll(async () => {
  await loadClaudeSdk()
  root = await mkdtemp(join(tmpdir(), 'tc-prompt-budget-'))
  db = openDb(join(root, 'test.db'))
  registry = new SessionRegistry(new Store(db))
  setOrchestrationRegistry(registry)
  setAppToolsRegistry(registry)
  const ws = join(root, 'repo')
  await mkdir(ws)
  const store = (registry as unknown as { store: Store }).store
  registry.awayKeyOf = storeWorkspaceKeys(store, 'env_test', () => [])
  store.insertWorkspace({ id: 'ws1', name: 'repo', path: ws, git: false, createdAt: 1 })
  store.insertProject({ id: 'p1', workspaceId: 'ws1', name: 'app', mode: 'local', branch: null, cwd: ws, archived: false, createdAt: 1 })

  const make = async (over: Partial<Parameters<SessionRegistry['create']>[0]>): Promise<SessionMeta> =>
    registry.create({ projectId: 'p1', provider: 'claude', ...over } as Parameters<SessionRegistry['create']>[0])
  const chat = await make({ threadType: 'chat' })
  const planning = await make({ threadType: 'planning' })
  const impl = await make({ threadType: 'implementation' })
  const orch = await make({ threadType: 'orchestration' })
  const research = await make({ threadType: 'research' })
  const master = await make({ threadType: 'chat', master: true })
  const child = await make({ threadType: 'implementation', parentId: impl.id })
  const codexImpl = await make({ provider: 'codex', model: 'gpt-6.1-sol', threadType: 'implementation' })
  const codexChat = await make({ provider: 'codex', model: 'gpt-6.1-sol', threadType: 'chat' })
  const proto = await make({ threadType: 'prototype' })
  const codexProto = await make({ provider: 'codex', model: 'gpt-6.1-sol', threadType: 'prototype' })

  measured.set('claude.chat', bytes(chatSpawnPrompt(chat)))
  measured.set('claude.planning', bytes(planningSpawnPrompt(planning)))
  measured.set('claude.implementation', bytes(implementerSpawnPrompt(impl)))
  measured.set('claude.orchestration', bytes(orchestratorPrompt(orch)))
  measured.set('claude.research', bytes(researchSpawnPrompt(research)))
  measured.set('claude.prototype', bytes(prototypeSpawnPrompt(proto)))
  measured.set('claude.master', bytes(chatSpawnPrompt(registry.get(master.id)!)))
  measured.set('claude.subagent', bytes(implementerSpawnPrompt(child)))
  ;(registry as unknown as { away: { on: () => boolean } | null }).away = { on: () => true }
  measured.set('claude.implementation.away', bytes(implementerSpawnPrompt(impl)))
  ;(registry as unknown as { away: unknown }).away = null

  // The app MCP server as a claude implementation thread lists it: every tool, and the ones a request carries whole
  // (a tool marked `anthropic/alwaysLoad: false` rides by name until tool search loads it).
  const listed = async (server: { connect: (t: InstanceType<typeof InMemoryTransport>) => Promise<void> }): Promise<Listed[]> => {
    const [a, b] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'budget', version: '0' })
    await Promise.all([server.connect(a), client.connect(b)])
    const { tools } = await client.listTools()
    await client.close()
    return tools as Listed[]
  }
  const implTools = await listed(appToolsMcp(impl).instance)
  measured.set('claude.appTools', bytes(JSON.stringify(implTools)))
  const resources = implTools.filter(({ name }) => ['resources_list', 'resource_file', 'resource_read'].includes(name))
  expect(resources).toHaveLength(3)
  expect(resources.some(loaded)).toBe(false)
  measured.set('resources.tools', bytes(JSON.stringify(resources)))
  const board = implTools.filter(({ name }) => name === 'board_edit')
  expect(board).toHaveLength(1)
  expect(board.some(loaded)).toBe(false)
  measured.set('board.tool', bytes(JSON.stringify(board)))
  const pictures = implTools.filter(({ name }) => name === 'pictures_edit')
  expect(pictures.some(loaded)).toBe(false)
  measured.set('pictures.tool', bytes(JSON.stringify(pictures)))
  measured.set('claude.appTools.loaded', bytes(JSON.stringify(implTools.filter(loaded))))
  measured.set('claude.appTools.loaded.front', bytes(JSON.stringify((await listed(appToolsMcp(chat).instance)).filter(loaded))))
  const orchTools = await listed(orchestratorMcp(impl).instance)
  measured.set('claude.orchestratorTools.loaded', bytes(JSON.stringify(orchTools.filter(loaded))))
  loadedNames.set('impl', implTools.filter(loaded).map((t) => t.name))
  loadedNames.set('implDeferred', implTools.filter((t) => !loaded(t)).map((t) => t.name))
  loadedNames.set('front', (await listed(appToolsMcp(chat).instance)).filter(loaded).map((t) => t.name))
  loadedNames.set('orchDeferred', orchTools.filter((t) => !loaded(t)).map((t) => t.name))
  spawnSchema = orchTools.find((t) => t.name === 'spawn_agent')?.inputSchema
  // The same server as a master lists it: its batch's tools, needs_you, plan_threads and playbook, every one loaded.
  measured.set('claude.appTools.master', bytes(JSON.stringify(await listed(appToolsMcp(registry.get(master.id)!).instance))))
  // The master's block (the playbook's core and Away's report line), held to what the block before it weighed; each chapter, read whole when opened.
  measured.set('playbook.core', bytes(MASTER_MECHANICS))
  measured.set('playbook.chapter', Math.max(...CHAPTERS.map((c) => bytes(c.text))))

  const before = firstGrant(false)
  const granted = firstGrant(true)
  const combined = firstGrant(true, true)
  expect(combined.deferred).toBe(165)
  expect(combined.bridge).toBe(granted.bridge)
  measured.set('grant.bytesPerName', Math.ceil(combined.claudeNames / combined.deferred))
  expect([before.deferred, granted.deferred]).toEqual([0, 140])
  measured.set('grant.claudeNames', granted.claudeNames)
  measured.set('grant.bridge', Math.max(granted.bridge - before.bridge, granted.master - before.master))
  // The browser's tools, listed as the app server lists them where pages open (a Mac or PC with Docket's window).
  const host = { refusal: () => null, engine: () => Promise.reject(new Error('not here')) }
  const browserListed = browserTools(impl, () => null, host).map((t) => ({ name: t.name, description: t.description, inputSchema: z.toJSONSchema(z.object(t.inputSchema as z.ZodRawShape)) }))
  measured.set('browser.tools', bytes(JSON.stringify(browserListed)))
  // The same eight as the app bridge lists them to a Codex, Muse or Antigravity thread, with the note for pages on another computer.
  measured.set('bridge.browserTools', bytes(JSON.stringify(browserBridgeList(false, FAR_WORDS.onComputer('N'.repeat(40))))))
  void browserHooks
  // The server tools (servers/tools.ts): one list, which Claude defers behind tool search and a bridge pays on every request.
  measured.set('servers.tools', bytes(JSON.stringify(serverToolList())))
  measured.set('servers.line', Math.max(bytes(serversLine(true)), bytes(serversLine(false))))
  measured.set('servers.guide', bytes(SERVERS_GUIDE))

  // One kind of thread: a project thread of the kind carries its repo's instruction files and their headings, nothing
  // else; with none in its checkout, nothing at all.
  {
    const row = { id: 'kind', scope: 'code' as const, linkFrom: { host: 'h', workspaceId: 'j', by: 'thread', projectSector: 'cosmic' } }
    let born: string | null = formatRepoInstructions([])
    setOneKindSource({ kind: (id) => id === 'kind', instructions: () => born })
    const appended = (): number => bytes((withRepoInstructions({}, row).systemPrompt as { append?: string } | undefined)?.append ?? '')
    expect(appended()).toBe(0)
    const file = 'Run the tests.'
    born = formatRepoInstructions([{ path: 'CLAUDE.md', text: file }, { path: '.claude/CLAUDE.md', text: file }])
    measured.set('oneKind.standing', appended() - 2 * bytes(file))
    setOneKindSource({ kind: () => false, instructions: () => null })
  }

  // Every list the bridge ships (listedTools' flags), each part the widest of its variants: Work and marked threads list less.
  // `ask`: agy's threads list ask_user_question too (apptools.ts asksThroughBridge).
  for (const mac of [false, true])
    for (const ask of [false, true])
    for (const linked of [false, true])
      for (const [kind, master, mayPin, prototype, reviewer] of [
        ['plain', false, false, false, false],
        ['prototype', false, false, true, false],
        ['reviewer', false, false, false, true],
        ['master', true, false, false, false],
        ['mayPin', false, true, false, false]
      ] as const)
        for (const [work, marked] of [[false, false], [true, false], [false, true]] as const) {
          const part = `bridge.tools${master || mayPin ? '.master' : ''}${mac ? '.macAndAddons' : ''}` as PromptPart
          const n = bytes(JSON.stringify(listedTools(mac ? 'token' : '', mac, work, linked, master, marked, prototype, mayPin, reviewer, ask)))
          if (n >= (measured.get(part) ?? 0)) {
            measured.set(part, n)
            widest.set(part, [kind, linked && 'linked', work && 'work', marked && 'marked', ask && 'ask'].filter(Boolean).join(' '))
          }
        }

  // A build's first message with the brief at its fullest (eta/brief.ts): no estimator runs here, so the bare
  // brief it carries is swapped for the one with every clause.
  const fullest = (text: string): number => {
    expect(text).toContain(bareBrief(false))
    return bytes(text.replace(bareBrief(false), jobBrief({ reviews: true, work: { middle: 141, low: 115, high: 1118 }, round: 12, fixes: 17, landing: 14, rounds: 2, ahead: 16, level: { said: 60, took: 135 } })))
  }
  measured.set('firstMessage.codex.implementation', fullest(threadPreamble(codexImpl) ?? ''))
  measured.set('firstMessage.claude.implementation', fullest(threadPreamble(impl) ?? ''))
  measured.set('message.skillNotesLine', bytes(SKILL_NOTES_LINE))
  // The notes block after a compaction at its fullest: notes far past the bound, the file under a long path.
  const longNotes = `## Decisions\n\n${Array.from({ length: 4000 }, (_, i) => `- decision ${i}: what was chosen and why`).join('\n')}\n\n## State\n\n${'s'.repeat(90_000)}`
  measured.set('afterCompaction.notes', bytes(notesAfterCompaction(boundNotes(longNotes, NOTES_AFTER_COMPACTION_MAX, `/${'d'.repeat(180)}/notes.md`))))
  measured.set('firstMessage.subagentBrief', bytes(subBrief({ parent: 1440, past: { role: roleWords('orchestrator'), middle: 1440, low: 1440, high: 1440 } })))
  measured.set('firstMessage.codex.chat', bytes(threadPreamble(codexChat) ?? ''))
  measured.set('firstMessage.codex.prototype', bytes(threadPreamble(codexProto) ?? ''))
  // A Codex or Muse master reads its block once, in its first message, after its type's words (sessions.ts).
  const codexMaster = registry.get((await make({ provider: 'codex', model: 'gpt-6.1-sol', threadType: 'chat', master: true })).id)!
  measured.set('firstMessage.codex.master', bytes(`${threadPreamble(codexMaster) ?? ''}\n\n${masterMechanicsFor(codexMaster)}`))
  measured.set('firstMessage.housePreamble', bytes(HOUSE_PREAMBLE))
  // The batch block at its fullest: every row it may name, each title past its cap, a master on another computer.
  const mate = (i: number): SessionMeta => ({ ...impl, id: `thread-id-${String(i).padStart(2, '0')}`, masterId: 'master-id-00', title: 'W'.repeat(200), threadType: 'project-plan', status: 'watching', updatedAt: 1 })
  const batch = await batchContext({ reader: mate(0), master: null, masterHost: 'env_abcdefghijklmnopqrstuv', threads: Array.from({ length: BATCH_INDEX_MAX + 4 }, (_, i) => mate(i)), reach: () => 'words' })
  expect(batch?.match(/app_read_thread thread-id/g)).toHaveLength(BATCH_INDEX_MAX)
  measured.set('firstMessage.batchContext', bytes(batch ?? ''))
  // A master's sister (docs/agents/sister.md): her whole system prompt with a title at its widest, her tool server's
  // tools/list, and the block ahead of each question with a batch far past what it may name.
  measured.set('sister.prompt', bytes(sisterPrompt({ title: 'W'.repeat(200) })))
  {
    const sisterDeps = sisterBudgetDeps(impl)
    const [sa, sb] = InMemoryTransport.createLinkedPair()
    const sisterClient = new Client({ name: 'budget-sister', version: '0' })
    await Promise.all([sisterServer(sisterDeps, () => impl, async () => { throw new Error('unused') }).instance.connect(sa), sisterClient.connect(sb)])
    measured.set('sister.tools', bytes(JSON.stringify((await sisterClient.listTools()).tools)))
    await sisterClient.close()
    // What he and the master last said, every message, reply, decision and entry far past its cap.
    const long = 'word '.repeat(2_000)
    const heads = new HeadStarts({
      store: {
        readRows: async (_id, o) => Array.from({ length: o.limit }, (_, i) => ({ sessionId: 'm', seq: 100 - i, ts: (100 - i) * 60_000, event: { type: 'user-text', text: long } })),
        logSaid: (_id, after) => ({ kind: 'said', at: (after ?? 200 * 60_000) + 1, text: long }),
        eventAt: () => null
      },
      notes: () => `## Goal\n\n${long}\n\n## Decisions\n\n${Array.from({ length: 80 }, (_, i) => `${i} ${long}`).join('\n')}\n\n## State\n\nNow\n\n${long}`
    })
    measured.set('message.sisterHeadStart', bytes((await heads.of('s', 'm'))!.text))
    measured.set('firstMessage.sisterNow', bytes(await batchNow(sisterDeps, { ...impl, title: 'W'.repeat(200) })))
  }
  withDesign.set('firstMessage.codex.implementation', fullest(threadPreamble(codexImpl, { designSystem: DESIGN }) ?? ''))
  withDesign.set('firstMessage.codex.prototype', bytes(threadPreamble(codexProto, { designSystem: DESIGN }) ?? ''))
  atCaps.set('firstMessage.codex.implementation', fullest(threadPreamble(codexImpl, { designSystem: FULLEST }) ?? ''))
  atCaps.set('firstMessage.codex.prototype', bytes(threadPreamble(codexProto, { designSystem: FULLEST }) ?? ''))

  // agy reaches the app tools over the bridge: its system-prompt append and first message as a live thread has them.
  setAppBridge({ port: 1, scriptPath: '/bridge.mjs', command: 'node', env: {} })
  const agy = { provider: 'antigravity' as const, model: 'gemini-4-carbon' }
  const agyImpl = await make({ ...agy, threadType: 'implementation' })
  const agyMaster = await make({ ...agy, threadType: 'chat', master: true })
  measured.set('antigravity.implementation', bytes(systemPromptMechanics(agyImpl) ?? ''))
  measured.set('antigravity.master', bytes(systemPromptMechanics(registry.get(agyMaster.id)!) ?? ''))
  measured.set('firstMessage.antigravity.implementation', bytes(threadPreamble(agyImpl) ?? ''))
  ;(registry as unknown as { away: { on: () => boolean } | null }).away = { on: () => true }
  measured.set('antigravity.implementation.away', bytes(systemPromptMechanics(agyImpl) ?? ''))
  ;(registry as unknown as { away: unknown }).away = null
  setAppBridge(null)

  // Saved rules put his Routing table into every claude spawner's mechanics: the parts that carry it stay inside their budgets.
  registry.setOrchestrationRules(null, DEFAULT_RULES)
  withRouting.set('claude.chat', bytes(chatSpawnPrompt(chat)))
  withRouting.set('claude.implementation', bytes(implementerSpawnPrompt(impl)))
  withRouting.set('claude.master', bytes(chatSpawnPrompt(registry.get(master.id)!)))
  // The facts block at its fullest: eight long facts, every one past what fits.
  measured.set('firstMessage.playbookFacts', bytes(beforeHere(FACT_IDS.map((id) => ({ id, text: `${'Counted from past batches here, with the number behind it. '.repeat(4)}${id}`, cases: 99, days: 60 })))))
  // His playbook full past its share, everywhere and here: a master reads at most MASTER_SHARE of it, with the table too.
  const full = (n: number) => ({ recipe: { planner: { model: 'claude-fable-5-2', reasoning: 'high' as const, context1m: true }, implementer: { model: 'claude-opus-5-5', reasoning: 'high' as const, context1m: true } }, review: { opus: 9, sol: 0, rounds: 10 }, lines: Array.from({ length: 30 }, (_, i) => ({ id: `l${n}${i}`, text: `${'His way of working, said once. '.repeat(10)}${n}${i}`, reach: 'batch' as const, addedAt: 1 })) })
  registry.setPlaybook(null, full(1))
  registry.setPlaybook('ws1', full(2))
  withPlaybook.set('claude.master', bytes(chatSpawnPrompt(registry.get(master.id)!)))
  setAppBridge({ port: 1, scriptPath: '/bridge.mjs', command: 'node', env: {} })
  withPlaybook.set('antigravity.master', bytes(systemPromptMechanics(registry.get(agyMaster.id)!) ?? ''))
  setAppBridge(null)
  registry.setPlaybook(null, null)
  registry.setPlaybook('ws1', null)
  registry.setOrchestrationRules(null, null)
})

afterAll(async () => {
  await registry.close()
  cancelMirrors()
  db.close()
  await rm(root, { recursive: true, force: true })
})

function table(): string {
  const rows = [...measured.entries()].map(([part, n]) => {
    const budget = PROMPT_BUDGET[part]
    return `${n > budget ? 'OVER' : '    '}  ${part.padEnd(36)} ${String(n).padStart(7)} of ${String(budget).padStart(7)}${widest.has(part) ? `  (${widest.get(part)})` : ''}`
  })
  return ['The host-written prompt parts, in bytes (src/shared/promptBudget.ts):', ...rows].join('\n')
}

describe('prompt budgets', () => {
  it('measures every budgeted part', () => {
    expect([...measured.keys()].sort()).toEqual(Object.keys(PROMPT_BUDGET).sort())
  })

  it('keeps every part inside its budget', () => {
    const over = [...measured.entries()].filter(([part, n]) => n > PROMPT_BUDGET[part])
    // PROMPT_BUDGET_TABLE=1 prints the table on a green run too, for docs/agents/prompt-overhead.md.
    if (over.length || process.env.PROMPT_BUDGET_TABLE) console.log(table())
    expect(over.map(([part]) => part), `${table()}\n\nRaising a budget is a reviewed one-line change with a reason; trimming the text is usually the answer.`).toEqual([])
  })

  it('carries whole only the tools most threads call: a build thread finds the rest by search, a chat keeps them', () => {
    const rare = ['app_start_thread', 'html_preview', 'html_render']
    // Nothing is taken away: every tool is still listed to the thread, by name.
    expect([...loadedNames.get('impl')!, ...loadedNames.get('implDeferred')!]).toEqual(expect.arrayContaining([...rare, 'merge_branch', 'update_notes', 'post_status', 'note_decision', 'app_list_threads', 'app_read_thread']))
    expect(loadedNames.get('implDeferred')).toEqual(expect.arrayContaining(rare))
    expect(loadedNames.get('impl')).toEqual(expect.arrayContaining(['merge_branch', 'update_notes', 'post_status', 'note_decision', 'app_list_threads', 'app_read_thread']))
    // A chat answers him with pages and hands work off: its three stay loaded.
    expect(loadedNames.get('front')).toEqual(expect.arrayContaining(rare))
    expect(loadedNames.get('orchDeferred')).toEqual(['answer_agent', 'list_hosts'])
    expect(measured.get('claude.appTools.loaded.front')! - measured.get('claude.appTools.loaded')!).toBeGreaterThan(5_000)
  })

  it("says a spawn batch entry's fields once: the entry repeats no description of the single spawn's", () => {
    const schema = spawnSchema as { properties: Record<string, { description?: string; items?: { properties: Record<string, { description?: string; type?: string; enum?: string[] }> } }> }
    const entry = schema.properties.agents.items!.properties
    for (const field of ['provider', 'model', 'reasoning', 'agentType', 'context1m', 'useWorktree', 'title']) {
      expect(schema.properties[field].description, field).toBeTruthy()
      expect(entry[field], field).toBeDefined()
      expect(entry[field].description, field).toBeUndefined()
    }
    // The same fields and the same choices as the single spawn's.
    expect(entry.reasoning.enum).toEqual((schema.properties.reasoning as { enum?: string[] }).enum)
    expect(entry.task.description).toBeTruthy()
  })

  it("lists the batch's tools to a master and a chat that may pin itself alone, report_findings to a reviewer alone", () => {
    const names = (master: boolean, mayPin = false, reviewer = false): string[] => listedTools('', false, false, true, master, false, false, mayPin, reviewer).map((t: { name: string }) => t.name)
    const batch = ['batch_gate', 'deploy_watch', 'batch_rules', 'adopt_thread', 'archive_threads']
    expect(names(false).filter((n) => batch.includes(n) || n === 'report_findings')).toEqual([])
    expect(names(true).filter((n) => batch.includes(n))).toEqual(batch)
    expect(names(false, true).filter((n) => batch.includes(n))).toEqual(batch)
    expect(names(false, false, true)).toContain('report_findings')
    // A plain thread's list sits well under a master's: what it no longer carries.
    expect(measured.get('bridge.tools.master')! - measured.get('bridge.tools')!).toBeGreaterThan(5_000)
  })

  it('keeps the first messages inside their budgets with a design system set', () => {
    for (const [part, n] of withDesign) expect(n, `${part} with a design system: ${n} of ${PROMPT_BUDGET[part]}`).toBeLessThanOrEqual(PROMPT_BUDGET[part])
    expect(withDesign.get('firstMessage.codex.implementation')).toBeGreaterThan(measured.get('firstMessage.codex.implementation')!)
  })

  it('keeps the first messages inside their budgets with a design system at every cap', () => {
    for (const [part, n] of atCaps) expect(n, `${part} with the fullest design system: ${n} of ${PROMPT_BUDGET[part]}`).toBeLessThanOrEqual(PROMPT_BUDGET[part])
  })

  it('keeps the parts that carry a saved Routing table inside their budgets', () => {
    for (const [part, n] of withRouting) expect(n, `${part} with Routing`).toBeLessThanOrEqual(PROMPT_BUDGET[part])
    for (const [part, n] of withPlaybook) expect(n, `${part} with his playbook full`).toBeLessThanOrEqual(PROMPT_BUDGET[part])
    // His page reaches a master: the full one reads more than an empty one, and an empty one adds nothing.
    expect(withPlaybook.get('claude.master')).toBeGreaterThan(withRouting.get('claude.master')!)
    expect(withRouting.get('claude.implementation')).toBeGreaterThan(measured.get('claude.implementation')!)
  })
})

/** A batch of 200 threads, every title and line at its widest: what the sister's block may never pass. */
function sisterBudgetDeps(master: SessionMeta): SisterReadDeps {
  const ids = Array.from({ length: 200 }, (_, i) => `thread-id-${String(i).padStart(3, '0')}`)
  const long = 'W'.repeat(400)
  return {
    session: () => master,
    children: () => [],
    subagents: () => [],
    board: async () => ({
      children: [],
      digests: Object.fromEntries(ids.map((id) => [id, { state: long, question: long }])),
      state: {
        masterId: master.id, rules: {} as never, steps: [], landed: [], pending: ids, held: [], blocked: null, finishedAt: null,
        children: ids.map((id) => ({ sessionId: id, environmentId: 'env', title: long, status: 'running', threadType: 'implementation', provider: 'claude', model: 'claude-opus-5-5' })),
        needs: Array.from({ length: 5 }, (_, i) => ({ id: String(i), title: long, at: 0 }))
      },
      status: { line: long, at: 0, movedAt: 0, stale: false }
    }),
    log: async () => ({ entries: [], before: null }),
    reach: async () => 'words',
    digest: () => '',
    search: async () => ({ hits: [], truncated: false }),
    now: () => 0
  }
}
