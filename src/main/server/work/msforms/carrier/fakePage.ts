import { screenOfObservation, type Screen } from '@shared/computer/outward'
import type { ComputerAction } from '@shared/computer/protocol'
import { builderOf, type MsAnyQuestion, type MsFormSettings, type MsGoTo, type MsQuestion } from '@shared/work/msforms'

/** Whether any answer or section of the list has a rule. */
const branched = (list: readonly MsAnyQuestion[]): boolean => list.some((x) => x.type !== 'other' && (!!x.then || !!x.branches?.length))
import type { FormsComputer } from './steps'

/**
 * A Forms page for tests, drawn in the trial's names (trial-raw.md §5) as the
 * box browser's read prints them: a builder with its title, questions,
 * Settings panel and Collect responses dialog, and a SharePoint folder page
 * whose "Forms survey" makes one. Every read numbers its elements afresh, so
 * a step that reuses an index from an older read misses, as on the real page.
 * `log` keeps every step the carrier took, by what it pressed.
 */

const q = (s: string): string => JSON.stringify(s)
const TYPE_WORD: Record<MsQuestion['type'], string> = { choice: 'Choice', text: 'Text', rating: 'Rating', date: 'Date', section: 'Section' }

export interface FakeFormState {
  formId: string
  title: string
  description: string
  questions: MsAnyQuestion[]
  settings: MsFormSettings
  count: number
}

interface Editing {
  at: number
  draft: MsQuestion
}

type Hit = { what: string; run(text?: string): void }

interface Ui {
  panel: boolean
  dialog: boolean
  adding: boolean
  editing: Editing | null
  titleEdit: boolean
  header?: boolean
  scrolled?: boolean
  low?: boolean
  /** a section's "More settings for section" menu is open: the section's ordinal among Forms' sections, from 1 */
  sectionMenu?: number | null
  /** Remove section was pressed once and its submenu is not yet shown (`removeNeedsTwo`) */
  pressedRemove?: boolean
  /** its Remove section submenu */
  removing?: boolean
  /** Forms' Branching options are shown in place of the builder (live, 2026-11-30) */
  branching?: boolean
  /** the choice expanded there, by its place in the list */
  expanded?: number | null
  /** the "Go to" list open there: an item's place and, for a choice, the answer */
  goList?: { at: number; option?: string } | null
  /** the question in edit's "More settings for question" menu is open */
  questionMenu?: boolean
  /** Forms' question before a section goes with its questions (live, 2026-11-30) */
  confirm?: { start: number; end: number; own: boolean } | null
  /** the Move section list: the sections' order as it is being arranged (ordinals), and the one moved */
  moving?: { order: number[]; at: number } | null
}

/**
 * Forms' sections over a flat list: a section and the questions after it, up to the next. A form whose first item is
 * a question opens in Forms' own untitled section, which is a section like any other (Move section moves it).
 */
export function sectionBlocks(list: readonly MsAnyQuestion[]): { start: number; end: number; own: boolean }[] {
  const out: { start: number; end: number; own: boolean }[] = []
  if (!list.some((x) => x.type === 'section')) return out
  let start = 0
  if (list[0]?.type !== 'section') {
    let end = 0
    while (end < list.length && list[end].type !== 'section') end++
    out.push({ start: 0, end, own: true })
    start = end
  }
  while (start < list.length) {
    let end = start + 1
    while (end < list.length && list[end].type !== 'section') end++
    out.push({ start, end, own: false })
    start = end
  }
  return out
}

