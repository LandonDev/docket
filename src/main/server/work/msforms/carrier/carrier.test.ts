import { describe, expect, it } from 'vitest'
import { screenOfObservation } from '@shared/computer/outward'
import type { ComputerAction } from '@shared/computer/protocol'
import { applyChange, type MsAnyQuestion, type MsChange, type MsFormSettings, type MsQuestion } from '@shared/work/msforms'
import { FakeForms, type FakeFormState } from './fakePage'
import { guardStep } from './guard'
import { opsCarrier } from './ops'
import { countOf, formOf, linkOf, settingsOf } from './read'
import { Page } from './steps'
import { authorize, CarrierGone, CarrierRefused, CarrierStop, makePayload, pullPayload, readPayload, settingsPayload, type CarrierOp, type FormRead } from './types'

/**
 * The carrier on a fake Forms page in the trial's names: what a read says,
 * what the guard lets each operation press, the authorization's binding, and
 * the stops that say what was done.
 */

const app = { bundleId: 'org.chromium.Chromium', name: 'Chromium' }
const screen = (lines: string) => screenOfObservation(`app "Chromium" · window "Dummy" · 1280×800\n${lines.trim()}`, app)!

// The trial's shapes, with made-up names.
const AT_REST = screen(`
[1] window "TempCode proof forms builder"
  [2] input "Address and search bar" = "https://forms.cloud.microsoft/Pages/DesignPageV2.aspx?subpage=design&id=FakeFormId00000000000001"
  [3] button "Form title TempCode proof forms builder Saved"
  [4] input "Form description" = "A made-up form"
  [5] button "1. Question title Which dummy colour do you pick? Choice Required to answer"
    [6] radio "Red" unchecked
    [7] radio "Green" unchecked
    [8] radio "Blue" unchecked
  [9] button "2. Question title Write a made-up word Text"
  [10] button "3. Question title Pick a made-up date Date"
  [11] button "4. Question title Rank the shapes Ranking"
  [12] button "Customer feedback template"
  [13] button "Collect responses"
`)
const SETTINGS = screen(`
[1] group "Settings"
  [2] radio "Anyone can respond" unchecked
  [3] radio "Only people in purdue.edu can respond" checked
  [4] checkbox "Record name" checked
  [5] checkbox "One response per person" unchecked
  [6] checkbox "Accept responses" checked
  [7] checkbox "Start date" unchecked
  [8] checkbox "End date" unchecked
`)
const COLLECT = screen(`
[1] dialog "Send and collect responses"
  [2] input "Link for Collecting Responses" = "https://forms.cloud.microsoft/Pages/ResponsePage.aspx?id=FakeFormId00000000000001" read-only
  [3] checkbox "Shorten URL" unchecked
  [4] button "Copy link"
  [5] checkbox "Outlook" checked
  [6] button "Send"
`)

describe('a read of the page', () => {
  it('reads the form at rest: title, description, every question with its type and options', () => {
    const read = formOf(AT_REST)
    expect(read).toMatchObject({ formId: 'FakeFormId00000000000001', title: 'TempCode proof forms builder', description: 'A made-up form' })
    expect(read.questions).toEqual([
      { title: 'Which dummy colour do you pick?', type: 'choice', options: ['Red', 'Green', 'Blue'], required: true },
      { title: 'Write a made-up word', type: 'text', required: false },
      { title: 'Pick a made-up date', type: 'date', required: false },
      { title: 'Rank the shapes', type: 'other', kind: 'Ranking' }
    ])
  })

  it("reads a form with no answers as 0, in the Responses view's own words (P5)", () => {
    expect(countOf(screen(`
[1] window "Untitled form"
  [2] text "No responses yet, get your data now."
  [3] button "Share to collect responses"
`))).toBe(0)
  })

  it('reads Settings, the link and the count', () => {
    expect(settingsOf(SETTINGS)).toEqual({ accepting: true, orgOnly: true, recordName: true, onePerPerson: false })
    expect(linkOf(COLLECT)).toBe('https://forms.cloud.microsoft/Pages/ResponsePage.aspx?id=FakeFormId00000000000001')
    expect(countOf(screen('[1] text "12 Responses"'))).toBe(12)
    expect(countOf(screen('[1] text "No responses yet"'))).toBe(0)
  })
})

describe('the guard', () => {
  const click = (element: number): ComputerAction => ({ action: 'left_click', element }) as ComputerAction
  const refuses = (op: CarrierOp, s: typeof AT_REST, element: number) => expect(() => guardStep(op, s, click(element)), `${op} ${element}`).toThrow(CarrierRefused)

  it('never presses Send, Copy link or a template card, whatever the operation', () => {
    for (const op of ['make', 'write', 'settings', 'collect', 'audience', 'close'] as const) {
      refuses(op, COLLECT, 6)
      refuses(op, COLLECT, 4)
      refuses(op, AT_REST, 12)
    }
  })

  it("takes the rev and the job a grant must name from the form's row as it stands, never from the grant (review 15)", async () => {
    const { page, carrier, auth } = rig()
    page.add(form())
    await expect(carrier.close(auth('close', { open: false }, { rev: 2 }), 'FakeFormId00000000000001', false)).rejects.toThrow('the form changed since it was authorized')
    const gone = rig(new FakeForms(), null)
    gone.page.add(form())
    await expect(gone.carrier.close(gone.auth('close', { open: false }), 'FakeFormId00000000000001', false)).rejects.toThrow('not one this computer keeps')
    const elsewhere = rig(new FakeForms(), { workspaceId: 'w-other', rev: 3 })
    elsewhere.page.add(form())
    await expect(elsewhere.carrier.close(elsewhere.auth('close', { open: false }), 'FakeFormId00000000000001', false)).rejects.toThrow('authorized for another job')
  })

  it("lets a pull press Continue only in the dialog that says it opens Excel for the web (P1)", () => {
    const dialog = screen('[1] dialog\n  [2] heading "View your responses in Excel for the web"\n  [3] button "Close"\n  [4] button "Continue"')
    expect(() => guardStep('pull', dialog, click(4))).not.toThrow()
    refuses('pull', screen('[1] dialog\n  [2] heading "Share this form"\n  [4] button "Continue"'), 4)
    refuses('pull', screen('[4] button "Continue"'), 4)
  })


  it("words a refusal without the page's own words (review 21)", () => {
    const err = (() => {
      try {
        guardStep('collect', COLLECT, click(6))
      } catch (e) {
        return e as Error
      }
      return null
    })()
    expect(err?.message).toBe('The carrier refused a step: that control is one no carrier operation presses. Nothing more was done in Forms.')
  })

  it('keeps each outward toggle to the operation that is that act', () => {
    // Accept responses on, and Anyone can respond, only where collecting or who-can-answer is the act.
    const off = screen('[1] checkbox "Accept responses" unchecked')
    refuses('settings', off, 1)
    refuses('write', off, 1)
    expect(() => guardStep('collect', off, click(1))).not.toThrow()
    refuses('settings', SETTINGS, 2)
    expect(() => guardStep('audience', SETTINGS, click(2))).not.toThrow()
    expect(() => guardStep('settings', SETTINGS, click(6))).not.toThrow()
    refuses('write', AT_REST, 13)
    expect(() => guardStep('collect', AT_REST, click(13))).not.toThrow()
  })

  it('presses no Escape or Return, and types only into fields', () => {
    expect(() => guardStep('write', AT_REST, { action: 'key', element: 4, text: 'Escape' } as ComputerAction)).toThrow(CarrierRefused)
    expect(() => guardStep('write', AT_REST, { action: 'key', element: 4, text: 'Return' } as ComputerAction)).toThrow(CarrierRefused)
    expect(() => guardStep('write', AT_REST, { action: 'type', element: 5, text: 'x' } as ComputerAction)).toThrow(CarrierRefused)
    expect(() => guardStep('write', AT_REST, { action: 'type', element: 4, text: 'x' } as ComputerAction)).not.toThrow()
  })
})

