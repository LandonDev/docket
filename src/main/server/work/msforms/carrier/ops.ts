import type { Screen } from '@shared/computer/outward'
import type { ComputerAction } from '@shared/computer/protocol'
import { applyChange, builderOf, sectionNumberOf as ordinalOf, type MsGoTo, changeWords, diffQuestions, formIdOf, isFormsUrl, isOther, MSFORM_NEW_SETTINGS, respondOf, type MsAnyQuestion, type MsChange, type MsFormSettings, type MsQuestion } from '@shared/work/msforms'
import { ACCEPT_RESPONSES, atRestButtons, branchedOf, branchingOf, branchingShown, countOf, editingOf, goToOf, withRules, type BranchingRead, formOf, formTitleButton, linkOf, placesOf, questionInEdit, questionsOf, savingOf, sectionMenuOf, settingsOf, SETTINGS_CLOSE, titleOf } from './read'
import { click, first, isOn, one, Page, tab, typeInto, type FormsComputer } from './steps'
import { RESPONSES_VIEW_MS } from './pull'
import { SECTION_AND_QUESTIONS } from './guard'
import { CarrierBusy, CarrierRefused, CarrierSignIn, CarrierStop, checkAuth, makePayload, movePayload, pullPayload, readPayload, scopePayload, settingsPayload, type ApplyStage, type CarrierAuth, type CarrierOp, type FormRead, type MakeAsk, type MoveAsk, type MoveStage, type MsCarrier, type PullAsk, type ScopeAsk } from './types'

/**
 * The carrier's operations on the box browser (docs/agents/work-msforms.md
 * "The carrier"): each a fixed program, each checking its authorization
 * before its first step and every step guarded for its operation
 * (guard.ts). Before a step that changes settings, who can answer or
 * collecting, it reads the form fresh and stops on any drift, saying what it
 * had done.
 */

const BUTTON = ['button', 'link', 'menu button']
const ITEM = ['menu item', 'button', 'link', 'option']
/** The library's New menu item that makes a form, with or without the file type SharePoint puts before it. */
export const FORMS_SURVEY = /^(?:xlsx\s+)?Forms survey$/i
const TOGGLE = ['checkbox', 'switch']
/** A new option's own name, as Forms draws an empty field: "Option 3". */
const PLACEHOLDER = /^Option \d+$/
const TYPE_BUTTON: Record<MsQuestion['type'], RegExp> = { choice: /^Choice$/, text: /^Text$/, rating: /^Rating$/, date: /^Date$/, section: /^Section$/ }

/**
 * What the host's own rows say a form is, read inside the queue (review 15): the job and rev a grant must name, and
 * where its answers workbook must be. Never taken from the grant or the call.
 */
export interface RowFacts {
  workspaceId: string
  rev: number
  /** his switch for agents' changes: the pillar writes only under 'writes', checked in its turn */
  mode: 'suggests' | 'writes'
  /**
   * the folder the workbook must sit in and the workbook as the row names it; null where its library is not reached.
   * `movingFrom`: the folder of a move the row records from before the workbook existed (forms.ts `moveForm`);
   * `workbookFolder`: the folder the row's workbook is in, server-relative, once there is one.
   */
  pull: { siteUrl: string; folderServerPath: string; uniqueId: string | null; name: string; movingFrom?: string | null; workbookFolder?: string | null } | null
}

export interface OpsDeps {
  computer: FormsComputer
  host: string
  /** runs one operation with the box browser held: the queue, `useBoxBrowser`, his driving (session.ts) */
  exclusive<T>(fn: () => Promise<T>): Promise<T>
  /** the form's row as it stands, one row a form id; null when this host keeps none (or two) */
  rowOf(formId: string): RowFacts | null
  /** the folder's SharePoint page, made by the host from the library it reaches, for a job of this host; null when there is none */
  folderOf(workspaceId: string, folder: { libraryId: string; path: string }): { url: string } | null
  /** what the page needs before its controls show (a test's page answers at once) */
  patience?: { mount?: number; made?: number }
}

/** A row of the open "Go to" list by its words; a section's only among the rows after "Other sections" (a question's read the same). */
const goToRow = (x: Screen, words: string, section: boolean) => {
  const rows = [...x.elements.values()].filter((e) => e.role === 'row')
  const from = section ? rows.findIndex((e) => /^Other sections$/i.test(e.name ?? '')) + 1 : 0
  if (section && from === 0) return null
  return rows.slice(from).find((e) => (e.name ?? '').replace(/\s+/g, ' ').trim() === words && !e.states.includes('disabled')) ?? null
}

/** The Yes of Forms' question before a section goes with its questions. */
const yesIn = (x: Screen) => {
  const dialog = [...x.elements.values()].find((e) => e.role === 'dialog' && SECTION_AND_QUESTIONS.test(e.name ?? ''))
  return dialog ? one(x, BUTTON, /^Yes$/, { within: dialog.index }) : null
}

/** The last question at rest on the page: what the form's box is wheeled on. */
const lastAtRest = (x: Screen) => atRestButtons(x).at(-1)
const wheelUp = (e: { index: number }): ComputerAction => ({ action: 'scroll', element: e.index, scroll_direction: 'up', scroll_amount: 10 }) as ComputerAction

const short = (title: string): string => (title.length > 60 ? `${title.slice(0, 59)}…` : title)

/** A question's title as Forms reads back its at-rest name, for the check after an add. */
const sameTitle = (a: string, b: string): boolean => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim()

