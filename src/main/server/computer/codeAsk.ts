import type { ComputerMethod, ComputerParams, ComputerResult, ElementBrief, Observation, Shot } from '@shared/computer/protocol'
import { COMPUTER_WAIT } from '@shared/computer/protocol'
import { parseElementLine, parseObservation } from '@shared/computer/observation'
import type { CodeCardInput } from '@shared/computer/codeCard'
import { ComputerRpcError } from './connection'

/**
 * A code card's wait (shared/computer/codeCard.ts): the window's picture for the card, then the card, while the
 * field is read every few seconds. The card lapses when the field goes: the window closed, the page moved on, the
 * field left the tree. A read that fails for any other reason keeps the card up: a hiccup is no answer.
 */

/** How often the field is read while the card waits; a test may shorten it. */
export const CODE_FIELD_POLL = { ms: 3_000 }

/** The kinds that say the field, its window or its app is gone. */
const GONE = new Set(['no_such_element', 'window_not_found', 'app_not_found'])

export interface CodeAskDeps {
  call: <M extends ComputerMethod>(method: M, params: ComputerParams<M>) => Promise<ComputerResult<M>>
  /** the window the thread read, with its numbering */
  target: { session: string; app: { pid: number }; window?: { id: number }; epoch?: string }
  element: number
  /** the field as the thread's book has it */
  brief: ElementBrief | null
  card: Omit<CodeCardInput, 'picture'>
  /** the picture landed where the thread's own pictures go; null when it could not be */
  land: (shot: Shot) => Promise<CodeCardInput['picture'] | null>
  /** the card itself (registry.requestCode): his code, or null */
  ask: (input: CodeCardInput, signal: AbortSignal) => Promise<string | null>
  signal: AbortSignal
  pollMs?: number
  wait?: (ms: number, signal: AbortSignal) => Promise<void>
}

export type CodeAnswer =
  | { code: string; element: number; read: Observation | null }
  | { lapsed: true }
  | { declined: true }

const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(done, ms)
    timer.unref?.()
    signal.addEventListener('abort', done, { once: true })
    function done(): void {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
  })

/** The field's role and name, to find it again in a read numbered anew. */
function identity(brief: ElementBrief | null): { role: string; name: string | undefined } | null {
  if (!brief) return null
  try {
    const e = parseElementLine(`[${brief.index}] ${brief.line}`)
    return { role: e.role, name: e.name }
  } catch {
    return null
  }
}

/** Where the field is now: its index (and the read when the window was numbered anew), or null once it is gone. */
async function findField(d: CodeAskDeps, element: number): Promise<{ element: number; read: Observation | null } | null | 'unknown'> {
  try {
    await d.call('state.get', { ...d.target, element, launch: false, tabs: 'background', geometry: false, screenshot: 'never', wait: COMPUTER_WAIT.observe })
    return { element, read: null }
  } catch (e) {
    const kind = e instanceof ComputerRpcError ? e.data?.kind : undefined
    if (kind && GONE.has(kind)) return null
    if (kind !== 'stale_element') return 'unknown'
  }
  // numbered anew since the thread's read: the field is the one element of its role and name in a whole read
  const want = identity(d.brief)
  if (!want) return null
  try {
    const { epoch: _epoch, ...target } = d.target
    const read = await d.call('state.get', { ...target, launch: false, tabs: 'background', mode: 'full', geometry: false, screenshot: 'never', wait: COMPUTER_WAIT.observe })
    const same = parseObservation(read.text).lines.filter((l) => l.type === 'element' && l.role === want.role && l.name === want.name) as { index: number }[]
    return same.length === 1 ? { element: same[0]!.index, read } : null
  } catch (e) {
    const kind = e instanceof ComputerRpcError ? e.data?.kind : undefined
    return kind && GONE.has(kind) ? null : 'unknown'
  }
}

export async function askForCode(d: CodeAskDeps): Promise<CodeAnswer> {
  let picture: CodeCardInput['picture'] | null = null
  try {
    const { epoch: _epoch, ...target } = d.target
    picture = await d.land(await d.call('capture.screenshot', { ...target, launch: false, tabs: 'background' }))
  } catch {
    picture = null
  }
  const lapse = new AbortController()
  const done = new AbortController()
  const both = AbortSignal.any([d.signal, lapse.signal])
  let at: { element: number; read: Observation | null } = { element: d.element, read: null }
  const watch = (async () => {
    const wait = d.wait ?? sleep
    while (!both.aborted && !done.signal.aborted) {
      await wait(d.pollMs ?? CODE_FIELD_POLL.ms, AbortSignal.any([both, done.signal]))
      if (both.aborted || done.signal.aborted) return
      const found = await findField(d, at.element)
      if (found === null) return lapse.abort('lapsed')
      if (found !== 'unknown') at = found.read ? found : { ...at, element: found.element }
    }
  })()
  try {
    const code = await d.ask({ ...d.card, ...(picture ? { picture } : {}) }, both)
    if (lapse.signal.aborted) return { lapsed: true }
    return code === null ? { declined: true } : { code, element: at.element, read: at.read }
  } finally {
    done.abort()
    await watch
  }
}
