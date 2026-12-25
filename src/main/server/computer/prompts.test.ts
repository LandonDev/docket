import { afterEach, describe, expect, it } from 'vitest'
import { TOOL_SHAPES, WORDS_SHAPES } from '@shared/computer/descriptions'
import {
  CONFIRM_WORDS,
  COMPUTER_TIERS,
  MECHANICS_MAX,
  mechanicsFacts,
  modelFamily,
  provenanceOf,
  renderComputerMechanics,
  setComputerWordsOverride,
  wordsFor
} from './prompts'

const every = WORDS_SHAPES.flatMap((shape) =>
  TOOL_SHAPES.flatMap((tools) =>
    // claude searches for its four in-process tools; the bridge (Codex, Muse) lists computer_result as well
    [true, false].flatMap((search) => (['person', 'thread'] as const).map((provenance) => ({ shape, tools, search, provenance, held: !search })))
  )
)

afterEach(() => setComputerWordsOverride(null))

describe('COMPUTER_MECHANICS', () => {
  it('names the tools it offers, within the budget, in every shape, search and provenance', () => {
    for (const o of every) {
      const text = renderComputerMechanics(o)
      expect(text.length, JSON.stringify(o)).toBeLessThanOrEqual(MECHANICS_MAX)
      expect(text).toMatch(/^## Computer use\n/)
      for (const name of ['computer_apps', 'computer_observe', 'computer_batch']) expect(text).toContain(name)
      if (o.tools === 'act') expect(text).toContain('computer_act')
      else expect(text).toContain('computer_left_click to computer_save_as')
      expect(text).toContain(COMPUTER_TIERS)
    }
  })

  it('counts the tools the thread gets: four in process, five with computer_result on the bridge', () => {
    for (const o of every) {
      const text = renderComputerMechanics(o)
      if (o.held) expect(text, JSON.stringify(o)).toContain('computer_result')
      else expect(text, JSON.stringify(o)).not.toContain('computer_result')
      if (o.tools !== 'act') continue
      expect(text, JSON.stringify(o)).toContain(o.held ? 'Five app tools' : 'Four app tools')
    }
  })

  it('tells only claude to load the tools with tool search', () => {
    expect(renderComputerMechanics({ shape: 'anthropic', tools: 'act', search: true, provenance: 'person' })).toContain('tool search (query "computer")')
    expect(renderComputerMechanics({ shape: 'anthropic', tools: 'act', search: false, provenance: 'person' })).not.toContain('tool search')
  })

  it('reads the provenance line by who started the thread', () => {
    expect(provenanceOf({ parentId: null, startedBy: null })).toBe('person')
    expect(provenanceOf({ parentId: 'p', startedBy: null })).toBe('thread')
    expect(provenanceOf({ parentId: null, startedBy: 'm' })).toBe('thread')
    const person = renderComputerMechanics({ shape: 'cua', tools: 'act', search: false, provenance: 'person' })
    const thread = renderComputerMechanics({ shape: 'cua', tools: 'act', search: false, provenance: 'thread' })
    expect(person).toContain("Only the person's own messages pre-approve")
    expect(thread).toContain('it pre-approves nothing')
    expect(thread).toContain('<user-steer>')
  })

  it('names every kind of the policy in the confirm fact', () => {
    for (const shape of WORDS_SHAPES) for (const word of CONFIRM_WORDS) expect(mechanicsFacts(shape).confirm, word).toContain(word)
  })

})

describe('wordsFor', () => {
  it('reads the model’s maker, whichever harness runs it', () => {
    expect(modelFamily('claude', 'claude-opus-5-5')).toBe('anthropic')
    expect(modelFamily('codex', 'gpt-6.1-sol')).toBe('openai')
    expect(modelFamily('claude', 'muse-wonder-1.0')).toBe('meta')
    expect(modelFamily('codex', 'muse-spark-1.3')).toBe('meta')
    expect(modelFamily('muse', 'muse-wonder-full-1.0')).toBe('meta')
    expect(modelFamily('cursor', 'composer-2.5')).toBeNull()
  })

  it('gives each family its shipped words, and anthropic with the four tools to one the tables lack', () => {
    expect(wordsFor({ provider: 'claude', model: 'claude-opus-5-5' }).shape).toBe('cua')
    expect(wordsFor({ provider: 'codex', model: 'gpt-6.1-sol' }).shape).toBe('cua')
    expect(wordsFor({ provider: 'claude', model: 'muse-wonder-1.0' }).shape).toBe('anthropic')
    expect(wordsFor({ provider: 'cursor', model: 'composer-2.5' })).toEqual({ shape: 'anthropic', tools: 'act' })
  })

})

describe("COMPUTER_MECHANICS on a Windows PC (§29.5)", () => {
  const o = { shape: 'anthropic' as const, tools: 'act' as const, search: false, provenance: 'person' as const }
  it("says PC where the tools act on a Windows PC, and keeps the Mac's words otherwise", () => {
    const pc = renderComputerMechanics({ ...o, platform: 'windows' })
    expect(pc).toContain('This thread runs on a Windows PC.')
    expect(pc).not.toMatch(/\bMac\b/)
    // the confirmations policy's off-limits line and the examples name Windows' own things
    expect(pc).toContain("Windows' password, consent and sign-in prompts are off limits")
    expect(pc).not.toMatch(/macOS|TextEdit|xcrun|`defaults`/)
    expect(renderComputerMechanics({ ...o, platform: 'mac' })).toContain('This thread runs on a Mac.')
  })
})
