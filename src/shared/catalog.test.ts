import { afterEach, describe, expect, it } from 'vitest'
import {
  CATALOG,
  CURRENT_CLAUDE_MODELS,
  MODE_RUNGS,
  REASONING_LEVELS,
  clampReasoning,
  compareVersions,
  isMetaModel,
  isModeRung,
  modelInfo,
  resolveModel,
  runnableHere,
  runsPersistent,
  setInstalledCodexVersion,
  largeWindowOf,
  offersWiderWindow,
  stepReasoning,
  stepRungs,
  supportsContext1m,
  visibleCatalog
} from './catalog'

describe('resolveModel', () => {
  it('an empty id is the provider default; a known id stays; another provider\'s id routes there', () => {
    expect(resolveModel('claude', '')).toEqual({ provider: 'claude', model: CATALOG.claude.defaultModel })
    expect(CATALOG.claude.defaultModel).toBe('claude-fable-5-1')
    expect(resolveModel('claude', 'claude-opus-5-5')).toEqual({ provider: 'claude', model: 'claude-opus-5-5' })
    expect(resolveModel('claude', 'gpt-6-astra')).toEqual({ provider: 'codex', model: 'gpt-6-astra' })
  })
  it('a bare display slug maps to the catalog id; a real or foreign id passes through untouched', () => {
    expect(resolveModel('claude', 'fable-5.2')).toEqual({ provider: 'claude', model: 'claude-fable-5-2' })
    expect(resolveModel('claude', 'fable-5.1')).toEqual({ provider: 'claude', model: 'claude-fable-5-1' })
    expect(resolveModel('claude', 'opus-5.5')).toEqual({ provider: 'claude', model: 'claude-opus-5-5' })
    expect(resolveModel('claude', 'Sonnet-5.5')).toEqual({ provider: 'claude', model: 'claude-sonnet-5-5' })
    expect(resolveModel('claude', 'haiku-5.5')).toEqual({ provider: 'claude', model: 'claude-haiku-5-5' })
    expect(resolveModel('claude', 'gpt-6.1-sol')).toEqual({ provider: 'codex', model: 'gpt-6.1-sol' })
    expect(resolveModel('codex', 'gpt-6-sol')).toEqual({ provider: 'codex', model: 'gpt-6-sol' })
    expect(resolveModel('claude', 'claude-sonnet-5')).toEqual({ provider: 'claude', model: 'claude-sonnet-5' })
    expect(resolveModel('claude', 'claude-fable-5-1')).toEqual({ provider: 'claude', model: 'claude-fable-5-1' })
    expect(resolveModel('codex', 'gpt-5.5')).toEqual({ provider: 'codex', model: 'gpt-5.5' })
    expect(resolveModel('claude', 'gpt-5.5')).toEqual({ provider: 'codex', model: 'gpt-5.5' })
    expect(resolveModel('claude', 'not-a-model')).toEqual({ provider: 'claude', model: 'not-a-model' })
    expect(resolveModel('codex', '5.5')).toEqual({ provider: 'codex', model: '5.5' })
  })
  it('an id the catalog does not list is kept, never swapped for the default', () => {
    expect(resolveModel('claude', 'claude-opus-9')).toEqual({ provider: 'claude', model: 'claude-opus-9' })
  })
  it('the codex list opens with GPT-6.3 Astra, then GPT-6.2; the Claude list has Sonnet 5.5 and Haiku 5.5, not Sonnet 5', () => {
    expect(CATALOG.codex.models.slice(0, 6).map((m) => m.id)).toEqual(['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-sol', 'gpt-6-sol', 'gpt-6-astra'])
    expect(CATALOG.codex.defaultModel).toBe('gpt-5.6-sol')
    const claude = CATALOG.claude.models.map((m) => m.id)
    expect(claude).toContain('claude-sonnet-5-5')
    expect(claude).toContain('claude-haiku-5-5')
    expect(claude).not.toContain('claude-sonnet-5')
  })
})

describe.each(['gpt-6.2-sol', 'gpt-6.2-astra'])('%s', (id) => {
  it('routes to Codex from another provider and keeps its full reasoning ladder', () => {
    const model = modelInfo('codex', id)!
    expect(model.label).toBe(id === 'gpt-6.2-sol' ? 'GPT-6.2 Sol' : 'GPT-6.2 Astra')
    expect(model.reasoning).toEqual(['low', 'medium', 'high', 'xhigh', 'max', 'ultra'])
    expect(model.defaultReasoning).toBe('medium')
    expect(resolveModel('claude', id)).toEqual({ provider: 'codex', model: id })
    expect(resolveModel('codex', id)).toEqual({ provider: 'codex', model: id })
    expect(model.speedTiers).toBeUndefined()
    expect(model.context).toBeUndefined()
    // 0.163 and 0.164 are refused the 6.2 rows; 0.170.0 runs them.
    expect(model.minCodexVersion).toBe('0.170.0')
  })
})

