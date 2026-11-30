import type { Screen, ScreenElement } from '@shared/computer/outward'
import { formIdOf, MSFORM_NEW_SETTINGS, sectionNumberOf, type MsAnyQuestion, type MsFormSettings, type MsGoTo, type MsQuestion } from '@shared/work/msforms'
import type { FormRead } from './types'

/**
 * Reading a form back from the Forms page's accessibility tree (the trial's
 * names, trial-raw.md §5). Forms' own `/formapi` JSON is never read or
 * called: what the page shows him is what Work keeps.
 *
 * - the title: button "Form title <title> Saved" (the save state rides the
 *   name), or text area "Form title" while it is being typed;
 * - the description: input "Form description";
 * - a section at rest: button "N. Section title <title> Section", numbered
 *   among the sections apart from the questions, and Forms' own untitled
 *   "1. Section" at the top of a form with any section (live, 2026-11-29);
 * - a question at rest: button "N. Question title <title> <type> [Required to
 *   answer]", its options the radios or checkboxes inside it;
 * - a question in edit: text area "Question title N …" holding the title,
 *   inputs "Choice Option Text …" holding the options, and switches
 *   "Multiple answers", "Required", "Long answer";
 * - Settings: radios "Anyone can respond", "Only people in <org> can
 *   respond", checkboxes "Record name", "One response per person",
 *   "Accept responses", "Start date", "End date";
 * - Collect responses: input "Link for Collecting Responses";
 * - the Responses view: "<n> Responses" or "No responses yet".
 */

const all = (screen: Screen): ScreenElement[] => [...screen.elements.values()]
const on = (e: ScreenElement): boolean => e.states.includes('checked') || e.states.includes('selected') || e.states.includes('on')
const off = (e: ScreenElement): boolean => e.states.includes('unchecked') || e.states.includes('off')

/** The children of an element, in index order. */
export function childrenOf(screen: Screen, index: number): ScreenElement[] {
  return all(screen).filter((e) => e.parent === index)
}

/** Whether `e` sits inside `ancestor`. */
export function inside(screen: Screen, e: ScreenElement, ancestor: number): boolean {
  for (let p = e.parent; p !== null; p = screen.elements.get(p)?.parent ?? null) if (p === ancestor) return true
  return false
}

/** Every element under `index`. */
export const under = (screen: Screen, index: number): ScreenElement[] => all(screen).filter((e) => inside(screen, e, index))

/** The words Forms ends a question's name with, for each type it offers. */
const TYPE_WORD: { word: RegExp; type: MsQuestion['type'] | 'other'; kind?: string }[] = [
  // the real page says "Single choice" (P1, 2026-11-24); "Multiple choice" with Multiple answers on
  { word: /(?:Single |Multiple )?Choice$/i, type: 'choice' },
  // "Single line text" / "Multi line text" on the real page (P1); bare "Text" in the trial's words
  { word: /(?:Single line |Multi ?line )?Text$/i, type: 'text' },
  { word: /Rating$/i, type: 'rating' },
  { word: /Date$/i, type: 'date' },
  { word: /Section$/i, type: 'section' },
  { word: /Ranking$/i, type: 'other', kind: 'Ranking' },
  { word: /Likert$/i, type: 'other', kind: 'Likert' },
  { word: /Upload File$/i, type: 'other', kind: 'Upload File' },
  { word: /Net Promoter Score®?$/i, type: 'other', kind: 'Net Promoter Score' }
]

const AT_REST = /^(\d+)\.\s*(?:Question|Section) title\s+([\s\S]+?)\s*$/
/** A section Forms draws with no title: its own first one, or that one once moved down the form (live, 2026-11-30). */
const UNTITLED_SECTION = /^\d+\.\s*Section$/
const REQUIRED_TAIL = /\s+Required to answer$/i

