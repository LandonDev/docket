import { describe, expect, it } from 'vitest'
import { fallsToFront, withFront } from './frontFall'
import { formatStepLine, parseStepLine } from './stepLines'
import type { ComputerAction, StepResult } from './protocol'

const ok = (action: ComputerAction['action'], extra: Partial<Extract<StepResult, { status: 'ok' }>> = {}): StepResult =>
  ({ index: 0, action, status: 'ok', tier: 'process', effect: 'none', ...extra }) as StepResult

describe('withFront (§26.17)', () => {
  it('keeps front where a learned session verdict left it out, in tier order', () => {
    expect(withFront(['ax'])).toEqual(['ax', 'front'])
    expect(withFront(['ax', 'session'])).toEqual(['ax', 'front', 'session'])
    expect(withFront(['ax', 'process', 'front'])).toEqual(['ax', 'process', 'front'])
  })
})

describe('fallsToFront (§26.17)', () => {
  it('a short step that saw no change at ax or process, with nothing after it run', () => {
    for (const a of ['left_click', 'double_click', 'key', 'type', 'paste', 'perform', 'left_click_drag'] as const)
      expect(fallsToFront({ action: a }, ok(a), false), a).toBe(true)
    expect(fallsToFront({ action: 'left_click' }, ok('left_click', { tier: 'ax' }), false)).toBe(true)
  })

  it('never a step that changed, ran in front or at session, or has a later step run', () => {
    expect(fallsToFront({ action: 'left_click' }, ok('left_click', { effect: 'changed' }), false)).toBe(false)
    expect(fallsToFront({ action: 'left_click' }, ok('left_click', { effect: 'unknown' }), false)).toBe(false)
    expect(fallsToFront({ action: 'left_click' }, ok('left_click', { tier: 'front' }), false)).toBe(false)
    expect(fallsToFront({ action: 'left_click' }, ok('left_click', { tier: 'session' }), false)).toBe(false)
    expect(fallsToFront({ action: 'left_click' }, ok('left_click'), true)).toBe(false)
  })

  it('never a verb with no front route: scroll, hover, a held click, raise, a long repeat', () => {
    expect(fallsToFront({ action: 'scroll' }, ok('scroll'), false)).toBe(false)
    expect(fallsToFront({ action: 'mouse_move' }, ok('mouse_move'), false)).toBe(false)
    expect(fallsToFront({ action: 'hold_key', text: 'shift' }, ok('hold_key'), false)).toBe(false)
    expect(fallsToFront({ action: 'left_click', duration: 1 }, ok('left_click'), false)).toBe(false)
    expect(fallsToFront({ action: 'perform', name: 'raise' }, ok('perform'), false)).toBe(false)
    expect(fallsToFront({ action: 'key', text: 'Down', repeat: 11 }, ok('key'), false)).toBe(false)
    expect(fallsToFront({ action: 'key', text: 'Down', repeat: 10 }, ok('key'), false)).toBe(true)
  })
})

describe('the step line says how long the app was in front (§26.17)', () => {
  const front = { heldMs: 240, activateMs: 40, restoreMs: 60, restored: 'restored' as const }
  it('on the step that closed the hold, with or without a route, and reads back', () => {
    const key: ComputerAction = { action: 'key', text: 'super+s' }
    const menu = formatStepLine(ok('key', { tier: 'front', effect: 'changed', front, input: { via: 'menu', on: 'File › Save' } }), key)
    expect(menu).toBe('key super+s · front 240 ms menu File › Save · changed')
    expect(parseStepLine(menu)).toMatchObject({ tier: 'front', frontMs: 240, route: 'menu File › Save', effect: 'changed' })
    const click: ComputerAction = { action: 'left_click', coordinate: [5, 5] }
    const plain = formatStepLine(ok('left_click', { tier: 'front', effect: 'changed', front }), click)
    expect(plain).toBe('left_click 5,5 · front 240 ms · changed')
    expect(parseStepLine(plain)).toMatchObject({ tier: 'front', frontMs: 240, effect: 'changed' })
    expect(parseStepLine(plain)?.route).toBeUndefined()
  })
  it('a step that shared a hold and did not close it says front alone', () => {
    const line = formatStepLine(ok('key', { tier: 'front', effect: 'changed' }), { action: 'key', text: 'Down' })
    expect(line).toBe('key Down · front · changed')
    expect(parseStepLine(line)).toMatchObject({ tier: 'front', effect: 'changed' })
    expect(parseStepLine(line)?.frontMs).toBeUndefined()
  })
})