describe('gpt-6.3-astra', () => {
  it('routes to Codex from another provider with the full ladder, default medium, listed from codex 0.177.0', () => {
    const model = modelInfo('codex', 'gpt-6.3-astra')!
    expect(model.label).toBe('GPT-6.3 Astra')
    expect(model.reasoning).toEqual(['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'])
    expect(model.defaultReasoning).toBe('medium')
    expect(resolveModel('claude', 'gpt-6.3-astra')).toEqual({ provider: 'codex', model: 'gpt-6.3-astra' })
    expect(resolveModel('codex', 'gpt-6.3-astra')).toEqual({ provider: 'codex', model: 'gpt-6.3-astra' })
    expect(model.speedTiers).toBeUndefined()
    expect(model.minCodexVersion).toBe('0.177.0')
  })

  it('names its windows: 272k, and 872k when asked; the spawn tools never offer the large one', () => {
    const model = modelInfo('codex', 'gpt-6.3-astra')!
    expect(model.context).toBe(272_000)
    expect(largeWindowOf('codex', 'gpt-6.3-astra')).toBe(872_000)
    expect(offersWiderWindow('codex', 'gpt-6.3-astra')).toBe(true)
    expect(supportsContext1m('codex', 'gpt-6.3-astra')).toBe(false)
  })

  it('no other row offers a large window, and a CLI below the row runs none', () => {
    for (const p of Object.keys(CATALOG) as (keyof typeof CATALOG)[])
      for (const row of CATALOG[p].models) if (row.id !== 'gpt-6.3-astra') expect(largeWindowOf(p, row.id)).toBeNull()
    expect(offersWiderWindow('codex', 'gpt-6.2-sol')).toBe(false)
    expect(offersWiderWindow('claude', 'claude-fable-5-2')).toBe(true)
    setInstalledCodexVersion('0.176.9')
    expect(largeWindowOf('codex', 'gpt-6.3-astra')).toBeNull()
    setInstalledCodexVersion(null)
  })
})

describe('persistent mode', () => {
  it('is the last rung of the shared ladder and the one mode rung', () => {
    expect(REASONING_LEVELS[REASONING_LEVELS.length - 1]).toBe('persistent')
    expect(REASONING_LEVELS[REASONING_LEVELS.length - 2]).toBe('ultra')
    expect([...MODE_RUNGS]).toEqual(['persistent'])
    expect(isModeRung('persistent')).toBe(true)
    expect(isModeRung('ultra')).toBe(false)
    expect(isModeRung(undefined)).toBe(false)
    expect(stepRungs(REASONING_LEVELS)).toEqual(['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'])
  })

  it('is listed by GPT-6.3 Astra alone, last, and is never a default', () => {
    const rows = Object.values(CATALOG).flatMap((p) => p.models.map((m) => ({ provider: p.id, ...m })))
    expect(rows.filter((m) => m.reasoning.includes('persistent')).map((m) => `${m.provider}:${m.id}`)).toEqual(['codex:gpt-6.3-astra'])
    const astra = modelInfo('codex', 'gpt-6.3-astra')!
    expect(astra.reasoning[astra.reasoning.length - 1]).toBe('persistent')
    expect(rows.filter((m) => isModeRung(m.defaultReasoning))).toEqual([])
  })

  it('a thread moved off a persistent model takes the new model\'s default, never its top rung', () => {
    expect(clampReasoning('codex', 'gpt-6.3-astra', 'persistent')).toBe('persistent')
    expect(clampReasoning('codex', 'gpt-6.2-sol', 'persistent')).toBe('medium')
    expect(clampReasoning('codex', 'gpt-5.5', 'persistent')).toBe(modelInfo('codex', 'gpt-5.5')!.defaultReasoning)
    expect(clampReasoning('claude', 'claude-opus-5-5', 'persistent')).toBe(modelInfo('claude', 'claude-opus-5-5')!.defaultReasoning)
    // No ladder, or a model the catalog does not know: a step is kept as asked, a mode never is.
    expect(clampReasoning('cursor', 'auto', 'persistent')).toBe('medium')
    expect(clampReasoning('cursor', 'auto', 'high')).toBe('high')
    expect(clampReasoning('codex', 'no-such-model', 'persistent')).toBe('medium')
  })

  it('work that runs inside its minutes takes a step: the model default in place of the mode, on the very model that lists it', () => {
    expect(stepReasoning('codex', 'gpt-6.3-astra', 'persistent')).toBe('medium')
    expect(stepReasoning('codex', 'gpt-6.3-astra', 'ultra')).toBe('ultra')
    expect(stepReasoning('codex', 'no-such-model', 'persistent')).toBe('medium')
  })

  it('a thread runs persistent only on a model that lists the rung', () => {
    expect(runsPersistent('codex', 'gpt-6.3-astra', 'persistent')).toBe(true)
    expect(runsPersistent('codex', 'gpt-6.3-astra', 'ultra')).toBe(false)
    expect(runsPersistent('codex', 'gpt-6.2-sol', 'persistent')).toBe(false)
    expect(runsPersistent('claude', 'claude-opus-5-5', 'persistent')).toBe(false)
    expect(runsPersistent('codex', null, 'persistent')).toBe(false)
  })
})

