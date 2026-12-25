import type { BrowserPage } from '@shared/browserPane'
import { diffObservation } from '@shared/computer/diff'
import { fencedSession } from '@shared/work/ids'
import { projectThread, sessionScopeOf } from '@shared/work/sessionScope'
import { isTempCodeOrigin, type TempCodeOrigins } from '../../remote/tempcodeOrigins'
import type { ComputerToolOutcome } from '../../computer/result'
import { PAGE_HOLD } from '../desktop/held'
import { BROWSER_WORDS as words } from '../words'
import { agentPressRefusal } from '../ownKeys'
import { capSecrets, maskValues } from '../mask'
import { runStep, type Step } from '../reader/act'
import { readPage } from '../reader/read'
import { isSessionBusy, settle, trackLink } from '../reader/settle'
import { IndexBook } from './ax'
import { Cdp } from './cdp'
import { BoxContexts } from './contexts'
import { denied, previewGrant, type PreviewGrant } from './fence'
import { carrierOnly, closedToAgents } from './service'
import type { BoxSpaces, WorkspaceHost } from './spaces'
import { giveFiles, holdUpload } from './uploads'
import { workStep } from './workSteps'
import { ownRulesAtStart } from '../../openServers'

interface Args {
  page?: string
  url?: string
  port?: number
  path?: string
  fresh?: boolean
  title?: string
  name?: string
  ref?: number
  full?: boolean
  close?: string
  steps?: Step[]
  wait?: Omit<Extract<Step, { do: 'wait' }>, 'do'>
}

interface Page {
  id: string
  root: string
  target: string
  host: WorkspaceHost
  link: Cdp
  sid: string
  book: IndexBook
  oopifs: Map<string, string>
  grant?: PreviewGrant
  fresh: boolean
  secrets: string[]
  previous: string | null
  face?: BrowserPage
  release(): Promise<void>
}

const historyOf = (page: Page) =>
  page.link.send<{ entries: { id: number; url: string }[]; currentIndex: number }>('Page.getNavigationHistory', {}, page.sid)

interface WorkHooks {
  driving(root: string): boolean
  show(thread: string, root: string, url: string, name: string, title: string): void
  held(thread: string, root: string, host: WorkspaceHost): void
}

export function bounded(text: string, bytes = 24_000): string {
  if (Buffer.byteLength(text) <= bytes) return text
  return Buffer.from(text).subarray(0, bytes - 12).toString().replace(/�$/, '') + '\n…'
}

const display = (url: string) => {
  const u = new URL(url)
  return (u.origin + u.pathname).slice(0, 200)
}

function allow(url: URL, origins: TempCodeOrigins, grant?: PreviewGrant): void {
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      closedToAgents(url.href) || carrierOnly(url.href) || isTempCodeOrigin(url.href, origins) ||
      denied(url.hostname.replace(/^\[|\]$/g, ''), Number(url.port || (url.protocol === 'https:' ? 443 : 80)), origins, grant)) {
    throw new Error('This address is off limits to the box browser.')
  }
}

/** A tool page is a target in exactly one workspace and one root thread. No caller chooses the workspace,
 * the service session, the target or the context. The window number stays private to the Work adapter. */
export class BoxPages {
  private next = 1
  private readonly pages = new Map<string, Page>()
  private readonly contexts = new WeakMap<WorkspaceHost, BoxContexts>()
  private readonly queues = new Map<string, Promise<string>>()
  private readonly generations = new Map<string, number>()

  constructor(private readonly spaces: BoxSpaces, private readonly origins: () => TempCodeOrigins, private readonly work: WorkHooks) {
    spaces.wiring.registry.onRemoved((ids) => { for (const id of ids) this.closeThread(id) })
  }

  private forget(page: Page): void {
    page.previous = null
    page.book.forget(page.target + ':')
    page.host.scope.service?.forgetRefs(page.target)
  }

  drive(root: string): void {
    this.generations.set(root, (this.generations.get(root) ?? 0) + 1)
    for (const page of this.pages.values()) if (page.root === root) this.forget(page)
  }

  closeThread(root: string): void {
    this.drive(root)
    for (const page of this.pages.values()) if (page.root === root) void this.close(page)
  }

  private async close(p: Page, destroyed = false): Promise<void> {
    if (!this.pages.delete(p.id)) return
    p.host.scope.owners.delete(p.target)
    if (!destroyed) await p.link.send('Target.closeTarget', { targetId: p.target }).catch(() => {})
    p.link.close()
    await p.release()
  }