export function opsCarrier(deps: OpsDeps): MsCarrier {
  const { computer } = deps
  const mount = deps.patience?.mount ?? 10_000
  const madeWait = deps.patience?.made ?? 30_000

  const refuse = (why: string): never => {
    throw new CarrierRefused(`The carrier refused: ${why}. Nothing was done in Forms.`)
  }

  /**
   * The authorization for a form, checked against the host's own rows: the job and the rev expected are the form's row
   * as it stands now (review 15), never the grant's own; the payload is the call that runs.
   */
  const authorized = (auth: CarrierAuth, op: CarrierOp, formId: string, payload: unknown): RowFacts => {
    const row = deps.rowOf(formId)
    if (!row) return refuse('that form is not one this computer keeps')
    checkAuth(auth, { host: deps.host, workspaceId: row.workspaceId, target: { formId }, op, payload, rev: row.rev })
    return row
  }
  /** Runs `fn` in the queue with the grant checked there, against the row as it stands in its turn. */
  const checked = <T>(auth: CarrierAuth, op: CarrierOp, formId: string, payload: unknown, fn: (row: RowFacts) => Promise<T>): Promise<T> => {
    // checked once before waiting (a refusal says so at once), and again in its turn: a row that moved meanwhile refuses
    authorized(auth, op, formId, payload)
    return deps.exclusive(() => fn(authorized(auth, op, formId, payload)))
  }

  /**
   * Opens the form's builder in a window of its own, read once its title shows. The builder kept from an earlier
   * operation on the form is loaded again in place and driven instead: Forms does not tell an open builder what changed
   * elsewhere (live, 2026-11-25: a kept page still read Accept responses off after he turned it on in another window),
   * so a kept page is never read as it stood. The reload keeps its tab and its process; the open's cost is the load alone.
   */
  const openBuilder = async (formId: string, op: CarrierOp, suffix = ''): Promise<Page> => {
    const kept = suffix || !computer.reload ? null : await computer.kept?.(formId)
    if (kept) {
      const page = new Page(computer, kept, op, formId)
      // every read still checks the page's form id (steps.ts); a kept page that fails it, or will not load, is closed
      const fresh = await computer
        .reload!(kept)
        .then(() => page.until((s) => titleOf(s) !== '', mount))
        .catch(() => null)
      if (fresh?.got) return page
      await computer.close(kept).catch(() => {})
    }
    const window = await computer.open(`${builderOf(formId)}${suffix}`)
    // Every read of the page checks its live form id against `formId` (steps.ts `Page.read`): a page with none is refused too.
    const page = new Page(computer, window, op, formId)
    const { got } = await page.until((s) => titleOf(s) !== '' || countOf(s) !== null, mount)
    if (!got) page.stop('the form did not open in Forms')
    return page
  }

  /** Runs `fn` on the page, then closes it once Forms has saved; `keep` keeps a builder that ended well for the next operation on the form. */
  const closing = async <T>(page: Page | null, fn: () => Promise<T>, keep = false): Promise<T> => {
    let kept = false
    try {
      const out = await fn()
      // A change Forms is still saving is lost when its window closes (P1: a made form's title came back "Untitled form").
      if (page) {
        const { got } = await page.until((s) => !savingOf(s), mount)
        if (!got) page.stop('Forms did not finish saving the last change')
        if (keep && page.formId && computer.keep) {
          computer.keep(page.window, page.formId)
          kept = true
        }
      }
      return out
    } finally {
      if (page && !kept) await computer.close(page.window).catch(() => {})
    }
  }

  /** The Settings panel, open. */
  const openSettings = async (page: Page): Promise<Screen> => {
    const s = page.last ?? (await page.read())
    if (one(s, TOGGLE, ACCEPT_RESPONSES)) return s
    await page.act((x) => {
      const b = one(x, BUTTON, /^Settings$/i)
      return b ? [click(b)] : null
    }, 'Settings')
    const { screen, got } = await page.until((x) => one(x, TOGGLE, ACCEPT_RESPONSES), mount)
    if (!got) page.stop('the Settings panel did not open')
    return screen
  }

  /**
   * Opens Settings and closes it again: the click commits a question in edit and leaves the page at rest, with
   * "Add new question" at its foot (live, 2026-11-25: leaving by the form's title left its header in edit, which hides
   * that button). The panel's settings are kept on the page, so a read back after it needs no Settings again.
   */
  const rest = async (page: Page): Promise<MsFormSettings> => {
    const panel = await openSettings(page)
    // a toggle the panel does not show is read as on: an unread Accept responses never passes for off
    page.settings = settingsOf(panel, { ...(page.settings ?? MSFORM_NEW_SETTINGS), accepting: true })
    // the form's box wheeled up in the same batch, for the next add (`addQuestion`): one settling for both
    let wheeled = false
    await page.act((x) => {
      const close = one(x, BUTTON, SETTINGS_CLOSE)
      const last = lastAtRest(x)
      wheeled = !!(close && last)
      return close ? [click(close), ...(last ? [wheelUp(last)] : [])] : null
    }, 'closing Settings')
    page.wheeled = wheeled
    return page.settings
  }

  /** Sets one toggle in the open panel to `want`, read back. */
  const setToggle = async (page: Page, name: RegExp, want: boolean, words: string): Promise<void> => {
    const s = page.last ?? (await page.read())
    const t = one(s, TOGGLE, name)
    if (!t) return page.stop(`${words} was not in Settings`)
    if (isOn(t) === want) return
    await page.act((x) => {
      const y = one(x, TOGGLE, name)
      return y && isOn(y) !== want ? [click(y)] : null
    }, words)
    const back = one(page.last!, TOGGLE, name)
    if (isOn(back) !== want) page.stop(`${words} did not turn ${want ? 'on' : 'off'}`)
  }

  /** Who can answer, as asked: only the org (with its two boxes), or anyone. */
  const setAudience = async (page: Page, s: MsFormSettings): Promise<void> => {
    const radio = s.orgOnly ? /^Only people in .+ can respond/i : /^Anyone can respond/i
    const now = one(page.last!, ['radio'], radio)
    if (!now) return page.stop('who can fill out the form was not in Settings')
    if (!isOn(now)) {
      await page.act((x) => {
        const r = one(x, ['radio'], radio)
        return r ? [click(r)] : null
      }, s.orgOnly ? 'Only people in the organization' : 'Anyone can respond')
      if (!isOn(one(page.last!, ['radio'], radio))) page.stop('who can fill out the form did not change')
    }
    if (s.orgOnly) {
      await setToggle(page, /^Record name$/i, s.recordName, 'Record name')
      await setToggle(page, /^One response per person$/i, s.onePerPerson, 'One response per person')
    }
  }

  /** A date toggle and its field, as asked: absent turns it off. */
  const setDate = async (page: Page, name: 'Start date' | 'End date', value: string | undefined): Promise<void> => {
    const re = new RegExp(`^${name}$`, 'i')
    const box = one(page.last!, TOGGLE, re)
    if (!box) return value ? page.stop(`${name} was not in Settings`) : undefined
    if (!value) return setToggle(page, re, false, name)
    await setToggle(page, re, true, name)
    await page.act((x) => {
      const field = first(x, ['date', 'input'], new RegExp(`^${name}`, 'i'))
      return field ? [typeInto(field, value), tab(field)] : null
    }, name)
  }

  /** The question being edited, mounted, after a click that opens it. */
  const editing = async (page: Page) => {
    const { got } = await page.until((x) => questionInEdit(x), mount)
    return got
  }

  /** Writes a question's fields into the one in edit: its title, its options, its switches, each committed by Tab. */
  const fill = async (page: Page, q: MsQuestion): Promise<void> => {
    let edit = await editing(page)
    if (!edit) return page.stop(`the question "${short(q.title)}" did not open for editing`)
    await page.act((x) => {
      const e = questionInEdit(x)
      return e ? [typeInto(e.title, q.title), tab(e.title)] : null
    }, `the title "${short(q.title)}"`)
    if (q.type === 'choice') {
      const want = q.options ?? []
      // Each option goes into the next field still holding Forms' own "Option N", Add option is pressed only when none
      // shows, and the options are checked at rest, once the question is left: a field is never counted (P5: the field
      // last typed in is a text area, and a count of inputs alone took a second Add option and left "Option 4").
      const placeholders = (x: Screen) => (questionInEdit(x)?.options ?? []).filter((o) => PLACEHOLDER.test((o.value ?? '').trim()))
      // an option asked for in Forms' own words ("Option 2") keeps its field a placeholder: those are passed over
      let kept = 0
      for (let i = 0; i < want.length; i++) {
        const skip = kept
        // an empty field shows whole (only a typed row is redrawn): Add option only when none does
        let { got } = await page.until((x) => placeholders(x)[skip], Math.min(mount, 3_000))
        if (!got) {
          await page.act((x) => {
            const e = questionInEdit(x)
            return e?.addOption ? [click(e.addOption)] : null
          }, 'Add option')
          got = (await page.until((x) => placeholders(x)[skip], mount)).got
        }
        if (!got) return page.stop(`the option "${short(want[i])}" found no empty field`)
        // Never Return in an option field: it takes a suggestion chip.
        await page.act((x) => {
          const field = placeholders(x)[skip]
          return field ? [typeInto(field, want[i]), tab(field)] : null
        }, `the option "${short(want[i])}"`)
        if (PLACEHOLDER.test(want[i].trim())) kept++
      }
      // Fields Forms put there that were not asked for go, each read afresh (P1: an "Option 4" was left behind). An
      // option's Delete is the first Delete after its field, whatever its words, drawn only while its row is hovered.
      for (let guard = 0; guard < 20; guard++) {
        if (!placeholders(await page.read())[kept]) break
        await page.act((x) => {
          const field = placeholders(x)[kept]
          const del = field ? [...x.elements.values()].filter((e) => e.role === 'button' && e.index > field.index && /^Delete\b/.test(e.name ?? '') && !/^Delete question\b/.test(e.name ?? '')).sort((a, b) => a.index - b.index)[0] : null
          return del && field ? [{ action: 'mouse_move', element: field.index } as ComputerAction, click(del)] : null
        }, 'removing an option Forms added')
      }
      await toggleIn(page, 'multiple', Boolean(q.multiple), 'Multiple answers')
    }
    if (q.type === 'text') await toggleIn(page, 'long', Boolean(q.long), 'Long answer')
    // Required is set on every new question: Forms copies it from the last one.
    if (q.type !== 'section') await toggleIn(page, 'required', q.required, 'Required')
  }

  const toggleIn = async (page: Page, which: 'required' | 'multiple' | 'long', want: boolean, words: string): Promise<void> => {
    const e = questionInEdit(page.last!)
    const t = e?.[which]
    if (!t) return want ? page.stop(`${words} was not on the question`) : undefined
    if (isOn(t) === want) return
    await page.act((x) => {
      const y = questionInEdit(x)?.[which]
      return y && isOn(y) !== want ? [click(y)] : null
    }, words)
  }

  /** Adds one question at the end and checks it shows. */
  const addQuestion = async (page: Page, q: MsQuestion, before: number): Promise<void> => {
    // The form scrolls in a box of its own that runs past the window's foot. Once a question was added, "Add new
    // question" sits just inside that foot, so a press does not bring it to the middle, and its picker of types opens
    // below the window, where every press on a type misses (live, 2026-11-25). The box is first wheeled up on the last
    // question at rest: "Add new question" leaves the window, and its press brings it to the middle with room below.
    // Leaving the last add through Settings wheels it already (`rest`).
    if (!page.wheeled && lastAtRest(page.last ?? (await page.read())) && !one(page.last!, BUTTON, TYPE_BUTTON[q.type])) {
      await page.act((x) => {
        const last = lastAtRest(x)
        return last ? [wheelUp(last)] : []
      }, 'bringing "Add new question" into view')
    }
    page.wheeled = false
    const s = page.last!
    const add = one(s, BUTTON, /^(Add new question|Quick start with)$/i)
    const kind = one(s, BUTTON, TYPE_BUTTON[q.type])
    if (!kind) {
      if (!add) return page.stop(`"Add new question" was not on the page for "${short(q.title)}"`)
      await page.act((x) => {
        const a = one(x, BUTTON, /^(Add new question|Quick start with)$/i)
        return a ? [click(a)] : null
      }, 'Add new question')
    }
    await page.act((x) => {
      const k = one(x, BUTTON, TYPE_BUTTON[q.type])
      return k ? [click(k)] : null
    }, `the ${q.type} question type`)
    await fill(page, q)
    // Leaving the question commits it (Forms saves on leaving it); then it must show at rest, last, by its title. It is
    // left through Settings (`rest`): "Add new question" pressed while a question is open inserts one above it (P5), and
    // leaving by the form's title leaves its header in edit, which hides "Add new question" for the next add.
    await rest(page)
    const { got } = await page.until((x) => {
      const list = questionsOf(x)
      return list.length > before && sameTitle(list[list.length - 1]?.title ?? '', q.title)
    }, mount)
    if (!got) page.stop(`the question "${short(q.title)}" did not show after Add`)
    if (q.type === 'choice') {
      const shown = questionsOf(page.last!).at(-1)
      const options = shown && 'options' in shown ? (shown.options ?? []) : []
      if (JSON.stringify(options.map((o) => o.trim())) !== JSON.stringify((q.options ?? []).map((o) => o.trim()))) page.stop(`the question "${short(q.title)}" shows other options than asked`)
    }
  }

  /** Puts the item at `at` (a question or a section, by its place in the page) into edit, unless it already is. */
  const openQuestion = async (page: Page, at: number, list: readonly MsAnyQuestion[]): Promise<void> => {
    const now = placesOf(page.last ?? (await page.read()))[at]
    if (now && now.role !== 'button') return
    await page.act((x) => {
      const b = placesOf(x)[at]
      return b ? [click(b)] : null
    }, `the question "${short(list[at]?.title ?? String(at + 1))}"`)
  }

  /** Opens a section's own "More settings for section" and presses `item` in it (Move section, Remove section). */
  const sectionMenu = async (page: Page, at: number, list: readonly MsAnyQuestion[], item: RegExp, words: string): Promise<void> => {
    await page.act((x) => {
      const place = placesOf(x)[at]
      const menu = place ? sectionMenuOf(x, place) : null
      return menu ? [click(menu)] : null
    }, `the section "${short(list[at]?.title ?? '')}"'s menu`)
    await page.act((x) => {
      const m = one(x, ['menu item'], item)
      return m && !m.states.includes('disabled') ? [click(m)] : null
    }, words)
  }

  /** A question moved one place at a time by Move question up or down: Forms swaps it with the item beside it, a section's header too. */
  const moveQuestion = async (page: Page, list: MsAnyQuestion[], at: number, to: number): Promise<MsAnyQuestion[]> => {
    const title = list[at]!.title
    for (let now = at; now !== to; now += to < now ? -1 : 1) {
      await openQuestion(page, now, list)
      const up = to < now
      await page.act((x) => {
        const b = one(x, BUTTON, new RegExp(`^Move question ${up ? 'up' : 'down'}\\b`))
        return b && !b.states.includes('disabled') ? [click(b)] : null
      }, `Move "${short(title)}" ${up ? 'up' : 'down'}`)
    }
    return applyChange(list, { op: 'move', at, to })
  }

  /** A section moved with its questions by Move section: up or down its list of sections, then Done. */
  const moveSection = async (page: Page, list: MsAnyQuestion[], at: number, to: number): Promise<MsAnyQuestion[]> => {
    const next = applyChange(list, { op: 'move', at, to })
    const steps = ordinalOf(next, next.indexOf(list[at]!)) - ordinalOf(list, at)
    if (!steps) return next
    await sectionMenu(page, at, list, /^Move section$/i, 'Move section')
    for (let k = 0; k < Math.abs(steps); k++)
      await page.act((x) => {
        const b = one(x, BUTTON, steps < 0 ? /^Move up$/ : /^Move down$/)
        return b && !b.states.includes('disabled') ? [click(b)] : null
      }, `Move "${short(list[at]!.title)}" ${steps < 0 ? 'up' : 'down'}`)
    await page.act((x) => {
      const b = one(x, BUTTON, /^Done$/)
      return b ? [click(b)] : null
    }, 'closing the Move section list')
    return next
  }

  /** Forms' Branching options, entered through the item's own menu: a section's, or the question's in edit (live, 2026-11-30). */
  const toBranching = async (page: Page, at: number, list: readonly MsAnyQuestion[]): Promise<void> => {
    if (branchingShown(page.last ?? (await page.read()))) return
    if (list[at]!.type === 'section') await sectionMenu(page, at, list, /^Add branching$/i, 'Add branching')
    else {
      await openQuestion(page, at, list)
      await page.act((x) => {
        const b = one(x, BUTTON, /^More settings for question$/i)
        return b ? [click(b)] : null
      }, 'More settings for question')
      await page.act((x) => {
        const m = one(x, ['menu item'], /^Add branching$/i)
        return m ? [click(m)] : null
      }, 'Add branching')
    }
    const { got } = await page.until(branchingShown, mount)
    if (!got) page.stop("Forms' branching did not open")
  }

  /** Back to the builder from the Branching options, before any other change. */
  const leaveBranching = async (page: Page): Promise<void> => {
    if (!branchingShown(page.last ?? (await page.read()))) return
    await page.act((x) => {
      const b = one(x, BUTTON, /^Back$/)
      return b ? [click(b)] : null
    }, 'Back from the branching')
    const { got } = await page.until((x) => !branchingShown(x) && titleOf(x) !== '', mount)
    if (!got) page.stop('the form did not come back from its branching')
  }

  /**
   * Every rule the Branching options show: the sections' at once, and each choice with one answer opened in turn to
   * read its answers' (Forms shows a choice's answers only while it is opened).
   */
  const readRules = async (page: Page, list: readonly MsAnyQuestion[]): Promise<{ view: BranchingRead; answers: Map<number, { option: string; to: MsGoTo }[]> }> => {
    const answers = new Map<number, { option: string; to: MsGoTo }[]>()
    let n = 0
    for (const item of list) {
      if (item.type === 'section') continue
      const at = ++n
      if (item.type !== 'choice' || item.multiple) continue
      const shown = (x: Screen) => branchingOf(x).questions.find((y) => y.n === at)
      if (!shown(page.last ?? (await page.read()))?.answers)
        await page.act((x) => {
          const b = shown(x)?.button
          return b ? [click(b)] : null
        }, `the question "${short(item.title)}" in the branching`)
      const sections = branchingOf(page.last!).sections
      answers.set(at, (shown(page.last!)?.answers ?? []).flatMap((a) => {
        const to = goToOf(a.rule.name ?? '', sections)
        return to ? [{ option: a.option, to }] : []
      }))
    }
    return { view: branchingOf(page.last!), answers }
  }

  /** The rules of a form whose builder says it branches, read in a window of their own at the Branching options' address. */
  const rulesFor = async (formId: string, list: readonly MsAnyQuestion[], op: CarrierOp): Promise<MsAnyQuestion[]> => {
    const window = await computer.open(`${builderOf(formId)}&topview=Branch`)
    const page = new Page(computer, window, op, formId)
    try {
      const { got } = await page.until(branchingShown, mount)
      if (!got) return [...list]
      const { view, answers } = await readRules(page, list)
      return withRules(list, view, answers)
    } finally {
      await computer.close(window).catch(() => {})
    }
  }

  /** The form's final read with its rules: read where the page is at its branching, else in a window of their own when the builder says it branches. */
  const finalWithRules = async (page: Page, formId: string, op: CarrierOp): Promise<FormRead> => {
    let rules: Awaited<ReturnType<typeof readRules>> | null = null
    if (branchingShown(page.last ?? (await page.read()))) {
      rules = await readRules(page, questionsWhileBranching)
      await leaveBranching(page)
    }
    const read = await finalRead(page, formId)
    if (rules) return { ...read, questions: withRules(read.questions, rules.view, rules.answers) }
    return branchedOf(page.last!) ? { ...read, questions: await rulesFor(formId, read.questions, op) } : read
  }
  /** the list as the last change left it, for the rules read while the page is at its branching */
  let questionsWhileBranching: readonly MsAnyQuestion[] = []

  /** Reads the builder fresh and stops when its questions are not `before`: someone changed the form since. */
  const noDrift = (page: Page, before: readonly MsAnyQuestion[], after: string): void => {
    const now = questionsOf(page.last!)
    const moved = diffQuestions(before, now)
    if (moved.length) page.stop(`the form in Forms is not as it was read (${moved.slice(0, 2).join('; ')}), so nothing was changed${after}`, formOf(page.last!))
  }

  /**
   * One change, driven as Forms takes it, answering the list as the page now holds it: the shared rules' own
   * (`applyChange`), so the model after each step is what a fresh read shows.
   */
  const changeOne = async (page: Page, c: MsChange, list: MsAnyQuestion[]): Promise<MsAnyQuestion[]> => {
    if (c.op !== 'branch') await leaveBranching(page)
    switch (c.op) {
      case 'branch': {
        // the rules first (forward only, a section as a target, a known answer): nothing is pressed for one Forms refuses
        const next = applyChange(list, c)
        await toBranching(page, c.at, list)
        const k = ordinalOf(list, c.at)
        const n = list.slice(0, c.at + 1).filter((x) => x.type !== 'section').length
        const ruleOf = (x: Screen) => (c.option === undefined ? branchingOf(x).sections.find((y) => y.k === k)?.rule : branchingOf(x).questions.find((y) => y.n === n)?.answers?.find((a) => a.option === c.option)?.rule)
        if (c.option !== undefined && !ruleOf(page.last!))
          await page.act((x) => {
            const b = branchingOf(x).questions.find((y) => y.n === n)?.button
            return b ? [click(b)] : null
          }, `the question "${short(list[c.at]!.title)}" in the branching`)
        const want = c.to === 'next' ? 'Next' : c.to === 'end' ? 'End of the form' : `${ordinalOf(list, c.to)}. ${list[c.to]!.title}`.trim()
        await page.act((x) => {
          const r = ruleOf(x)
          return r ? [click(r)] : null
        }, `"Go to" of ${c.option === undefined ? `the section "${short(list[c.at]!.title)}"` : `"${short(c.option)}"`}`)
        await page.act((x) => {
          const row = goToRow(x, want, typeof c.to === 'number')
          return row ? [click(row)] : null
        }, `"${short(want)}" in "Go to"`)
        const { got } = await page.until((x) => (ruleOf(x)?.name ?? '').replace(/\s+/g, ' ').trim() === want, mount)
        if (!got) page.stop(`the rule did not read "${short(want)}" once set`)
        questionsWhileBranching = next
        return next
      }
      case 'add': {
        // the place is checked before anything is pressed: Forms' own rules for sections (`applyChange`)
        const want = applyChange(list, c)
        await addQuestion(page, c.question, list.length)
        let next = [...list, c.question]
        const target = (c.after ?? list.length - 1) + 1
        if (target === list.length) return want
        if (c.question.type !== 'section') return moveQuestion(page, next, list.length, target)
        // A section lands where a section starts (Move section, as an empty section), then the questions after its place
        // in that section are moved down past it, the last first, so they open the new section.
        let start = target
        while (start < list.length && list[start]!.type !== 'section') start++
        if (start < list.length) next = await moveSection(page, next, list.length, start)
        for (let k = start - 1; k >= target; k--) next = await moveQuestion(page, next, k, k + 1)
        return next
      }
      case 'change': {
        if (isOther(list[c.at])) page.stop(`"${short(list[c.at].title)}" is a kind of question only the Forms page changes`)
        await openQuestion(page, c.at, list)
        await fill(page, c.question)
        const next = [...list]
        next[c.at] = c.question
        return next
      }
      case 'remove': {
        const next = applyChange(list, c)
        if (list[c.at]!.type === 'section') {
          // Remove section offers the section alone (its questions join the section above) or it and its questions
          await sectionMenu(page, c.at, list, /^Remove section$/i, `Remove "${short(list[c.at]!.title)}"`)
          // Its two ways open as a submenu that the first press does not always show (live on 1.0.429: an empty
          // section's remove failed once, then took on a retry; by hand the second press showed it): pressed again then.
          const ways = (x: Screen) => [...x.elements.values()].some((e) => e.role === 'menu item' && /^(Just section|Section and questions)$/i.test(e.name ?? ''))
          if (!(await page.until(ways, Math.min(mount, 1_500))).got)
            await page.act((x) => {
              const m = one(x, ['menu item'], /^Remove section$/i)
              return m ? [click(m)] : null
            }, `Remove "${short(list[c.at]!.title)}" again`)
          await page.until(ways, mount)
          await page.act((x) => {
            const m = one(x, ['menu item'], c.withQuestions ? /^Section and questions$/i : /^Just section$/i)
            return m && !m.states.includes('disabled') ? [click(m)] : null
          }, c.withQuestions ? 'Section and questions' : 'Just section')
          if (c.withQuestions) {
            // it asks first, in a dialog of its own: its Yes alone (the guard holds it to that dialog)
            const { got } = await page.until((x) => yesIn(x), mount)
            if (!got) page.stop('Forms did not ask before removing the section and its questions')
            await page.act((x) => {
              const y = yesIn(x)
              return y ? [click(y)] : null
            }, 'Yes')
          }
          return next
        }
        await openQuestion(page, c.at, list)
        await page.act((x) => {
          const d = one(x, BUTTON, /^Delete question\b/i)
          return d ? [click(d)] : null
        }, `Delete "${short(list[c.at].title)}"`)
        return next
      }
      case 'move':
        return list[c.at]!.type === 'section' ? moveSection(page, list, c.at, c.to) : moveQuestion(page, list, c.at, c.to)
    }
  }

  const changeWordsDone = (c: MsChange, list: readonly MsAnyQuestion[]): string =>
    c.op === 'add' ? `added "${short(c.question.title)}"` : c.op === 'remove' ? `removed "${short(list[c.at]?.title ?? '')}"` : c.op === 'move' ? `moved "${short(list[c.at]?.title ?? '')}"` : c.op === 'branch' ? `set where "${short(c.option ?? list[c.at]?.title ?? '')}" goes` : `changed "${short(list[c.at]?.title ?? '')}"`

  /**
   * The form as a final read sees it. Settings this visit already read, with nothing in edit since, are not opened
   * again; otherwise the panel is opened and closed first (`rest`: a click there commits a question in edit). The page
   * is left at rest either way, for the next operation on it.
   */
  const finalRead = async (page: Page, formId: string): Promise<FormRead> => {
    const now = page.last ?? (await page.read())
    const settings = page.settings && !questionInEdit(now) ? page.settings : await rest(page)
    return formOf(page.last ?? (await page.read()), { formId, was: settings })
  }

  /**
   * The form as a stop leaves it, read at rest (Settings opened and closed commits what is in edit). A page that will
   * not come to rest gives no read: the row keeps its questions as they were, rather than a list missing the item in edit.
   */
  const restRead = async (page: Page, formId: string): Promise<FormRead | null> => {
    try {
      const now = await page.read()
      if (editingOf(now)) await rest(page)
      const screen = page.last ?? (await page.read())
      return editingOf(screen) ? null : formOf(screen, { formId, ...(page.settings ? { was: page.settings } : {}) })
    } catch {
      return null
    }
  }

  return {
    async read(auth, formId) {
      // a read grant of its own: it presses only Settings open and closed, and changes nothing
      return checked(auth, 'read', formId, readPayload(formId), async () => {
        const page = await openBuilder(formId, 'read')
        return closing(page, () => finalWithRules(page, formId, 'read'), true)
      })
    },

    async warm(auth, formId) {
      // a read grant: the builder opened (or the one kept), its title read, nothing pressed, and kept for the next press
      return checked(auth, 'read', formId, readPayload(formId), async () => {
        const page = await openBuilder(formId, 'read')
        await closing(page, async () => undefined, true)
      })
    },

    async make(auth, ask: MakeAsk) {
      const workspaceId = ask.workspaceId
      // The folder's page is the host's own, from the library it reaches for this job: the call's address must be it,
      // the grant must name it, and only it is opened.
      const expected = (): string => {
        const page = deps.folderOf(workspaceId, ask.folder)
        if (!page) return refuse('that folder is not one this job may make a form in on this computer')
        if (page.url !== ask.folderUrl) refuse("the folder's page is not the one this computer makes for it")
        checkAuth(auth, { host: deps.host, workspaceId, target: { folder: ask.folder }, op: 'make', payload: makePayload({ ...ask, folderUrl: page.url }), rev: 0 })
        return page.url
      }
      expected()
      return deps.exclusive(async () => {
        ask.stage?.('opening')
        const folderUrl = expected()
        const folderWindow = await computer.open(folderUrl)
        const folder = new Page(computer, folderWindow, 'make')
        let formId: string | null = null
        let window: string | null = null
        try {
          const { got } = await folder.until((s) => one(s, BUTTON, /^(Create or upload|New)$/i), mount)
          if (!got) folder.stop('the folder\'s "Create or upload" was not on its page, so no form was made')
          ask.stage?.('making')
          await folder.act((x) => {
            const b = one(x, BUTTON, /^(Create or upload|New)$/i)
            return b ? [click(b)] : null
          }, 'Create or upload')
          await folder.act((x) => {
            // SharePoint names it with its file type first: "xlsx Forms survey" (P1, 2026-11-24)
            const item = one(x, ITEM, FORMS_SURVEY)
            return item ? [click(item)] : null
          }, 'Forms survey')
          // The new form opens in a window the folder's page opened (Chromium's opener), or in the folder's page itself;
          // its id is in that page's address once Forms has made it. No other page is looked at: a Forms page another
          // tab opened meanwhile is never taken for this job's form (review 16).
          for (let waited = 0; waited <= madeWait && !formId; waited += 250) {
            const mine = (await computer.windows()).filter((w) => w.id === folderWindow || w.opener === folderWindow)
            const made = mine.flatMap((w) => (isFormsUrl(w.url) && formIdOf(w.url) ? [{ id: formIdOf(w.url)!, window: w.id }] : []))
            if (made.length > 1) folder.stop("the folder's page opened more than one form, so none was taken")
            if (made.length === 1) {
              formId = made[0]!.id
              window = made[0]!.window
            } else await computer.wait(250)
          }
        } finally {
          // the folder's page may itself be the form's now: then it stays open for the form's steps
          if (window !== folderWindow) await computer.close(folderWindow).catch(() => {})
        }
        if (!formId || !window) throw new CarrierStop('Forms did not show the new form in time. It may have made one in the folder: look in Forms before trying again.', null, null)
        const page = new Page(computer, window, 'make', formId)
        try {
          return await closing(page, async () => {
            const { got } = await page.until((s) => titleOf(s) !== '', mount)
            // The welcome page has no title: nothing is pressed on it.
            if (!got) page.stop('Forms opened its welcome page, not the new form; nothing was pressed there', { ...emptyRead(formId!), settings: { ...MSFORM_NEW_SETTINGS, accepting: true } })
            // The first step on the new form: Accept responses off, read back.
            ask.stage?.('setting')
            try {
              await openSettings(page)
              await setToggle(page, ACCEPT_RESPONSES, false, 'Accept responses')
            } catch (err) {
              // the stop says a fixed sentence; what failed is for a proof's own log (TC_CARRIER_DEBUG)
              if (process.env.TC_CARRIER_DEBUG) console.error('[carrier] make: Accept responses off failed:', err)
              const read = formOf(page.last ?? (await page.read()), { formId: formId! })
              throw new CarrierStop(MAY_TAKE_ANSWERS_STOP, { ...read, formId: formId!, settings: { ...read.settings, accepting: true } })
            }
            page.done.push(ACCEPT_OFF_DONE)
            await setAudience(page, ask.settings)
            await setDate(page, 'Start date', ask.settings.startDate)
            await setDate(page, 'End date', ask.settings.endDate)
            page.done.push('set who can answer')
            // the panel as set, read back: what the final read keeps for the toggles it no longer shows (Accept responses unread is on)
            const panel = settingsOf(page.last ?? (await page.read()), { ...MSFORM_NEW_SETTINGS, accepting: true })
            await page.act((x) => {
              const close = one(x, BUTTON, SETTINGS_CLOSE)
              return close ? [click(close)] : []
            }, 'closing Settings')
            // The title first, so the workbook takes it.
            ask.stage?.('naming')
            await page.act((x) => {
              const b = formTitleButton(x)
              return b ? [click(b)] : null
            }, 'the form title')
            const { got: field } = await page.until((x) => one(x, ['text area', 'input'], /^Form title$/), mount)
            if (!field) page.stop('the form title did not open for typing', formOf(page.last!, { formId: formId! }))
            await page.act((x) => {
              const f = one(x, ['text area', 'input'], /^Form title$/)
              return f ? [typeInto(f, ask.title), tab(f)] : null
            }, 'the form title')
            if (ask.description) {
              await page.act((x) => {
                const d = one(x, ['input', 'text area'], /^Form description$/)
                return d ? [typeInto(d, ask.description), tab(d)] : null
              }, 'the description')
            }
            page.done.push(`named it "${short(ask.title)}"`)
            if (ask.questions.length) ask.stage?.('asking')
            for (let i = 0; i < ask.questions.length; i++) {
              try {
                await addQuestion(page, ask.questions[i], i)
              } catch {
                const read = formOf(await page.read(), { formId: formId! })
                throw new CarrierStop(`Made the form and added ${i} of ${ask.questions.length} questions; the next, "${short(ask.questions[i].title)}", did not show after Add. The form holds the first ${i}.`, read)
              }
            }
            // With no questions (New → Form in Files) nothing can be left in edit: the builder is read once it has
            // saved, its settings those the panel read back, so Settings is not opened a second time (about 4 s).
            if (!ask.questions.length) {
              const { screen } = await page.until((x) => !savingOf(x) && titleOf(x) !== '', mount)
              return { read: formOf(screen, { formId: formId!, was: panel }) }
            }
            return { read: await finalRead(page, formId!) }
          }, true)
        } catch (err) {
          throw keptStop(page, formId, err)
        }
      })
    },

    async write(auth, formId, changes, before, stage?: (s: ApplyStage) => void) {
      return checked(auth, 'write', formId, { changes, before }, async (row) => {
        // An agent's change runs only while the form is in Agent writes as it stands in this turn: his switch to Agent
        // suggests meanwhile refuses it before the page is touched.
        if (auth.by === 'pillar' && row.mode !== 'writes') refuse('the form is in Agent suggests now, so the change waits for the owner')
        // A thread's write waits for no one: its stop says what failed and that nothing waits. His Accept's keeps the rest.
        const thread = auth.by === 'pillar'
        stage?.({ stage: 'opening' })
        // how many changes were made, said on any stop: his Accept keeps the rest waiting (forms.ts `review`)
        let did = 0
        const page = await openBuilder(formId, 'write').catch((err) => Promise.reject(err instanceof CarrierStop ? Object.assign(err, { done: 0 }) : err))
        return closing(page, async () => {
          // Under Agent writes a change goes in whether or not the form takes answers (his mode, work-msforms.md).
          page.settings = null
          noDrift(page, before, thread ? '. Read the form again before changing it' : '')
          let list = [...before]
          const said: string[] = []
          for (let i = 0; i < changes.length; i++) {
            stage?.({ stage: 'changing', at: i + 1, of: changes.length })
            // what the change is said as: the list before it (a removed item's title is gone after)
            const was = list
            try {
              list = await changeOne(page, changes[i], list)
            } catch (err) {
              // the page as it stands once at rest: a read with a question or section still in edit misses it, and a
              // row stored from it then drifts at the next write (live, 2026-11-30: "Added a Section “Player”")
              const read = await restRead(page, formId)
              const did = said.slice(0, i)
              // a control the page does not have: trying again cannot help, so the change never waits
              const missing = err instanceof CarrierStop && err.missing
              throw Object.assign(new CarrierStop(stopWords({ did, at: i, of: changes.length, words: changeWords(changes[i], list), missing, thread }), read), { detail: (err as Error).message, missing })
            }
            said.push(changeWordsDone(changes[i], was))
            page.done.push(said.at(-1)!)
            did = i + 1
          }
          stage?.({ stage: 'reading' })
          return { read: await finalWithRules(page, formId, 'write') }
        }, true).catch((err) => Promise.reject(err instanceof CarrierStop && err.done === null ? Object.assign(err, { done: did }) : err))
      })
    },

    async settings(auth, formId, patch) {
      return checked(auth, 'settings', formId, patch, async (row) => {
        const page = await openBuilder(formId, 'settings')
        return closing(page, async () => {
          const panel = await openSettings(page)
          const now = settingsOf(panel)
          // Under Agent suggests an agent's settings run only on a draft (Accept responses off); a closing end date is the one
          // setting it sets on a form taking answers. Under Agent writes a narrowing runs on either.
          const onlyEnd = Object.keys(patch).every((k) => k === 'endDate')
          if (auth.by === 'pillar' && row.mode !== 'writes' && now.accepting && !onlyEnd) page.stop('the form takes answers now, so its settings were not changed')
          // An agent's end date only shortens the window; a later one, or none, waits for the owner.
          if (auth.by === 'pillar' && now.accepting && !shortens(now.endDate, patch.endDate)) page.stop('a later end date, or none, lets more people answer, so it was not set; it waits for the owner')
          if (patch.orgOnly === false && now.orgOnly && auth.by === 'pillar') page.stop('who can answer is not widened without the owner\'s press')
          if (patch.orgOnly !== undefined || patch.recordName !== undefined || patch.onePerPerson !== undefined) await setAudience(page, { ...now, ...patch })
          if ('startDate' in patch) await setDate(page, 'Start date', patch.startDate)
          if ('endDate' in patch) await setDate(page, 'End date', patch.endDate)
          if (patch.accepting === false) await setToggle(page, ACCEPT_RESPONSES, false, 'Accept responses')
          return { read: await finalRead(page, formId) }
        })
      })
    },

    async collect(auth, formId, settings) {
      return checked(auth, 'collect', formId, settingsPayload(settings), async () => {
        const page = await openBuilder(formId, 'collect')
        return closing(page, async () => {
          await openSettings(page)
          await setAudience(page, settings)
          await setDate(page, 'Start date', settings.startDate)
          await setDate(page, 'End date', settings.endDate)
          await setToggle(page, ACCEPT_RESPONSES, true, 'Accept responses')
          page.done.push('turned Accept responses on')
          await page.act((x) => {
            const b = one(x, BUTTON, /^Collect responses$/i)
            return b ? [click(b)] : null
          }, 'Collect responses')
          // The link is read from the dialog, never sent or copied from it.
          const { got } = await page.until((x) => linkOf(x), mount)
          const link = got && formIdOf(got) === formId ? got : respondOf(formId)
          await page.act((x) => {
            const close = one(x, BUTTON, /^Close$/i)
            return close ? [click(close)] : []
          }, 'closing the dialog')
          const read = await finalRead(page, formId)
          return { read: { ...read, link }, link }
        })
      })
    },

    async audience(auth, formId, settings) {
      return checked(auth, 'audience', formId, settingsPayload(settings), async () => {
        const page = await openBuilder(formId, 'audience')
        return closing(page, async () => {
          await openSettings(page)
          await setAudience(page, settings)
          return { read: await finalRead(page, formId) }
        })
      })
    },

    async close(auth, formId, open) {
      if (open && auth.by === 'pillar') throw new CarrierRefused('The carrier refused: an agent\'s reopen waits for the owner\'s press. Nothing was done in Forms.')
      return checked(auth, 'close', formId, { open }, async () => {
        const page = await openBuilder(formId, 'close')
        return closing(page, async () => {
          await openSettings(page)
          await setToggle(page, ACCEPT_RESPONSES, open, 'Accept responses')
          return { read: await finalRead(page, formId) }
        })
      })
    },

    async count(auth, formId) {
      return checked(auth, 'count', formId, readPayload(formId), async () => {
        const page = await openBuilder(formId, 'count', '&analysis=true')
        return closing(page, async () => {
          const { screen, got } = await page.until((x) => countOf(x) !== null, Math.max(mount, RESPONSES_VIEW_MS))
          if (got === null) page.stop('the Responses view showed no count')
          return { count: countOf(screen) ?? 0, read: formOf(screen, { formId }) }
        })
      })
    },

    async pull(auth, formId, ask: PullAsk) {
      const { pullWorkbook } = await import('./pull')
      return checked(auth, 'pull', formId, pullPayload(formId, ask), (row) => {
        // the folder and the workbook the call names must be the row's own, read now: a grant made for them is not enough
        const want = row.pull
        if (!want) return refuse('the folder that form was made in is not one this computer reaches now')
        if (want.siteUrl !== ask.siteUrl || want.folderServerPath !== ask.folderServerPath) refuse("the workbook was asked of another folder than the form's own")
        if (want.uniqueId !== ask.uniqueId || want.name !== ask.name) refuse("the workbook asked for is not the one the form's row names")
        // a move of a first workbook rides only on the move the row itself records, never on the call's word
        if ((want.movingFrom ?? null) !== (ask.movingFrom ?? null)) refuse("the move asked is not the one the form's row records")
        return pullWorkbook({ computer, mount, openResponses: () => openBuilder(formId, 'pull', '&analysis=true') }, formId, ask)
      })
    },

    async move(auth, formId, ask: MoveAsk, stage?: (s: MoveStage) => void) {
      const { moveWorkbook, sameLibrary, samePath, OTHER_LIBRARY } = await import('./move')
      return checked(auth, 'move', formId, movePayload(formId, ask), async (row) => {
        // the site, the workbook and the folder it is in are the row's own, read now; the target is in the same library
        const want = row.pull
        if (!want) return refuse('the folder that form was made in is not one this computer reaches now')
        if (want.siteUrl !== ask.siteUrl) refuse("the move was asked on another site than the form's own")
        if (!want.uniqueId || want.uniqueId !== ask.uniqueId || !want.workbookFolder || !samePath(want.workbookFolder, ask.from)) refuse("the workbook asked for is not the one the form's row names")
        if (!sameLibrary(want.folderServerPath, ask.to) || !sameLibrary(ask.from, ask.to)) throw new CarrierRefused(OTHER_LIBRARY)
        // his press or the card said who can open each folder: a move runs only against that word
        if (ask.audience === undefined) refuse('a move runs only once who can open each folder was said')
        stage?.('opening')
        const site = await computer.open(ask.siteUrl)
        try {
          return { workbook: await moveWorkbook(computer, site, formId, ask, stage) }
        } finally {
          await computer.close(site).catch(() => {})
        }
      })
    },

    async scope(auth, formId, ask: ScopeAsk) {
      const { audienceOf, sameLibrary, CANNOT_TELL, OTHER_LIBRARY } = await import('./move')
      return checked(auth, 'scope', formId, scopePayload(formId, ask), async (row) => {
        const want = row.pull
        if (!want) return refuse('the folder that form was made in is not one this computer reaches now')
        if (want.siteUrl !== ask.siteUrl) refuse("the folders were asked on another site than the form's own")
        if (!sameLibrary(want.folderServerPath, ask.to) || !sameLibrary(ask.from, ask.to)) throw new CarrierRefused(OTHER_LIBRARY)
        const site = await computer.open(ask.siteUrl)
        try {
          const audience = await audienceOf(computer, site, ask.siteUrl, ask.from, ask.to)
          if (audience === null) throw new CarrierStop(CANNOT_TELL, null, formId)
          return { audience }
        } finally {
          await computer.close(site).catch(() => {})
        }
      })
    }
  }
}

