import { describe, expect, it } from 'vitest'
import { asksOther, confirmOf, heldMark, heldTargets, lacksNear, OUTWARD_VERBS, readOutward, RETURN_VERBS, restage, screenMark, screenOfObservation, unkept, type Screen } from './outward'
import { cutName, cutValue } from './observation'
import type { ComputerAction } from './protocol'

/** The words beside a held control (`HeldTarget.near`), and the question a press opens (`asksOther`), on made-up screens. */

const APP = { bundleId: 'com.example.Team', name: 'Team app' }
const CHROME = { bundleId: 'com.google.Chrome', name: 'Google Chrome' }
const read = (lines: string, app: Screen['app'] = APP): Screen => {
  const s = screenOfObservation(`app "${app.name}" · window "Team" · 800×600\n[1] window "Team"\n${lines}`, app)
  if (!s) throw new Error(`off the grammar:\n${lines}`)
  return s
}
const click = (element: number): ComputerAction[] => [{ action: 'left_click', element } as ComputerAction]
/** The press as it would run on `now`, or null when it is out of date. */
const press = (shown: Screen, element: number, now: Screen): number | null => {
  const s = click(element)
  const label = readOutward(s, shown)?.label
  // it is kept only where his press on the window as it was shown would go
  const targets = heldTargets(s, shown, null, label)!
  if (label) expect(unkept(s, targets, label, shown) === null).toBe(restage(s, targets, heldMark(s, targets, label, shown), shown) !== null)
  return (restage(s, heldTargets(s, shown, null, label)!, screenMark(shown), now)?.[0]?.element as number | undefined) ?? null
}
const row = (at: number, name: string, verb = 'Remove'): string => `  [${at}] row\n    [${at + 1}] text "${name}"\n    [${at + 2}] button "${verb}"`
const rows = (...r: string[]): Screen => read(r.join('\n'))