const WS = 'w1'
const settings: MsFormSettings = { accepting: false, orgOnly: true, recordName: true, onePerPerson: true }
const form = (over: Partial<FakeFormState> = {}): FakeFormState => ({
  formId: 'FakeFormId00000000000001',
  title: 'TempCode proof survey',
  description: '',
  questions: [{ title: 'Name', type: 'text', required: true }],
  settings: { ...settings },
  count: 0,
  ...over
})

const FOLDER_URL = 'https://purdue0.sharepoint.com/sites/RecWell/Shared%20Documents/Forms/AllItems.aspx?id=x'
const PULL = { siteUrl: 'https://purdue0.sharepoint.com/sites/RecWell', folderServerPath: '/sites/RecWell/Shared Documents/Esports', uniqueId: 'fce429aa-7efc-4bac-93c5-6219e85183f4', name: 'TempCode proof survey.xlsx' }
type Row = { workspaceId: string; rev: number; mode?: 'suggests' | 'writes'; pull?: typeof PULL | null }

function rig(page = new FakeForms(), row: Row | null = { workspaceId: WS, rev: 3, pull: PULL }) {
  const carrier = opsCarrier({
    computer: page,
    host: 'env_box',
    exclusive: (fn) => fn(),
    rowOf: () => (row ? { pull: null, mode: 'writes' as const, ...row } : null),
    // the host's own page for the folder: only the job's own library folder has one
    folderOf: (workspaceId, folder) => (workspaceId === WS && folder.libraryId === 'lib' && folder.path === 'Esports' ? { url: FOLDER_URL } : null),
    patience: { mount: 0, made: 0 }
  })
  const auth = (op: CarrierOp, payload: unknown, o: { formId?: string; rev?: number; by?: 'owner' | 'pillar' } = {}) =>
    authorize({ host: 'env_box', workspaceId: WS, target: { formId: o.formId ?? 'FakeFormId00000000000001' }, op, rev: o.rev ?? 3, by: o.by ?? 'owner', payload })
  return { page, carrier, auth }
}

describe('the authorization', () => {
  it('refuses one for another form, another operation, another rev or another payload', async () => {
    const { page, carrier, auth } = rig()
    page.add(form())
    const before = page.forms.get('FakeFormId00000000000001')!.questions
    const changes = [{ op: 'remove' as const, at: 0 }]
    await expect(carrier.write(auth('write', { changes, before }, { formId: 'FakeFormId00000000000099' }), 'FakeFormId00000000000001', changes, before)).rejects.toThrow('another form')
    await expect(carrier.write(auth('settings', { changes, before }), 'FakeFormId00000000000001', changes, before)).rejects.toThrow(CarrierRefused)
    await expect(carrier.write(auth('write', { changes: [], before }), 'FakeFormId00000000000001', changes, before)).rejects.toThrow('not what was authorized')
    expect(() => auth('collect', {}, { by: 'pillar' })).toThrow(CarrierRefused)
    expect(page.log).toEqual([])
  })
})

