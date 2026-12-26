import { describe, expect, it } from 'vitest'
import { heldMark, heldTargets, lacksNear, lacksSelected, readOutward, restage, rowsUnread, screenMark, screenOfObservation, unkept, type Screen } from './outward'
import { cutName } from './observation'
import type { ComputerAction } from './protocol'

/** A held step that acts on what is selected (`heldMark`), on made-up screens. */

const MAC = { bundleId: 'com.example.Team', name: 'Team app' }
const WINDOWS = { bundleId: 'team.exe', name: 'Team app' }
const read = (lines: string, focused: number | null = null, app: Screen['app'] = MAC): Screen => {
  const s = screenOfObservation(`app "${app.name}" · window "Team" · 800×600\n[1] window "Team"\n${lines}`, app)
  if (!s) throw new Error(`off the grammar:\n${lines}`)
  return { ...s, focused }
}
/** Rows in view of a table, an outline or a list, a `*` before each selected one, and what the reader says of the rest. */
const rows = (box: string, names: string[], more = ''): string =>
  [`  [10] ${box} "People"`, ...names.map((n, at) => `    [${20 + at}] row "${n.replace('*', '')}"${n.startsWith('*') ? ' selected' : ''}`), ...(more ? [`    … ${more}`] : [])].join('\n')
const BAR = '  [2] toolbar\n    [3] text "3 people"\n    [4] button "Delete"\n'
const step = (a: object): ComputerAction[] => [a as ComputerAction]
/** The four steps of the kind: what the screen names, and what only the thread's own flag of delete holds. */
const STEPS: [string, ComputerAction[], number | null][] = [
  ['a menu pick the screen names', step({ action: 'left_click', menu: 'File > Remove' }), null],
  ['a menu pick held by its flag', step({ action: 'left_click', menu: 'Edit > Clear' }), null],
  ['a key with no focus read', step({ action: 'key', text: 'super+BackSpace' }), null],
  ['a button in a toolbar with words of its own', step({ action: 'left_click', element: 4 }), null]
]
const press = (steps: ComputerAction[], shown: Screen, now: Screen): boolean => {
  const label = readOutward(steps, shown)?.label ?? 'Delete'
  const targets = heldTargets(steps, shown, null, label)!
  const mark = heldMark(steps, targets, label, shown)
  expect(lacksNear(label, targets)).toBe(false)
  expect(lacksSelected(steps, targets, label, mark)).toBe(false)
  // the window alone, as an item held before keeps it
  expect(lacksSelected(steps, targets, label, screenMark(shown))).toBe(true)
  // it is kept only where his press on the window as it was shown would go
  expect(unkept(steps, targets, label, shown) === null).toBe(restage(steps, targets, mark, shown) !== null)
  return restage(steps, targets, mark, now) !== null
}

