import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agyModels, isForeignModel, readModels, type AgyModelRead } from './antigravityCatalog'
import { startAgyEngine, type AgyEngine } from './antigravityEngine'

// catalog.jsonl is written to T3 Code's recorded schema of a signed-in agy's
// `configOptions`, not recorded: G8's scrubbed live capture replaces it.
const fake = join(process.cwd(), 'src/main/server/drivers/harness/antigravityFakeAcp.mjs')
const fixture = join(process.cwd(), 'src/main/server/drivers/fixtures/antigravity/1.5.26/catalog.jsonl')

const engines: AgyEngine[] = []
afterEach(async () => {
  for (const e of engines.splice(0)) await e.close()
})

describe('readModels', () => {
  it('chooses each model once for its levels, then the first again, in that order', async () => {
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

    expect(current).toBe('gemini-4-carbon')
    expect(reads).toEqual([
      { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', levels: ['low', 'medium', 'high'], current: 'high' },
      { id: 'gemini-4-argon', name: 'Gemini 4 Argon', levels: ['low', 'medium', 'high'], current: 'high' },
      { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', levels: ['low', 'medium', 'high'], current: 'medium' }
    ])
    const chosen = readFileSync(seen, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { method?: string; params?: { value?: string } })
      .filter((l) => l.method === 'session/set_config_option')
      .map((l) => l.params?.value)
    expect(chosen).toEqual(['gemini-4-argon', 'gemini-3.8-flash', 'gemini-4-carbon'])
    expect(engine.state.options.find((o) => o.id === 'model')?.current).toBe('gemini-4-carbon')
  })
})

describe('agyModels', () => {
  const read = (id: string, name: string, levels = ['low', 'medium', 'high'], current: string | null = 'high'): AgyModelRead => ({ id, name, levels, current })

  it('makes rows with levels on the ladder, lowest first, and agy’s pick as the default', () => {
    const out = agyModels([read('gemini-4-carbon', 'Gemini 4 Carbon', ['high', 'low', 'medium']), read('gemini-3.8-flash', 'Gemini 3.8 Flash', ['high', 'medium', 'low'], 'medium')], 'gemini-3.8-flash')
    expect(out.models).toEqual([
      { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', reasoning: ['low', 'medium', 'high'], defaultReasoning: 'high' },
      { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', reasoning: ['low', 'medium', 'high'], defaultReasoning: 'medium' }
    ])
    expect(out.defaultModel).toBe('gemini-3.8-flash')
    // No context window: agy reports one only inside a turn, and the probe opens none.
    expect(out.models.every((m) => m.context === undefined)).toBe(true)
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
