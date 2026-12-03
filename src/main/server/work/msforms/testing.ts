import type { TeamsLibrary } from '@shared/contract-work-office'
import { applyChange, MSFORM_NEW_SETTINGS, type MsAnyQuestion, type MsChange, type MsFormSettings } from '@shared/work/msforms'
import { CarrierRefused, CarrierStop, checkAuth, makePayload, movePayload, pullPayload, readPayload, scopePayload, settingsPayload, type ApplyStage, type CarrierAuth, type CarrierOp, type FormRead, type MakeAsk, type MoveAsk, type MoveStage, type MsCarrier, type PullAsk, type ScopeAsk } from './carrier/types'

/**
 * A carrier for tests (no browser): forms kept in memory as Forms would keep
 * them, every operation checking its authorization as the real one does. Its
 * `calls` say what ran, and `stopAt` makes an operation stop part way.
 */

export const TEST_LIBRARY: TeamsLibrary = {
  id: 'box~recwell',
  host: 'env_test',
  path: 'C:\\Users\\tcuser\\purdue.edu\\RecWell - Documents',
  team: 'RecWell',
  library: 'Documents',
  tenant: 'Purdue University',
  kind: 'channels',
  channels: ['Esports'],
  web: 'https://purdue0.sharepoint.com/sites/RecWell/Shared Documents/',
  found: true,
  vm: true
}

export const FORM_A = 'Ob0wQVN8nEGx5YdY1tY_IQaWFXVrVqJAiq2zrvrFVrNURDVET1gyWlpLNkJXOUsyWEJXNFlKMzMxVC4u'

interface FakeForm {
  formId: string
  title: string
  description: string
  questions: MsAnyQuestion[]
  settings: MsFormSettings
  count: number
}

export class FakeCarrier implements MsCarrier {
  readonly forms = new Map<string, FakeForm>()
  readonly calls: { op: CarrierOp | 'read'; formId: string | null; by: string }[] = []
  /** the next op of this name stops with this sentence after its first step */
  stopAt: Partial<Record<CarrierOp, string>> = {}
  /** the write's stop is one the page has no control for (`CarrierStop.missing`) */
  missing = false
  next = 0
  host = 'env_test'
  /** the form's mode as the host's row holds it: a test with a database wires it to the row */
  modeOf: (formId: string) => 'suggests' | 'writes' = () => 'writes'
  /** the workspace a test expects; the carrier checks authorizations against it */
  constructor(readonly workspaceId: string) {}

  private form(formId: string): FakeForm {
    const f = this.forms.get(formId)
    if (!f) throw new Error('no such form')
    return f
  }
  private readOf(f: FakeForm, link: string | null = null): FormRead {
    return { formId: f.formId, title: f.title, description: f.description, questions: structuredClone(f.questions), settings: { ...f.settings }, count: f.count, signedInAs: 'lphale@purdue.edu', link }
  }
  private check(auth: CarrierAuth, op: CarrierOp, formId: string, payload: unknown): void {
    checkAuth(auth, { host: this.host, workspaceId: this.workspaceId, target: { formId }, op, payload, rev: auth.rev })
  }

