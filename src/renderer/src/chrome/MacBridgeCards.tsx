import { useEffect, useMemo, useRef, useState } from 'react'
import { codeCardTitle } from '@server/shared/computer/codeCard'
import { loadToast } from './toastSync'
import type { MacBridgeRequest } from '@server/shared/contract-macbridge'
import { Facts } from '../surfaces/settings/hosts/Facts'
import { leafIds } from '../lib/layout'
import {
  decideMacBridge,
  giveMacBridgeCode,
  queueOf,
  quoteArgv,
  startMacBridge,
  useAllMacBridgeRequests,
  type MacBridgeQueue
} from '../lib/macBridge'
import { startMacBridgeRules } from '../lib/macBridgeRules'
import { thisDesktopName } from '../lib/native'
import { decideFarAsk, startFarAsks, useFarAsks } from '../lib/farAsks'
import type { FarAsk } from '@server/shared/farAsks'
import { LOCAL_ENVIRONMENT_ID } from '../lib/connection/registry'
import { dialogsChunk } from '../surfaces/chunks'
import { useWorkspaceTabs } from '../stores/workspace'

/**
 * The Mac bridge's approval cards (docs/box.md "The Mac bridge"): a box
 * thread asked this Mac for a path outside what it shares, or to run a
 * command. Modelled on the approval-request controls (AgentTranscript's
 * ApprovalControls): Allow / Deny, plus the one remember the request
 * offers. Answered on the LOCAL link only (`macBridge.decide` is local).
 * MacBridgeThreadCards (MacBridgeThreadCards.tsx, its own lazy chunk) sits
 * above the thread's composer; MacBridgeToasts carries the requests of
 * threads not on screen as sonner toasts.
 *
 * Never a screenful: `queueOf` (lib/macBridge.ts) keeps one waiting card per
 * host with "and N more", decided in order. A card is only ever a decision:
 * a call that runs is a row of the thread's Activity section and of the
 * host's Mac bridge on Settings → Hosts, each with Stop.
 */

const METHOD_TEXT: Record<MacBridgeRequest['method'], string> = {
  'mac.readFile': 'read',
  'mac.listDir': 'list',
  'mac.fetchFile': 'copy to the host',
  'mac.run': 'run',
  'mac.writeFile': 'write a file',
  'mac.computer': 'use'
}

const CodeAskDialog = dialogsChunk.surface('CodeAskDialog')

/** A code card's field and app: `text field "Code" in Google Chrome` (the site is its title's). */
const codeWhere = (code: NonNullable<MacBridgeRequest['code']>): string => `${code.field} in ${code.app}`

/** A command as the person agreed to it: argv quoted, or the command string; a computer card's acting steps, one a line; a code card's field. */
export const requestCode = (request: MacBridgeRequest): string =>
  request.code
    ? codeWhere(request.code)
    : request.kind === 'computer'
    ? (request.computer?.actions ?? []).join('\n')
    : request.argv
      ? quoteArgv(request.argv)
      : (request.command ?? request.path ?? '')

/** A computer request's steps are words, not code: they read in the text face. */
export const requestIsCode = (request: MacBridgeRequest): boolean => request.kind !== 'computer'

/** "box wants to run on this Mac", "box wants to use TextEdit on this Mac" ("on this PC" on Windows): the line a card and a toast lead with. */
export const requestTitle = (request: MacBridgeRequest, where?: string): string => {
  // a code card says what it asks in the words of a thread's own (shared/computer/codeCard.ts)
  if (request.code) return codeCardTitle(request.code)
  // an ask on another of his computers names that computer (lib/farAsks.ts)
  const here = where ?? (thisDesktopName() === 'This PC' ? 'this PC' : 'this Mac')
  return request.kind === 'computer'
    ? `${request.hostName} wants to use ${request.computer?.app || 'an app'} on ${here}`
    : `${request.hostName} wants to ${METHOD_TEXT[request.method]}${request.interactive ? ' interactively' : ''} on ${here}`
}