describe('a held step that acts on what is selected', () => {
  for (const [name, steps] of STEPS)
    for (const box of ['table', 'outline', 'list'])
      it(`${name}, in ${box === 'outline' ? 'an' : 'a'} ${box}: the same rows, wherever they stand, and no others`, () => {
        const at = (names: string[], more?: string): Screen => read(BAR + rows(box, names, more))
        const goes = (shown: string[], now: string[]): boolean => press(steps, at(shown), at(now))
        expect(goes(['*Dana', 'Sam'], ['*Dana', 'Sam'])).toBe(true)
        // moved, and others come and gone
        expect(goes(['*Dana', 'Sam'], ['Lee', 'Sam', '*Dana'])).toBe(true)
        expect(goes(['*Dana', 'Sam'], ['*Dana'])).toBe(true)
        expect(goes(['*Dana', '*Sam', 'Lee'], ['*Dana', 'Lee', '*Sam'])).toBe(true)
        for (const now of [['Dana', '*Sam'], ['Dana', 'Sam'], ['*Dana', '*Sam'], ['*Dana Lee', 'Sam'], ['Sam'], ['*Dana', 'Dana'], ['*Dana', '*Dana']]) expect([now, goes(['*Dana', 'Sam'], now)]).toEqual([now, false])
        // two selected, one of them gone or no longer selected
        expect(goes(['*Dana', '*Sam'], ['*Dana'])).toBe(false)
        expect(goes(['*Dana', '*Sam'], ['*Dana', 'Sam'])).toBe(false)
        // none selected is kept as none
        expect(goes(['Dana', 'Sam'], ['Sam', 'Dana'])).toBe(true)
        expect(goes(['Dana', 'Sam'], ['*Dana', 'Sam'])).toBe(false)
        // two alike when he was shown the card: never
        expect(goes(['*Dana', 'Dana'], ['*Dana', 'Dana'])).toBe(false)
        expect(goes(['*Dana', 'Dana'], ['*Dana'])).toBe(false)
      })

  for (const box of ['table', 'outline', 'list'])
    it(`rows out of view of ${box === 'outline' ? 'an' : 'a'} ${box}`, () => {
      const pick = STEPS[0]![1]
      const same = (names: string[], more?: string): boolean => press(pick, read(rows(box, names, more)), read(rows(box, names, more)))
      const names = ['Ann', 'Dana', 'Lee', 'Sam']
      const chosen = (...at: number[]): string[] => names.map((n, i) => (at.includes(i) ? `*${n}` : n))
      // Select all in a long list, and a run that goes on past an edge
      expect(same(chosen(0, 1, 2, 3), '96 more below')).toBe(false)
      expect(same(chosen(2, 3), '96 more below')).toBe(false)
      expect(same(chosen(0, 1), '96 more above')).toBe(false)
      // all of a short one, and one in the middle of a long one
      expect(same(chosen(0, 1, 2, 3))).toBe(true)
      expect(same(chosen(2), '96 more below, 40 above')).toBe(true)
      // at an edge with more beyond it, and at one with none
      expect(same(chosen(3), '96 more below')).toBe(false)
      expect(same(chosen(0), '96 more above')).toBe(false)
      expect(same(chosen(0), '96 more below')).toBe(true)
      expect(same(chosen(3), '96 more above')).toBe(true)
      // none in view
      expect(same(names, '96 more below')).toBe(false)
      expect(same(names, '96 more above')).toBe(false)
      // at the press alike: the same row, now at an edge
      expect(press(pick, read(rows(box, chosen(2), '96 more below')), read(rows(box, ['Ann', '*Lee'], '98 more below')))).toBe(false)
    })

  it('the item says rows were not read where some were out of view, and only there', () => {
    const pick = STEPS[0]![1]
    const says = (s: Screen, steps = pick, label = 'Remove'): boolean => rowsUnread(heldMark(steps, heldTargets(steps, s, null, label)!, label, s))
    expect(says(read(rows('table', ['Ann', '*Dana', 'Lee'], '9 more below')))).toBe(true)
    expect(says(read(rows('table', ['Ann', '*Dana', 'Lee'])))).toBe(false)
    expect(says(read(rows('table', ['Ann', '*Dana', 'Lee']), null, WINDOWS))).toBe(true)
    expect(says(read('  [2] text "Dana"', null, WINDOWS))).toBe(false)
    // a step with its own row does not act on what is selected
    expect(says(read('  [10] table\n    [20] row\n      [21] text "Dana"\n      [22] button "Remove"\n    … 9 more below'), step({ action: 'left_click', element: 22 }))).toBe(false)
  })

  it('each list by itself: one chosen in a sidebar says nothing of the long list beside it', () => {
    const at = (names: string[], more?: string): Screen => read(`  [5] outline "Folders"\n    [6] row "Inbox" selected\n    [7] row "Sent"\n${rows('table', names, more)}`)
    const same = (names: string[], more?: string): boolean => press(STEPS[0]![1], at(names, more), at(names, more))
    expect(same(['Dana', '*Lee', 'Sam'], '9 more below')).toBe(true)
    expect(same(['Dana', 'Lee', 'Sam'], '9 more below')).toBe(false)
    expect(same(['Dana', 'Lee', 'Sam'])).toBe(true)
  })

  it('where the reader cannot say which side rows lie on, either edge counts: a cut read, and Windows', () => {
    const pick = STEPS[0]![1]
    const same = (names: string[], app: Screen['app'], end = ''): boolean => press(pick, read(rows('table', names) + end, null, app), read(rows('table', names) + end, null, app))
    for (const [app, end] of [[WINDOWS, ''], [MAC, '\n(truncated: 90 elements left out; observe with element: 10 to see one part whole)']] as const) {
      expect(same(['*Dana', 'Lee', 'Sam'], app, end)).toBe(false)
      expect(same(['Dana', 'Lee', '*Sam'], app, end)).toBe(false)
      expect(same(['Dana', '*Lee', 'Sam'], app, end)).toBe(true)
    }
  })

  it('a row that says nothing or was read cut is no match', () => {
    const same = (lines: string): boolean => press(STEPS[0]![1], read(lines), read(lines))
    expect(same('  [10] table\n    [20] row selected\n      [21] text "Dana"\n    [22] row\n      [23] text "Sam"')).toBe(true)
    expect(same('  [10] table\n    [20] row selected\n      [21] image "avatar"')).toBe(false)
    expect(same(`  [10] table\n    [20] row ${JSON.stringify(cutName('x'.repeat(400)))} selected`)).toBe(false)
  })

  it('a key acts on every selected row, with the focus in one of them', () => {
    const key = STEPS[2]![1]
    const at = (names: string[]): Screen => read(rows('table', names), 21)
    expect(press(key, at(['Ann', '*Dana', 'Sam']), at(['Ann', '*Dana', 'Sam']))).toBe(true)
    expect(press(key, at(['Ann', '*Dana', 'Sam']), at(['Ann', '*Dana', '*Sam']))).toBe(false)
  })
})