describe('the words beside a control that shares, deletes or answers', () => {
  it('every outward verb still goes through on a screen that did not change, in a row, in a group and with neither', () => {
    for (const verb of OUTWARD_VERBS)
      for (const lines of [`${row(2, 'Dana', verb)}\n${row(5, 'Sam', verb)}`, `  [2] group\n    [3] text "Dana"\n    [4] button "${verb}"`, `  [3] text "Dana"\n  [4] button "${verb}"`]) {
        const s = read(lines)
        expect(readOutward(click(4), s), verb).not.toBeNull()
        expect(press(s, 4, read(lines)), `${verb}\n${lines}`).toBe(4)
      }
  })

  it('another person beside the button: out of date, for each such verb and in each place', () => {
    for (const verb of OUTWARD_VERBS.filter((v) => !RETURN_VERBS.includes(v)))
      for (const lines of [`  [2] row\n    [3] text "Dana"\n    [4] button "${verb}"`, `  [2] group\n    [3] text "Dana"\n    [4] button "${verb}"`, `  [2] group\n    [3] text "Dana"\n  [4] button "${verb}"`])
        expect(press(read(lines), 4, read(lines.replace('Dana', 'Sam'))), `${verb}\n${lines}`).toBeNull()
  })

  it('words that came or went, a tick or a choice in the row: out of date', () => {
    const one = '  [2] row\n    [3] text "Dana"\n    [4] button "Remove"\n    [5] checkbox "Keep files" checked'
    expect(press(read(one), 4, read(`${one}\n    [6] text "Owner"`))).toBeNull()
    expect(press(read(one), 4, read(one.replace('    [3] text "Dana"\n', '')))).toBeNull()
    expect(press(read(one), 4, read(one.replace('" checked', '" unchecked')))).toBeNull()
  })

  it('a row that moved, or one that came in above: the same row is pressed, found by its words', () => {
    const shown = rows(row(2, 'Dana'), row(5, 'Sam'))
    expect(press(shown, 4, rows(row(12, 'Sam'), row(15, 'Dana')))).toBe(17)
    expect(press(shown, 4, rows(row(2, 'Lee'), row(5, 'Dana'), row(8, 'Sam')))).toBe(7)
    expect(press(shown, 4, rows(row(5, 'Sam')))).toBeNull()
  })

  it('two rows that say the same are no match, at the press and at the hold', () => {
    expect(press(rows(row(2, 'Dana'), row(5, 'Sam')), 4, rows(row(2, 'Dana'), row(5, 'Dana')))).toBeNull()
    // two alike when he was shown the card, one of them gone since: the one left may be the other
    expect(press(rows(row(2, 'Dana'), row(5, 'Dana')), 4, rows(row(2, 'Dana')))).toBeNull()
    expect(press(rows(row(2, 'Dana'), row(5, 'Dana')), 4, rows(row(2, 'Dana'), row(5, 'Dana')))).toBeNull()
  })

  it('nor are two groups that say the same: a list on a page has no rows', () => {
    const item = (at: number, name: string) => `  [${at}] group\n    [${at + 1}] text "${name}"\n    [${at + 2}] button "Remove"`
    expect(press(rows(item(2, 'Dana'), item(5, 'Sam')), 7, rows(item(2, 'Dana'), item(5, 'Sam')))).toBe(7)
    expect(press(rows(item(2, 'Dana'), item(5, 'Dana')), 4, rows(item(5, 'Dana'), item(8, 'Lee')))).toBeNull()
    expect(press(rows(item(2, 'Dana'), item(5, 'Sam')), 4, rows(item(2, 'Dana'), item(5, 'Dana')))).toBeNull()
    // several in one group, each with its own words before it
    const flat = '  [2] group\n    [3] text "Dana"\n    [4] button "Remove"\n    [5] text "Sam"\n    [6] button "Remove"'
    expect(press(read(flat), 6, read(flat))).toBe(6)
  })

  it('no row: the group round it is bound whole, and what stands outside it is not', () => {
    const at = (inside: string, outside = 'Lobby') => read(`  [2] group\n    [3] text "${inside}"\n    [4] button "Delete"\n  [5] text "${outside}"`)
    expect(press(at('Budget'), 4, at('Budget', 'Hall'))).toBe(4)
    expect(press(at('Budget'), 4, at('Plan'))).toBeNull()
  })

  it('a toolbar of buttons says nothing of whose: everything read is bound, the row selected in a table too', () => {
    const at = (dana: string, sam: string) => read(`  [2] toolbar\n    [3] button "Archive"\n    [4] button "Delete"\n  [5] table\n    [6] row "Dana"${dana}\n    [7] row "Sam"${sam}`)
    expect(press(at(' selected', ''), 4, at(' selected', ''))).toBe(4)
    expect(press(at(' selected', ''), 4, at('', ' selected'))).toBeNull()
  })

  it('nothing says whose: out of date on the same screen too', () => {
    const nameless = (r: string) => read(r)
    for (const lines of [
      '  [4] button "Remove"',
      '  [2] row\n    [3] image "avatar"\n    [4] button "Remove"',
      '  [2] group\n    [3] text "Dana"\n    [5] text "Sam"\n    [6] button "Remove"\n    [4] button "Remove"',
      '  [2] group "Actions"\n    [3] button "Edit"\n    [4] button "Remove"',
      '  [3] text "Dana"\n  [2] group "Actions"\n    [4] button "Remove"\n  [5] group "Actions"\n    [6] button "Remove"',
      `  [2] row\n    [3] text = "${'x'.repeat(160)}…(+40 chars)"\n    [4] button "Remove"`
    ])
      expect(press(nameless(lines), 4, nameless(lines)), lines).toBeNull()
  })

  it('an item with no such words (held before they were kept, or by an older Docket) never runs', () => {
    const s = rows(row(2, 'Dana'))
    const old = heldTargets(click(4), s, null, 'Remove')!.map(({ near: _near, ...t }) => t)
    expect(restage(click(4), old, screenMark(s), s)).toBeNull()
    expect(lacksNear('Remove', old)).toBe(true)
    expect(lacksNear('Yes', old)).toBe(true)
    expect(lacksNear('Remove', heldTargets(click(4), s, null, 'Remove')!)).toBe(false)
    const send = read('  [3] text "Dana"\n  [4] button "Send"')
    expect(lacksNear('Send', heldTargets(click(4), send, null, 'Send')!)).toBe(false)
  })

  it('a step on the way that only looks like one is no reason to refuse: a cookie banner, a row that begins with the word', () => {
    const s = read('  [2] group\n    [3] text "We use cookies"\n    [4] button "Accept all cookies"\n  [5] list\n    [6] row "Share price"\n  [7] button "Send"')
    const steps = [4, 6, 7].flatMap(click)
    const targets = heldTargets(steps, s, null, 'Send')!
    expect(targets.every((t) => !t.near)).toBe(true)
    expect(lacksNear('Send', targets)).toBe(false)
    expect(restage(steps, targets, screenMark(s), s)).toHaveLength(3)
    // a later step of the call that is one is bound, and refused where it is not
    const two = [...click(7), ...click(4)]
    const mixed = read('  [2] group\n    [3] text "Dana"\n    [4] button "Delete"\n  [7] button "Send"')
    expect(lacksNear('Send', heldTargets(two, mixed, null, 'Send')!)).toBe(false)
    expect(lacksNear('Send', heldTargets(two, mixed, null, 'Send')!.map(({ near: _near, ...t }) => t))).toBe(true)
  })

  it('what was bound before still is: a field, a tick, a choice, a heading, the words round Send and Pay', () => {
    const base = '  [2] heading "Dana Lee"\n  [3] text area "Message" = "Hi"\n  [5] checkbox "Copy me" checked\n  [6] pop up "Plan" = "Monthly"\n  [7] text "To: Dana"'
    for (const verb of ['Send', 'Pay', 'Submit', 'Confirm', 'Remove'])
      for (const [a, b] of [['"Hi"', '"Ho"'], ['me" checked', 'me" unchecked'], ['Monthly', 'Yearly'], ['heading "Dana Lee"', 'heading "Sam Ortiz"'], ['To: Dana', 'To: Sam']]) {
        const lines = `${base}\n  [4] button "${verb}"`
        expect(press(read(lines), 4, read(lines)), verb).toBe(4)
        expect(press(read(lines), 4, read(lines.replace(a!, b!))), `${verb}: ${a}`).toBeNull()
      }
    // and a message that comes in still voids no Send
    const chat = '  [2] scroll area\n    [3] group\n      [5] text "See you at 5"\n  [6] text area "Message" = "Hi"\n  [4] button "Send"'
    expect(press(read(chat), 4, read(chat.replace('at 5"', 'at 5"\n      [9] text "Running late"')))).toBe(4)
  })
})