export class FakeForms implements FormsComputer {
  readonly forms = new Map<string, FakeFormState>()
  readonly log: string[] = []
  /** pages by window id: a builder of a form, or a folder */
  private pages = new Map<string, { kind: 'builder'; formId: string; results?: boolean } | { kind: 'folder'; menu: boolean } | { kind: 'site'; url: string }>()
  /** a builder window opened at its Branching options (`&topview=Branch`) */
  private branchOpened = new Set<string>()
  /** the page each popup was opened from, as Chromium's openerId says it */
  private openers = new Map<string, string>()
  /** another Forms page opens at the same moment as a make's, from some other page, after the make's own */
  stray = false
  strayId: string | null = null
  /** the make's new page reports no opener (a browser that does not say one) */
  noOpener = false
  private ui = new Map<string, Ui>()
  private hits = new Map<number, Hit>()
  private render = 0
  private nextWindow = 1
  /** a toggle this page will not turn, by its name: the next press on it does nothing */
  stuck = new Set<string>()
  /** questions whose title the page drops on Tab (an add that "does not show") */
  dropTitles = new Set<string>()
  /** pages a folder's Forms survey makes start with Accept responses on, as Forms does */
  made = 0
  /** the next Forms survey opens Forms' welcome page instead */
  welcome = false
  /** the form's own title button is drawn twice (a page whose layout moved): which to press is not known, so a make stops at its title */
  twoTitles = false
  /** how many more reads show the last change still saving ("… Saving...") */
  saving = 0
  /** the page never says the change is saved */
  neverSaves = false
  /** as Forms does (P5): the option field last typed in or added is drawn as a text area, the others as inputs */
  activeAsTextArea = false
  private activeOption: number | null = null
  /** as Forms does (P5): "Add new question" pressed while a question is open inserts above it and leaves it open */
  insertsBetween = false
  /**
   * As Forms does (live, 2026-11-25): the form's header stays in edit after Tab leaves its title, and while it is open a
   * form with questions draws no "Add new question", only "Insert new question" at its top. A click on Settings or a
   * question closes it.
   */
  headerStaysOpen = false
  /** As Forms does on a long form (live, 2026-11-25): the type picker opens below the window, and a press there misses until a scroll */
  pickerBelowFold = false
  /** as Forms did live on 1.0.429: Remove section's submenu shows only on its second press */
  removeNeedsTwo = false
  /** a page with no Move question up or down on a question in edit: a change that needs them has no control to press */
  noMoveButtons = false
  /** forms deleted in Forms: their builder draws Forms' "This form doesn't exist" page (P5) */
  gone = new Set<string>()
  /** the browser stops once a step of this name was taken (the box browser's memory cap, P5): every call after it fails */
  diesAfter: string | null = null
  private dead = false
  files = new Map<string, { UniqueId: string; Name: string; ServerRelativeUrl: string; TimeLastModified: string; bytes: Uint8Array }>()

  add(form: FakeFormState): void {
    this.forms.set(form.formId, form)
  }