/** A live computer session as its row names it: "Using TextEdit, window "Untitled"". */
export const computerSessionLine = (request: MacBridgeRequest): string => {
  const app = request.computer?.app || 'an app'
  const window = request.computer?.window
  return window ? `Using ${app}, window ${JSON.stringify(window)}` : `Using ${app}`
}

/** A run's cwd, its timeout and whether stdin stays open; a write's mode and size; a computer card's window. */
export function requestFacts(request: MacBridgeRequest): string[] {
  if (request.code) return []
  if (request.kind === 'computer') return request.computer?.window ? [`window ${JSON.stringify(request.computer.window)}`] : []
  if (request.kind === 'run')
    return [
      `in ${request.cwd ?? ''}`,
      ...(request.timeoutMs ? [`stops after ${Math.round(request.timeoutMs / 1000)} s`] : []),
      ...(request.interactive ? ['interactive: stdin stays open, ends after 30 idle minutes'] : [])
    ]
  if (request.kind === 'write')
    return [
      request.writeMode ?? 'create',
      `${(request.bytes ?? 0).toLocaleString()} bytes`,
      ...(request.createsFolders ? ['creates the missing folders'] : [])
    ]
  return []
}

/** A code card's Enter code…: B8's dialog, its code sent to this Mac alone, which types it (`macBridge.code`). */
export function MacBridgeCodeDialog({ request, onClose }: { request: MacBridgeRequest; onClose: () => void }) {
  if (!request.code) return null
  return (
    <CodeAskDialog
      host={LOCAL_ENVIRONMENT_ID}
      give={(code) => giveMacBridgeCode(request.id, code)}
      ask={request.code}
      onGiven={() => {}}
      onClose={onClose}
    />
  )
}

/**
 * The requests of threads not on screen, as sonner toasts: one for each
 * host's oldest waiting request, the whole command with its facts, (Allow, Deny; the remember choice is the thread
 * card's alone), updated as the queue moves and dismissed when nothing waits. A code card's first press is Enter
 * code…, which opens its dialog where he is (`onCode`).
 * `shown` is the set of toast ids up now, kept by the caller.
 */
export function syncMacBridgeToasts(queue: MacBridgeQueue, shown: Set<string>, onCode: (request: MacBridgeRequest) => void = () => {}): void {
  // sonner loads on the first toast (toastSync.ts), off the first paint.
  void loadToast().then((toast) => syncToasts(toast, queue, shown, onCode))
}

/** The body of an ask's toast: the whole command, its facts, and the thread that asks with what else waits. */
function askDescription(request: MacBridgeRequest, more: number, attr: Record<string, string>) {
  return (
    <span className="flex min-w-0 flex-col gap-1" {...attr}>
      <span className={`block max-h-32 overflow-auto whitespace-pre-wrap text-xs ${requestIsCode(request) ? 'break-all font-mono' : 'break-words'}`}>
        {requestCode(request)}
      </span>
      {requestFacts(request).length ? <Facts parts={requestFacts(request)} className="text-xs" /> : null}
      {request.threadTitle || more ? (
        <span className="truncate">{[request.threadTitle, more ? `and ${more} more` : ''].filter(Boolean).join(', ')}</span>
      ) : null}
    </span>
  )
}