describe('the operations', () => {
  it('writes an added question with Required set and its options, then reads it back', async () => {
    const { page, carrier, auth } = rig()
    page.add(form())
    const before = structuredClone(page.forms.get('FakeFormId00000000000001')!.questions)
    const changes = [{ op: 'add' as const, question: { title: 'Which night?', type: 'choice' as const, options: ['Mon', 'Tue', 'Wed'], required: false } }]
    const { read } = await carrier.write(auth('write', { changes, before }), 'FakeFormId00000000000001', changes, before)
    expect(read.questions).toEqual([
      { title: 'Name', type: 'text', required: true },
      { title: 'Which night?', type: 'choice', options: ['Mon', 'Tue', 'Wed'], required: false }
    ])
    // Required was turned off on the new question (Forms copied it on), and no Return or Escape was pressed.
    expect(page.log).toContain('click Required')
    expect(page.log.some((l) => /key (Return|Escape)/.test(l))).toBe(false)
  })

  it("writes a Choice question's options exactly as asked, where Forms draws the field last typed in or added as a text area and Add new question opens one above (P5)", async () => {
    const page = new FakeForms()
    page.activeAsTextArea = true
    page.insertsBetween = true
    const { carrier, auth } = rig(page)
    page.add(form())
    const before = structuredClone(page.forms.get('FakeFormId00000000000001')!.questions)
    const five = ['XS', 'Small', 'Medium', 'Large', 'XL']
    const changes = [
      { op: 'add' as const, question: { title: 'Which size?', type: 'choice' as const, options: ['Small', 'Medium', 'Large'], required: false } },
      { op: 'add' as const, question: { title: 'Which fit?', type: 'choice' as const, options: five, required: false } }
    ]
    const { read } = await carrier.write(auth('write', { changes, before }), 'FakeFormId00000000000001', changes, before)
    expect(read.questions).toEqual([
      { title: 'Name', type: 'text', required: true },
      { title: 'Which size?', type: 'choice', options: ['Small', 'Medium', 'Large'], required: false },
      { title: 'Which fit?', type: 'choice', options: five, required: false }
    ])
  })

  it('stops on drift and says nothing was changed', async () => {
    const { page, carrier, auth } = rig()
    page.add(form())
    const before = [{ title: 'Full name', type: 'text' as const, required: true }]
    const changes = [{ op: 'remove' as const, at: 0 }]
    const err = await carrier.write(auth('write', { changes, before }), 'FakeFormId00000000000001', changes, before).catch((e) => e)
    expect(err).toBeInstanceOf(CarrierStop)
    expect(err.message).toMatch(/not as it was read .*no change was not done|not as it was read/)
    expect(page.forms.get('FakeFormId00000000000001')!.questions).toHaveLength(1)
  })

  it('an add that does not show stops and says what was done', async () => {
    const { page, carrier, auth } = rig()
    page.add(form())
    page.dropTitles.add('Ghost')
    const before = structuredClone(page.forms.get('FakeFormId00000000000001')!.questions)
    const changes = [
      { op: 'add' as const, question: { title: 'Phone', type: 'text' as const, required: false } },
      { op: 'add' as const, question: { title: 'Ghost', type: 'text' as const, required: false } },
      { op: 'add' as const, question: { title: 'Size', type: 'text' as const, required: false } }
    ]
    const err = await carrier.write(auth('write', { changes, before }), 'FakeFormId00000000000001', changes, before).catch((e) => e)
    expect(err).toBeInstanceOf(CarrierStop)
    // his words: what went in, what waits and the one press, with no step of the page's in them
    expect(err.message).toBe('Wrote 1 of 3 changes (added "Phone"). Forms did not take the next, Add a Text “Ghost”. It and the 1 after it still wait: press Accept all to try again.')
    expect(err.detail).toBeTruthy()
    expect(err.message).not.toContain(err.detail)
    expect(err.read.questions.map((q: { title: string }) => q.title)).toEqual(['Name', 'Phone'])
  })

  it("the make's first step is Accept responses off, and a failure there keeps the form, said as taking answers", async () => {
    const { page, carrier } = rig()
    const makeAuth = (payload: unknown) => authorize({ host: 'env_box', workspaceId: WS, target: { folder: { libraryId: 'lib', path: 'Esports' } }, op: 'make', rev: 0, by: 'owner', payload })
    const ask = { workspaceId: WS, folder: { libraryId: 'lib', path: 'Esports' }, folderUrl: FOLDER_URL, title: 'TempCode proof make', description: '', questions: [{ title: 'Name', type: 'text' as const, required: true }], settings }
    const payload = makePayload(ask)
    const { read } = await carrier.make(makeAuth(payload), ask)
    expect(read).toMatchObject({ title: 'TempCode proof make', settings: { accepting: false, orgOnly: true, recordName: true, onePerPerson: true } })
    expect(read.questions).toEqual([{ title: 'Name', type: 'text', required: true }])
    const steps = page.log.filter((l) => l.startsWith('click') || l.startsWith('type'))
    expect(steps.slice(0, 4)).toEqual(['click Create or upload', 'click Forms survey', 'click Settings', 'click Options for responses Accept responses'])

    // New → Form (no questions): Settings is opened once, and the read keeps what the panel read back
    const bare = new FakeForms()
    const bareAsk = { ...ask, questions: [] }
    const { read: bareRead } = await rig(bare).carrier.make(makeAuth({ ...payload, questions: [] }), bareAsk)
    expect(bareRead).toMatchObject({ title: 'TempCode proof make', questions: [], settings: { accepting: false, orgOnly: true, recordName: true, onePerPerson: true } })
    expect(bare.log.filter((l) => l === 'click Settings')).toHaveLength(1)

    const stuck = new FakeForms()
    stuck.stuck.add('Options for responses Accept responses')
    const err = await rig(stuck).carrier.make(makeAuth(payload), ask).catch((e) => e)
    expect(err).toBeInstanceOf(CarrierStop)
    expect(err.message).toContain('may take answers')
    expect(err.read.settings.accepting).toBe(true)
    expect(err.formId).toMatch(/^FakeFormId/)
    // Nothing after the failed first step: no title, no question.
    expect(stuck.log.some((l) => l.startsWith('type'))).toBe(false)

    // a make that stops after the form exists names the form, so its row is kept (P1: the title step)
    const moved = new FakeForms()
    moved.twoTitles = true
    const late = await rig(moved).carrier.make(makeAuth(payload), ask).catch((e) => e)
    expect(late).toBeInstanceOf(CarrierStop)
    expect(late.message, late.message).toContain("the form title was not on the page")
    expect(late.formId).toMatch(/^FakeFormId/)

    // a browser stopped part way (the box browser's memory cap, P5) still names the form, said by what was done
    for (const [step, mayTake] of [['Settings', true], ['title field', false]] as const) {
      const dies = new FakeForms()
      dies.diesAfter = step
      const gone = await rig(dies).carrier.make(makeAuth(payload), ask).catch((e) => e)
      expect(gone, `dies after ${step}`).toBeInstanceOf(CarrierStop)
      expect(gone.formId).toMatch(/^FakeFormId/)
      if (mayTake) expect(gone.message).toContain('may take answers')
      else expect(gone.message).toBe('made the form with Accept responses off; set who can answer; then the box browser stopped before the make finished. The form is in Forms as far as it got.')
      if (!mayTake) expect(gone.read.settings.accepting).toBe(false)
    }

    // its window is not closed while Forms still says it is saving (P1: a made form's title was lost that way)
    const slow = new FakeForms()
    slow.saving = 2
    await rig(slow).carrier.make(makeAuth(payload), ask)
    expect(slow.saving).toBeLessThanOrEqual(0)
    const stuckSaving = new FakeForms()
    stuckSaving.neverSaves = true
    const unsaved = await rig(stuckSaving).carrier.make(makeAuth(payload), ask).catch((e) => e)
    expect(unsaved).toBeInstanceOf(CarrierStop)
    expect(unsaved.message).toContain('Forms did not finish saving the last change')
    expect(unsaved.formId).toMatch(/^FakeFormId/)
  })

  it("names a form Forms says no longer exists as gone, apart from any other stop (P5)", async () => {
    const { page, carrier, auth } = rig()
    page.add(form())
    page.gone.add('FakeFormId00000000000001')
    const err = await carrier.read(auth('read', readPayload('FakeFormId00000000000001')), 'FakeFormId00000000000001').catch((e) => e)
    expect(err).toBeInstanceOf(CarrierGone)
    expect(err).not.toBeInstanceOf(CarrierStop)
    expect(err.formId).toBe('FakeFormId00000000000001')
  })

  it('collects: Accept responses on, the link read from the dialog, nothing sent or copied', async () => {
    const { page, carrier } = rig()
    page.add(form())
    const auth = authorize({ host: 'env_box', workspaceId: WS, target: { formId: 'FakeFormId00000000000001' }, op: 'collect', rev: 3, by: 'act', payload: settingsPayload(settings) })
    const { read, link } = await carrier.collect(auth, 'FakeFormId00000000000001', settings)
    expect(link).toBe('https://forms.cloud.microsoft/Pages/ResponsePage.aspx?id=FakeFormId00000000000001')
    expect(read.settings.accepting).toBe(true)
    expect(page.log.some((l) => /click (Send|Copy link|Shorten URL|Outlook)/.test(l))).toBe(false)
  })
})

