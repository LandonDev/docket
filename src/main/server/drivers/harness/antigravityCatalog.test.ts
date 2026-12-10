import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agyModels, isForeignModel, readModels, type AgyModelRead } from './antigravityCatalog'
import { startAgyEngine, type AgyEngine } from './antigravityEngine'

// catalog.jsonl is recorded: agy 1.5.26 signed in on the box, 2026-12-09, each
// model chosen in turn (scripts/agy-live/acp-capture.ts --models), scrubbed.
const fake = join(process.cwd(), 'src/main/server/drivers/harness/antigravityFakeAcp.mjs')
const fixture = join(process.cwd(), 'src/main/server/drivers/fixtures/antigravity/1.5.26/catalog.jsonl')

const engines: AgyEngine[] = []
afterEach(async () => {
  for (const e of engines.splice(0)) await e.close()
})

describe('readModels', () => {
  it('reads agy’s pick as it stands, chooses each other model once for its levels, then the pick again', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agy-catalog-'))
    const seen = join(dir, 'seen.jsonl')
    const engine = await startAgyEngine({
      threadId: 'agy-catalog-test',
      cwd: dir,
      binary: process.execPath,
      args: [fake, 'acp'],
      env: { PATH: process.env.PATH, FAKE_AGY_TRANSCRIPT: fixture, FAKE_AGY_SEEN: seen },
      appVersion: '1.0.477',
      nativeId: null,
      session: { mcpServers: [] },
      onUpdate: () => undefined,
      onPermission: async () => null,
      onExit: () => undefined
    })
    engines.push(engine)

    const { reads, current } = await readModels(engine)

    const levels = ['low', 'medium', 'high']
    const extra = [...levels, 'xhigh']
    expect(current).toBe('gemini-4-neon')
    expect(reads).toEqual([
      { id: 'gemini-4-neon', name: 'Gemini 4 Neon', levels: extra, current: 'high' },
      { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', levels, current: 'high' },
      { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', levels: extra, current: 'high' },
      { id: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)', levels: [], current: null },
      { id: 'gemini-pro-orchestrator', name: 'Orchestrator (Carbon)', levels: [], current: null },
      { id: 'gemini-pro-orchestrator-argon', name: 'Orchestrator (Argon)', levels: [], current: null },
      { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', levels, current: 'medium' },
      { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', levels, current: 'medium' }
    ])
    const chosen = readFileSync(seen, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { method?: string; params?: { value?: string } })
      .filter((l) => l.method === 'session/set_config_option')
      .map((l) => l.params?.value)
    expect(chosen).toEqual([...reads.slice(1).map((r) => r.id), 'gemini-4-neon'])
    expect(engine.state.options.find((o) => o.id === 'model')?.current).toBe('gemini-4-neon')

    // what the picker shows of it: agy's Gemini rows, the Claude models it offers kept out
    const { models, foreign } = agyModels(reads, current)
    expect(models.map((m) => [m.id, m.reasoning])).toEqual([
      ['gemini-4-neon', extra],
      ['gemini-4-carbon', levels],
      ['gemini-4-hydrogen', extra],
      ['gemini-pro-orchestrator-neon', []],
      ['gemini-pro-orchestrator', []],
      ['gemini-pro-orchestrator-argon', []]
    ])
    expect(foreign).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5'])
  })
})

describe('agyModels', () => {
  const read = (id: string, name: string, levels = ['low', 'medium', 'high'], current: string | null = 'high'): AgyModelRead => ({ id, name, levels, current })

  it('makes rows with levels on the ladder, lowest first, and agy’s pick as the default', () => {
    const out = agyModels([read('gemini-4-carbon', 'Gemini 4 Carbon', ['high', 'low', 'medium']), read('gemini-3.8-flash', 'Gemini 3.8 Flash', ['high', 'medium', 'low'], 'medium')], 'gemini-3.8-flash')
    expect(out.models).toEqual([
      { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', reasoning: ['low', 'medium', 'high'], defaultReasoning: 'medium', context: 1_048_576 },
      { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', reasoning: ['low', 'medium', 'high'], defaultReasoning: 'medium' }
    ])
    expect(out.defaultModel).toBe('gemini-3.8-flash')
  })

  it('defaults to medium where the model offers it, else agy’s pick', () => {
    const [neon, fast, bare] = agyModels([read('gemini-4-neon', 'Gemini 4 Neon', ['low', 'medium', 'high', 'xhigh'], 'high'), read('gemini-x', 'Gemini X', ['low', 'high'], 'high'), read('gemini-y', 'Gemini Y', ['low', 'high'], null)], null).models
    expect(neon?.defaultReasoning).toBe('medium')
    expect(fast?.defaultReasoning).toBe('high')
    expect(bare?.defaultReasoning).toBeUndefined()
  })

  it('gives the Gemini 4 rows their window before any turn, and no other model one', () => {
    const models = agyModels([read('gemini-4-neon', 'Gemini 4 Neon'), read('gemini-4-hydrogen', 'Gemini 4 Hydrogen'), read('gemini-pro-orchestrator', 'Orchestrator (Carbon)', []), read('gemini-3.8-flash', 'Gemini 3.8 Flash')], null).models
    expect(models.map((m) => m.context)).toEqual([1_048_576, 1_048_576, undefined, undefined])
  })

  it('drops levels off the ladder and a default that is not among them', () => {
    const out = agyModels([read('gemini-x', 'Gemini X', ['none', 'low', 'turbo'], 'turbo')], null)
    expect(out.models[0]).toEqual({ id: 'gemini-x', label: 'Gemini X', reasoning: ['low'] })
    expect(out.defaultModel).toBe('gemini-x')
  })

  it('keeps Claude and GPT through agy out of the rows by default, and names them', () => {
    const reads = [read('gemini-4-carbon', 'Gemini 4 Carbon'), read('claude-sonnet-4-6', 'Claude Sonnet 4.6'), read('gpt-oss-120b', 'GPT-OSS 120B')]
    const hidden = agyModels(reads, 'claude-sonnet-4-6')
    expect(hidden.models.map((m) => m.id)).toEqual(['gemini-4-carbon'])
    expect(hidden.foreign).toEqual(['claude-sonnet-4-6', 'gpt-oss-120b'])
    expect(hidden.defaultModel).toBe('gemini-4-carbon')
    expect(agyModels(reads, null, true).models).toHaveLength(3)
  })

  it('knows another lab’s model by its id or its name', () => {
    expect(isForeignModel('model-x', 'Anthropic Claude')).toBe(true)
    expect(isForeignModel('openai/o4')).toBe(true)
    expect(isForeignModel('gemini-4-argon', 'Gemini 4 Argon')).toBe(false)
  })

  it('has no rows when agy lists no model', () => {
    expect(agyModels([], null)).toEqual({ models: [], defaultModel: '', foreign: [] })
  })
})
