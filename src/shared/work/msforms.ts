import type { SectorKey } from './ids'

/**
 * The Microsoft Forms pillar's pure rules (docs/agents/work-msforms.md): the
 * hosts Forms answers on, the two addresses made from a form's id, a form's
 * link in a message, the questions as Work keeps them and the change between
 * two lists of them. No zod and no node import: the renderer, the host and
 * the hold all read these.
 */

/**
 * Sectors whose answers a thread a routine started never reads (the plan's
 * "For the owner", 1: Purdue's policy VII.A.5 keeps student answers out of an
 * AI tool unless the use was approved). His own asks are not withheld.
 * Empty this list to lift it.
 */
export const MSFORM_UNATTENDED_WITHHELD: readonly SectorKey[] = ['purdue']

/** The withhold's sentence, said to the thread and to the routine's save. */
export const MSFORM_WITHHELD_WORDS = 'refused: a routine\'s thread does not read Purdue answers: they go to no AI tool without the owner\'s press. Nothing was read.'

/** The hosts Microsoft Forms is served from, subdomains included. Only the carrier drives them. */
export const FORMS_HOSTS = ['forms.office.com', 'forms.cloud.microsoft', 'forms.microsoft.com'] as const

/** Whether a host name is Forms' own (or one of its subdomains). */
export function isFormsHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '')
  return FORMS_HOSTS.some((f) => h === f || h.endsWith(`.${f}`))
}

/** Whether an address is on a Forms host. A string that is not an https or http address is not. */
export function isFormsUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return (u.protocol === 'https:' || u.protocol === 'http:') && isFormsHost(u.hostname)
  } catch {
    return false
  }
}

/** A form's id as Forms writes it in `id=`: base64url letters, sometimes with dots, never anything else. */
export const FORM_ID = /^[A-Za-z0-9_.-]{20,200}$/
/** A tenant's short name, as in `<tenant>.sharepoint.com` and the live partition. */
export const FORM_TENANT = /^[a-z0-9-]{1,63}$/

export const isFormId = (id: string): boolean => FORM_ID.test(id)
export const isFormTenant = (tenant: string): boolean => FORM_TENANT.test(tenant)

const FORMS_ORIGIN = 'https://forms.cloud.microsoft'

/** The builder's address for a form: the only Forms page a ticket opens to edit. */
export function builderOf(formId: string): string {
  if (!isFormId(formId)) throw new Error('That is not a Microsoft form.')
  return `${FORMS_ORIGIN}/Pages/DesignPageV2.aspx?subpage=design&id=${formId}`
}

/** The response page's address: the link people answer at. */
export function respondOf(formId: string): string {
  if (!isFormId(formId)) throw new Error('That is not a Microsoft form.')
  return `${FORMS_ORIGIN}/Pages/ResponsePage.aspx?id=${formId}`
}

/** A form's id from a builder or response address on a Forms host, else null. */
export function formIdOf(url: string): string | null {
  if (!isFormsUrl(url)) return null
  const id = new URL(url).searchParams.get('id')
  return id && isFormId(id) ? id : null
}

const LINK_HOSTS = FORMS_HOSTS.map((h) => h.replace(/\./g, '\\.')).join('|')
/** A response page (`ResponsePage.aspx?…id=`) on any Forms host, or a `forms.office.com/r/<code>` short link. */
const FORM_LINK = new RegExp(`(?:https?://)?(?:[a-z0-9-]+\\.)*(?:${LINK_HOSTS})/(?:Pages/ResponsePage\\.aspx\\?[^\\s"'<>]*\\bid=|r/[A-Za-z0-9]{4,})`, 'i')
const SHORT_LINK = /(?:https?:\/\/)?(?:forms\.office\.com|forms\.cloud\.microsoft)\/r\/[A-Za-z0-9]{4,}/i

/**
 * What `payloadText` adds when it stopped before the end (its string or depth cap): what it did not read may hold a
 * link, so `hasFormLink` answers yes and the grant is refused rather than missed.
 */
export const PAYLOAD_UNREAD = '\u0000msforms:unread'

/** The named character references that can spell an address's own characters (a letter has none). */
const NAMED: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", colon: ':', sol: '/', bsol: '\\', period: '.', quest: '?', equals: '=',
  num: '#', percnt: '%', lowbar: '_', plus: '+', comma: ',', semi: ';', excl: '!', commat: '@', lpar: '(', rpar: ')',
  lsqb: '[', rsqb: ']', lbrack: '[', rbrack: ']', tilde: '~', dollar: '$', ast: '*', midast: '*', nbsp: ' ', Tab: ' ', NewLine: ' ', hyphen: '-', dash: '-', minus: '-'
}

