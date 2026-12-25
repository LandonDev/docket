import { MASTER_WORD_RULE } from './threadWord'
import { describe, expect, it } from 'vitest'
import { StandingPatchSchema, StandingRulesSchema, ThreadRulesSchema, parseThreadRules, tidyThreadRules } from './rules'
import {
  DEFAULT_STANDING,
  STANDING_HEADING,
  changeLine,
  cleanStanding,
  effectiveStanding,
  fillFromRecipe,
  hasStandingPatch,
  overlayStanding,
  ownAfterEdit,
  patchStanding,
  pickLabel,
  pickWords,
  roleOfStart,
  sameStanding,
  standingBlock,
  standingLine,
  type EffectiveRules,
  type StandingRules
} from './standingRules'

const FABLE = { model: 'claude-fable-5-2', reasoning: 'high', context1m: true } as const
const OPUS = { model: 'claude-opus-5-5', reasoning: 'high', context1m: true } as const
const SOL = { model: 'gpt-6.2-sol', reasoning: 'high' } as const
const HIS: StandingRules = { recipe: { planner: FABLE, implementer: OPUS, computer: SOL }, lines: ['Never use Linear tools.'] }

describe('the defaults', () => {
  it('are the decided ones: Opus 9 and Sol 8 in two rounds, touched tests, no questions, no recipe', () => {
    expect(DEFAULT_STANDING).toEqual({ recipe: {}, review: { opus: 9, sol: 8, rounds: 2 }, tests: 'touched', ask: 'never', lines: [], his: [] })
    expect(effectiveStanding([])).toEqual(DEFAULT_STANDING)
    expect(effectiveStanding([null, undefined])).toEqual(DEFAULT_STANDING)
  })
})

describe('his limit on the run plan', () => {
  it('follows down the chain, is his edit alone, and no field of the master\'s tool names it', () => {
    expect(effectiveStanding([{ askPlan: true }, HIS]).askPlan).toBe(true)
    expect(effectiveStanding([{ askPlan: true }, { askPlan: false }])).toEqual(DEFAULT_STANDING)
    const on = effectiveStanding([{ askPlan: true }])
    expect(sameStanding(DEFAULT_STANDING, on)).toBe(false)
    expect(ownAfterEdit(null, DEFAULT_STANDING, DEFAULT_STANDING, on)).toEqual({ askPlan: true })
    expect(ownAfterEdit({ askPlan: true }, DEFAULT_STANDING, on, DEFAULT_STANDING)).toEqual({ askPlan: false })
    expect(ownAfterEdit({ askPlan: true }, DEFAULT_STANDING, on, { ...on, tests: 'suite' })).toEqual({ askPlan: true, tests: 'suite' })
    expect(StandingPatchSchema.parse({ askPlan: false })).toEqual({})
    expect(patchStanding({ askPlan: true }, { tests: 'suite' })).toEqual({ askPlan: true, tests: 'suite' })
    expect(StandingRulesSchema.parse({ askPlan: true })).toEqual({ askPlan: true })
    // The batch's threads are told nothing of it: it binds the master's plan, not them.
    expect(changeLine(DEFAULT_STANDING, on)).toBe('')
    expect(standingLine(on)).toContain('a run plan waits for his Start')
  })
})

describe('overlay: a master over what stands above it', () => {
  it('a field a master sets wins; the rest follows', () => {
    const eff = overlayStanding(DEFAULT_STANDING, HIS)
    expect(eff.recipe.planner).toEqual(FABLE)
    expect(eff.review).toEqual(DEFAULT_STANDING.review)
    expect(eff.lines).toEqual(['Never use Linear tools.'])
  })

  it('a sub-master inherits its master, overriding per recipe row and per field', () => {
    const sub: StandingRules = { recipe: { implementer: FABLE }, review: { opus: 9, sol: 9, rounds: 1 }, lines: ['Use HeroUI.'] }
    const eff = effectiveStanding([HIS, sub])
    expect(eff.recipe).toEqual({ planner: FABLE, implementer: FABLE, computer: SOL })
    expect(eff.review).toEqual({ opus: 9, sol: 9, rounds: 1 })
    // Lines, once set, replace the inherited list.
    expect(eff.lines).toEqual(['Use HeroUI.'])
    expect(effectiveStanding([HIS, null]).lines).toEqual(['Never use Linear tools.'])
  })
})