  private async create(host: WorkspaceHost, root: string, fresh: boolean, grant?: PreviewGrant): Promise<Page> {
    let contexts = this.contexts.get(host)
    if (!contexts) {
      contexts = new BoxContexts(this.origins)
      this.contexts.set(host, contexts)
      host.browser.onStop(() => contexts?.reset())
    }
    const cdp = await host.stage.ready()
    const context = await contexts.acquire(cdp, root, fresh, grant)
    let target = ''
    let link: Cdp | undefined
    try {
      target = await host.stage.open('about:blank', 'page', context.browserContextId)
      link = await Cdp.open(await host.browser.endpoint())
      const { sessionId: sid } = await link.send<{ sessionId: string }>('Target.attachToTarget', { targetId: target, flatten: true })
      const page: Page = {
        root, host, target, link, sid, id: 'p' + this.next++, book: new IndexBook(), oopifs: new Map(), grant,
        fresh, secrets: [], previous: null, release: context.close
      }
      link.on('Target.attachedToTarget', (params) => {
        const info = params.targetInfo as { type: string; targetId: string }
        if (info.type !== 'iframe') return
        const child = String(params.sessionId)
        page.oopifs.set(info.targetId, child)
        // a frame's file choosers are taken at its own gate too: one never opens on the box's screen
        void this.enable(page.link, child).then(() => page.link.send('Page.setInterceptFileChooserDialog', { enabled: true }, child)).catch(() => {})
      })
      link.on('Target.detachedFromTarget', (params) => {
        if (params.sessionId === sid) void this.close(page, true)
        for (const [id, child] of page.oopifs) if (child === params.sessionId) page.oopifs.delete(id)
      })
      link.on('Page.frameNavigated', (params, session) => {
        if (session === sid && !(params.frame as { parentId?: string }).parentId) this.forget(page)
      })
      link.onClose(() => void this.close(page, true))
      const pageLink = link
      await Promise.all([
        this.enable(pageLink, sid).then(() => pageLink.send('Page.setInterceptFileChooserDialog', { enabled: true }, sid)),
        pageLink.send('Browser.setDownloadBehavior', { behavior: 'deny', browserContextId: context.browserContextId })
      ])
      host.scope.owners.set(target, root)
      this.pages.set(page.id, page)
      return page
    } catch (err) {
      link?.close()
      if (target) await cdp.send('Target.closeTarget', { targetId: target }).catch(() => {})
      await context.close()
      throw err
    }
  }