/** One pass of HTML character references (named, `&#46;`, `&#x2e;`; the `;` may be left off) and percent-encoding. */
function decodeOnce(text: string): string {
  const refs = text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]{1,31}));?/g, (whole, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
    const code = dec !== undefined ? Number(dec) : hex !== undefined ? parseInt(hex, 16) : null
    if (code !== null) return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    return NAMED[name!] ?? NAMED[name!.toLowerCase()] ?? whole
  })
  // a percent-escape decoded alone, byte by byte, so one bad run does not leave the rest encoded
  return refs.replace(/(?:%[0-9a-fA-F]{2})+/g, (run) => {
    try {
      return decodeURIComponent(run)
    } catch {
      return run.replace(/%([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    }
  })
}

/** A text as a reader's client may read it: references and escapes decoded until nothing changes (at most four rounds), backslashes as slashes. */
function decoded(text: string): string {
  let now = text
  for (let i = 0; i < 4; i++) {
    const next = decodeOnce(now)
    if (next === now) break
    now = next
  }
  return now.replace(/\\/g, '/')
}

/** Every address-like run in a text: with a scheme, protocol-relative, or a bare host followed by a path. */
const CANDIDATE = /(?:[a-z][a-z0-9+.-]*:)?\/\/[^\s"'<>()]+|(?:[^\s"'<>()/@:]+\.)+[^\s"'<>()/@:.]+\.?(?::\d{1,5})?\/[^\s"'<>()]*/gi

/** Whether one address, parsed as a browser parses it (its host canonical: case, full-width dots, a trailing dot), is a form's link people answer at. */
function isAnswerLink(candidate: string): boolean {
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(candidate) ? candidate : `https:${candidate.startsWith('//') ? '' : '//'}${candidate}`)
  } catch {
    return false
  }
  if (!isFormsHost(url.hostname)) return false
  const path = url.pathname.toLowerCase()
  if (/^\/r\/[a-z0-9]{4,}/i.test(url.pathname)) return true
  return /\/pages\/responsepage\.aspx$/.test(path) && [...url.searchParams.keys()].some((k) => k.toLowerCase() === 'id')
}

/**
 * Whether a text holds a Microsoft form's link people answer at. A held act
 * whose words carry one takes no grant and earns no offer
 * (outbox/outbox.ts `notGrantable`): the link reaches people only on his press.
 * The text is read as a mail client or a browser would: HTML character
 * references and percent-escapes decoded, each address parsed and its host
 * compared by the Forms rules (`isFormsHost`). A text `payloadText` could not
 * read whole (`PAYLOAD_UNREAD`) may hold one, so it answers yes.
 */
export function hasFormLink(text: string): boolean {
  if (!text) return false
  if (text.includes(PAYLOAD_UNREAD)) return true
  for (const form of [text, decoded(text)]) {
    if (FORM_LINK.test(form) || SHORT_LINK.test(form)) return true
    for (const m of form.match(CANDIDATE) ?? []) if (isAnswerLink(m)) return true
  }
  return false
}

/**
 * Every string in a payload, depth first, at most `limit` of them and `depth` levels down: what `hasFormLink` looks
 * through. A walk cut short at either cap ends with `PAYLOAD_UNREAD`, so what it did not read is never taken for clean.
 */
export function payloadText(payload: unknown, limit = 400, depth = 8): string {
  const out: string[] = []
  let cut = false
  const walk = (v: unknown, at: number): void => {
    if (cut) return
    if (out.length >= limit || at > depth) {
      if (typeof v === 'string' || (v && typeof v === 'object')) cut = true
      return
    }
    if (typeof v === 'string') out.push(v)
    else if (Array.isArray(v)) for (const x of v) walk(x, at + 1)
    else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x, at + 1)
  }
  walk(payload, 0)
  return [...out, ...(cut ? [PAYLOAD_UNREAD] : [])].join('\n')
}

// ── questions ────────────────────────────────────────────────────────

export const MS_QUESTION_TYPES = ['text', 'choice', 'rating', 'date', 'section'] as const
export type MsQuestionType = (typeof MS_QUESTION_TYPES)[number]