/** One question read at rest from its button's name and what lies inside it. */
export function questionAtRest(screen: Screen, button: ScreenElement): MsAnyQuestion | null {
  if (UNTITLED_SECTION.test(button.name ?? '')) return { title: '', type: 'section', required: false }
  const m = AT_REST.exec(button.name ?? '')
  if (!m) return null
  let rest = m[2]
  const required = REQUIRED_TAIL.test(rest)
  rest = rest.replace(REQUIRED_TAIL, '')
  const typed = TYPE_WORD.find((t) => t.word.test(rest))
  if (!typed) return null
  const title = rest.replace(typed.word, '').trim()
  if (!title) return null
  if (typed.type === 'other') return { title, type: 'other', kind: typed.kind! }
  const inner = under(screen, button.index)
  const q: MsQuestion = { title, type: typed.type, required: typed.type === 'section' ? false : required }
  if (typed.type === 'choice') {
    const radios = inner.filter((e) => e.role === 'radio' && e.name)
    const boxes = inner.filter((e) => e.role === 'checkbox' && e.name)
    const combo = inner.find((e) => e.role === 'combo box' || e.role === 'pop up button')
    if (combo && !radios.length && !boxes.length) {
      q.dropdown = true
      q.options = inner.filter((e) => (e.role === 'menu item' || e.role === 'option' || e.role === 'cell') && e.name).map((e) => e.name!)
    } else {
      if (boxes.length && !radios.length) q.multiple = true
      q.options = (radios.length ? radios : boxes).map((e) => e.name!)
    }
  }
  if (typed.type === 'text' && (/Multi ?line Text$/i.test(rest) || inner.some((e) => e.role === 'text area'))) q.long = true
  if (typed.type === 'rating') {
    const stars = inner.filter((e) => (e.role === 'radio' || e.role === 'button') && /^\d+/.test(e.name ?? '')).length
    q.scale = stars >= 10 ? 10 : 5
  }
  return q
}

/** The question in edit, if one is: its title text area, its option inputs and its switches. */
export function questionInEdit(screen: Screen): { title: ScreenElement; options: ScreenElement[]; required: ScreenElement | null; multiple: ScreenElement | null; long: ScreenElement | null; addOption: ScreenElement | null } | null {
  // an input while it holds nothing new, a text area once typed in (P1, 2026-11-24)
  const title = all(screen).find((e) => (e.role === 'text area' || e.role === 'input') && /^Question title\b/i.test(e.name ?? ''))
  if (!title) return null
  const sw = (name: string) => all(screen).find((e) => (e.role === 'switch' || e.role === 'checkbox') && e.name === name) ?? null
  return {
    title,
    // likewise an option's field: a text area once typed in or just added, the others inputs (P5). Taking inputs alone
    // lost the field being written: the next option was typed into a stale field and Forms' "Option 4" stayed.
    options: all(screen).filter((e) => (e.role === 'input' || e.role === 'text area') && /^Choice Option Text\b/i.test(e.name ?? '')),
    required: sw('Required'),
    multiple: sw('Multiple answers'),
    long: sw('Long answer'),
    addOption: all(screen).find((e) => e.role === 'button' && e.name === 'Add option') ?? null
  }
}

/**
 * The form's own title button, the one that opens the title for typing. The real page also draws the title in its
 * top bar with the save state ("Form title Untitled form Saved"); that one is not pressed (P1, 2026-11-24).
 */
export function formTitleButton(screen: Screen): ScreenElement | null {
  const buttons = all(screen).filter((e) => e.role === 'button' && /^Form title\b/.test(e.name ?? ''))
  const own = buttons.filter((e) => !SAVE_STATE.test(e.name ?? ''))
  return own.length === 1 ? own[0] : buttons.length === 1 ? buttons[0] : null
}
const SAVE_STATE = /\s+(Saved|Saving\.\.\.|Saving…|Not saved)$/i
/** Whether the page still says it is saving a change (its top bar's title, "… Saving..."). */
export const savingOf = (screen: Screen): boolean => all(screen).some((e) => e.role === 'button' && /^Form title\b.*\sSaving(\.\.\.|…)$/i.test(e.name ?? ''))

/** The form's title: its button at rest (save state cut away), or the text area while typed. */
export function titleOf(screen: Screen): string {
  const editing = all(screen).find((e) => e.role === 'text area' && e.name === 'Form title')
  if (editing?.value !== undefined) return editing.value.trim()
  const button = all(screen).find((e) => e.role === 'button' && /^Form title\s/.test(e.name ?? ''))
  if (!button?.name) return ''
  return button.name
    .replace(/^Form title\s+/, '')
    .replace(/\s+(Saved|Saving\.\.\.|Saving…|Not saved)$/i, '')
    .replace(BRANCHING_TAIL, '')
    .trim()
}