describe('Fable 5.2', () => {
  it('leads the Claude list with a 1M window and high effort, keeping 5.1 and its default', () => {
    expect(CATALOG.claude.models.slice(0, 2).map((m) => m.id)).toEqual(['claude-fable-5-2', 'claude-fable-5-1'])
    const row = modelInfo('claude', 'claude-fable-5-2')!
    expect(row.label).toBe('Fable 5.2')
    expect(row.context).toBe(1_000_000)
    expect(row.defaultReasoning).toBe('high')
    expect(row.reasoning).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
    expect(row.speedTiers).toEqual(modelInfo('claude', 'claude-fable-5-1')!.speedTiers)
    expect(supportsContext1m('claude', row.id)).toBe(true)
    expect(resolveModel('claude', row.id)).toEqual({ provider: 'claude', model: row.id })
    expect(CATALOG.claude.defaultModel).toBe('claude-fable-5-1')
    expect(modelInfo('claude', 'claude-fable-5-1')!.defaultReasoning).toBe('medium')
  })
})

describe('codex version gate', () => {
  afterEach(() => setInstalledCodexVersion(null))

  it('compares dotted versions numerically and ignores a pre-release tag', () => {
    expect(compareVersions('0.162.1', '0.153.4')).toBe(1)
    expect(compareVersions('0.153.4', '0.162.1')).toBe(-1)
    expect(compareVersions('0.162.1', '0.162.1')).toBe(0)
    expect(compareVersions('1.0.0', '0.999.9')).toBe(1)
    expect(compareVersions('0.162.1-alpha.2', '0.162.1')).toBe(0)
    expect(compareVersions('0.162', '0.162.0')).toBe(0)
  })

  it('hides the Sol rows on an old codex, shows them on 0.162.1+, and never hides when the version is unknown', () => {
    const sol = ['gpt-6.1-sol', 'gpt-6-sol']
    const ids = () => visibleCatalog().codex.models.map((m) => m.id)
    expect(ids()).toEqual(expect.arrayContaining(sol))
    expect(visibleCatalog().codex).toBe(CATALOG.codex)
    setInstalledCodexVersion('0.153.4')
    expect(ids()).not.toEqual(expect.arrayContaining(sol))
    expect(ids()).toContain('gpt-5.6-sol')
    expect(modelInfo('codex', 'gpt-6.1-sol')).toBeUndefined()
    expect(modelInfo('codex', 'gpt-5.6-sol')).toBeDefined()
    // Other providers are untouched, same objects.
    expect(visibleCatalog().claude).toBe(CATALOG.claude)
    // An unknown-to-the-catalog request stays as asked rather than being faked as served.
    expect(resolveModel('codex', 'gpt-6.1-sol')).toEqual({ provider: 'codex', model: 'gpt-6.1-sol' })
    setInstalledCodexVersion('0.162.1')
    expect(ids()).toEqual(expect.arrayContaining(sol))
    expect(modelInfo('codex', 'gpt-6-sol')?.minCodexVersion).toBe('0.162.1')
  })

  it('hides GPT-6.3 Astra below codex 0.177.0 and shows it from 0.177.0', () => {
    const ids = () => visibleCatalog().codex.models.map((m) => m.id)
    setInstalledCodexVersion('0.176.9')
    expect(ids()).not.toContain('gpt-6.3-astra')
    expect(ids()).toContain('gpt-6.2-astra')
    expect(modelInfo('codex', 'gpt-6.3-astra')).toBeUndefined()
    setInstalledCodexVersion('0.177.0')
    expect(ids()[0]).toBe('gpt-6.3-astra')
    expect(modelInfo('codex', 'gpt-6.3-astra')?.label).toBe('GPT-6.3 Astra')
  })
})