/** A question as Work keeps it. `ref` is Forms' own `QuestionId_r<hex>` once a read has seen it. */
export interface MsQuestion {
  ref?: string
  title: string
  type: MsQuestionType
  long?: boolean
  multiple?: boolean
  dropdown?: boolean
  options?: string[]
  required: boolean
  scale?: 5 | 10
  /** a choice's answers that lead elsewhere than the next question, as Forms' branching shows them */
  branches?: { option: string; to: MsGoTo }[]
  /** a section's own "after this section, go to", where it is not the next section */
  then?: MsGoTo
}

/**
 * Where Forms' branching sends a person: the end of the form, a section (by its title as Forms shows it), or a
 * question further on in the same section (set in the page only). The next item is no rule at all.
 */
export type MsGoTo = 'end' | { section: string } | { question: string }

/** A rule's target in words: "End of the form", Section “Player”. */
export function goToWords(to: MsGoTo): string {
  if (to === 'end') return 'End of the form'
  if ('section' in to) return to.section ? `Section “${to.section}”` : 'the section with no title'
  return `question “${to.question}”`
}

/** A question Forms offers that no tool changes (Ranking, Likert, Upload File, Net Promoter Score): shown, never changed. */
export interface MsOtherQuestion {
  ref?: string
  title: string
  type: 'other'
  kind: string
}

export type MsAnyQuestion = MsQuestion | MsOtherQuestion

export const isOther = (q: MsAnyQuestion): q is MsOtherQuestion => q.type === 'other'

/** Our forms' types (contract-work-forms.ts) as a Microsoft form's. */
export function fromOurType(type: 'short' | 'long' | 'choice' | 'dropdown' | 'section'): Pick<MsQuestion, 'type' | 'long' | 'dropdown'> {
  switch (type) {
    case 'short':
      return { type: 'text' }
    case 'long':
      return { type: 'text', long: true }
    case 'choice':
      return { type: 'choice' }
    case 'dropdown':
      return { type: 'choice', dropdown: true }
    case 'section':
      return { type: 'section' }
  }
}

/** One of our form's questions as a Microsoft form's. */
export function fromOurQuestion(q: { label: string; type: 'short' | 'long' | 'choice' | 'dropdown' | 'section'; required?: boolean; options?: string[] }): MsQuestion {
  const typed = fromOurType(q.type)
  const out: MsQuestion = { title: q.label, ...typed, required: q.type === 'section' ? false : Boolean(q.required) }
  if (typed.type === 'choice') out.options = [...(q.options ?? [])]
  return out
}

/** A question in his words, as the stepper, the Outbox card and `msform_read` say it. */
export function questionWords(q: MsAnyQuestion): string {
  if (isOther(q)) return `${q.kind} question “${q.title}”`
  const kind =
    q.type === 'text'
      ? q.long
        ? 'Text (long answer)'
        : 'Text'
      : q.type === 'choice'
        ? q.dropdown
          ? 'Choice (drop-down)'
          : q.multiple
            ? 'Choice (several answers)'
            : 'Choice'
        : q.type === 'rating'
          ? `Rating (1 to ${q.scale ?? 5})`
          : q.type === 'date'
            ? 'Date'
            : 'Section'
  const options = q.type === 'choice' && q.options?.length ? ` with ${q.options.join(', ')}` : ''
  const required = q.type !== 'section' && q.required ? ', required' : ''
  // a section Forms draws with no title (its own first one, moved down the form)
  if (q.type === 'section' && !q.title) return 'Section with no title'
  return `${kind} “${q.title}”${options}${required}`
}

/** A change to the question list, as an agent asks for it and the carrier's `write` runs it. */
export type MsChange =
  | { op: 'add'; question: MsQuestion; after?: number | null }
  | { op: 'change'; at: number; question: MsQuestion }
  /** `withQuestions` removes a section's questions with it; a section alone leaves them to the section above */
  | { op: 'remove'; at: number; withQuestions?: boolean }
  /** a section moves with its questions, and lands only between sections (`sectionPlaces`) */
  | { op: 'move'; at: number; to: number }
  /**
   * Forms' branching: a choice's answer (`option`) or a section's end (no `option`) leads to a section further on (its
   * place in the list), the end of the form, or the next item again. Forward only, as Forms branches.
   */
  | { op: 'branch'; at: number; option?: string; to: number | 'next' | 'end' }