describe('cleanStanding', () => {
  it('trims lines, drops empty rows, and is null with nothing set', () => {
    expect(cleanStanding({ lines: ['  a   b ', '', '  '] })).toEqual({ lines: ['a b'] })
    expect(cleanStanding({ recipe: { planner: { model: '  ' } } })).toBeNull()
    expect(cleanStanding({})).toBeNull()
    expect(cleanStanding(null)).toBeNull()
  })

  it('keeps an empty lines list: it overrides inherited lines with none', () => {
    expect(cleanStanding({ lines: [] })).toEqual({ lines: [] })
  })
})

describe('ownAfterEdit: what a save of the form writes', () => {
  const inherited = effectiveStanding([HIS])

  it('nothing changed writes what the row held', () => {
    expect(ownAfterEdit(null, DEFAULT_STANDING, DEFAULT_STANDING, DEFAULT_STANDING)).toBeNull()
    expect(ownAfterEdit(HIS, DEFAULT_STANDING, inherited, inherited)).toEqual(HIS)
  })

  it('a top master keeps what the person changed', () => {
    const edited: EffectiveRules = { ...DEFAULT_STANDING, review: { opus: 9, sol: 8, rounds: 3 }, lines: [' Skip Muse. '] }
    expect(ownAfterEdit(null, DEFAULT_STANDING, DEFAULT_STANDING, edited)).toEqual({ review: { opus: 9, sol: 8, rounds: 3 }, lines: ['Skip Muse.'] })
  })

  it('a sub-master keeps only its own change, and what it set before', () => {
    const edited: EffectiveRules = { ...inherited, tests: 'suite', recipe: { ...inherited.recipe, research: OPUS } }
    expect(ownAfterEdit(null, inherited, inherited, edited)).toEqual({ tests: 'suite', recipe: { research: OPUS } })
    // An override that happens to match the master above stays when another field is saved.
    const own: StandingRules = { tests: 'touched' }
    const opened = effectiveStanding([HIS, own])
    expect(ownAfterEdit(own, inherited, opened, { ...opened, ask: 'interview' })).toEqual({ tests: 'touched', ask: 'interview' })
  })

  it('a field changed back to what stands above follows again; a row cleared is dropped', () => {
    const own: StandingRules = { tests: 'suite', recipe: { implementer: FABLE, research: OPUS } }
    const opened = effectiveStanding([HIS, own])
    const edited: EffectiveRules = { ...opened, tests: 'touched', recipe: { ...opened.recipe, implementer: OPUS, research: undefined } }
    expect(ownAfterEdit(own, inherited, opened, edited)).toBeNull()
  })

  it('a part of the bar he changed goes on the bar as it stands: a score the master set meanwhile stays', () => {
    // Opened on 9, 8, 2; the master then moved Sol to 7; he changes the rounds alone.
    const live: StandingRules = { review: { opus: 9, sol: 7, rounds: 2 } }
    const edited: EffectiveRules = { ...DEFAULT_STANDING, review: { opus: 9, sol: 8, rounds: 3 } }
    expect(ownAfterEdit(live, DEFAULT_STANDING, DEFAULT_STANDING, edited)).toEqual({ review: { opus: 9, sol: 7, rounds: 3 } })
  })

  it('keeps what the master itself set while the form was open', () => {
    // The form opened on the defaults; the master then set a recipe; the person saves a new test scope.
    const live: StandingRules = { recipe: { implementer: OPUS } }
    expect(ownAfterEdit(live, DEFAULT_STANDING, DEFAULT_STANDING, { ...DEFAULT_STANDING, tests: 'suite' })).toEqual({ recipe: { implementer: OPUS }, tests: 'suite' })
  })
})