describe('the review’s carrier fixes', () => {
  it('an agent’s end date on a form taking answers only shortens it', async () => {
    const { shortens } = await import('./ops')
    expect(shortens('12/10/2026', '12/1/2026')).toBe(true)
    expect(shortens(undefined, '12/1/2026')).toBe(true)
    expect(shortens('12/1/2026', '12/10/2026')).toBe(false)
    expect(shortens('12/1/2026', undefined)).toBe(false)
    expect(shortens('12/1/2026', 'soon')).toBe(false)
    const { page, carrier, auth } = rig()
    page.add(form({ settings: { ...settings, accepting: true, endDate: '12/1/2026' } }))
    const later = { endDate: '12/31/2026' }
    const err = await carrier.settings(auth('settings', later, { by: 'pillar' }), 'FakeFormId00000000000001', later).catch((e) => e)
    expect(err).toBeInstanceOf(CarrierStop)
    expect(page.forms.get('FakeFormId00000000000001')!.settings.endDate).toBe('12/1/2026')
  })
})

describe('each grant binds the call that runs (review 15)', () => {
  const ID = 'FakeFormId00000000000001'
  const other: MsFormSettings = { ...settings, orgOnly: false }

  it('a read takes a read grant of its own, at the row\'s rev, and nothing else', async () => {
    const { page, carrier, auth } = rig()
    page.add(form())
    await expect(carrier.read(auth('collect', settingsPayload(settings)), ID)).rejects.toThrow('authorized to collect, not read')
    await expect(carrier.read(auth('settings', { read: ID }, { by: 'pillar' }), ID)).rejects.toThrow(CarrierRefused)
    await expect(carrier.read(auth('read', readPayload(ID), { rev: 2 }), ID)).rejects.toThrow('the form changed since it was authorized')
    await expect(carrier.read(auth('read', readPayload('FakeFormId00000000000002')), ID)).rejects.toThrow('not what was authorized')
    expect(page.log).toEqual([])
    const read: FormRead = await carrier.read(auth('read', readPayload(ID), { by: 'pillar' }), ID)
    expect(read.formId).toBe(ID)
  })

  it('collect and audience run only the settings their grant names, at the row\'s rev', async () => {
    const { page, carrier, auth } = rig()
    page.add(form())
    await expect(carrier.collect(auth('collect', settingsPayload(other)), ID, settings)).rejects.toThrow('not what was authorized')
    await expect(carrier.collect(auth('collect', settingsPayload(settings), { rev: 2 }), ID, settings)).rejects.toThrow('changed since')
    await expect(carrier.audience(auth('audience', settingsPayload(settings)), ID, other)).rejects.toThrow('not what was authorized')
    await expect(carrier.audience(auth('collect', settingsPayload(other)), ID, other)).rejects.toThrow('not audience')
    expect(page.log).toEqual([])
    await carrier.audience(auth('audience', settingsPayload(other)), ID, other)
    expect(page.forms.get(ID)!.settings.orgOnly).toBe(false)
  })

  it('a make opens only the page the host makes for the folder it names, and its grant binds that page', async () => {
    const page = new FakeForms()
    const { carrier } = rig(page)
    const ask = { workspaceId: WS, folder: { libraryId: 'lib', path: 'Esports' }, folderUrl: FOLDER_URL, title: 'TempCode proof make', description: '', questions: [], settings }
    const grant = (payload: unknown, folder = ask.folder) => authorize({ host: 'env_box', workspaceId: WS, target: { folder }, op: 'make', rev: 0, by: 'owner', payload })
    // another folder than the grant names, a page the host did not make, a grant without the page, another job's folder
    await expect(carrier.make(grant(makePayload(ask), { libraryId: 'lib', path: 'Other' }), ask)).rejects.toThrow('another form')
    const elsewhere = { ...ask, folderUrl: 'https://evil.sharepoint.com/sites/X/Shared%20Documents/Forms/AllItems.aspx' }
    await expect(carrier.make(grant(makePayload(elsewhere)), elsewhere)).rejects.toThrow(CarrierRefused)
    const { folderUrl: _url, ...noUrl } = makePayload(ask)
    await expect(carrier.make(grant(noUrl), ask)).rejects.toThrow('not what was authorized')
    const otherJob = { ...ask, workspaceId: 'w2' }
    await expect(carrier.make(authorize({ host: 'env_box', workspaceId: 'w2', target: { folder: ask.folder }, op: 'make', rev: 0, by: 'owner', payload: makePayload(otherJob) }), otherJob)).rejects.toThrow(CarrierRefused)
    expect(page.log).toEqual([])
    await carrier.make(grant(makePayload(ask)), ask)
    expect(page.log[0]).toBe(`open ${FOLDER_URL}`)
  })

  it("a pull binds the workbook's own id and name, as the form's row names them", async () => {
    const { page, carrier, auth } = rig()
    page.add(form({ count: 1 }))
    const ask = { ...PULL, lastModified: null }
    // a grant made without the workbook's id and name, and a call for another workbook than the row's
    await expect(carrier.pull(auth('pull', { formId: ID, siteUrl: PULL.siteUrl, folder: PULL.folderServerPath }), ID, ask)).rejects.toThrow('not what was authorized')
    const another = { ...ask, uniqueId: '00000000-0000-0000-0000-000000000000' }
    await expect(carrier.pull(auth('pull', pullPayload(ID, another)), ID, another)).rejects.toThrow(CarrierRefused)
    const renamed = { ...ask, name: 'Other.xlsx' }
    await expect(carrier.pull(auth('pull', pullPayload(ID, renamed)), ID, renamed)).rejects.toThrow(CarrierRefused)
    expect(page.log).toEqual([])
  })
})