  private async enable(link: Cdp, sid: string): Promise<void> {
    trackLink(link)
    await Promise.all([
      ...['Page.enable', 'Network.enable', 'DOM.enable', 'Accessibility.enable', 'Runtime.enable'].map((m) => link.send(m, {}, sid)),
      link.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sid)
    ])
  }

  async call(thread: string, name: string, args: Args, signal?: AbortSignal, reviewAccess?: () => boolean): Promise<string> {
    const root = this.spaces.wiring.registry.rootSessionOf(thread) || thread
    const generation = this.generations.get(root)
    const run = async () => {
      try {
        const h = this.spaces.get(thread)
        const registry = this.spaces.wiring.registry
        const meta = registry.get(thread)
        const parent = registry.get(root)
        if (!meta || !parent || meta.archived || parent.archived) throw new Error('This thread is closed.')
        const work = fencedSession(parent) || fencedSession(meta)
        // Work reviewers must come through the root's Work mount, never directly as the child.
        if (meta.agentType === 'reviewer' && (work || name === 'browser_act' || args.close || (name === 'browser_open' && args.page && args.page !== 'new'))) throw new Error('A reviewer only reads pages.')
        const check = () => {
          if (reviewAccess && (!reviewAccess() || (name !== 'browser_read' && name !== 'browser_pages') || args.close !== undefined)) {
            throw new Error('Work review access changed.')
          }
          if (!h.scope.belongs(thread) || this.generations.get(root) !== generation || signal?.aborted) throw new Error('The browser session changed. Read the page again.')
          if (this.work.driving(root)) throw new Error(words.ownerDrives)
        }
        check()
        h.scope.busy++
        try {
          const answer = await this.run(h, thread, root, work, name, args, check, signal, !!reviewAccess)
          check()
          return answer
        } finally {
          h.scope.busy--
          if (h.browser.running) h.browser.touch()
        }
      } catch (err) {
        return bounded(words.refused + ': ' + words.untrusted + '\n' + (err instanceof Error ? err.message : 'Browser call failed.'), 1000)
      }
    }
    const result = (this.queues.get(root) ?? Promise.resolve('')).then(run, run)
    this.queues.set(root, result)
    try { return await result } finally { if (this.queues.get(root) === result) this.queues.delete(root) }
  }

  /** His press on a step a page keeps, in its thread's own queue: a page closed since is out of date, and one he drives is his. */
  private async pressed(p: Page, run: () => Promise<ComputerToolOutcome>): Promise<ComputerToolOutcome> {
    const no = (body: string, why: 'stale' | 'notSent'): ComputerToolOutcome => ({ steps: [], shots: [], body, isError: true, [why]: true })
    const turn = (this.queues.get(p.root) ?? Promise.resolve('')).then(async () => {
      if (this.pages.get(p.id) !== p) return no(PAGE_HOLD.closed, 'stale')
      if (this.work.driving(p.root)) return no(PAGE_HOLD.hisHands, 'notSent')
      p.host.scope.busy++
      try {
        return await run()
      } finally {
        p.host.scope.busy--
        if (p.host.browser.running) p.host.browser.touch()
      }
    })
    const queued = turn.then(() => '', () => '')
    this.queues.set(p.root, queued)
    try { return await turn } finally { if (this.queues.get(p.root) === queued) this.queues.delete(p.root) }
  }

  /** Read history on demand. Only the boolean leaves Chromium's history, never its URLs. */
  private async face(page: Page): Promise<BrowserPage | undefined> {
    if (!page.face) return
    const history = await historyOf(page).catch(() => null)
    if (!this.pages.has(page.id) || page.host.scope.owners.get(page.target) !== page.root) return
    const previous = history?.entries[history.currentIndex - 1]
    // A new target starts on a private blank document before the first real navigation.
    return { ...page.face, canGoBack: !!previous && previous.url !== 'about:blank' }
  }

  private async run(h: WorkspaceHost, thread: string, root: string, work: boolean, name: string, args: Args, check: () => void, signal?: AbortSignal, reviewing = false): Promise<string> {
    const mine = () => [...this.pages.values()].filter((p) => p.host === h && p.root === root && h.scope.owners.get(p.target) === root)
    const id = args.close ?? args.page
    let page = id ? mine().find((p) => p.id === id) : mine().at(-1)
    if (id && !page && !(name === 'browser_open' && id === 'new')) throw new Error(words.noSuchPage(id))
    if (name === 'browser_pages') {
      if (args.close && page) {
        await this.close(page)
        // An explicit last close gives the slot back immediately. Leave other pages and calls alone.
        if (!h.scope.owners.size && h.scope.busy === 1 && !h.sessions.rows().some((r) => r.running)) await h.browser.stop()
      }
      const faces = await Promise.all(mine().map((p) => this.face(p)))
      const rows = faces.flatMap((p) => p ? [bounded(
        `${p.id} · box · ${p.driver}${p.canGoBack ? ' · Back available' : ''} · ${p.url} · ${JSON.stringify(p.title)}`, 1000
      )] : [])
      return bounded([words.untrusted, ...rows].join('\n'))
    }
    if (name === 'browser_open') {
      if (args.url && (args.port || args.path)) throw new Error('Use either url or port and path.')
      const grant = args.url ? undefined : await previewGrant(root, args.port)
      const url = grant ? new URL(args.path ?? '/', `${grant.port.web?.scheme ?? 'http'}://${grant.port.host}:${grant.port.port}`) : new URL(args.url!)
      allow(url, this.origins(), grant)
      const reuse = id && id !== 'new' ? page : undefined
      if (reuse && (reuse.grant?.port.key !== grant?.port.key || (args.fresh !== undefined && reuse.fresh !== args.fresh))) throw new Error('Open a new page to change browser context.')
      check()
      page = reuse ?? await this.create(h, root, args.fresh === true, grant)
      try {
        check()
        const result = await page.link.send('Page.navigate', { url: url.href }, page.sid)
        if (result.errorText) throw new Error('The address was refused or unreachable.')
        await settle(page.link, page.sid, { minMs: 0, quietMs: 150, maxMs: 8000, justLoaded: true }, signal)
        check()
        if (work && this.spaces.wiring.registry.get(thread)?.scope === 'work' && this.spaces.wiring.registry.get(thread)?.agentType !== 'reviewer') {
          this.work.show(thread, root, url.href, args.name || url.host, args.title || url.host)
          await workStep(h, thread, page.target, page.book, null, false, check, signal)
        }
      } catch (err) {
        if (!reuse) await this.close(page)
        throw err
      }
    }
    if (!page) return words.noPage
    const p = page
    const { link, sid, book, target } = p
    // A reviewer looking at an older page cannot redirect the root's next unqualified action.
    if (!reviewing) {
      this.pages.delete(p.id)
      this.pages.set(p.id, p)
    }
    const guard = async () => {
      check()
      const { targetInfo } = await link.send<{ targetInfo: { url: string } }>('Target.getTargetInfo', { targetId: target })
      allow(new URL(targetInfo.url), this.origins(), p.grant)
      if (h.scope.owners.get(target) !== root) throw new Error('This page closed.')
      check()
    }
    await guard()
    const act = name === 'browser_act'
    const output: string[] = []
    if (act) {
      const steps: Step[] = [...(args.steps ?? [])]
      if (args.wait) steps.push({ do: 'wait', ...args.wait })
      for (const step of steps) {
        await guard()
        if (step.do === 'press') {
          const why = agentPressRefusal(step.key, 'linux')
          if (why) throw new Error(why)
        }
        // A job's thread, in the job or in a repo of it, has the job's Outbox to keep a send in; a marked one that
        // carries no job has none, and its outward step is refused.
        const row = this.spaces.wiring.registry.get(thread)
        const noOutbox = !row || (sessionScopeOf(row) !== 'work' && !projectThread(row))
        if (step.do === 'upload') {
          // a job with rules of its own he has not opened (Purdue) has no upload here, as before
          if (work && (!row || ownRulesAtStart(row))) throw new Error('This thread uploads nothing from the box browser.')
          const held = work ? await holdUpload(p, thread, step, noOutbox, (run) => this.pressed(p, run)) : null
          if (held) {
            this.work.held(thread, root, h)
            return bounded(words.untrusted + '\n' + maskValues(held, p.secrets), 12_000)
          }
          await guard()
          output.push(await giveFiles(p, step, signal))
        } else if (work && step.do !== 'wait') {
          const held = await workStep(h, thread, target, book, step, noOutbox, check, signal)
          if (held) {
            this.work.held(thread, root, h)
            return bounded(words.untrusted + '\n' + maskValues(held, p.secrets), 12_000)
          }
          output.push(step.do)
        } else if (step.do === 'reload') {
          await link.send('Page.reload', {}, sid)
          output.push(step.do)
        } else if (step.do === 'back' || step.do === 'forward') {
          const { entries, currentIndex } = await historyOf(p)
          const entry = entries[currentIndex + (step.do === 'back' ? -1 : 1)]
          if (!entry) throw new Error('No such history entry.')
          await link.send('Page.navigateToHistoryEntry', { entryId: entry.id }, sid)
          output.push(step.do)
        } else {
          if (!h.stage.headed()) await link.send('Page.bringToFront', {}, sid)
          const line = await runStep({ link, sid, book, page: target, oopifs: p.oopifs, history: { back: () => false, forward: () => false, reload: () => {} } }, step, signal)
          output.push(step.do === 'fill' || step.do === 'type' ? step.do : line)
        }
      }
      const skipQuiet = Boolean(args.wait) && !isSessionBusy(link, sid)
      await settle(link, sid, { minMs: 0, quietMs: skipQuiet ? 0 : 120, maxMs: 1500 }, signal)
    }
    await guard()
    const read = await readPage(link, sid, p.oopifs, book, { page: target, label: (url) => p.id + ' · box · ' + display(url), others: [], root: args.ref, full: args.full, budget: 23_500 })
    await guard()
    p.secrets = capSecrets([...p.secrets, ...read.secrets])
    const url = new URL(read.url)
    p.face = {
      id: p.id, threadId: root, url: maskValues(display(read.url), p.secrets), title: maskValues(read.title, p.secrets),
      port: Number(url.port || (url.protocol === 'https:' ? 443 : 80)), state: 'live', driver: 'agent'
    }
    const text = maskValues(read.text, p.secrets)
    const answer = act ? diffObservation(p.previous, text).text : text
    if (!reviewing && !args.ref) p.previous = text
    return bounded(words.untrusted + '\n' + maskValues([...output, answer].join('\n'), p.secrets), act ? 12_000 : 24_000)
  }
}
