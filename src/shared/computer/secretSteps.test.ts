import { describe, expect, it } from 'vitest'
import { errorLine } from './errorWords'
import { maskedTexts, mayQuoteText, plannedSteps, settledSteps, startSteps, type WordsBook } from './historyWords'
import type { ComputerAction, ElementBrief, StepResult } from './protocol'
import { ComputerActInputSchema, ComputerBatchInputSchema, formatStepLine, heldBackText, holdsTextBack, isSecretStep, perVerbTools, wireAction } from './tools'
import { actionWords, computerApprovalInput, type TitleContext } from './words'

/**
 * No typed secret in a line, a card or a record (docs/computer-protocol.md "No secret in a record"): a step the
 * thread marks `secret`, a step that failed and a step into a password field say their text's length alone.
 */

const TOKEN = 'dvc_9f8e7d6c5b4a3f2e1d0c'
const lines: Record<number, string> = { 3: 'text field "Device token"', 12: 'password "Password"', 20: 'text field "Code"' }
const book: WordsBook = { brief: (i): ElementBrief | null => (lines[i] ? { index: i, line: lines[i] } : null), path: () => [] }
const ctx = { app: 'LifeOS', book }
const type = (extra: object = {}): ComputerAction => ({ action: 'type', element: 3, text: TOKEN, ...extra }) as ComputerAction
const ok = (element?: ElementBrief): StepResult => ({ index: 0, action: 'type', status: 'ok', tier: 'ax', effect: 'changed', ...(element ? { element } : {}) }) as StepResult
const failed: StepResult = { index: 0, action: 'type', status: 'failed', error: { kind: 'focus_moved', message: 'another element has the focus', reason: 'unplanned' } }

describe('step lines', () => {
  it('a failed step never repeats its text (case 19: a device token came back in the failure)', () => {
    const line = formatStepLine(failed, type())
    expect(line).not.toContain(TOKEN)
    expect(line).not.toContain('dvc_')
    expect(line).toContain(heldBackText(TOKEN))
    expect(line.startsWith('type ‹24 characters› into [3]')).toBe(true)
  })

  it('a step marked secret holds its text back even when it went in', () => {
    const line = formatStepLine(ok({ index: 3, line: lines[3] }), type({ secret: true }))
    expect(line).not.toContain(TOKEN)
    expect(line).toContain('‹24 characters›')
  })

  it('a step into a password field holds its text back', () => {
    expect(formatStepLine(ok({ index: 12, line: lines[12] }), type({ element: 12 }))).not.toContain(TOKEN)
  })

  it('an element with no line (a bench or an older record) is no password field and breaks no line', () => {
    const lineless = { index: 3 } as unknown as ElementBrief
    expect(holdsTextBack(type(), ok(lineless))).toBe(false)
    expect(formatStepLine(ok(lineless), type())).toContain(JSON.stringify(TOKEN))
  })

  it('a plain step that went in still says its text', () => {
    expect(formatStepLine(ok({ index: 3, line: lines[3] }), type())).toContain(JSON.stringify(TOKEN))
    expect(holdsTextBack(type(), ok())).toBe(false)
  })

  it('set_value and select_text follow the same rule', () => {
    const set = { action: 'set_value', element: 3, value: TOKEN } as ComputerAction
    expect(formatStepLine({ ...failed, action: 'set_value' }, set)).not.toContain(TOKEN)
    const select = { action: 'select_text', element: 3, text: TOKEN } as ComputerAction
    expect(formatStepLine({ ...failed, action: 'select_text' }, select)).not.toContain(TOKEN)
  })
})