/** What Forms adds to the form's title once any answer or section leads elsewhere (live, 2026-11-30). */
const BRANCHING_TAIL = /\s+This form contains branching$/i
/** Whether the builder says the form has a branching rule. */
export const branchedOf = (screen: Screen): boolean => all(screen).some((e) => (e.role === 'button' || e.role === 'heading') && /^Form title\b/.test(e.name ?? '') && BRANCHING_TAIL.test(e.name ?? ''))

/** Settings' Accept responses: the real panel names it after its section's heading too ("Options for responses Accept responses", P1 2026-11-24). */
export const ACCEPT_RESPONSES = /^(?:Options for responses\s+)?Accept responses$/i
/** The Settings panel's close: "Settings Close" on the real page. */
export const SETTINGS_CLOSE = /^(?:Settings\s+)?Close(?: settings)?$/i

/** Whether the page shows its edits saved. */
export const savedOf = (screen: Screen): boolean => all(screen).some((e) => e.role === 'button' && /^Form title\s.*\sSaved$/i.test(e.name ?? ''))

/** The settings as the Settings panel (or the Collect responses dialog) shows them; what is not shown keeps `was`. */
export function settingsOf(screen: Screen, was: MsFormSettings = MSFORM_NEW_SETTINGS): MsFormSettings {
  const named = (role: string[], re: RegExp) => all(screen).find((e) => role.includes(e.role) && re.test(e.name ?? ''))
  const flag = (e: ScreenElement | undefined, fallback: boolean): boolean => (e ? (on(e) ? true : off(e) ? false : fallback) : fallback)
  const anyone = named(['radio'], /^Anyone can respond/i)
  const org = named(['radio'], /^Only people in .+ can respond/i)
  const orgOnly = org && on(org) ? true : anyone && on(anyone) ? false : was.orgOnly
  const out: MsFormSettings = {
    accepting: flag(named(['checkbox', 'switch'], ACCEPT_RESPONSES), was.accepting),
    orgOnly,
    recordName: flag(named(['checkbox', 'switch'], /^Record name$/i), was.recordName),
    onePerPerson: flag(named(['checkbox', 'switch'], /^One response per person$/i), was.onePerPerson)
  }
  const start = named(['checkbox', 'switch'], /^Start date$/i)
  const end = named(['checkbox', 'switch'], /^End date$/i)
  const dateAfter = (box: ScreenElement | undefined): string | undefined => {
    if (!box || !on(box)) return undefined
    const date = all(screen).find((e) => (e.role === 'date' || e.role === 'input') && e.index > box.index && /date/i.test(e.name ?? '') && e.value)
    return date?.value
  }
  const s = start ? dateAfter(start) : was.startDate
  const e = end ? dateAfter(end) : was.endDate
  if (s) out.startDate = s
  if (e) out.endDate = e
  return out
}

/** The Responses view's count; null when the page shows none. */
export function countOf(screen: Screen): number | null {
  for (const e of all(screen)) {
    const name = `${e.name ?? ''} ${e.value ?? ''}`.trim()
    // "No responses yet, get your data now." on a form no one has answered (P5)
    if (/^No responses( yet)?\b/i.test(name)) return 0
    const m = /^(\d[\d,]*)\s+Responses?$/i.exec(name) ?? /^Responses\s+(\d[\d,]*)$/i.exec(name)
    if (m) return Number(m[1].replace(/,/g, ''))
  }
  return null
}