describe('patchStanding: batch_rules in words', () => {
  it('sets a row, keeps the others, and null clears', () => {
    const one = patchStanding(null, { recipe: { planner: FABLE, implementer: OPUS } })
    expect(one).toEqual({ recipe: { planner: FABLE, implementer: OPUS } })
    const two = patchStanding(one, { recipe: { implementer: null, research: OPUS } })
    expect(two).toEqual({ recipe: { planner: FABLE, research: OPUS } })
    expect(patchStanding(two, { recipe: null })).toBeNull()
  })

  it('a partial review bar fills from what stands', () => {
    expect(patchStanding(null, { review: { rounds: 3 } })).toEqual({ review: { opus: 9, sol: 8, rounds: 3 } })
    expect(patchStanding({ review: { opus: 7.25, sol: 7.25, rounds: 2 } }, { review: { opus: 9 } })).toEqual({ review: { opus: 9, sol: 7.25, rounds: 2 } })
    expect(patchStanding({ review: { opus: 7, sol: 7, rounds: 2 } }, { review: null })).toBeNull()
  })

  it('sets tests, ask and the lines, each alone', () => {
    expect(patchStanding(null, { tests: 'suite' })).toEqual({ tests: 'suite' })
    expect(patchStanding({ tests: 'suite' }, { ask: 'interview' })).toEqual({ tests: 'suite', ask: 'interview' })
    expect(patchStanding({ lines: ['a'] }, { lines: ['b', 'c'] })).toEqual({ lines: ['b', 'c'] })
    expect(patchStanding({ lines: ['a'], tests: 'suite' }, { lines: null, tests: null })).toBeNull()
  })

  it('knows a call that names no standing field', () => {
    expect(hasStandingPatch({})).toBe(false)
    expect(hasStandingPatch({ lines: null })).toBe(true)
    expect(hasStandingPatch({ review: { rounds: 1 } })).toBe(true)
  })
})