describe('the page an operation drives is the one its open made (review 16)', () => {
  const ID = 'FakeFormId00000000000001'
  const stub = (addresses: string[]) => {
    let at = 0
    return {
      read: async () => screen(`[1] window "Form"\n  [2] input "Address and search bar" = "${addresses[Math.min(at++, addresses.length - 1)]}"\n  [3] button "Settings"`),
      act: async () => ({ ok: true }),
      wait: async () => undefined
    } as never
  }

  it('stops at a read that shows another form, or no form id at all', async () => {
    const builder = (id: string) => `https://forms.cloud.microsoft/Pages/DesignPageV2.aspx?subpage=design&id=${id}`
    await expect(new Page(stub([builder(ID)]), 't:A', 'write', ID).read()).resolves.toBeTruthy()
    await expect(new Page(stub([builder('FakeFormId00000000000002')]), 't:A', 'write', ID).read()).rejects.toThrow('another form')
    await expect(new Page(stub(['https://forms.cloud.microsoft/Pages/DesignPageV2.aspx']), 't:A', 'write', ID).read()).rejects.toThrow('another form')
    // a page that moved to another form between two steps stops before the second
    const moving = new Page(stub([builder(ID), builder('FakeFormId00000000000002')]), 't:A', 'write', ID)
    await moving.read()
    await expect(moving.act((x) => [click(x, 3)], 'Settings')).rejects.toThrow('another form')
  })

  it("a make takes its form only from the page Forms survey opened from the folder's own page, never another new Forms page", async () => {
    const page = new FakeForms()
    // another Forms page opens at the same moment, from another page (a thread's SharePoint tab), after the make's own
    page.stray = true
    const { carrier } = rig(page)
    const ask = { workspaceId: WS, folder: { libraryId: 'lib', path: 'Esports' }, folderUrl: FOLDER_URL, title: 'TempCode proof make', description: '', questions: [], settings }
    const { read } = await carrier.make(authorize({ host: 'env_box', workspaceId: WS, target: { folder: ask.folder }, op: 'make', rev: 0, by: 'owner', payload: makePayload(ask) }), ask)
    expect(read.formId).toBe('FakeFormId00000000000001')
    expect(page.forms.get(page.strayId!)!.title).toBe('Untitled form')
    expect(page.forms.get(page.strayId!)!.settings.accepting).toBe(true)
  })

  it('a make whose new page names no opener takes no form', async () => {
    const page = new FakeForms()
    page.noOpener = true
    const { carrier } = rig(page)
    const ask = { workspaceId: WS, folder: { libraryId: 'lib', path: 'Esports' }, folderUrl: FOLDER_URL, title: 'TempCode proof make', description: '', questions: [], settings }
    const err = await carrier.make(authorize({ host: 'env_box', workspaceId: WS, target: { folder: ask.folder }, op: 'make', rev: 0, by: 'owner', payload: makePayload(ask) }), ask).catch((e) => e)
    expect(err).toBeInstanceOf(CarrierStop)
    expect(err.message).toContain('did not show the new form')
  })
})

const click = (s: ReturnType<typeof screen>, index: number): ComputerAction => {
  void s
  return { action: 'left_click', element: index } as ComputerAction
}

describe('Agent writes and his Accept, live on 2026-11-25', () => {
  const ID = 'FakeFormId00000000000001'

  it("an agent's write on a draft whose Settings show Accept responses off is written: the toggle is found by its real name", async () => {
    const { page, carrier, auth } = rig()
    page.add(form())
    const before = structuredClone(page.forms.get(ID)!.questions)
    const changes = [{ op: 'add' as const, question: { title: 'Phone', type: 'text' as const, required: false } }]
    const { read } = await carrier.write(auth('write', { changes, before }, { by: 'pillar' }), ID, changes, before)
    expect(read.questions.map((q) => q.title)).toEqual(['Name', 'Phone'])
    expect(read.settings.accepting).toBe(false)
  })

  it("an agent's write under Agent writes goes in on a form taking answers: his mode decides, not Accept responses", async () => {
    const { page, carrier, auth } = rig()
    page.add(form({ settings: { ...settings, accepting: true } }))
    const before = structuredClone(page.forms.get(ID)!.questions)
    const changes = [{ op: 'remove' as const, at: 0 }]
    const { read } = await carrier.write(auth('write', { changes, before }, { by: 'pillar' }), ID, changes, before)
    expect(read.questions).toHaveLength(0)
    expect(page.forms.get(ID)!.settings.accepting).toBe(true)
  })

  it("an agent's write is refused in its turn once the form is in Agent suggests, before the page is touched; his own runs", async () => {
    const { page, carrier, auth } = rig(new FakeForms(), { workspaceId: WS, rev: 3, mode: 'suggests', pull: PULL })
    page.add(form())
    const before = structuredClone(page.forms.get(ID)!.questions)
    const changes = [{ op: 'remove' as const, at: 0 }]
    await expect(carrier.write(auth('write', { changes, before }, { by: 'pillar' }), ID, changes, before)).rejects.toThrow('Agent suggests')
    expect(page.forms.get(ID)!.questions).toHaveLength(1)
    const { read } = await carrier.write(auth('write', { changes, before }), ID, changes, before)
    expect(read.questions).toHaveLength(0)
  })

  it('Accept all of three adds runs in one visit, where the header stays open after a title and the type picker opens below the window', async () => {
    const { page, carrier, auth } = rig()
    page.headerStaysOpen = true
    page.pickerBelowFold = true
    page.add(form())
    const before = structuredClone(page.forms.get(ID)!.questions)
    const changes = ['One', 'Two', 'Three'].map((title) => ({ op: 'add' as const, question: { title, type: 'text' as const, required: false } }))
    const stages: string[] = []
    const { read } = await carrier.write(auth('write', { changes, before }), ID, changes, before, (s) => stages.push(s.stage === 'changing' ? `changing ${s.at}/${s.of}` : s.stage))
    expect(read.questions.map((q) => q.title)).toEqual(['Name', 'One', 'Two', 'Three'])
    expect(page.log.filter((l) => l.startsWith('open '))).toHaveLength(1)
    expect(stages).toEqual(['opening', 'changing 1/3', 'changing 2/3', 'changing 3/3', 'reading'])
  })

  it('a write of adds alone reads Settings once, as the last add is left, and does not open them again for the read back', async () => {
    const { page, carrier, auth } = rig()
    page.add(form())
    const before = structuredClone(page.forms.get(ID)!.questions)
    const changes = [{ op: 'add' as const, question: { title: 'Phone', type: 'text' as const, required: false } }]
    const { read } = await carrier.write(auth('write', { changes, before }), ID, changes, before)
    // the add is left through Settings (read there, then closed): no Settings again for the read back, and the page at rest
    const panel = page.log.filter((l) => /Settings$|Close settings$/.test(l))
    expect(panel).toEqual(['click Settings', 'click Close settings'])
    expect(read.settings).toEqual(settings)
  })

  it("keeps the form's builder for the next operation on it, and drives the kept page without opening another", async () => {
    const { page, carrier, auth } = rig()
    const kept = new Map<string, string>()
    Object.assign(page, {
      kept: async (formId: string) => {
        const w = kept.get(formId) ?? null
        kept.delete(formId)
        return w
      },
      keep: (window: string, formId: string) => void kept.set(formId, window),
      reload: async (window: string) => void page.log.push(`reload ${window}`)
    })
    page.add(form())
    await carrier.warm(auth('read', readPayload(ID), { by: 'pillar' }), ID)
    expect(kept.get(ID)).toBeDefined()
    const before = structuredClone(page.forms.get(ID)!.questions)
    const changes = [{ op: 'add' as const, question: { title: 'Phone', type: 'text' as const, required: false } }]
    await carrier.write(auth('write', { changes, before }), ID, changes, before)
    expect(page.log.filter((l) => l.startsWith('open '))).toHaveLength(1)
    expect(page.log.some((l) => l.startsWith('close '))).toBe(false)
    expect(kept.get(ID)).toBeDefined()
  })

  it('never drives a kept builder as it stood: it is loaded again first, and one that will not load is closed for a fresh open (live, 2026-11-25)', async () => {
    const { page, carrier, auth } = rig()
    let w: string | null = null
    const reloads: string[] = []
    let fails = false
    Object.assign(page, {
      kept: async () => {
        const x = w
        w = null
        return x
      },
      keep: (window: string) => void (w = window),
      reload: async (window: string) => {
        if (fails) throw new Error('gone')
        reloads.push(window)
      }
    })
    page.add(form())
    await carrier.warm(auth('read', readPayload(ID), { by: 'pillar' }), ID)
    // he changes the form in another window: the agent's write drives the kept page only once it has loaded again
    const before = structuredClone(page.forms.get(ID)!.questions)
    const changes = [{ op: 'add' as const, question: { title: 'Phone', type: 'text' as const, required: false } }]
    await carrier.write(auth('write', { changes, before }, { by: 'pillar' }), ID, changes, before)
    expect(reloads).toHaveLength(1)
    // a kept page that will not load again is closed, and the operation opens its own
    await carrier.warm(auth('read', readPayload(ID), { by: 'pillar' }), ID)
    fails = true
    const now = structuredClone(page.forms.get(ID)!.questions)
    await carrier.write(auth('write', { changes, before: now }, { by: 'pillar' }), ID, changes, now)
    // the first write kept its page; the warm found it kept, and the write that could not load it opened its own
    expect(page.log.filter((l) => l.startsWith('open '))).toHaveLength(2)
  })
})