/** Forms' own page for a form deleted in Forms: its heading "This form doesn't exist" (P5). */
export function goneOf(screen: Screen): boolean {
  return all(screen).some((e) => (e.role === 'heading' || e.role === 'text') && /^This form doesn[’']t exist$/i.test((e.name ?? '').trim()))
}

/** The response link, from the Collect responses dialog. */
export function linkOf(screen: Screen): string | null {
  const input = all(screen).find((e) => e.role === 'input' && /^Link for Collecting Responses$/i.test(e.name ?? ''))
  return input?.value?.trim() || null
}

/** The address the box browser shows, from its address bar. */
export function addressOf(screen: Screen): string | null {
  const bar = all(screen).find((e) => e.role === 'input' && /^Address and search bar$/i.test(e.name ?? ''))
  const v = bar?.value?.trim()
  if (!v) return null
  return /^https?:\/\//i.test(v) ? v : `https://${v}`
}

/** The account the page names as signed in, when it shows an address. */
export function accountOf(screen: Screen): string | null {
  for (const e of all(screen)) {
    const m = /\b([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/.exec(`${e.name ?? ''} ${e.value ?? ''}`)
    if (m && /account|signed in|profile|me control/i.test(`${e.role} ${e.name ?? ''}`)) return m[1].toLowerCase()
  }
  return null
}

/** Whether the page is Microsoft's sign-in, not Forms. */
export function signInOf(screen: Screen, address: string | null): boolean {
  if (address && /login\.microsoftonline\.com|login\.live\.com/i.test(address)) return true
  return all(screen).some((e) => (e.role === 'heading' || e.role === 'text') && /^(Sign in|Pick an account|Sign in to your account)$/i.test(e.name ?? ''))
}

/** Every question the builder shows at rest, in order (and the one in edit, read from its fields). */
export function questionsOf(screen: Screen): MsAnyQuestion[] {
  return atRestButtons(screen).map((e) => questionAtRest(screen, e)!)
}

/** Whether any item is in edit: a read of the list then misses it, so it is read only once the page is at rest. */
export const editingOf = (screen: Screen): boolean => placesOf(screen).some((e) => e.role !== 'button')

/**
 * The questions and sections at rest, in the page's own order: Forms numbers sections apart from questions, so a
 * number places nothing once a form has a section (live, 2026-11-29: an added section was never read back, so a second
 * Accept added it again). Forms' own untitled first section ("1. Section") is no item of the form's.
 */
export function atRestButtons(screen: Screen): ScreenElement[] {
  return placesOf(screen).filter((e) => e.role === 'button')
}

/** The title field of the question or section in edit: "Question title N …" (a section's says "Input your title here"). */
const IN_EDIT = /^Question title \d+\b/i

/**
 * Every item of the form in the page's own order, as the places a change names: each at rest by its button, and the
 * one in edit by its title field (a moved question or section stays in edit, live 2026-11-30). Forms' own untitled
 * first section is no item when it opens the form; moved down the form it is one, a section with no title.
 */
export function placesOf(screen: Screen): ScreenElement[] {
  const out: ScreenElement[] = []
  for (const e of all(screen)) {
    if (e.role === 'button' && UNTITLED_SECTION.test(e.name ?? '')) {
      if (out.length) out.push(e)
    } else if (e.role === 'button' && AT_REST.test(e.name ?? '') && questionAtRest(screen, e) !== null) out.push(e)
    else if ((e.role === 'input' || e.role === 'text area') && IN_EDIT.test(e.name ?? '')) out.push(e)
  }
  return out
}

/** The section's own "More settings for section": the first after its place in the page, before the next place. */
export function sectionMenuOf(screen: Screen, place: ScreenElement): ScreenElement | null {
  const list = all(screen)
  const places = new Set(placesOf(screen).map((e) => e.index))
  for (let k = list.findIndex((e) => e.index === place.index) + 1; k < list.length; k++) {
    const e = list[k]!
    if (places.has(e.index)) return null
    if (e.role === 'button' && /^More settings for section$/i.test(e.name ?? '')) return e
  }
  return null
}

/** The whole form as one read of the builder shows it. `settings` comes from the panel when it is open, else `was`. */
export function formOf(screen: Screen, o: { formId?: string; was?: MsFormSettings } = {}): FormRead {
  const address = addressOf(screen)
  const formId = (address ? formIdOf(address) : null) ?? o.formId ?? ''
  const description = all(screen).find((e) => (e.role === 'input' || e.role === 'text area') && e.name === 'Form description')?.value ?? ''
  return {
    formId,
    title: titleOf(screen),
    description: description.trim(),
    questions: questionsOf(screen),
    settings: settingsOf(screen, o.was),
    count: countOf(screen),
    signedInAs: accountOf(screen),
    link: linkOf(screen)
  }
}

// ── Forms' Branching options (live, 2026-11-30) ─────────────────────────

/** Whether the page shows Forms' Branching options in place of the builder. */
export const branchingShown = (screen: Screen): boolean => all(screen).some((e) => e.role === 'heading' && /^Branching options$/i.test(e.name ?? ''))

/**
 * The Branching options as read: each section by Forms' number with its "Go to" button, and each question by its
 * number among the questions, with its button while closed or, once opened, each answer's "Go to" button.
 *  - a section: heading "<title>" (or "Section title" with none) holding text "Section N";
 *  - a question closed: button "N. <title> <type>"; opened: group "N. <title> <type>." of radios "<answer> Go to
 *    <target>", each holding text "<answer>", text "Go to" and the button that names the target;
 *  - a section's own rule: text "Go to", then its button, after its last question.
 */
export interface BranchingRead {
  sections: { k: number; title: string; rule: ScreenElement | null }[]
  questions: { n: number; title: string; button: ScreenElement | null; answers: { option: string; rule: ScreenElement }[] | null }[]
}

export function branchingOf(screen: Screen): BranchingRead {
  const list = all(screen)
  const out: BranchingRead = { sections: [], questions: [] }
  const afterGoTo = (k: number): boolean => list[k - 1]?.role === 'text' && /^Go to$/i.test(list[k - 1]?.name ?? '')
  const inRadio = (e: ScreenElement): boolean => {
    for (let p = e.parent; p !== null; p = screen.elements.get(p)?.parent ?? null) if (screen.elements.get(p)?.role === 'radio') return true
    return false
  }
  const titled = (rest: string): string => {
    const typed = TYPE_WORD.find((t) => t.word.test(rest))
    return (typed ? rest.replace(typed.word, '') : rest).trim()
  }
  list.forEach((e, k) => {
    if (e.role === 'heading') {
      const label = childrenOf(screen, e.index).find((c) => c.role === 'text' && /^Section \d+$/.test(c.name ?? ''))
      if (label) out.sections.push({ k: Number(/\d+/.exec(label.name!)![0]), title: /^Section title$/i.test(e.name ?? '') ? '' : (e.name ?? '').trim(), rule: null })
      return
    }
    if (e.role === 'button' && afterGoTo(k)) {
      if (!inRadio(e) && out.sections.length) out.sections.at(-1)!.rule = e
      return
    }
    const m = /^(\d+)\.\s+(.+?)\.?$/.exec(e.name ?? '')
    if (m && e.role === 'button' && !/^\d+\.\s*(Question|Section) title\b/.test(e.name ?? '')) out.questions.push({ n: Number(m[1]), title: titled(m[2]!), button: e, answers: null })
    if (m && e.role === 'group') {
      const answers = childrenOf(screen, e.index)
        .filter((r) => r.role === 'radio')
        .flatMap((r) => {
          const kids = childrenOf(screen, r.index)
          const option = kids.find((c) => c.role === 'text' && !/^Go to$/i.test(c.name ?? ''))?.name
          const rule = kids.find((c) => c.role === 'button')
          return option !== undefined && rule ? [{ option, rule }] : []
        })
      out.questions.push({ n: Number(m[1]), title: titled(m[2]!), button: null, answers })
    }
  })
  return out
}

/** A "Go to" button's words as a rule: Next is none; "N. <title>" is section N where Forms has one of that title, else a question. */
export function goToOf(name: string, sections: readonly { k: number; title: string }[]): MsGoTo | null {
  const words = name.replace(/\s+/g, ' ').trim()
  if (/^Next$/i.test(words)) return null
  if (/^End of the form$/i.test(words)) return 'end'
  const m = /^(\d+)\.\s*(.*)$/.exec(words)
  if (!m) return null
  const section = sections.find((x) => x.k === Number(m[1]) && x.title === m[2])
  return section ? { section: section.title } : { question: m[2]! }
}

/**
 * The list with the rules a Branching read showed laid on it: a section's by Forms' number, a choice's by its number
 * among the questions. `answers` holds the choices read opened (by number); a choice not there keeps no rule.
 */
export function withRules(list: readonly MsAnyQuestion[], view: BranchingRead, answers: ReadonlyMap<number, { option: string; to: MsGoTo }[]>): MsAnyQuestion[] {
  let n = 0
  return list.map((item, i) => {
    if (item.type === 'other') return (n++, item)
    const { branches: _b, then: _t, ...plain } = item
    if (item.type === 'section') {
      const rule = view.sections.find((x) => x.k === sectionNumberOf(list, i))?.rule
      const to = rule ? goToOf(rule.name ?? '', view.sections) : null
      return to ? { ...plain, then: to } : plain
    }
    const got = answers.get(++n)
    return got?.length ? { ...plain, branches: got } : plain
  })
}