  async open(url: string): Promise<string> {
    const id = `#${this.nextWindow++}`
    const m = /[?&]id=([^&]+)/.exec(url)
    if (/forms\.cloud\.microsoft/.test(url) && m) this.pages.set(id, { kind: 'builder', formId: decodeURIComponent(m[1]), results: /analysis=true/.test(url) })
    else if (/\/_api\//.test(url) || !/AllItems\.aspx/.test(url)) this.pages.set(id, { kind: 'site', url })
    else this.pages.set(id, { kind: 'folder', menu: false })
    if (/topview=Branch/.test(url)) this.branchOpened.add(id)
    this.ui.set(id, { panel: false, dialog: false, adding: false, editing: null, titleEdit: false, branching: this.branchOpened.has(id) })
    this.log.push(`open ${url}`)
    return id
  }
  async windows() {
    return [...this.pages.entries()].map(([id, p]) => ({
      id,
      url: p.kind === 'builder' ? builderOf(p.formId) : p.kind === 'site' ? p.url : 'https://purdue0.sharepoint.com/sites/RecWell/Shared%20Documents/Forms/AllItems.aspx',
      ...(this.openers.has(id) ? { opener: this.openers.get(id)! } : {})
    }))
  }
  async close(window: string): Promise<void> {
    this.pages.delete(window)
    this.log.push(`close ${window}`)
  }
  async wait(): Promise<void> {}
  async fetch(_window: string, url: string, o: { bytes?: boolean } = {}) {
    const byId = /GetFileById\('([^']+)'\)/.exec(url)
    const byPath = /GetFileByServerRelativeUrl\('([^']+)'\)/.exec(url)
    const folder = /GetFolderByServerRelativeUrl\('([^']+)'\)/.exec(url)
    if (folder) return { status: 200, json: { UniqueId: 'parent-1' } }
    const file = byId ? [...this.files.values()].find((f) => f.UniqueId === byId[1]) : byPath ? this.files.get(byPath[1].replace(/''/g, "'")) : undefined
    if (!file) return { status: 404 }
    if (o.bytes) return { status: 200, bytes: file.bytes }
    const { bytes: _b, ...facts } = file
    return { status: 200, json: facts }
  }

  async read(window: string): Promise<Screen> {
    if (this.dead) throw new Error('The box browser could not read the page.')
    const page = this.pages.get(window)
    if (!page) throw new Error('no such window')
    const ui = this.ui.get(window)!
    this.hits.clear()
    const base = ++this.render * 1000
    let n = base
    const lines: string[] = []
    const el = (depth: number, line: string, hit?: Hit): number => {
      const i = ++n
      lines.push(`${'  '.repeat(depth)}[${i}] ${line}`)
      if (hit) this.hits.set(i, hit)
      return i
    }
    if (page.kind === 'site') {
      el(0, `window "Site"`)
      el(1, `input "Address and search bar" = ${q(page.url)}`)
      return screenOfObservation(`app "Chromium" · window "Site" · 1280×800\n${lines.join('\n')}`, { bundleId: 'org.chromium.Chromium', name: 'Chromium' })!
    }
    if (page.kind === 'builder' && this.gone.has(page.formId)) {
      el(0, 'window "Microsoft Forms"')
      el(1, `input "Address and search bar" = ${q(builderOf(page.formId))}`)
      el(1, `heading "This form doesn’t exist"`)
      el(1, 'text "Please make sure the link is correct and try again."')
      el(1, 'button "Technical details"')
      return screenOfObservation(`app "Chromium" · window "Microsoft Forms" · 1280×800\n${lines.join('\n')}`, { bundleId: 'org.chromium.Chromium', name: 'Chromium' })!
    }
    if (page.kind === 'folder') {
      el(0, `window "RecWell - Documents"`)
      el(1, `input "Address and search bar" = "https://purdue0.sharepoint.com/sites/RecWell/Shared%20Documents/Forms/AllItems.aspx"`)
      el(1, 'button "Create or upload"', { what: 'Create or upload', run: () => void (page.menu = true) })
      if (page.menu) {
        el(1, 'menu "Create or upload"')
        el(2, 'menu item "Word document"', { what: 'Word document', run: () => {} })
        el(2, 'menu item "xlsx Forms survey"', {
          what: 'Forms survey',
          run: () => {
            const formId = `FakeFormId${String(++this.made).padStart(14, '0')}`
            this.add({ formId, title: this.welcome ? '' : 'Untitled form', description: '', questions: [], settings: { accepting: true, orgOnly: true, recordName: true, onePerPerson: false }, count: 0 })
            const id = `#${this.nextWindow++}`
            this.pages.set(id, { kind: 'builder', formId })
            if (!this.noOpener) this.openers.set(id, window)
            this.ui.set(id, { panel: false, dialog: false, adding: false, editing: null, titleEdit: false })
            if (this.stray) {
              const other = `FakeFormId${String(++this.made).padStart(14, '0')}`
              this.add({ formId: other, title: 'Untitled form', description: '', questions: [], settings: { accepting: true, orgOnly: true, recordName: true, onePerPerson: false }, count: 0 })
              const sid = `#${this.nextWindow++}`
              this.pages.set(sid, { kind: 'builder', formId: other })
              this.openers.set(sid, '#999')
              this.ui.set(sid, { panel: false, dialog: false, adding: false, editing: null, titleEdit: false })
              this.strayId = other
            }
          }
        })
      }
      return screenOfObservation(`app "Chromium" · window "RecWell" · 1280×800\n${lines.join('\n')}`, { bundleId: 'org.chromium.Chromium', name: 'Chromium' })!
    }
    const f = this.forms.get(page.formId)!
    el(0, `window ${q(f.title || 'Microsoft Forms')}`)
    el(1, `input "Address and search bar" = ${q(`${builderOf(f.formId)}${page.results ? '&analysis=true' : ''}`)}`)
    if (!f.title) {
      el(1, 'heading "Welcome to Microsoft Forms"')
      el(1, 'button "Customer feedback template"', { what: 'template', run: () => {} })
      return screenOfObservation(`app "Chromium" · window "Microsoft Forms" · 1280×800\n${lines.join('\n')}`, { bundleId: 'org.chromium.Chromium', name: 'Chromium' })!
    }
    if (ui.branching) {
      el(1, `button ${q(`Form title ${f.title} Saved`)}`, { what: 'top bar title', run: () => {} })
      return this.drawBranching(el, f, ui, lines)
    }
    el(1, 'button "Settings"', { what: 'Settings', run: () => void (ui.panel = true) })
    el(1, 'button "Collect responses"', { what: 'Collect responses', run: () => void (ui.dialog = true) })
    el(1, 'button "View responses"', { what: 'View responses', run: () => void (page.results = true) })
    el(1, 'button "More form settings"', { what: 'More form settings', run: () => {} })
    if (page.results) {
      el(1, f.count ? `text ${q(`${f.count} Responses`)}` : 'text "No responses yet"')
      if (f.count) el(1, 'button "Open results in Excel"', { what: 'Open results in Excel', run: () => {} })
      el(1, 'button "Delete all responses"', { what: 'Delete all responses', run: () => (f.count = 0) })
    }
    // the real page draws the title twice: in its top bar with the save state, and on the form (P1)
    el(1, `button ${q(`Form title ${f.title} ${this.neverSaves || this.saving > 0 ? (this.saving--, 'Saving...') : 'Saved'}`)}`, { what: 'top bar title', run: () => {} })
    if (ui.titleEdit) el(1, `text area "Form title" = ${q(f.title)} focused`, { what: 'title field', run: (t) => t !== undefined && (f.title = t) })
    // a form with a rule says so after its title, on the form (live, 2026-11-30)
    else for (let n = this.twoTitles ? 2 : 1; n > 0; n--) el(1, `button ${q(`Form title ${f.title}${branched(f.questions) ? ' This form contains branching' : ''}`)}`, { what: 'Form title', run: () => void (ui.titleEdit = true) })
    el(1, `input "Form description" = ${q(f.description)}`, { what: 'description', run: (t) => t !== undefined && (f.description = t) })
    // As Forms does (live, 2026-11-29): a section at rest is "N. Section title <title> Section", numbered among the
    // sections apart from the questions, and a form with any section shows its own untitled "1. Section" at its top.
    const blocks = sectionBlocks(f.questions)
    let qn = 0
    let sn = 0
    // a section's "More settings for section", drawn after it at rest and in edit (live, 2026-11-30)
    const sectionMenu = (ordinal: number) => {
      el(1, `button "More settings for section"${ui.sectionMenu === ordinal ? ' expanded' : ''}`, { what: `More settings for section ${ordinal}`, run: () => ((ui.sectionMenu = ui.sectionMenu === ordinal ? null : ordinal), (ui.removing = false)) })
      if (ui.sectionMenu !== ordinal) return
      el(1, 'menu')
      el(2, 'menu item "Duplicate section"', { what: 'Duplicate section', run: () => {} })
      el(2, 'menu item "Remove section"', { what: 'Remove section', run: () => void (this.removeNeedsTwo && !ui.pressedRemove ? (ui.pressedRemove = true) : ((ui.removing = true), (ui.pressedRemove = false))) })
      el(2, 'menu item "Move section"', { what: 'Move section', run: () => ((ui.moving = { order: blocks.map((_, k) => k + 1), at: ordinal }), (ui.sectionMenu = null)) })
      el(2, 'menu item "Add branching"', { what: 'Add branching', run: () => ((ui.branching = true), (ui.sectionMenu = null)) })
      if (ui.removing) {
        const block = blocks[ordinal - 1]!
        el(1, 'menu item "Just section"', { what: 'Just section', run: () => this.removeSection(f, ui, block, false) })
        el(1, `menu item "Section and questions"${block.end - block.start > 1 || block.own ? '' : ' disabled'}`, { what: 'Section and questions', run: () => ((ui.confirm = block), (ui.sectionMenu = null), (ui.removing = false)) })
      }
    }
    if (blocks[0]?.own) {
      sn = 1
      el(1, 'button "1. Section"', { what: 'the form\'s own section', run: () => {} })
      el(2, 'heading "Section title"')
      sectionMenu(1)
    }
    f.questions.forEach((question, i) => {
      const n = question.type === 'section' ? ++sn : ++qn
      if (ui.editing?.at === i) {
        this.drawEdit(el, f, ui, i, n)
        if (question.type === 'section') sectionMenu(n)
        return
      }
      if (question.type === 'section') {
        // a section with no title reads "N. Section", as Forms' own does (live, 2026-11-30)
        el(1, `button ${q(question.title ? `${n}. Section title ${question.title} Section` : `${n}. Section`)}`, { what: `question ${i + 1}`, run: () => (ui.editing = { at: i, draft: structuredClone(question) as MsQuestion }) })
        sectionMenu(n)
        return
      }
      // at rest the real page says "Single choice" / "Multiple choice" (P1), where the add buttons say "Choice"
      const kind = question.type === 'other' ? question.kind : question.type === 'choice' ? (question.multiple ? 'Multiple choice' : 'Single choice') : question.type === 'text' ? (question.long ? 'Multi line text' : 'Single line text') : TYPE_WORD[question.type]
      const req = question.type !== 'other' && question.required ? ' Required to answer' : ''
      const b = el(1, `button ${q(`${n}. Question title ${question.title} ${kind}${req}`)}`, { what: `question ${i + 1}`, run: () => (ui.editing = { at: i, draft: structuredClone(question) as MsQuestion }) })
      void b
      if (question.type === 'choice') for (const o of question.options ?? []) el(2, `${question.multiple ? 'checkbox' : 'radio'} ${q(o)} unchecked`)
    })
    if (ui.editing && ui.editing.at === f.questions.length) this.drawEdit(el, f, ui, f.questions.length)
    if (ui.header && f.questions.length) el(1, 'button "Insert new question"', { what: 'Insert new question', run: () => {} })
    else el(1, `button "Add new question"${ui.adding ? ' expanded' : ''}`, { what: 'Add new question', run: () => void (ui.adding = true) })
    if (ui.adding)
      for (const [type, word] of Object.entries(TYPE_WORD))
        el(2, `button ${q(word)}`, {
          what: word,
          run: () => {
            this.commit(f, ui)
            ui.adding = false
            // A new question copies Required from the last one, as Forms does.
            const last = [...f.questions].reverse().find((x) => x.type !== 'other' && x.type !== 'section') as MsQuestion | undefined
            const draft: MsQuestion = { title: '', type: type as MsQuestion['type'], required: last?.required ?? false, ...(type === 'choice' ? { options: ['Option 1', 'Option 2'] } : {}) }
            ui.editing = { at: f.questions.length, draft }
          }
        })
    if (ui.confirm) {
      const b = ui.confirm
      el(1, `dialog ${q(`Delete question Are you sure you want to permanently delete "${b.own ? '' : f.questions[b.start]!.title}" and all questions under it?`)}`)
      el(2, 'button "Close"', { what: 'Close confirm', run: () => void (ui.confirm = null) })
      el(2, 'button "Cancel"', { what: 'Cancel confirm', run: () => void (ui.confirm = null) })
      el(2, 'button "Yes"', { what: 'Yes', run: () => ((ui.confirm = null), this.removeSection(f, ui, b, true)) })
    }
    if (ui.moving) {
      const m = ui.moving
      el(1, 'text "Move section"')
      el(1, 'list')
      m.order.forEach((ordinal, k) => {
        const b = blocks[ordinal - 1]!
        const title = b.own ? '' : f.questions[b.start]!.title
        el(2, `group ${q(`Section ${k + 1}: ${title}. Section ${k + 1} of ${m.order.length}.`)}${ordinal === m.at ? ' focused' : ''}`)
        if (ordinal !== m.at) return
        const swap = (d: number) => () => void ([m.order[k], m.order[k + d]] = [m.order[k + d]!, m.order[k]!])
        el(3, `button "Move up"${k === 0 ? ' disabled' : ''}`, { what: 'Move section up', run: k === 0 ? () => {} : swap(-1) })
        el(3, `button "Move down"${k === m.order.length - 1 ? ' disabled' : ''}`, { what: 'Move section down', run: k === m.order.length - 1 ? () => {} : swap(1) })
      })
      el(1, 'button "Cancel"', { what: 'Cancel', run: () => void (ui.moving = null) })
      el(1, 'button "Done"', {
        what: 'Done',
        run: () => {
          const moved = blocks[m.at - 1]!.own ? null : f.questions[blocks[m.at - 1]!.start]!
          // Forms' own untitled section moved down the form shows as "N. Section"; an untitled one moved to the top is its own again
          f.questions = m.order.flatMap((ordinal, k) => {
            const b = blocks[ordinal - 1]!
            const items = f.questions.slice(b.start, b.end)
            if (b.own && k > 0) return [{ title: '', type: 'section', required: false } as MsQuestion, ...items]
            if (k === 0 && items[0]?.type === 'section' && !items[0].title) return items.slice(1)
            return items
          })
          ui.moving = null
          // the moved section is left in edit, as Forms leaves it (live, 2026-11-30)
          if (moved) ui.editing = { at: f.questions.indexOf(moved), draft: structuredClone(moved) as MsQuestion }
        }
      })
    }
    if (ui.panel) {
      el(1, 'group "Settings"')
      const t = (name: string, on: boolean, run: () => void, role = 'checkbox') => el(2, `${role} ${q(name)} ${on ? 'checked' : 'unchecked'}`, { what: name, run: () => (this.stuck.has(name) ? undefined : run()) })
      t('Anyone can respond', !f.settings.orgOnly, () => (f.settings.orgOnly = false), 'radio')
      t('Only people in purdue.edu can respond', f.settings.orgOnly, () => (f.settings.orgOnly = true), 'radio')
      t('Record name', f.settings.recordName, () => (f.settings.recordName = !f.settings.recordName))
      t('One response per person', f.settings.onePerPerson, () => (f.settings.onePerPerson = !f.settings.onePerPerson))
      // the real panel names it after its section too (P1)
      t('Options for responses Accept responses', f.settings.accepting, () => (f.settings.accepting = !f.settings.accepting))
      t('Start date', Boolean(f.settings.startDate), () => (f.settings.startDate = f.settings.startDate ? undefined : '1/1/2027'))
      t('End date', Boolean(f.settings.endDate), () => (f.settings.endDate = f.settings.endDate ? undefined : '1/1/2027'))
      el(2, 'button "Settings Close"', { what: 'Close settings', run: () => void (ui.panel = false) })
    }
    if (ui.dialog) {
      const d = el(1, 'dialog "Send and collect responses"')
      void d
      el(2, `input "Link for Collecting Responses" = ${q(`https://forms.cloud.microsoft/Pages/ResponsePage.aspx?id=${f.formId}`)} read-only`)
      el(2, 'checkbox "Shorten URL" unchecked', { what: 'Shorten URL', run: () => {} })
      el(2, 'button "Copy link"', { what: 'Copy link', run: () => {} })
      el(2, 'checkbox "Outlook" checked', { what: 'Outlook', run: () => {} })
      el(2, 'button "Send"', { what: 'Send', run: () => {} })
      el(2, 'button "Close"', { what: 'Close dialog', run: () => void (ui.dialog = false) })
    }
    return screenOfObservation(`app "Chromium" · window ${q(f.title)} · 1280×800\n${lines.join('\n')}`, { bundleId: 'org.chromium.Chromium', name: 'Chromium' })!
  }

  private drawEdit(el: (d: number, l: string, h?: Hit) => number, f: FakeFormState, ui: Ui, i: number, n = i + 1): void {
    const e = ui.editing!
    const d = e.draft
    if (d.type === 'section') {
      // a section in edit: its title field in the questions' own name, and no Delete or Move of a question (live, 2026-11-30)
      el(1, `text ${q(`Section ${n}`)}`)
      el(1, `input ${q(`Question title ${n} Input your title here`)} = ${q(d.title)}`, { what: 'question title', run: (t) => t !== undefined && (d.title = t) })
      el(1, 'input "Enter a subtitle"')
      return
    }
    el(1, `group ${q(`Question ${i + 1}`)}`)
    el(2, `text area ${q(`Question title ${i + 1} Input your question title here`)} = ${q(d.title)}`, { what: 'question title', run: (t) => t !== undefined && (d.title = t) })
    if (d.type === 'choice') {
      ;(d.options ?? []).forEach((o, k) => {
        el(2, `${this.activeAsTextArea && k === this.activeOption ? 'text area' : 'input'} "Choice Option Text Please enter a name for this option." = ${q(o)}`, { what: `option ${k + 1}`, run: (t) => void (t !== undefined && ((d.options![k] = t), (this.activeOption = k))) })
        el(3, `button ${q(`Delete ${o}`)}`, { what: `Delete ${o}`, run: () => d.options!.splice(k, 1) })
      })
      el(2, 'button "Add option"', { what: 'Add option', run: () => void (d.options!.push(`Option ${d.options!.length + 1}`), (this.activeOption = d.options!.length - 1)) })
      el(2, `switch "Multiple answers" ${d.multiple ? 'checked' : 'unchecked'}`, { what: 'Multiple answers', run: () => (d.multiple = !d.multiple) })
    }
    if (d.type === 'text') el(2, `switch "Long answer" ${d.long ? 'checked' : 'unchecked'}`, { what: 'Long answer', run: () => (d.long = !d.long) })
    el(2, `switch "Required" ${d.required ? 'checked' : 'unchecked'}`, { what: 'Required', run: () => (d.required = !d.required) })
    el(2, `button ${q(`Delete question ${i + 1}`)}`, { what: 'Delete question', run: () => (f.questions.splice(i, 1), (ui.editing = null)) })
    el(2, `button "More settings for question"${ui.questionMenu ? ' expanded' : ''}`, { what: 'More settings for question', run: () => void (ui.questionMenu = !ui.questionMenu) })
    if (ui.questionMenu) {
      el(2, 'menu')
      el(3, 'menu item "Shuffle options"', { what: 'Shuffle options', run: () => {} })
      el(3, 'menu item "Add branching"', {
        what: 'Add branching',
        run: () => {
          // the question went to rest (the click committed it), and Forms shows its branching with it opened
          ui.editing = null
          ui.questionMenu = false
          ui.branching = true
          ui.expanded = i
        }
      })
    }
    // Forms' Move question swaps it with the item above or below, a section's header too, and leaves it in edit
    // (live, 2026-11-30); nothing goes above a section the form opens with
    const swap = (to: number) => () => {
      if (i < f.questions.length) f.questions[i] = { ...d }
      ;[f.questions[to], f.questions[i]] = [f.questions[i]!, f.questions[to]!]
      ui.editing = { at: to, draft: d }
    }
    if (i < f.questions.length && !this.noMoveButtons) {
      const upOff = i === 0 || (i === 1 && f.questions[0]!.type === 'section')
      el(2, `button ${q(`Move question down ${i + 1}. Question title ${d.title}`)}${i >= f.questions.length - 1 ? ' disabled' : ''}`, { what: 'Move question down', run: i >= f.questions.length - 1 ? () => {} : swap(i + 1) })
      el(2, `button ${q(`Move question up ${i + 1}. Question title ${d.title}`)}${upOff ? ' disabled' : ''}`, { what: 'Move question up', run: upOff ? () => {} : swap(i - 1) })
    }
  }

  /** Forms' Branching options: each section's heading, its questions, a choice's answers when opened, each "Go to". */
  private drawBranching(el: (d: number, l: string, h?: Hit) => number, f: FakeFormState, ui: Ui, lines: string[]): Screen {
    const blocks = sectionBlocks(f.questions)
    const sections = blocks.map((b, k) => ({ k: k + 1, title: b.own ? '' : f.questions[b.start]!.title, at: b.own ? -1 : b.start }))
    const nameOf = (to: MsGoTo | undefined): string => {
      if (!to) return 'Next'
      if (to === 'end') return 'End of the form'
      const t = 'section' in to ? sections.find((x) => x.title === to.section) : null
      return t ? `${t.k}. ${t.title}`.trim() : 'Next'
    }
    const goList = (depth: number, here: number) => {
      el(depth, 'list "Go to"')
      const pick = (to: MsGoTo | undefined) => () => {
        const g = ui.goList!
        ui.goList = null
        const item = f.questions[g.at] as MsQuestion
        if (g.option === undefined) {
          const { then: _t, ...rest } = item
          f.questions[g.at] = to ? { ...rest, then: to } : rest
        } else {
          const kept = (item.branches ?? []).filter((b) => b.option !== g.option)
          const { branches: _b, ...rest } = item
          const all = to ? [...kept, { option: g.option, to }] : kept
          f.questions[g.at] = all.length ? { ...rest, branches: all } : rest
        }
      }
      el(depth + 1, 'row "Next" selected', { what: 'Next', run: pick(undefined) })
      el(depth + 1, 'row "End of the form"', { what: 'End of the form', run: pick('end') })
      el(depth + 1, 'row "Other sections" disabled')
      // Forms lists the sections above too (live, 2026-11-30)
      for (const x of sections) if (x.k !== here) el(depth + 1, `row ${q(`${x.k}. ${x.title}`.trim())}`, { what: `to section ${x.k}`, run: pick({ section: x.title }) })
    }
    el(1, 'button "Back"', { what: 'Back', run: () => ((ui.branching = false), (ui.goList = null)) })
    el(1, 'heading "Branching options"')
    el(1, 'button "More options"', { what: 'More options', run: () => {} })
    let n = 0
    for (const [k, b] of blocks.entries()) {
      el(1, `heading ${q(sections[k]!.title || 'Section title')}`)
      el(2, `text "Section ${k + 1}"`)
      for (let i = b.own ? b.start : b.start + 1; i < b.end; i++) {
        const x = f.questions[i]!
        n++
        const kind = x.type === 'choice' ? (x.multiple ? 'Multiple choice' : 'Single choice') : x.type === 'other' ? x.kind : x.type === 'text' ? 'Single line text' : TYPE_WORD[x.type]
        if (ui.expanded === i && x.type === 'choice') {
          el(1, `text "${n}."`)
          el(1, `text ${q(x.title)}`)
          el(1, `group ${q(`${n}. ${x.title} ${kind}.`)}`)
          for (const o of x.options ?? []) {
            const target = nameOf(x.branches?.find((r) => r.option === o)?.to)
            el(2, `radio ${q(`${o} Go to ${target}`)} unchecked`)
            el(3, `text ${q(o)}`)
            el(3, 'text "Go to"')
            el(3, `button ${q(target)}`, { what: `rule ${o}`, run: () => void (ui.goList = { at: i, option: o }) })
            if (ui.goList?.at === i && ui.goList.option === o) goList(4, k + 1)
          }
        } else el(1, `button ${q(`${n}. ${x.title} ${kind}`)}`, { what: `branch question ${n}`, run: () => void ((ui.expanded = i), (ui.goList = null)) })
      }
      el(1, 'text "Go to"')
      const own = sections[k]!.at
      el(1, `button ${q(nameOf(own >= 0 ? (f.questions[own] as MsQuestion).then : undefined))}`, { what: `section rule ${k + 1}`, run: () => void (own >= 0 && (ui.goList = { at: own })) })
      if (own >= 0 && ui.goList?.at === own && ui.goList.option === undefined) goList(2, k + 1)
    }
    return screenOfObservation(`app "Chromium" · window ${q(f.title)} · 1280×800\n${lines.join('\n')}`, { bundleId: 'org.chromium.Chromium', name: 'Chromium' })!
  }

  /** Remove section: just the section (its questions go to the section above), or it and its questions. */
  private removeSection(f: FakeFormState, ui: Ui, block: { start: number; end: number; own: boolean }, withQuestions: boolean): void {
    ui.sectionMenu = null
    ui.removing = false
    if (withQuestions) f.questions.splice(block.start, block.end - block.start)
    else if (!block.own) f.questions.splice(block.start, 1)
  }

  /** The question in edit is written back when another is opened or added (Tab and a click commit). */
  private commit(f: FakeFormState, ui: { editing: Editing | null }): void {
    const e = ui.editing
    if (!e) return
    ui.editing = null
    if (!e.draft.title || this.dropTitles.has(e.draft.title)) return
    const clean: MsQuestion = { ...e.draft }
    if (!clean.multiple) delete clean.multiple
    if (!clean.long) delete clean.long
    if (e.at >= f.questions.length) {
      f.questions.push(clean)
      for (const u of this.ui.values()) if (u === ui) ((u.low = true), (u.scrolled = false))
    }
    else f.questions[e.at] = clean
  }

  /** the screens an act used up: the wire refuses to act on one again (wire.ts `checked`) */
  private used = new WeakSet<Screen>()
  async act(window: string, screen: Screen, steps: readonly ComputerAction[]): Promise<{ ok: boolean; words?: string }> {
    if (this.used.has(screen)) throw new Error('acted twice on one read')
    this.used.add(screen)
    const page = this.pages.get(window)
    for (const s of steps) {
      const index = (s as { element?: number }).element
      const hit = index === undefined ? undefined : this.hits.get(index)
      const action = (s as { action: string }).action
      if (!hit) return { ok: false, words: 'stale_element' }
      if (action === 'left_click') {
        // the picker at the window's foot once a question was added: covered, unless the form was wheeled up before Add
        if (this.pickerBelowFold && Object.values(TYPE_WORD).includes(hit.what) && this.ui.get(window)?.low && !this.ui.get(window)?.scrolled) return { ok: false, words: 'something else covers it' }
        this.log.push(`click ${hit.what}`)
        // A click elsewhere commits the question in edit, as Forms does.
        const opens = this.insertsBetween && hit.what === 'Add new question' && !!this.ui.get(window)?.editing
        if (page?.kind === 'builder' && !opens && !/question title|option|Required|Multiple|Long|Add option|Delete|Move|More settings for question|Shuffle options/.test(hit.what)) this.commit(this.forms.get(page.formId)!, this.ui.get(window)!)
        // the header closes on a click anywhere but its own fields
        if (page?.kind === 'builder' && !/title field|description|Form title|top bar title/.test(hit.what)) this.ui.get(window)!.header = false
        hit.run()
        if (this.diesAfter === hit.what) this.dead = true
      } else if (action === 'type') {
        this.log.push(`type ${hit.what}: ${(s as { text: string }).text}`)
        hit.run((s as { text: string }).text)
        if (this.diesAfter === hit.what) this.dead = true
      } else if (action === 'key') {
        const key = (s as { text: string }).text
        this.log.push(`key ${key} in ${hit.what}`)
        if (key === 'Tab' && hit.what === 'title field' && page?.kind === 'builder') {
          this.ui.get(window)!.titleEdit = false
          if (this.headerStaysOpen) this.ui.get(window)!.header = true
        }
      } else if (action === 'scroll') {
        this.log.push(`scroll ${hit.what}`)
        // the form scrolls in a box of its own: a wheel up on a question at rest moves "Add new question" out of the window
        if (page?.kind === 'builder' && /^question \d+$/.test(hit.what) && (s as { scroll_direction?: string }).scroll_direction === 'up') this.ui.get(window)!.scrolled = true

      }
    }
    return { ok: true }
  }
}
