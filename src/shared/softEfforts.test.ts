import { describe, expect, it } from 'vitest'
import { HOST_FEATURES, PERSISTENT_FEATURE } from './capabilities'
import { ThreadDefaultsSchema } from './defaults'
import { PlanSettingsSchema } from './plans'
import { DEFAULT_RULES, OrchestrationRulesSchema, parseRules } from './rules'
import { softEffortFields, softEfforts, softRequest, withoutModes } from './softEfforts'

describe('an effort word another build wrote', () => {
  it('a rung this build does not know is read as none given, not as a frame to refuse', () => {
    const raw = { id: '1', method: 'session.send', params: { sessionId: 's', text: 'go', reasoning: 'eternal' } }
    expect(softRequest(raw)).toEqual({ id: '1', method: 'session.send', params: { sessionId: 's', text: 'go' } })
    // A known one, persistent among them, is left as it is: the very same frame.
    const known = { id: '1', method: 'session.send', params: { sessionId: 's', text: 'go', reasoning: 'persistent' } }
    expect(softRequest(known)).toBe(known)
    expect(softRequest({ id: '1', method: 'x' })).toEqual({ id: '1', method: 'x' })
    expect(softRequest('nope')).toBe('nope')
    // Only the params' own field: nothing below is walked.
    const deep = { id: '1', method: 'x', params: { items: [{ reasoning: 'eternal' }] } }
    expect(softRequest(deep)).toBe(deep)
    expect(softEffortFields({ reasoning: null, model: 'm' })).toEqual({ reasoning: null, model: 'm' })
  })

  it('a saved set keeps everything but the word: rules, defaults and plan settings still parse', () => {
    const rules = {
      ...DEFAULT_RULES,
      models: { 'codex:gpt-9': { approved: true, minReasoning: 'low', maxReasoning: 'eternal' } },
      routing: [{ id: 'r', task: 'long runs', provider: 'codex', model: 'gpt-9', reasoning: 'eternal', enabled: true }]
    }
    expect(OrchestrationRulesSchema.safeParse(rules).success).toBe(false)
    const read = parseRules(JSON.stringify(rules))!
    expect(read.models['codex:gpt-9']).toEqual({ approved: true, minReasoning: 'low' })
    expect(read.routing[0]).toMatchObject({ id: 'r', reasoning: 'medium' })
    expect(ThreadDefaultsSchema.parse(softEfforts({ provider: 'codex', model: 'gpt-9', reasoning: 'eternal', permission: 'auto' }))).toMatchObject({ reasoning: 'medium', permission: 'auto' })
    expect(PlanSettingsSchema.parse(softEfforts({ implementReasoning: 'eternal' })).implementReasoning).toBe('')
    expect(PlanSettingsSchema.parse(softEfforts({ implementReasoning: '' })).implementReasoning).toBe('')
    // Nothing unknown: the same object.
    expect(softEfforts(DEFAULT_RULES)).toBe(DEFAULT_RULES)
  })

  it("a ladder keeps its known rungs, so a newer host's row costs its provider nothing", () => {
    const provider = { id: 'codex', models: [{ id: 'gpt-9', reasoning: ['low', 'high', 'eternal'], defaultReasoning: 'eternal' }, { id: 'gpt-8', reasoning: ['low'] }] }
    expect(softEfforts(provider)).toEqual({ id: 'codex', models: [{ id: 'gpt-9', reasoning: ['low', 'high'] }, { id: 'gpt-8', reasoning: ['low'] }] })
  })
})

describe('what goes to a computer that does not know persistent', () => {
  it('every host of this build says it knows the word', () => {
    expect(PERSISTENT_FEATURE).toBe('effort.persistent')
    expect(HOST_FEATURES).toContain(PERSISTENT_FEATURE)
  })

  it('a catalog and a saved set go without the rung, the rest whole', () => {
    const catalog = { codex: { id: 'codex', models: [{ id: 'gpt-6.3-astra', reasoning: ['low', 'ultra', 'persistent'], defaultReasoning: 'medium' }, { id: 'gpt-6.2-sol', reasoning: ['low', 'ultra'] }] } }
    expect(withoutModes(catalog)).toEqual({ codex: { id: 'codex', models: [{ id: 'gpt-6.3-astra', reasoning: ['low', 'ultra'], defaultReasoning: 'medium' }, { id: 'gpt-6.2-sol', reasoning: ['low', 'ultra'] }] } })
    const rules = { ...DEFAULT_RULES, models: { 'codex:gpt-6.3-astra': { approved: true, maxReasoning: 'persistent' } }, routing: [{ id: 'r', task: 't', provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'persistent', enabled: true }] }
    const sent = withoutModes(rules)
    expect(sent.models['codex:gpt-6.3-astra']).toEqual({ approved: true })
    expect(sent.routing[0]).toEqual({ id: 'r', task: 't', provider: 'codex', model: 'gpt-6.3-astra', enabled: true })
    // What an older build's schema would have refused now parses there.
    expect(JSON.stringify(sent)).not.toContain('persistent')
    expect(withoutModes({ provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'persistent', permission: 'auto' })).toEqual({ provider: 'codex', model: 'gpt-6.3-astra', permission: 'auto' })
    // With no mode in it, the same object.
    expect(withoutModes(DEFAULT_RULES)).toBe(DEFAULT_RULES)
  })
})