/** A change in his words, for the stepper's sheet and the held card. `list` is the form as it stands. */
export function changeWords(change: MsChange, list: readonly MsAnyQuestion[]): string {
  const titleAt = (i: number): string => list[i]?.title ?? `question ${i + 1}`
  switch (change.op) {
    case 'add':
      return `Add a ${questionWords(change.question)}`
    case 'remove':
      return list[change.at]?.type === 'section' ? `Remove the section “${titleAt(change.at)}”${change.withQuestions ? ' and its questions' : ', keeping its questions'}` : `Remove “${titleAt(change.at)}”`
    case 'move':
      return `Move ${list[change.at]?.type === 'section' ? 'the section ' : ''}“${titleAt(change.at)}” to place ${change.to + 1}`
    case 'branch': {
      const to = change.to === 'next' ? null : change.to === 'end' ? 'End of the form' : goToWords({ section: list[change.to]?.title ?? '' })
      if (change.option === undefined) return `After the section “${titleAt(change.at)}”, go to ${to ?? 'the next section'}`
      return `On “${titleAt(change.at)}”, answering “${change.option}” goes to ${to ?? 'the next question'}`
    }
    case 'change': {
      const old = list[change.at]
      if (old && !isOther(old) && old.title !== change.question.title && sameShape(old, change.question)) return `Rename “${old.title}” to “${change.question.title}”`
      return `Change “${titleAt(change.at)}” to ${questionWords(change.question)}`
    }
  }
}

/** Two questions alike in all but their title. */
function sameShape(a: MsQuestion, b: MsQuestion): boolean {
  return (
    a.type === b.type &&
    Boolean(a.long) === Boolean(b.long) &&
    Boolean(a.multiple) === Boolean(b.multiple) &&
    Boolean(a.dropdown) === Boolean(b.dropdown) &&
    a.required === b.required &&
    (a.scale ?? 5) === (b.scale ?? 5) &&
    JSON.stringify(a.options ?? []) === JSON.stringify(b.options ?? [])
  )
}

/** Two questions the same in every part Work keeps, ref aside. */
export function sameQuestion(a: MsAnyQuestion, b: MsAnyQuestion): boolean {
  if (isOther(a) || isOther(b)) return isOther(a) && isOther(b) && a.title === b.title && a.kind === b.kind
  return a.title === b.title && sameShape(a, b)
}