describe('the recipe', () => {
  it('reads the row by thread type, or the one the call names', () => {
    expect(roleOfStart('planning')).toBe('planner')
    expect(roleOfStart('project-plan')).toBe('planner')
    expect(roleOfStart('implementation')).toBe('implementer')
    expect(roleOfStart('research')).toBe('research')
    expect(roleOfStart('prototype')).toBe('prototype')
    expect(roleOfStart('chat')).toBeNull()
    expect(roleOfStart('chat', 'computer')).toBe('computer')
    expect(roleOfStart('implementation', 'prototype')).toBe('prototype')
  })

  it('a call that names no model takes the row whole', () => {
    const r = fillFromRecipe({ provider: 'claude' }, OPUS, 'implementer')
    expect(r).toEqual({ call: { provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', context1m: true }, filled: true, differs: null })
  })

  it("takes the row's provider when it names one", () => {
    const r = fillFromRecipe({ provider: 'claude' }, { provider: 'cursor', model: 'gpt-5.6-sol', reasoning: 'high' }, 'computer')
    expect(r.call).toEqual({ provider: 'cursor', model: 'gpt-5.6-sol', reasoning: 'high' })
  })

  it("a call that names the row's model takes what it left out", () => {
    const r = fillFromRecipe({ provider: 'claude', model: 'claude-opus-5-5' }, OPUS, 'implementer')
    expect(r.call).toEqual({ provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', context1m: true })
    expect(r.filled).toBe(true)
    expect(r.differs).toBeNull()
  })

  it('a call that names another model runs as called and says so', () => {
    const call = { provider: 'claude', model: 'claude-fable-5-2', reasoning: 'max' } as const
    const r = fillFromRecipe(call, OPUS, 'implementer')
    expect(r.call).toBe(call)
    expect(r.filled).toBe(false)
    expect(r.differs).toBe("started as called on claude-fable-5-2; the master's recipe for implementer is claude-opus-5-5 high 1M")
  })

  it('a call that names another effort or window keeps it and says so', () => {
    const r = fillFromRecipe({ provider: 'claude', reasoning: 'max', context1m: false }, OPUS, 'implementer')
    expect(r.call).toEqual({ provider: 'claude', model: 'claude-opus-5-5', reasoning: 'max', context1m: false })
    expect(r.differs).toBe("started as called with effort max and no 1M window; the master's recipe for implementer is claude-opus-5-5 high 1M")
  })

  it('no row, or no role, changes nothing', () => {
    const call = { provider: 'claude' } as const
    expect(fillFromRecipe(call, undefined, 'implementer')).toEqual({ call, filled: false, differs: null })
    expect(fillFromRecipe(call, OPUS, null)).toEqual({ call, filled: false, differs: null })
  })

  it('reads a row by its ids for a tool and by its labels for a person', () => {
    expect(pickWords(OPUS)).toBe('claude-opus-5-5 high 1M')
    expect(pickWords(SOL)).toBe('gpt-6.2-sol high')
    expect(pickLabel(OPUS)).toBe('Opus 5.5 High 1M')
    expect(pickLabel(SOL)).toBe('GPT-6.2 Sol High')
    expect(pickLabel({ model: 'some-new-model', reasoning: 'xhigh' })).toBe('some-new-model Extra high')
  })
})

describe('the block a thread reads', () => {
  it('names each rule, then his lines as written', () => {
    const block = standingBlock(effectiveStanding([HIS]))
    expect(block.startsWith(`${STANDING_HEADING}\n\n`)).toBe(true)
    expect(block).toContain("never copy them into a brief")
    expect(block).toContain("- Models for a thread or subagent you start, where your tools offer the row's model: planner claude-fable-5-2 high 1M; implementer claude-opus-5-5 high 1M; mac and computer use gpt-6.2-sol high. Name another only when your brief does; never start a thread only to match a row.")
    expect(block).toContain('- Reviews (/council, /sol-loop), review_request and reviewer agents: none unless the person, a standing rule, your brief, another thread or a skill you follow asks for one. If so: pass when each reviewer it has reaches its score, Opus 9 and Sol 8; stop after 2 rounds and say what is left in your final message.')
    expect(block).toContain('- Tests: run the ones you wrote or touched, not the whole suite.')
    expect(block).toContain('- Questions: ask the person no questions; make the choice you would have asked about and record it with note_decision.')
    expect(block.trimEnd().endsWith('- Never use Linear tools.')).toBe(true)
  })

  it('with nothing set still carries the defaults, and no models line', () => {
    const block = standingBlock(DEFAULT_STANDING)
    expect(block).not.toContain('Models')
    expect(block).toContain('pass when each reviewer it has reaches its score, Opus 9 and Sol 8; stop after 2 rounds')
  })

  it('says each other setting in its own words', () => {
    const block = standingBlock({ ...DEFAULT_STANDING, review: { opus: 7.25, sol: 7.25, rounds: 1 }, tests: 'suite', ask: 'interview' })
    expect(block).toContain('pass when each reviewer it has reaches its score, Opus 7.25 and Sol 7.25; stop after 1 round and')
    expect(block).toContain('- Tests: run the whole suite before you land.')
    expect(block).toContain('- Questions: ask the person when a choice is theirs to make.')
    expect(standingBlock({ ...DEFAULT_STANDING, review: { opus: 9, sol: 8, rounds: 0 } })).toContain('- Reviews (/council, /sol-loop) or any other review: skip them')
  })

  it('tells a Work thread nothing of reviews or tests', () => {
    const block = standingBlock(effectiveStanding([HIS]), { work: true })
    expect(block).not.toContain('Reviews')
    expect(block).not.toContain('Tests')
    expect(block).toContain('Questions')
    expect(block).toContain('An act that is held still goes to the outbox.')
    expect(standingBlock(effectiveStanding([HIS]))).not.toContain('outbox')
    expect(block).toContain('Models')
  })

  it('every review line opens with the words the review skills read it by', () => {
    for (const n of [0, 1, 2]) expect(standingBlock({ ...DEFAULT_STANDING, review: { opus: 9, sol: 8, rounds: n } })).toContain('\n- Reviews (/council, /sol-loop)')
  })

  it('stays small: the defaults under 800 bytes, his full recipe under 1,200', () => {
    expect(Buffer.byteLength(standingBlock(DEFAULT_STANDING))).toBeLessThan(800)
    expect(Buffer.byteLength(standingBlock(effectiveStanding([HIS])))).toBeLessThan(1200)
  })

  it("tells a batch thread itself, after the rules, that its master's messages come in their tag and are orders", () => {
    const block = standingBlock(effectiveStanding([HIS]), { batch: true })
    expect(block.endsWith(`- Never use Linear tools.\n\n${MASTER_WORD_RULE}`)).toBe(true)
    // A subagent hears from its parent, not the master: no such line.
    expect(standingBlock(effectiveStanding([HIS]))).not.toContain(MASTER_WORD_RULE)
    expect(Buffer.byteLength(standingBlock(DEFAULT_STANDING, { batch: true }))).toBeLessThan(1100)
  })
})

describe('the line a running thread hears', () => {
  const before = effectiveStanding([HIS])

  it('is empty when nothing changed', () => {
    expect(changeLine(before, effectiveStanding([HIS]))).toBe('')
  })

  it('names only what changed, as it now reads', () => {
    const after = { ...before, review: { opus: 9, sol: 8, rounds: 3 } }
    const line = changeLine(before, after)
    expect(line).toBe("<master-rules>\nThe master's standing rules changed. From here on:\n- Reviews (/council, /sol-loop), review_request and reviewer agents: none unless the person, a standing rule, your brief, another thread or a skill you follow asks for one. If so: pass when each reviewer it has reaches its score, Opus 9 and Sol 8; stop after 3 rounds and say what is left in your final message.\n</master-rules>")
  })

  it('names a new line and a dropped one', () => {
    const line = changeLine(before, { ...before, lines: ['Skip Muse in council.'] })
    expect(line).toContain('- Skip Muse in council.')
    expect(line).toContain('- No longer a rule: "Never use Linear tools."')
    expect(line).not.toContain('Reviews')
  })

  it('a changed recipe is read whole, so a role it no longer names has no row', () => {
    const line = changeLine(before, { ...before, recipe: { planner: before.recipe.planner } })
    expect(line).toContain('- Models, the whole list now, for a thread or subagent you start')
    expect(line).toContain('planner claude-fable-5-2 high 1M.')
    expect(line).not.toContain('implementer')
  })

  it('a row that changes only its provider is a change, and the row names it', () => {
    const a = { ...DEFAULT_STANDING, recipe: { research: { provider: 'claude', model: 'muse-wonder-1.0', reasoning: 'high' } } } as EffectiveRules
    const b = { ...DEFAULT_STANDING, recipe: { research: { provider: 'codex', model: 'muse-wonder-1.0', reasoning: 'high' } } } as EffectiveRules
    expect(sameStanding(a, b)).toBe(false)
    expect(changeLine(a, b)).toContain('research muse-wonder-1.0 (provider codex) high')
    // An id no provider here lists (one a host's live catalog knows): its provider is said too.
    expect(pickWords({ provider: 'muse', model: 'muse-next', reasoning: 'high' })).toBe('muse-next (provider muse) high')
    expect(pickWords({ model: 'muse-next' })).toBe('muse-next')
    expect(pickWords({ provider: 'claude', model: 'claude-opus-5-5' })).toBe('claude-opus-5-5')
    expect(pickLabel({ provider: 'codex', model: 'muse-wonder-1.0', reasoning: 'high' })).toBe('Muse Wonder 1.0 (Codex) High')
  })

  it('says when the recipe went away', () => {
    expect(changeLine(before, { ...before, recipe: {} })).toContain('- Models: the master names none now; pick by your brief.')
  })

  it('a change a Work thread is not told about is no line for it', () => {
    expect(changeLine(before, { ...before, tests: 'suite' }, { work: true })).toBe('')
  })

  it('a thread that heard none hears them all', () => {
    const line = changeLine(null, before)
    expect(line).toContain("You are in a master thread's batch.")
    expect(line).toContain('- Tests: run the ones you wrote or touched')
    expect(line).toContain('- Never use Linear tools.')
  })
})

describe('the read-back line', () => {
  it('says the rules as a person reads them', () => {
    expect(standingLine(effectiveStanding([HIS]))).toBe('planner Fable 5.2 High 1M, implementer Opus 5.5 High 1M, mac and computer use GPT-6.2 Sol High · review Opus 9 and Sol 8, 2 rounds · touched tests · asks nothing · 1 line')
    expect(standingLine({ ...DEFAULT_STANDING, review: { opus: 9, sol: 8, rounds: 0 }, tests: 'suite', ask: 'interview' })).toBe('no model recipe · no reviews · the whole suite · may ask')
  })
})

describe('sameStanding', () => {
  it('compares by value', () => {
    expect(sameStanding(effectiveStanding([HIS]), effectiveStanding([{ ...HIS }]))).toBe(true)
    expect(sameStanding(effectiveStanding([HIS]), DEFAULT_STANDING)).toBe(false)
  })
})

describe('the schemas', () => {
  it('take the stored shape and bound it', () => {
    expect(StandingRulesSchema.safeParse(HIS).success).toBe(true)
    expect(StandingRulesSchema.safeParse({ review: { opus: 11, sol: 8, rounds: 2 } }).success).toBe(false)
    expect(StandingRulesSchema.safeParse({ review: { opus: 9, sol: 8, rounds: 21 } }).success).toBe(false)
    expect(StandingRulesSchema.safeParse({ lines: Array.from({ length: 25 }, () => 'x') }).success).toBe(false)
    expect(StandingRulesSchema.safeParse({ recipe: { planner: { model: '' } } }).success).toBe(false)
  })

  it('take a patch with nulls', () => {
    expect(StandingPatchSchema.safeParse({ recipe: { planner: null }, review: { rounds: 3 }, lines: null }).success).toBe(true)
    expect(StandingPatchSchema.safeParse({ tests: 'some' }).success).toBe(false)
  })

  it('a thread tune with only standing rules is kept; an empty one is not', () => {
    expect(ThreadRulesSchema.safeParse({ standing: HIS }).success).toBe(true)
    expect(parseThreadRules(JSON.stringify({ standing: HIS }))).toEqual({ standing: HIS })
    expect(parseThreadRules(JSON.stringify({ standing: {} }))).toBeNull()
    expect(tidyThreadRules({ instructions: 'x', standing: { lines: ['  '] } })).toEqual({ instructions: 'x', standing: { lines: [] } })
    expect(tidyThreadRules({ conduct: {}, instructions: ' ' })).toBeNull()
  })
})

describe('a kind of review in the standing rule (shared/reviewBook.ts)', () => {
  it('keeps a named kind and a start at rest, and drops empty ones', () => {
    expect(cleanStanding({ review: { opus: 9, sol: 8, rounds: 2, recipe: ' Screens ', start: 'rest' } })).toEqual({ review: { opus: 9, sol: 8, rounds: 2, recipe: 'Screens', start: 'rest' } })
    expect(cleanStanding({ review: { opus: 9, sol: 8, rounds: 2, recipe: ' ', start: 'asked' } })).toEqual({ review: { opus: 9, sol: 8, rounds: 2 } })
  })

  it('batch_rules sets a kind and lets it follow again with null, the scores kept', () => {
    const set = patchStanding(null, { review: { recipe: 'Screens', start: 'rest' } })
    expect(set).toEqual({ review: { opus: 9, sol: 8, rounds: 2, recipe: 'Screens', start: 'rest' } })
    expect(patchStanding(set, { review: { opus: 10 } })).toEqual({ review: { opus: 10, sol: 8, rounds: 2, recipe: 'Screens', start: 'rest' } })
    expect(patchStanding(set, { review: { recipe: null, start: null } })).toEqual({ review: { opus: 9, sol: 8, rounds: 2 } })
    expect(StandingPatchSchema.safeParse({ review: { recipe: null, start: 'rest' } }).success).toBe(true)
    expect(StandingRulesSchema.safeParse({ review: { opus: 9, sol: 8, rounds: 2, start: 'later' } }).success).toBe(false)
  })

  it('a kind he changed in the form is a change; one he left stays as the row held it', () => {
    const edited: EffectiveRules = { ...DEFAULT_STANDING, review: { ...DEFAULT_STANDING.review, recipe: 'Screens' } }
    expect(ownAfterEdit(null, DEFAULT_STANDING, DEFAULT_STANDING, edited)).toEqual({ review: { opus: 9, sol: 8, rounds: 2, recipe: 'Screens' } })
    const live: StandingRules = { review: { opus: 9, sol: 8, rounds: 2, recipe: 'Council' } }
    const scored: EffectiveRules = { ...DEFAULT_STANDING, review: { opus: 9, sol: 8, rounds: 3 } }
    expect(ownAfterEdit(live, DEFAULT_STANDING, DEFAULT_STANDING, scored)).toEqual({ review: { opus: 9, sol: 8, rounds: 3, recipe: 'Council' } })
  })

  it('tells a thread the kind after the words the review skills read by, and the line names it', () => {
    const rules: EffectiveRules = { ...DEFAULT_STANDING, review: { ...DEFAULT_STANDING.review, recipe: 'Screens' } }
    expect(standingBlock(rules)).toContain('\n- Reviews (/council, /sol-loop), review_request and reviewer agents: none unless the person, a standing rule, your brief, another thread or a skill you follow asks for one. If so: the kind of review is Screens; pass when')
    expect(standingLine(rules)).toContain('review Screens, Opus 9 and Sol 8, 2 rounds')
    expect(changeLine(DEFAULT_STANDING, rules)).toContain('the kind of review is Screens')
  })
})