/** Whether an end date moves the close earlier: a date where there was none, or an earlier one. Unreadable dates do not. */
export function shortens(now: string | undefined, next: string | undefined): boolean {
  if (!next) return false
  const n = Date.parse(next)
  if (Number.isNaN(n)) return false
  if (!now) return true
  const c = Date.parse(now)
  return !Number.isNaN(c) && n < c
}


/**
 * A write's stop in the words of whoever asked it. His Accept: what went in, then the change that did not take, which
 * waits for his Accept all again, or, where the page has no control for it, waits no more. A thread's: what failed, and
 * that nothing waits, since a thread's change under Agent writes is never kept for him.
 */
export function stopWords(o: { did: readonly string[]; at: number; of: number; words: string; missing: boolean; thread: boolean }): string {
  const head = o.did.length ? `Wrote ${o.at} of ${o.of} changes (${o.did.join('; ')}). ` : 'Nothing was written. '
  const left = o.of - o.at - 1
  const which = `Forms did not take the next, ${o.words}${o.missing ? ': the page has no control for it' : ''}`
  if (o.thread) return `${head}${which}${left ? `, and the ${left} after it ${left === 1 ? 'was' : 'were'} not tried` : ''}. Nothing waits for the owner.`
  if (o.missing) return `${head}${which}, so it no longer waits.${left ? ` ${left === 1 ? 'The 1 after it still waits' : `The ${left} after it still wait`}: press Accept all to try again.` : ''}`
  return `${head}${which}. ${left ? `It and the ${left} after it still wait` : 'It still waits'}: press Accept all to try again.`
}