describe('sections, as Forms draws them (live, 2026-11-29)', () => {
  const ID = 'FakeFormId00000000000001'
  const role: MsQuestion = { title: 'Role', type: 'choice', options: ['One', 'Two', 'Three', 'Four', 'Five'], required: false }

  it("his Accept all of five Section adds, a Text inside the first, writes them in order and reads them back", async () => {
    const { page, carrier, auth } = rig()
    page.add(form({ questions: [role] }))
    const before = structuredClone(page.forms.get(ID)!.questions)
    const section = (title: string) => ({ op: 'add' as const, question: { title, type: 'section' as const, required: false } })
    const changes = [section('Player'), { op: 'add' as const, question: { title: 'Gamertag', type: 'text' as const, required: false } }, section('Casual Player/APGL User'), section('None, but interested'), section('APGL Student Staff'), section('Club Leader')]
    const { read } = await carrier.write(auth('write', { changes, before }), ID, changes, before)
    expect(read.questions.map((q) => `${q.type} ${q.title}`)).toEqual(['choice Role', 'section Player', 'text Gamertag', 'section Casual Player/APGL User', 'section None, but interested', 'section APGL Student Staff', 'section Club Leader'])
  })

  it('a Section a failed try left on the form stops the next Accept before it adds another, and the read names it', async () => {
    const { page, carrier, auth } = rig()
    // two failed tries on 1.0.417/418 each left a "Player" the read could not see; the row still holds the one question
    page.add(form({ questions: [role, { title: 'Player', type: 'section', required: false }, { title: 'Player', type: 'section', required: false }] }))
    const before = [role]
    const changes = [{ op: 'add' as const, question: { title: 'Player', type: 'section' as const, required: false } }]
    const err = await carrier.write(auth('write', { changes, before }), ID, changes, before).catch((e) => e)
    expect(err).toBeInstanceOf(CarrierStop)
    expect(err.message).toContain('not as it was read')
    expect(err.read?.questions.map((q: MsQuestion) => `${q.type} ${q.title}`)).toEqual(['choice Role', 'section Player', 'section Player'])
    expect(page.forms.get(ID)!.questions).toHaveLength(3)
  })

  it("reads sections in the page's order, numbered apart from the questions, without Forms' own untitled first section", () => {
    const screen = screenOfObservation(
      [
        'app "Chromium" · window "F" · 1280×800',
        '[1] window "F"',
        `  [2] input "Address and search bar" = "https://forms.cloud.microsoft/Pages/DesignPageV2.aspx?subpage=design&id=${ID}"`,
        '  [3] button "1. Section"',
        '  [4] button "1. Question title Role Single choice"',
        '  [5] button "2. Section title Player Section"',
        '  [6] button "2. Question title Gamertag Single line text"',
        '  [7] button "3. Section title Club Leader Section"'
      ].join('\n'),
      { bundleId: 'org.chromium.Chromium', name: 'Chromium' }
    )!
    expect(formOf(screen).questions.map((q) => `${q.type} ${q.title}`)).toEqual(['choice Role', 'section Player', 'text Gamertag', 'section Club Leader'])
  })

  it('changes and removes a question on a form with sections, found by its place in the page, not its number', async () => {
    const { page, carrier, auth } = rig()
    page.add(form({ questions: [role, { title: 'Player', type: 'section', required: false }, { title: 'Gamertag', type: 'text', required: false }] }))
    const before = structuredClone(page.forms.get(ID)!.questions)
    const changes = [{ op: 'change' as const, at: 2, question: { title: 'Gamer tag', type: 'text' as const, required: false } }, { op: 'remove' as const, at: 1 }]
    const { read } = await carrier.write(auth('write', { changes, before }), ID, changes, before)
    expect(read.questions.map((q) => `${q.type} ${q.title}`)).toEqual(['choice Role', 'text Gamer tag'])
  })
})