describe('error lines', () => {
  it('a text that was not found is not repeated', () => {
    const select = { action: 'select_text', element: 3, text: TOKEN } as ComputerAction
    expect(errorLine({ kind: 'text_not_found', message: 'm', element: 3 }, { action: select, step: true })).not.toContain(TOKEN)
  })

  it('a field that took part of the text does not read it back', () => {
    const set = { action: 'set_value', element: 3, value: TOKEN } as ComputerAction
    const line = errorLine({ kind: 'value_not_taken', message: 'm', element: 3, value: `x${TOKEN}` }, { action: set, step: true })
    expect(line).not.toContain(TOKEN)
    // a value of the field's own still reads as it is
    expect(errorLine({ kind: 'value_not_taken', message: 'm', element: 3, value: 'Medium' }, { action: { action: 'set_value', element: 3, value: 'Large' } as ComputerAction, step: true })).toContain('"Medium"')
    expect(errorLine({ kind: 'value_not_taken', message: 'm', element: 3, value: 'Medium' }, { action: { ...set, secret: true } as ComputerAction, step: true })).not.toContain('Medium')
  })
})

describe('cards and words', () => {
  const title: TitleContext = { appName: 'LifeOS', window: 'Sign in', element: (i) => (lines[i] ? { index: i, line: lines[i] } : null) }
  it('a secret step says its length on the card', () => {
    expect(actionWords(type({ secret: true }), title)).toBe('type 24 characters into text field "Device token"')
    expect(JSON.stringify(computerApprovalInput('computer_act', { app: 'LifeOS', ...type({ secret: true }) } as Parameters<typeof computerApprovalInput>[1], title, null))).not.toContain(TOKEN)
    expect(actionWords(type(), title)).toContain(JSON.stringify(TOKEN))
  })
})

describe('the journal', () => {
  it('a secret step is never quoted and is held back from the kept read', () => {
    expect(mayQuoteText([type({ secret: true })], 0, book)).toBe(false)
    expect(maskedTexts('computer_act', { app: 'LifeOS', ...type({ secret: true }) }, ctx)).toEqual([TOKEN])
  })

  it("a text step's start holds its text back, and only a step that went in says it", () => {
    const args = { app: 'LifeOS', ...type() }
    const planned = plannedSteps('computer_act', args, ctx)
    expect(JSON.stringify(startSteps(planned))).not.toContain(TOKEN)
    expect(JSON.stringify(settledSteps({ tool: 'computer_act', args, ctx, planned, results: [failed] }))).not.toContain(TOKEN)
    expect(JSON.stringify(settledSteps({ tool: 'computer_act', args, ctx, planned, results: [ok({ index: 3, line: lines[3] })] }))).toContain(TOKEN)
  })
})

describe('the tool fields', () => {
  it('secret goes on a text step, and comes off before the service', () => {
    expect(ComputerActInputSchema.safeParse({ app: 'LifeOS', ...type({ secret: true }) }).success).toBe(true)
    expect(ComputerActInputSchema.safeParse({ app: 'LifeOS', action: 'left_click', element: 3, secret: true }).success).toBe(false)
    expect(ComputerBatchInputSchema.safeParse({ app: 'LifeOS', actions: [type({ secret: true })] }).success).toBe(true)
    expect(wireAction(type({ secret: true }))).toEqual(type())
    expect(isSecretStep(type({ secret: true }))).toBe(true)
  })

  it('code goes on a type with an element and no text', () => {
    expect(ComputerActInputSchema.safeParse({ app: 'Safari', action: 'type', element: 20, code: true }).success).toBe(true)
    expect(ComputerActInputSchema.safeParse({ app: 'Safari', action: 'type', element: 20, code: true, text: '123456' }).success).toBe(false)
    expect(ComputerActInputSchema.safeParse({ app: 'Safari', action: 'type', code: true }).success).toBe(false)
    expect(ComputerActInputSchema.safeParse({ app: 'Safari', action: 'left_click', element: 20, code: true }).success).toBe(false)
    // a plain type still needs its text
    expect(ComputerActInputSchema.safeParse({ app: 'Safari', action: 'type', element: 20 }).success).toBe(false)
    const perVerb = perVerbTools().find((t) => t.name === 'computer_type')!
    expect(perVerb.input.safeParse({ app: 'Safari', element: 20, code: true }).success).toBe(true)
    expect(perVerb.input.safeParse({ app: 'Safari', element: 20 }).success).toBe(false)
  })
})