const ACCEPT_OFF_DONE = 'made the form with Accept responses off'
const MAY_TAKE_ANSWERS_STOP = 'The form was made but may take answers until Accept responses is off. Open it and turn that off, or delete it.'

/**
 * A make that fails once Forms has made the form, in any way (the box browser stopped under its memory cap, a sign-in,
 * his driving), names the form, so its row is kept and he sees it: a form in Forms that no row knows is one he can
 * neither see nor delete from Work (P5: a browser stopped mid-make left one). Whether it may take answers is said
 * from what the make had done.
 */
export function keptStop(page: Page, formId: string, err: unknown): CarrierStop {
  if (err instanceof CarrierStop && err.formId) return err
  if (!page.done.includes(ACCEPT_OFF_DONE)) return new CarrierStop(MAY_TAKE_ANSWERS_STOP, null, formId)
  const why = err instanceof CarrierSignIn ? 'Microsoft asked for a sign-in' : err instanceof CarrierBusy ? 'the box browser was taken for driving' : 'the box browser stopped'
  return new CarrierStop(`${page.done.join('; ')}; then ${why} before the make finished. The form is in Forms as far as it got.`, { ...emptyRead(formId), settings: { ...MSFORM_NEW_SETTINGS, accepting: false } }, formId)
}

const emptyRead = (formId: string): FormRead => ({ formId, title: '', description: '', questions: [], settings: MSFORM_NEW_SETTINGS, count: null, signedInAs: null, link: null })

/** Steps the guard allows for one operation, exported for tests that send a step straight at it. */
export type GuardedStep = ComputerAction