function syncToasts(toast: Awaited<ReturnType<typeof loadToast>>, queue: MacBridgeQueue, shown: Set<string>, onCode: (request: MacBridgeRequest) => void): void {
  const live = new Set<string>()
  for (const request of queue.pending) {
    // One toast per request, never one id reused per host: sonner's exit of an
    // answered toast would take the next request's update with it.
    const id = `mac-bridge:${request.id}`
    live.add(id)
    const more = queue.more[request.environmentId] ?? 0
    toast(requestTitle(request), {
      id,
      duration: Infinity,
      description: askDescription(request, more, { 'data-mac-bridge-toast': request.id }),
      action: request.code
        ? { label: 'Enter code…', onClick: () => onCode(request) }
        : { label: 'Allow', onClick: () => void decideMacBridge(request.id, true, false).catch(() => {}) },
      cancel: { label: 'Deny', onClick: () => void decideMacBridge(request.id, false, false).catch(() => {}) }
    })
  }
  for (const id of shown) if (!live.has(id)) toast.dismiss(id)
  shown.clear()
  for (const id of live) shown.add(id)
}

/** Keeps the toasts in step with the requests of threads not in the active tab. Renders nothing itself. */
export function MacBridgeToasts() {
  useEffect(() => startMacBridge(), [])
  useEffect(() => startMacBridgeRules(), [])
  const requests = useAllMacBridgeRequests()
  const tabs = useWorkspaceTabs((s) => s.tabs)
  const activeTabId = useWorkspaceTabs((s) => s.activeTabId)
  const visible = useMemo(() => {
    const tab = tabs.find((t) => t.id === activeTabId)
    return new Set(tab ? leafIds(tab.layout) : [])
  }, [tabs, activeTabId])
  const hidden = useMemo(() => requests.filter((r) => !visible.has(r.sessionId)), [requests, visible])
  const queue = useMemo(() => queueOf(hidden), [hidden])
  const shown = useRef(new Set<string>())
  const [asking, setAsking] = useState<string | null>(null)
  useEffect(() => syncMacBridgeToasts(queue, shown.current, (r) => setAsking(r.id)), [queue])
  useEffect(() => () => syncMacBridgeToasts({ pending: [], more: {} }, shown.current), [])
  // the card it opened from may go meanwhile (lapsed, denied on the thread's card): the dialog goes with it
  const open = asking ? requests.find((r) => r.id === asking && r.code) : undefined
  return open ? <MacBridgeCodeDialog request={open} onClose={() => setAsking(null)} /> : null
}

type ShownFarAsk = FarAsk & { via: string }

/**
 * Asks waiting on his other computers that this window may answer (lane D1a, lib/farAsks.ts): one toast for each
 * computer's oldest, named by that computer, Allow and Deny carried through the box. The rest wait their turn as
 * "and N more", as this Mac's own do.
 */
export function syncFarAskToasts(asks: readonly ShownFarAsk[], shown: Set<string>): void {
  void loadToast().then((toast) => {
    const live = new Set<string>()
    const first = new Map<string, ShownFarAsk>()
    const more = new Map<string, number>()
    for (const a of asks) {
      if (first.has(a.computer)) more.set(a.computer, (more.get(a.computer) ?? 0) + 1)
      else first.set(a.computer, a)
    }
    for (const a of first.values()) {
      const id = `far-ask:${a.computer}:${a.request.id}`
      live.add(id)
      toast(requestTitle(a.request, a.computerName), {
        id,
        duration: Infinity,
        description: askDescription(a.request, more.get(a.computer) ?? 0, { 'data-far-ask-toast': a.request.id }),
        action: { label: 'Allow', onClick: () => void decideFarAsk(a, true).catch(() => {}) },
        cancel: { label: 'Deny', onClick: () => void decideFarAsk(a, false).catch(() => {}) }
      })
    }
    for (const id of shown) if (!live.has(id)) toast.dismiss(id)
    shown.clear()
    for (const id of live) shown.add(id)
  })
}

/** Keeps the far asks' toasts in step with what the box says. Renders nothing itself. */
export function FarAskToasts() {
  useEffect(() => startFarAsks(), [])
  const asks = useFarAsks()
  const shown = useRef(new Set<string>())
  useEffect(() => syncFarAskToasts(asks, shown.current), [asks])
  useEffect(() => () => syncFarAskToasts([], shown.current), [])
  return null
}