describe('sections moved and removed as Forms does it (live, 2026-11-30)', () => {
  const ID = 'FakeFormId00000000000001'
  const text = (title: string): MsQuestion => ({ title, type: 'text', required: false })
  const sec = (title: string): MsQuestion => ({ title, type: 'section', required: false })
  // Role in Forms' own untitled first section, Player with Gamertag, Staff with Shift: the owner's shape, made up
  const shape = () => [text('Role'), sec('Player'), text('Gamertag'), sec('Staff'), text('Shift')]
  const titles = (l: readonly { title: string; type: string }[]) => l.map((x) => (x.type === 'section' ? `§${x.title}` : x.title))
  /** one write, then the page read fresh: what a read shows must be the model the write answered, so the next write's drift check passes */
  const writeThenRead = async (changes: MsChange[], page = new FakeForms()) => {
    const { carrier, auth } = rig(page)
    if (!page.forms.has(ID)) page.add(form({ questions: shape() }))
    const before = structuredClone(page.forms.get(ID)!.questions)
    const { read } = await carrier.write(auth('write', { changes, before }), ID, changes, before)
    const fresh = await carrier.read(auth('read', readPayload(ID)), ID)
    expect(titles(fresh.questions)).toEqual(titles(read.questions))
    expect(titles(read.questions)).toEqual(titles(changes.reduce<MsAnyQuestion[]>((l, c) => applyChange(l, c), before)))
    return { read, page }
  }

  it('moves a section with its questions through its own menu, Move section, the list and Done', async () => {
    const { read, page } = await writeThenRead([{ op: 'move', at: 3, to: 1 }])
    expect(titles(read.questions)).toEqual(['Role', '§Staff', 'Shift', '§Player', 'Gamertag'])
    expect(page.log).toEqual(expect.arrayContaining(['click More settings for section 3', 'click Move section', 'click Move section up', 'click Done']))
    expect(page.log.some((l) => /Delete question|Move question/.test(l))).toBe(false)
  })

  it("reads Forms' own untitled section once moved down the form as a section with no title, and moves it back to the top", async () => {
    const page = new FakeForms()
    page.add(form({ questions: [sec('Player'), text('Gamertag'), sec(''), text('Role')] }))
    const { read } = await writeThenRead([{ op: 'move', at: 2, to: 0 }], page)
    expect(titles(read.questions)).toEqual(['Role', '§Player', 'Gamertag'])
    const again = await writeThenRead([{ op: 'move', at: 1, to: 0 }], page)
    expect(titles(again.read.questions)).toEqual(['§Player', 'Gamertag', '§', 'Role'])
  })

  it("moves a question across a section's edge one place at a time, into the section above or below, as Forms does", async () => {
    expect(titles((await writeThenRead([{ op: 'move', at: 4, to: 2 }])).read.questions)).toEqual(['Role', '§Player', 'Shift', 'Gamertag', '§Staff'])
    expect(titles((await writeThenRead([{ op: 'move', at: 0, to: 2 }])).read.questions)).toEqual(['§Player', 'Gamertag', 'Role', '§Staff', 'Shift'])
  })

  it('removes a section alone by default, its questions kept, and with its questions when asked', async () => {
    const alone = await writeThenRead([{ op: 'remove', at: 1 }])
    expect(titles(alone.read.questions)).toEqual(['Role', 'Gamertag', '§Staff', 'Shift'])
    expect(alone.page.log).toEqual(expect.arrayContaining(['click Remove section', 'click Just section']))
    const all = await writeThenRead([{ op: 'remove', at: 3, withQuestions: true }])
    expect(titles(all.read.questions)).toEqual(['Role', '§Player', 'Gamertag'])
    // Forms asks first, and its Yes is pressed in that dialog alone (live, 2026-11-30)
    expect(all.page.log).toEqual(expect.arrayContaining(['click Section and questions', 'click Yes']))
  })

  it("presses Remove section again when its submenu does not show on the first press (live on 1.0.429)", async () => {
    const page = new FakeForms()
    page.removeNeedsTwo = true
    page.add(form({ questions: [text('Role'), sec('Player'), sec('Casual'), sec('Staff')] }))
    const { read } = await writeThenRead([{ op: 'remove', at: 2 }], page)
    expect(titles(read.questions)).toEqual(['Role', '§Player', '§Staff'])
    expect(page.log.filter((l) => l === 'click Remove section')).toHaveLength(2)
  })

  it('adds a section inside a section: at the end, moved up as a section, then the questions after its place moved down into it', async () => {
    const { read } = await writeThenRead([{ op: 'add', question: sec('Coach'), after: 0 }, { op: 'add', question: text('Team'), after: 1 }])
    expect(titles(read.questions)).toEqual(['Role', '§Coach', 'Team', '§Player', 'Gamertag', '§Staff', 'Shift'])
  })

  it('runs several in one visit, each from the list the last one left', async () => {
    const { read } = await writeThenRead([{ op: 'move', at: 1, to: 3 }, { op: 'remove', at: 1 }, { op: 'move', at: 0, to: 2 }, { op: 'change', at: 2, question: text('Role name') }])
    expect(titles(read.questions)).toEqual(['Shift', '§Player', 'Role name', 'Gamertag'])
  })

  it("a stop is read at rest, so the row keeps the item left in edit and the next write finds no drift (live, 2026-11-30: “Added a Section ‘Player’”)", async () => {
    const page = new FakeForms()
    page.noMoveButtons = true
    page.add(form({ questions: shape() }))
    const { carrier, auth } = rig(page)
    const before = structuredClone(page.forms.get(ID)!.questions)
    const changes: MsChange[] = [{ op: 'move', at: 4, to: 2 }]
    const err = await carrier.write(auth('write', { changes, before }), ID, changes, before).catch((e) => e)
    expect(err).toBeInstanceOf(CarrierStop)
    expect(err.missing).toBe(true)
    // Shift was open in edit when the page had no Move to press: the read keeps it
    expect(titles(err.read.questions)).toEqual(titles(before))
    page.noMoveButtons = false
    const next: MsChange[] = [{ op: 'add', question: text('Phone') }]
    const { read } = await carrier.write(auth('write', { changes: next, before: err.read.questions }), ID, next, err.read.questions)
    expect(titles(read.questions)).toEqual([...titles(before), 'Phone'])
  })

  it('says a change the page has no control for in words for him (it no longer waits) and for a thread (nothing waits)', async () => {
    const page = new FakeForms()
    page.noMoveButtons = true
    page.add(form({ questions: shape() }))
    const { carrier, auth } = rig(page)
    const before = structuredClone(page.forms.get(ID)!.questions)
    const changes: MsChange[] = [{ op: 'add', question: text('Phone') }, { op: 'move', at: 4, to: 2 }, { op: 'add', question: text('Size') }]
    const his = await carrier.write(auth('write', { changes, before }), ID, changes, before).catch((e) => e)
    expect(his.message).toBe('Wrote 1 of 3 changes (added "Phone"). Forms did not take the next, Move “Shift” to place 3: the page has no control for it, so it no longer waits. The 1 after it still waits: press Accept all to try again.')
    expect({ done: his.done, missing: his.missing }).toEqual({ done: 1, missing: true })
    const now = structuredClone(page.forms.get(ID)!.questions)
    const rest: MsChange[] = [{ op: 'move', at: 4, to: 2 }, { op: 'add', question: text('Size') }]
    const thread = await carrier.write(auth('write', { changes: rest, before: now }, { by: 'pillar' }), ID, rest, now).catch((e) => e)
    expect(thread.message).toBe('Nothing was written. Forms did not take the next, Move “Shift” to place 3: the page has no control for it, and the 1 after it was not tried. Nothing waits for the owner.')
  })

  it('says drift in plain words, and tells a thread to read the form again', async () => {
    const { page, carrier, auth } = rig()
    page.add(form({ questions: shape() }))
    const before = [text('Role')]
    const changes: MsChange[] = [{ op: 'add', question: text('Phone') }]
    const his = await carrier.write(auth('write', { changes, before }), ID, changes, before).catch((e) => e)
    expect(his.message).toBe('The form in Forms is not as it was read (Added a Section “Player”; Added a Text “Gamertag”), so nothing was changed.')
    const thread = await carrier.write(auth('write', { changes, before }, { by: 'pillar' }), ID, changes, before).catch((e) => e)
    expect(thread.message).toContain('so nothing was changed. Read the form again before changing it.')
  })

  it('lets a write press only the section controls it needs: never Duplicate section', () => {
    const s = screen(`
[1] window "F"
  [2] button "More settings for section" expanded
  [3] menu
    [4] menu item "Duplicate section"
    [5] menu item "Move section"
    [6] menu item "Remove section"
  [7] menu item "Just section"
  [8] list
    [9] group "Section 2: Player. Section 2 of 3."
      [10] button "Move up"
  [11] button "Cancel"
  [12] button "Done"
  [13] button "Move up"
  [14] dialog "Delete question Are you sure you want to permanently delete \\"Coach\\" and all questions under it?"
    [15] button "Yes"
  [16] button "Yes"
`)
    const click = (element: number) => ({ action: 'left_click', element }) as ComputerAction
    for (const ok of [2, 5, 6, 7, 10, 12, 15]) expect(() => guardStep('write', s, click(ok))).not.toThrow()
    for (const no of [4, 13, 16]) expect(() => guardStep('write', s, click(no))).toThrow(CarrierRefused)
    expect(() => guardStep('read', s, click(5))).toThrow(CarrierRefused)
  })
})