describe('the question a press opens', () => {
  const list = (heading?: string): string => `${heading ? `  [12] heading "${heading}"\n` : ''}${row(2, 'Dana')}\n${row(5, 'Sam')}`
  const ask = (question: string, o: { heading?: string; button?: string; app?: Screen['app'] } = {}): 'confirms' | 'waits' | 'not found' => {
    const before = read(list(o.heading), o.app)
    const after = read(`${list(o.heading)}\n  [20] dialog\n    [22] text ${JSON.stringify(question)}\n    [23] button "Cancel"\n    [21] button "${o.button ?? 'Remove'}"`, o.app)
    const yes = confirmOf(before, after, 'Remove')
    if (yes === null) return 'not found'
    return asksOther(before, after, yes, 'Remove', heldTargets(click(4), before, null, 'Remove')!) === null ? 'confirms' : 'waits'
  }

  for (const app of [APP, CHROME])
    it(`is part of his press only when it names what stood on the card (${app.name})`, () => {
      expect(ask('Remove Dana?', { app })).toBe('confirms')
      expect(ask('Are you sure you want to remove Dana? This action cannot be undone.', { app })).toBe('confirms')
      expect(ask('Remove Sam?', { app })).toBe('waits')
      expect(ask('Remove Dana Lee?', { app })).toBe('waits')
      expect(ask('Remove Dana and 12 others?', { app, button: 'Yes' })).toBe('waits')
    })

  it('a heading only adds: it never carries the question by itself', () => {
    expect(ask('Remove Sam?', { heading: 'Sam' })).toBe('waits')
    expect(ask('Remove Dana from Moderators?', { heading: 'Moderators' })).toBe('confirms')
    expect(ask('Remove Dana from Moderators?')).toBe('waits')
    expect(ask('Remove Dana and Sam?', { heading: 'Sam' })).toBe('waits')
  })

  it('more than one is never plain', () => {
    for (const q of ['Remove all members?', 'Remove every member?', 'Remove everyone?', 'Remove everything?', 'Remove both?', 'Remove the other?', 'Remove Dana and others?', 'Remove selected?', 'Remove 2?']) expect(ask(q), q).toBe('waits')
    expect(ask('Remove Dana?', { button: 'Remove all' })).toBe('waits')
  })

  it('one that names nothing confirms as it did', () => {
    expect(ask('Are you sure?')).toBe('confirms')
    expect(ask('Remove this member?', { button: 'Yes' })).toBe('confirms')
    // a plain OK where nothing names the act was never taken
    expect(ask('Are you sure?', { button: 'OK' })).toBe('not found')
  })

  it('a word that is also a name counts as one where a name would stand; so does any other language', () => {
    expect(ask('Remove Will?')).toBe('waits')
    expect(ask('Remove An?')).toBe('waits')
    expect(ask('Wirklich entfernen?')).toBe('waits')
  })

  it('Guest and User are accounts as well as words: plain in lower case alone, a sentence\'s start no exception', () => {
    for (const q of ['Remove Guest?', 'Remove User?', 'Guest will be removed.', 'User will be removed. Are you sure?']) expect(ask(q), q).toBe('waits')
    for (const q of ['Remove this guest?', 'Are you sure you want to remove this user?', 'The user will be removed.']) expect(ask(q), q).toBe('confirms')
  })

  it('a question the read cut asks for something else, whatever of it shows', () => {
    const plain = 'Are you sure you want to remove this member? '.repeat(6)
    const at = (dialog: string): string | null => {
      const [before, after] = [read(list()), read(`${list()}\n${dialog}`)]
      return asksOther(before, after, confirmOf(before, after, 'Remove')!, 'Remove', heldTargets(click(4), before, null, 'Remove')!)
    }
    const box = (name: string, inside: string) => `  [20] dialog${name}\n${inside}    [23] button "Cancel"\n    [21] button "Remove"`
    expect(at(box(` ${JSON.stringify(plain.slice(0, 90).trim())}`, ''))).toBeNull()
    expect(at(box(` ${JSON.stringify(cutName(plain))}`, ''))).not.toBeNull()
    expect(at(box('', `    [22] text = ${JSON.stringify(plain.slice(0, 134).trim())}\n`))).toBeNull()
    expect(at(box('', `    [22] text = ${JSON.stringify(cutValue(plain))}\n`))).not.toBeNull()
  })

  it('names what a Send says of whom beside its field', () => {
    const lines = '  [2] text area "Message" = "Hi"\n  [3] text "To: Dana"\n  [4] button "Send"'
    const at = (q: string): string | null => {
      const after = read(`${lines}\n  [20] dialog "${q}"\n    [21] button "Send"`)
      const before = read(lines)
      return asksOther(before, after, confirmOf(before, after, 'Send')!, 'Send', heldTargets(click(4), before, null, 'Send')!)
    }
    expect(at('Send to Dana?')).toBeNull()
    expect(at('Send to Sam?')).toBe('Send to Sam? Send')
  })
})
