import type { ComputerAction } from '@shared/computer/protocol'
import type { Screen } from '@shared/computer/outward'
import type { ComputerToolOutcome } from '../../computer/result'
import { holdForPress, type HeldComputerCall } from '../../computer/run'
import { landShotBytes, nextShotNumber } from '../../computer/shots'
import { asAction, heldStep, PAGE_HOLD, pageScreen, pressedStep, readStep } from '../desktop/held'
import { digestOf, vetUpload } from '../files'
import { browserHooks } from '../hooks'
import { runStep, type Step } from '../reader/act'
import { ReaderRefusal } from '../reader/link'
import { readPage } from '../reader/read'
import type { IndexBook } from './ax'
import type { Cdp } from './cdp'

/**
 * An `upload` step on a page of the box's browser (docs/agents/browser.md "An upload"): the files a thread may send, by
 * the pane's own rule (browser/files.ts), given to the page's file input or to the chooser its control opens. It runs
 * with no press. One that is a send too ("Send file", a chat's page: outward.ts `uploadSends`) waits in the Outbox,
 * bound to the page and to what each file held.
 */
export type UploadStep = Extract<Step, { do: 'upload' }>
export interface UploadPage {
  root: string
  target: string
  link: Cdp
  sid: string
  book: IndexBook
  oopifs: Map<string, string>
}

const rootsOf = (p: UploadPage): string[] => browserHooks.facts?.roots(p.root) ?? []

const chooserOf = (p: UploadPage, ms: number, signal?: AbortSignal): Promise<{ backend: number; sid: string } | null> =>
  new Promise((done) => {
    const end = (v: { backend: number; sid: string } | null): void => {
      clearTimeout(timer)
      off()
      signal?.removeEventListener('abort', stop)
      done(v)
    }
    const stop = (): void => end(null)
    const off = p.link.on('Page.fileChooserOpened', (params, sid) => {
      if (typeof params.backendNodeId === 'number') end({ backend: params.backendNodeId, sid: sid ?? '' })
    })
    const timer = setTimeout(stop, ms)
    signal?.addEventListener('abort', stop, { once: true })
  })

/** The step itself, on a page of any thread. */
export function giveFiles(p: UploadPage, step: UploadStep, signal?: AbortSignal): Promise<string> {
  const vet = async (paths: string[]): Promise<string[]> => {
    const vetted = await vetUpload(paths, rootsOf(p))
    if (typeof vetted === 'string') throw new ReaderRefusal({ kind: 'action_unsupported', message: vetted })
    return vetted.files
  }
  const history = { back: () => false, forward: () => false, reload: () => {} }
  return runStep({ link: p.link, sid: p.sid, book: p.book, page: p.target, oopifs: p.oopifs, history, vetUpload: vet, nextChooser: (ms) => chooserOf(p, ms, signal) }, step, signal)
}

async function screenOf(p: UploadPage): Promise<Screen> {
  const read = await readPage(p.link, p.sid, p.oopifs, p.book, { page: p.target, label: () => '', others: [], full: true, whole: true })
  return pageScreen(read.tree, p.book, p.target, read.title, read.url)
}

async function pictureOf(p: UploadPage, thread: string): Promise<HeldComputerCall['picture']> {
  const dir = browserHooks.facts?.pictures?.(thread)
  if (!dir) return null
  try {
    const [{ data }, m] = await Promise.all([
      p.link.send<{ data: string }>('Page.captureScreenshot', { format: 'jpeg', quality: 80 }, p.sid, 5_000),
      p.link.send<{ cssVisualViewport: { clientWidth: number; clientHeight: number } }>('Page.getLayoutMetrics', {}, p.sid)
    ])
    const width = Math.round(m.cssVisualViewport.clientWidth)
    const height = Math.round(m.cssVisualViewport.clientHeight)
    const landed = await landShotBytes({ label: 'held', data, mimeType: 'image/jpeg', width, height }, dir, await nextShotNumber(dir))
    return { path: landed.path, mimeType: landed.mimeType, width, height }
  } catch {
    return null
  }
}

/** What the thread reads where a step waits for his press or cannot be judged; null where it only uploads, and runs. `press` runs his press in the page's own queue. */
export async function holdUpload(
  p: UploadPage,
  thread: string,
  step: UploadStep,
  noOutbox: boolean,
  press: (run: () => Promise<ComputerToolOutcome>) => Promise<ComputerToolOutcome>
): Promise<string | null> {
  const screen = await screenOf(p)
  if (!screen.elements.has(step.ref)) return PAGE_HOLD.gone(step.ref)
  const action = asAction(step) as ComputerAction
  const read = readStep(step, action, screen, false)
  if (!read) return null
  if (noOutbox) return PAGE_HOLD.unkept
  const vetted = await vetUpload(step.paths, rootsOf(p))
  if (typeof vetted === 'string') return `refused: ${vetted}`
  const files = await Promise.all(vetted.files.map(digestOf))
  const kept = heldStep({ by: { thread }, page: p.target, screen, read, action, step })
  if (typeof kept === 'string') return kept
  const stale = (body: string): ComputerToolOutcome => ({ steps: [], shots: [], body, isError: true, stale: true })
  const carryOut = (): Promise<ComputerToolOutcome> =>
    press(async () => {
      const now = pressedStep(step, { action, targets: kept.targets, mark: kept.mark }, await screenOf(p))
      if (!now) return stale(PAGE_HOLD.stale)
      const same = await Promise.all(step.paths.map((path) => digestOf(path).catch(() => '')))
      if (same.join() !== files.join()) return stale(PAGE_HOLD.files)
      try {
        return { steps: [], shots: [], body: await giveFiles(p, now as UploadStep), isError: false }
      } catch (err) {
        return { steps: [], shots: [], body: (err as Error).message, isError: true }
      }
    })
  return holdForPress({ ...kept, picture: await pictureOf(p, thread), carryOut }) ?? PAGE_HOLD.unkept
}