/** Apply one change to a list; throws in his words when it names no question. */
export function applyChange(list: readonly MsAnyQuestion[], change: MsChange): MsAnyQuestion[] {
  const next = [...list]
  const at = (i: number): void => {
    if (!Number.isInteger(i) || i < 0 || i >= next.length) throw new Error(`The form has no question ${i + 1}.`)
  }
  switch (change.op) {
    case 'add': {
      const after = change.after ?? next.length - 1
      if (after < -1 || after >= next.length) throw new Error(`The form has no question ${after + 1} to add after.`)
      // above everything only where the form opens with no section, or for a section where it opens with one
      if (after === -1 && next[0] && (change.question.type === 'section') !== (next[0].type === 'section')) throw new Error(change.question.type === 'section' ? 'Forms keeps the questions before the first section in a section of its own: a new section goes after a question.' : NO_QUESTION_ABOVE)
      next.splice(after + 1, 0, change.question)
      return next
    }
    case 'change':
      at(change.at)
      if (isOther(next[change.at])) throw new Error(`“${next[change.at].title}” is a kind of question only the Forms page changes.`)
      // Forms changes a question's words and switches, never its type: a type changed in place was typed in and lost
      if (next[change.at].type !== change.question.type) throw new Error(`Forms does not change “${next[change.at].title}” into another type: remove it and add a new one.`)
      {
        // Forms keeps an item's rules through a change of its words, an answer's for as long as that answer stays
        const was = next[change.at] as MsQuestion
        const branches = was.branches?.filter((b) => change.question.options?.includes(b.option))
        next[change.at] = { ...change.question, ref: was.ref, ...(branches?.length ? { branches } : {}), ...(was.then ? { then: was.then } : {}) }
      }
      return next
    case 'remove':
      at(change.at)
      next.splice(change.at, change.withQuestions && next[change.at].type === 'section' ? blockOf(next, change.at) : 1)
      return next
    case 'branch': {
      at(change.at)
      const item = next[change.at]
      let to: MsGoTo | null = null
      if (change.to === 'end') to = 'end'
      else if (change.to !== 'next') {
        const target = next[change.to]
        if (!Number.isInteger(change.to) || target?.type !== 'section') throw new Error(`Forms branches to a section, the end of the form or the next item: place ${change.to + 1} is no section.`)
        // forward only, as Forms branches: a rule back up the form could send a person round for ever
        if (change.to <= change.at) throw new Error(`Forms branches forward only: “${target.title || 'the section with no title'}” comes before “${item.title}”.`)
        to = { section: target.title }
      }
      if (item.type === 'section') {
        if (change.option !== undefined) throw new Error(`“${item.title}” is a section: its rule takes no answer.`)
        const { then: _was, ...rest } = item
        next[change.at] = to ? { ...rest, then: to } : rest
        return next
      }
      if (item.type !== 'choice' || item.multiple) throw new Error(`Forms branches a choice with one answer, or a section's end: “${item.title}” is neither.`)
      if (change.option === undefined || !(item.options ?? []).includes(change.option)) throw new Error(`“${item.title}” has no answer “${change.option ?? ''}”: its answers are ${(item.options ?? []).map((o) => `“${o}”`).join(', ')}.`)
      const branches = (item.branches ?? []).filter((b) => b.option !== change.option)
      if (to) branches.push({ option: change.option, to })
      const { branches: _old, ...plain } = item
      next[change.at] = branches.length ? { ...plain, branches: (item.options ?? []).flatMap((o) => branches.filter((b) => b.option === o)) } : plain
      return next
    }
    case 'move': {
      at(change.at)
      if (!Number.isInteger(change.to) || change.to < 0 || change.to >= next.length) throw new Error(`The form has no place ${change.to + 1}.`)
      if (next[change.at].type === 'section') {
        const places = sectionPlaces(next, change.at)
        if (!places.includes(change.to)) throw new Error(`Forms moves a section with its questions, between sections: “${next[change.at].title}” can go to place ${orList(places.map((p) => p + 1))}.`)
        const block = next.splice(change.at, blockOf(list, change.at))
        // above the questions the form opens with, Forms' own first section stays theirs, drawn with no title below it
        // (live, 2026-11-30)
        if (change.to === 0 && next[0] && next[0].type !== 'section') next.unshift({ title: '', type: 'section', required: false })
        next.splice(change.to, 0, ...block)
        // a section with no title that opens the form is Forms' own first section again: no item of the list
        return next[0]?.type === 'section' && !next[0].title ? next.slice(1) : next
      }
      const [q] = next.splice(change.at, 1)
      if (change.to === 0 && change.at !== 0 && next[0]?.type === 'section') throw new Error(NO_QUESTION_ABOVE)
      next.splice(change.to, 0, q)
      return next
    }
  }
}

/** Forms keeps every question inside a section once the form opens with one: nothing goes above it. */
const NO_QUESTION_ABOVE = 'Forms puts no question above the form’s first section.'

/** How many items a section at `at` holds with itself: it and the questions up to the next section. */
export function blockOf(list: readonly MsAnyQuestion[], at: number): number {
  let end = at + 1
  while (end < list.length && list[end].type !== 'section') end++
  return end - at
}

/**
 * The places a section at `at` can be moved to, as the list reads after the move: Forms moves it with its questions
 * (Move section), so it lands only where a section starts, at the top or at the end, never inside another section.
 * Above the questions the form opens with, those stay in Forms' own first section, then shown with no title.
 */
export function sectionPlaces(list: readonly MsAnyQuestion[], at: number): number[] {
  const n = blockOf(list, at)
  const rest = [...list.slice(0, at), ...list.slice(at + n)]
  const out: number[] = []
  for (let p = 0; p <= rest.length; p++) if (p === 0 || p === rest.length || rest[p].type === 'section') out.push(p)
  return out
}

/**
 * A section's number as Forms counts sections, from 1: Forms' own untitled first section counts where the form opens
 * with questions. The number its Move section list and its branching's "Go to" show.
 */
export function sectionNumberOf(list: readonly MsAnyQuestion[], at: number): number {
  let n = list[0] && list[0].type !== 'section' ? 1 : 0
  for (let k = 0; k <= at; k++) if (list[k]?.type === 'section') n++
  return n
}

const orList = (xs: readonly number[]): string => (xs.length < 2 ? String(xs[0] ?? 'none') : `${xs.slice(0, -1).join(', ')} or ${xs.at(-1)}`)

/**
 * What changed from `before` to `after`, in his words: questions matched by
 * `ref` where both have one, else by place and title. Question history and
 * the carrier's drift check read this.
 */