describe('a step that has its own row is as it was', () => {
  const plain = (lines: string, element: number, label?: string): boolean => {
    const s = read(lines)
    const steps = step({ action: 'left_click', element })
    const said = label ?? readOutward(steps, s)!.label
    const targets = heldTargets(steps, s, null, said)!
    return heldMark(steps, targets, said, s) === screenMark(s) && !lacksSelected(steps, targets, said, screenMark(s)) && restage(steps, targets, screenMark(s), s) !== null
  }
  it('a button in a row, or in an item of a list on a page, binds nothing of the selection', () => {
    expect(plain('  [10] table\n    [20] row\n      [21] text "Dana"\n      [22] button "Remove"\n    … 90 more below', 22)).toBe(true)
    expect(plain('  [9] web area "Team"\n    [10] list\n      [20] group\n        [21] text "Dana"\n        [22] button "Remove"\n      [23] group\n        [24] text "Sam"\n      … 90 more below', 22)).toBe(true)
  })
  it('nor do Send, Pay, Submit, Reply, Forward and Comment', () => {
    for (const verb of ['Send', 'Pay', 'Submit', 'Reply', 'Forward', 'Comment']) expect([verb, plain(`  [2] group\n    [3] text "Dana"\n    [4] button "${verb}"\n${rows('table', ['Dana', 'Sam'], '90 more below')}`, 4)]).toEqual([verb, true])
  })
  it('the button of a question answers the question: the rows behind it are not asked', () => {
    const at = (behind: string, inside = ''): Screen => read(`${behind}  [40] dialog "Remove"\n    [41] text "Remove Dana?"\n${inside}    [42] button "Remove"`)
    const go = step({ action: 'left_click', element: 42 })
    expect(press(go, at(`${rows('table', ['Dana', 'Sam'], '90 more below')}\n`), at(`${rows('table', ['Sam', 'Lee'], '90 more below')}\n`))).toBe(true)
    // a list in the question is what it acts on
    const list = '    [43] list\n      [44] row "Dana"\n      … 90 more below\n'
    expect(press(go, at('', list), at('', list))).toBe(false)
  })
  it('a page with a long feed that has nothing to select still lets a button of its own group go', () => {
    const page = '  [9] web area "Settings"\n    [2] group\n      [3] text "Budget"\n      [4] button "Delete"\n    [10] list\n      [20] group\n        [21] text "Dana wrote"\n      … 90 more below'
    expect(press(step({ action: 'left_click', element: 4 }), read(page), read(page))).toBe(true)
  })
})