describe('Meta rows', () => {
  afterEach(() => setInstalledCodexVersion(null))
  const META = ['muse-wonder-1.0', 'muse-spark-1.3']

  it('sit under both harnesses with a native 1M window and the vendor', () => {
    for (const provider of ['claude', 'codex'] as const) {
      for (const id of META) {
        const row = modelInfo(provider, id)!
        expect(row.vendor).toBe('meta')
        expect(row.context).toBe(1_048_576)
        expect(isMetaModel(provider, id)).toBe(true)
      }
      expect(modelInfo(provider, 'muse-wonder-1.0')!.label).toBe('Muse Wonder 1.0')
      expect(modelInfo(provider, 'muse-wonder-1.0')!.defaultReasoning).toBe('high')
      expect(modelInfo(provider, 'muse-spark-1.3')!.label).toBe('Muse Spark 1.3')
      expect(modelInfo(provider, 'muse-spark-1.3')!.defaultReasoning).toBe('medium')
    }
    expect(isMetaModel('claude', 'claude-opus-5-5')).toBe(false)
    expect(isMetaModel('cursor', 'muse-wonder-1.0')).toBe(false)
  })

  it('offer minimal on the codex rows only; the claude rows keep the CLI ladder', () => {
    expect(modelInfo('codex', 'muse-wonder-1.0')!.reasoning).toEqual(['minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
    expect(modelInfo('claude', 'muse-wonder-1.0')!.reasoning).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
  })

  it('never take the 1M suffix, though their window is a million tokens', () => {
    for (const id of META) {
      expect(supportsContext1m('claude', id)).toBe(false)
      expect(supportsContext1m('codex', id)).toBe(false)
    }
    expect(supportsContext1m('claude', 'claude-opus-5-5')).toBe(true)
  })

  it('resolve under the harness asked, and a harness without them goes to the first that has them', () => {
    expect(resolveModel('claude', 'muse-wonder-1.0')).toEqual({ provider: 'claude', model: 'muse-wonder-1.0' })
    expect(resolveModel('codex', 'muse-wonder-1.0')).toEqual({ provider: 'codex', model: 'muse-wonder-1.0' })
    expect(resolveModel('cursor', 'muse-wonder-1.0')).toEqual({ provider: 'claude', model: 'muse-wonder-1.0' })
  })

  it('run on any codex: they name no minimum version', () => {
    setInstalledCodexVersion('0.153.4')
    for (const id of META) expect(runnableHere('codex', modelInfo('codex', id)!)).toBe(true)
    expect(visibleCatalog().codex.models.map((m) => m.id)).toEqual(expect.arrayContaining(META))
  })
})

describe('the current Claude models', () => {
  it('names only rows of the catalog, so the words a thread reads never name a model it cannot start', () => {
    const ids = CATALOG.claude.models.map((m) => m.id)
    for (const id of CURRENT_CLAUDE_MODELS) expect(ids).toContain(id)
  })
})

describe('Opus 5.6 and Sonnet 5.6', () => {
  it('are rows with the window, efforts and default the accounts serve (1M, low to max, medium), each just above its 5.5', () => {
    const ids = CATALOG.claude.models.map((m) => m.id)
    for (const [id, label, older] of [['claude-opus-5-6', 'Opus 5.6', 'claude-opus-5-5'], ['claude-sonnet-5-6', 'Sonnet 5.6', 'claude-sonnet-5-5']] as const) {
      const row = modelInfo('claude', id)!
      expect(row).toMatchObject({ label, context: 1_000_000, defaultReasoning: 'medium' })
      expect(row.reasoning).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
      expect(supportsContext1m('claude', id)).toBe(true)
      expect(ids.indexOf(id)).toBe(ids.indexOf(older) - 1)
    }
  })

  it('makes Opus 5.6 the current Opus beside Fable 5.2', () => {
    expect(CURRENT_CLAUDE_MODELS).toEqual(['claude-fable-5-2', 'claude-opus-5-6'])
  })
})