export function diffQuestions(before: readonly MsAnyQuestion[], after: readonly MsAnyQuestion[]): string[] {
  const out: string[] = []
  const used = new Set<number>()
  const matchOf = (q: MsAnyQuestion, i: number): number => {
    if (q.ref) {
      const j = after.findIndex((b, k) => !used.has(k) && b.ref === q.ref)
      if (j >= 0) return j
    }
    const byTitle = after.findIndex((b, k) => !used.has(k) && !b.ref && b.title === q.title)
    if (byTitle >= 0) return byTitle
    const same = after.findIndex((b, k) => !used.has(k) && b.title === q.title)
    if (same >= 0) return same
    return !q.ref && i < after.length && !used.has(i) && !after[i].ref && after.length === before.length ? i : -1
  }
  const pairs: [number, number][] = []
  before.forEach((q, i) => {
    const j = matchOf(q, i)
    if (j < 0) out.push(`Removed “${q.title}”`)
    else {
      used.add(j)
      pairs.push([i, j])
    }
  })
  for (const [i, j] of pairs) {
    const a = before[i]
    const b = after[j]
    if (sameQuestion(a, b)) continue
    if (!isOther(a) && !isOther(b) && a.title !== b.title && sameShape(a, b)) out.push(`Renamed “${a.title}” to “${b.title}”`)
    else out.push(`Changed “${a.title}” to ${questionWords(b)}`)
  }
  after.forEach((q, j) => {
    if (!used.has(j)) out.push(`Added a ${questionWords(q)}`)
  })
  const order = pairs.map(([, j]) => j)
  if (order.some((j, k) => k > 0 && j < order[k - 1])) out.push('Moved questions')
  return out
}

// ── settings and answers ─────────────────────────────────────────────

/** Who may answer and when, as the last page read saw it. */
export interface MsFormSettings {
  accepting: boolean
  orgOnly: boolean
  recordName: boolean
  onePerPerson: boolean
  startDate?: string
  endDate?: string
}

/** The settings a new form is made with: his tenant's sign-in rule, names kept, one answer each. */
export const MSFORM_NEW_SETTINGS: MsFormSettings = { accepting: false, orgOnly: true, recordName: true, onePerPerson: true }

/** Whether `next` lets more people answer than `now`: who-can-answer widened. */
export function widens(now: Pick<MsFormSettings, 'orgOnly'>, next: Partial<Pick<MsFormSettings, 'orgOnly'>>): boolean {
  return now.orgOnly && next.orgOnly === false
}

/** Settings in his words, for the held card and `msform_read`. */
export function settingsWords(s: MsFormSettings): string {
  const parts = [s.orgOnly ? 'Only people in the organization can answer, signed in' : 'Anyone with the link can answer']
  if (s.orgOnly) parts.push(s.recordName ? 'their names are recorded' : 'their names are not recorded')
  parts.push(s.onePerPerson ? 'one answer each' : 'more than one answer each allowed')
  if (s.startDate) parts.push(`opens ${s.startDate}`)
  if (s.endDate) parts.push(`closes ${s.endDate}`)
  return parts.join('; ')
}

/** The fixed columns of Forms' answers table, before one column per question. */
export const ANSWER_FIXED_COLUMNS = ['Id', 'Start time', 'Completion time', 'Email', 'Name'] as const
/** The table Forms keeps answers in. */
export const ANSWERS_TABLE = 'OfficeForms.Table'
/** Past this many answers the newest are kept and the summary line says so. */
export const ANSWERS_MOST = 5000

/** How often a collecting form is checked for answers. */
export const MSFORM_CHECKS = ['hour', 'quarter', 'look'] as const
export type MsFormCheck = (typeof MSFORM_CHECKS)[number]
export const CHECK_MS: Record<MsFormCheck, number | null> = { hour: 60 * 60_000, quarter: 15 * 60_000, look: null }
export const CHECK_WORDS: Record<MsFormCheck, string> = { hour: 'Every hour', quarter: 'Every 15 minutes', look: 'Only when I look' }

/** A read of answers this new is used as it is; older, a read runs first. */
export const ANSWERS_FRESH_MS = 2 * 60_000

/** The workbook's name in the form's folder: the form's title then, as Forms names it. */
export function workbookNameOf(title: string): string {
  return `${title.replace(/[\\/:*?"<>|#%]/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled form'}.xlsx`
}