describe("Forms' branching (live, 2026-11-30)", () => {
  const ID = 'FakeFormId00000000000001'
  const role: MsQuestion = { title: 'Role', type: 'choice', options: ['Player', 'Staff', 'Other'], required: false }
  const sec = (title: string): MsQuestion => ({ title, type: 'section', required: false })
  const text = (title: string): MsQuestion => ({ title, type: 'text', required: false })
  const shape = () => [role, sec('Player'), text('Gamertag'), sec('Staff'), text('Shift')]
  const write = async (page: FakeForms, changes: MsChange[], by: 'owner' | 'pillar' = 'owner') => {
    const { carrier, auth } = rig(page)
    const before = structuredClone(page.forms.get(ID)!.questions)
    return carrier.write(auth('write', { changes, before }, { by }), ID, changes, before)
  }

  it("sends an answer and a section's end forward through the Branching options, and reads every rule back", async () => {
    const page = new FakeForms()
    page.add(form({ questions: shape() }))
    const { read } = await write(page, [
      { op: 'branch', at: 0, option: 'Staff', to: 3 },
      { op: 'branch', at: 0, option: 'Other', to: 'end' },
      { op: 'branch', at: 1, to: 'end' }
    ])
    expect(read.questions[0]).toMatchObject({ branches: [{ option: 'Staff', to: { section: 'Staff' } }, { option: 'Other', to: 'end' }] })
    expect(read.questions[1]).toMatchObject({ then: 'end' })
    // entered by the question's own menu and left by Back; a section's by its own menu
    expect(page.log).toEqual(expect.arrayContaining(['click More settings for question', 'click Add branching', 'click to section 3', 'click End of the form', 'click Back']))
    // a fresh read (a window at the branching's address, since the builder says the form branches) shows the same
    const { carrier, auth } = rig(page)
    const fresh = await carrier.read(auth('read', readPayload(ID)), ID)
    expect(fresh.title).toBe('TempCode proof survey')
    expect(fresh.questions).toEqual(read.questions)
    expect(page.log.some((l) => /open .*topview=Branch/.test(l))).toBe(true)
  })

  it("takes a rule away with 'next', and runs other changes after a rule from the builder again", async () => {
    const page = new FakeForms()
    page.add(form({ questions: shape() }))
    await write(page, [{ op: 'branch', at: 0, option: 'Staff', to: 3 }])
    const { read } = await write(page, [{ op: 'branch', at: 0, option: 'Staff', to: 'next' }, { op: 'add', question: text('Phone') }])
    expect(read.questions[0]).not.toHaveProperty('branches')
    expect(read.questions.at(-1)!.title).toBe('Phone')
  })

  it('refuses a rule backward, to no section, or on an answer the question lacks, before the page is touched', async () => {
    for (const c of [{ op: 'branch', at: 3, to: 1 }, { op: 'branch', at: 0, option: 'Staff', to: 2 }, { op: 'branch', at: 0, option: 'Coach', to: 'end' }] as MsChange[]) {
      const page = new FakeForms()
      page.add(form({ questions: shape() }))
      const err = await write(page, [c]).catch((e) => e)
      expect(err).toBeInstanceOf(CarrierStop)
      expect(page.log.filter((l) => l.startsWith('click'))).toEqual([])
    }
  })

  it('reads a form with no rule without opening the branching', async () => {
    const page = new FakeForms()
    page.add(form({ questions: shape() }))
    const { carrier, auth } = rig(page)
    await carrier.read(auth('read', readPayload(ID)), ID)
    expect(page.log.some((l) => /topview=Branch/.test(l))).toBe(false)
  })

  it('lets a read open a question in the branching and nothing more; a write its "Go to", a row and Back; Reset never', () => {
    const s = screen(`
[1] window "F"
  [2] button "Back"
  [3] heading "Branching options"
  [4] button "More options"
  [5] menu item "Reset"
  [6] heading "Player"
    [7] text "Section 2"
  [8] button "1. Role Single choice"
  [9] text "Go to"
  [10] button "Next" expanded
    [11] list "Go to"
      [12] row "End of the form"
      [13] row "3. Staff"
  [14] button "1. Question title Role Single choice"
`)
    const click = (element: number) => ({ action: 'left_click', element }) as ComputerAction
    expect(() => guardStep('read', s, click(8))).not.toThrow()
    for (const no of [2, 10, 12, 14]) expect(() => guardStep('read', s, click(no))).toThrow(CarrierRefused)
    for (const ok of [2, 8, 10, 12, 13]) expect(() => guardStep('write', s, click(ok))).not.toThrow()
    for (const no of [4, 5]) expect(() => guardStep('write', s, click(no))).toThrow(CarrierRefused)
  })
})