  /** a make waits on this once Forms is asked (a test holds it to ask again meanwhile) */
  makeGate: Promise<void> = Promise.resolve()
  async make(auth: CarrierAuth, ask: MakeAsk) {
    // the grant names the folder and its page, as the real carrier checks them
    checkAuth(auth, { host: this.host, workspaceId: ask.workspaceId, target: { folder: ask.folder }, op: 'make', payload: makePayload(ask), rev: 0 })
    this.calls.push({ op: 'make', formId: null, by: auth.by })
    ask.stage?.('opening')
    ask.stage?.('making')
    await this.makeGate
    const formId = `${FORM_A.slice(0, 40)}${String(++this.next).padStart(4, '0')}`
    const f: FakeForm = { formId, title: 'Untitled form', description: '', questions: [], settings: { ...MSFORM_NEW_SETTINGS, accepting: true, onePerPerson: false }, count: 0 }
    this.forms.set(formId, f)
    // The first step: Accept responses off.
    if (this.stopAt.make === 'accepting') {
      delete this.stopAt.make
      throw new CarrierStop('The form was made but may take answers until Accept responses is off. Open it and turn that off, or delete it.', this.readOf(f))
    }
    ask.stage?.('setting')
    ask.stage?.('naming')
    f.title = ask.title
    f.description = ask.description
    f.questions = [...ask.questions]
    f.settings = { ...ask.settings, accepting: false }
    return { read: this.readOf(f) }
  }
  async read(auth: CarrierAuth, formId: string) {
    this.check(auth, 'read', formId, readPayload(formId))
    this.calls.push({ op: 'read', formId, by: auth.by })
    return this.readOf(this.form(formId))
  }
  async write(auth: CarrierAuth, formId: string, changes: readonly MsChange[], before: readonly MsAnyQuestion[], stage?: (s: ApplyStage) => void) {
    this.check(auth, 'write', formId, { changes, before })
    this.calls.push({ op: 'write', formId, by: auth.by })
    const f = this.form(formId)
    stage?.({ stage: 'opening' })
    // an agent's write runs only under Agent writes, as the real one checks in its turn (RowFacts.mode)
    if (auth.by === 'pillar' && this.modeOf(formId) !== 'writes') throw new CarrierRefused('The carrier refused: the form is in Agent suggests now, so the change waits for the owner.')
    let done = 0
    for (const c of changes) {
      if (this.stopAt.write && done === 1) {
        const words = this.stopAt.write
        delete this.stopAt.write
        throw Object.assign(new CarrierStop(words, this.readOf(f)), { done, missing: this.missing })
      }
      stage?.({ stage: 'changing', at: done + 1, of: changes.length })
      f.questions = applyChange(f.questions, c)
      done++
    }
    stage?.({ stage: 'reading' })
    return { read: this.readOf(f) }
  }
  /** the forms a warm kept open, in order */
  readonly warmed: string[] = []
  async warm(auth: CarrierAuth, formId: string) {
    this.check(auth, 'read', formId, readPayload(formId))
    this.warmed.push(formId)
  }
  async settings(auth: CarrierAuth, formId: string, patch: Partial<MsFormSettings>) {
    this.check(auth, 'settings', formId, patch)
    this.calls.push({ op: 'settings', formId, by: auth.by })
    const f = this.form(formId)
    f.settings = { ...f.settings, ...patch }
    return { read: this.readOf(f) }
  }
  async collect(auth: CarrierAuth, formId: string, settings: MsFormSettings) {
    this.check(auth, 'collect', formId, settingsPayload(settings))
    this.calls.push({ op: 'collect', formId, by: auth.by })
    const f = this.form(formId)
    f.settings = { ...settings, accepting: true }
    const link = `https://forms.cloud.microsoft/Pages/ResponsePage.aspx?id=${formId}`
    return { read: this.readOf(f, link), link }
  }
  async audience(auth: CarrierAuth, formId: string, settings: MsFormSettings) {
    this.check(auth, 'audience', formId, settingsPayload(settings))
    this.calls.push({ op: 'audience', formId, by: auth.by })
    const f = this.form(formId)
    f.settings = { ...settings }
    return { read: this.readOf(f) }
  }
  /** the next closes throw this */
  closeThrows: Error | null = null
  async close(auth: CarrierAuth, formId: string, open: boolean) {
    this.check(auth, 'close', formId, { open })
    if (this.closeThrows) throw this.closeThrows
    this.calls.push({ op: 'close', formId, by: auth.by })
    const f = this.form(formId)
    f.settings.accepting = open
    return { read: this.readOf(f) }
  }
  /** the next counts throw this */
  countThrows: Error | null = null
  async count(auth: CarrierAuth, formId: string) {
    this.check(auth, 'count', formId, { formId })
    this.calls.push({ op: 'count', formId, by: auth.by })
    if (this.countThrows) throw this.countThrows
    const f = this.form(formId)
    return { count: f.count, read: this.readOf(f) }
  }
  pullBytes: Uint8Array | null = null
  /** the next pulls throw this (a timeout, a stop, a sign-in) */
  pullThrows: Error | null = null
  /** where the workbook is said to be: a test moves it */
  pullPath = '/sites/RecWell/Shared Documents/Esports/x.xlsx'
  /** the id of the folder it is in: a move changes it */
  parentId = 'parent-1'
  /** what each pull was asked */
  asks: PullAsk[] = []
  async pull(auth: CarrierAuth, formId: string, ask: PullAsk) {
    this.check(auth, 'pull', formId, pullPayload(formId, ask))
    this.calls.push({ op: 'pull', formId, by: auth.by })
    this.asks.push(ask)
    if (this.pullThrows) throw this.pullThrows
    if (!this.pullBytes) return { unchanged: true as const }
    // a first workbook Forms made in the folder the form moved from goes to the form's folder, as the real pull moves it
    const dir = this.pullPath.replace(/\/[^/]*$/, '')
    if (ask.movingFrom && dir.toLowerCase() === ask.movingFrom.toLowerCase()) {
      this.pullPath = `${ask.folderServerPath}/${this.pullPath.split('/').pop()}`
      this.parentId = 'parent-2'
    }
    return { workbook: { uniqueId: 'fce429aa-7efc-4bac-93c5-6219e85183f4', parentId: this.parentId, serverPath: this.pullPath, name: this.pullPath.split('/').pop()! }, bytes: this.pullBytes, modified: '2026-11-24T17:22:33Z' }
  }
  /** who opens the folders a move would join, as SharePoint would say it; null: it cannot be told */
  folderAudience: 'same' | 'differs' | null = 'same'
  /** what each scope read was asked */
  scopes: ScopeAsk[] = []
  async scope(auth: CarrierAuth, formId: string, ask: ScopeAsk) {
    this.check(auth, 'scope', formId, scopePayload(formId, ask))
    this.calls.push({ op: 'scope', formId, by: auth.by })
    this.scopes.push(ask)
    if (this.folderAudience === null) throw new CarrierStop('Docket could not tell who can open those folders, so the form did not move.', null, formId)
    return { audience: this.folderAudience }
  }
  /** what each move was asked */
  moves: MoveAsk[] = []
  async move(auth: CarrierAuth, formId: string, ask: MoveAsk, stage?: (s: MoveStage) => void) {
    this.check(auth, 'move', formId, movePayload(formId, ask))
    this.calls.push({ op: 'move', formId, by: auth.by })
    this.moves.push(ask)
    // the move's own visit reads the folders again: a word that no longer holds stops it
    if (this.folderAudience === null) throw new CarrierStop('Docket could not tell who can open those folders, so the form did not move.', null, formId)
    if (ask.audience !== this.folderAudience) throw new CarrierStop('Who can open those folders changed since you were asked, so the form did not move. Ask again.', null, formId)
    stage?.('moving')
    if (this.stopAt.move) {
      const words = this.stopAt.move
      delete this.stopAt.move
      throw new CarrierStop(words, null, formId)
    }
    stage?.('checking')
    const name = this.pullPath.split('/').pop()!
    this.pullPath = `${ask.to}/${name}`
    this.parentId = 'parent-2'
    return { workbook: { uniqueId: ask.uniqueId, parentId: this.parentId, serverPath: this.pullPath, name } }
  }
}
