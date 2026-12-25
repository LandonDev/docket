/** The window's half of scripts/e2e-servers-screens.ts: the app's own Servers screens on the state of a real service, with the JSON link reduced to a POST. */
import { useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import '../servers-terminal/place.css'
import type { ServersState } from '../../src/shared/contract-servers'
import { ConfirmHost } from '../../src/renderer/src/chrome/ConfirmDialog'
import { LOCAL_ENVIRONMENT_ID, registry } from '../../src/renderer/src/lib/connection/registry'
import { servers } from '../../src/renderer/src/lib/servers'
import { sessionStore } from '../../src/renderer/src/lib/tcserver/store'
import { workspaceStore } from '../../src/renderer/src/lib/tcserver/workspaces'
import type { SessionMeta, WorkspaceMeta } from '../../src/renderer/src/lib/tcserver/types'
import { workspaceIdentity } from '../../src/renderer/src/oneDocket/identity'
import type { FramePorts } from '../../src/renderer/src/oneDocket/ports'
import { projectActivity } from '../../src/renderer/src/oneDocket/features/activity/activity'
import { Overview } from '../../src/renderer/src/oneDocket/features/overview/Overview'
import { GroupAccess } from '../../src/renderer/src/surfaces/servers/AccessChoice'
import { ChangedKey, ChangedKeyDialog } from '../../src/renderer/src/surfaces/servers/ChangedKey'
import type { ServersPartProps } from '../../src/renderer/src/surfaces/servers/parts'
import { Body as Access } from '../../src/renderer/src/surfaces/servers/parts/Access'
import { Body as Keys } from '../../src/renderer/src/surfaces/servers/parts/Keys'
import { Body as Pairs } from '../../src/renderer/src/surfaces/servers/parts/Pairs'
import { Body as Record } from '../../src/renderer/src/surfaces/servers/parts/Record'
import { Body as Web } from '../../src/renderer/src/surfaces/servers/parts/Web'
import { Body as Waits } from '../../src/renderer/src/surfaces/servers/parts/Waits'
import { ServiceSetup } from '../../src/renderer/src/surfaces/servers/ServiceSetup'
import { ServersPlace } from '../../src/renderer/src/surfaces/servers/ServersPlace'
import { page as place } from '../../src/renderer/src/surfaces/servers/tabs'
import { ThreadWaits } from '../../src/renderer/src/surfaces/servers/ThreadWaits'
import { ColumnBand } from '../../src/renderer/src/surfaces/threads/chatSlots'
import { MasterRowView } from '../../src/renderer/src/surfaces/threads/master/MasterRow'
import { FakeMetaLink, wireMeta } from '../../src/renderer/src/test/fakeMetaLink'

const call = (async (method: string, params: unknown) => {
  const said = (await (await fetch('/call', { method: 'POST', body: JSON.stringify({ method, params }) })).json()) as { result?: unknown; error?: string }
  if (said.error) throw new Error(said.error)
  return said.result
}) as ServersPartProps['call']

const HOME = 'home'
const named = registry.environment.bind(registry)
;(registry as unknown as { environment(id: string): unknown }).environment = (id: string) => (id === HOME ? { id, name: 'Studio Mac' } : id === 'box' ? { id, name: 'the box' } : named(id))
// one Map for good: what subscribes to it reads it again at each draw
const statuses = new Map([...registry.statuses(), ['box', { lastHello: { build: { headless: true } } }]])
;(registry as unknown as { statuses(): unknown }).statuses = () => statuses
const statusOf = registry.statusOf.bind(registry)
// one object for good, as the registry gives: a new one at each read would draw without end
const here = { lastHello: { environmentId: HOME } }
;(registry as unknown as { statusOf(id: string): unknown }).statusOf = (id: string) => (id === LOCAL_ENVIRONMENT_ID ? here : statusOf(id))
/** what a press opened in his browser: the proof loads it itself */
const opened: string[] = []
window.open = (url) => (opened.push(String(url)), null)
servers.start = () => {}
servers.call = call

const now = Date.now()
const threads = [
  wireMeta('t1', { title: 'Move the shop to the new release', projectId: 'p1', busySince: now - 9 * 60_000, updatedAt: now, createdAt: now - 60 * 60_000, serverAsks: true, agentAsks: true }),
  wireMeta('t2', { title: 'Read the slow queries', projectId: 'p1', busySince: now - 4 * 60_000, updatedAt: now, createdAt: now - 30 * 60_000, threadType: 'research' })
]
const link = new FakeMetaLink()
link.metas = threads
sessionStore.attach(link)
const workspaces = ['Shop', 'Garden', 'Museum'].map((name) => ({ id: name.toLowerCase(), environmentId: HOME, name, path: `/work/${name}` }) as WorkspaceMeta)
workspaceStore.hydrate([{ environmentId: HOME, workspaces, projects: [] }] as never)

type What = 'place' | 'keys' | 'server' | 'group' | 'waits' | 'thread' | 'board' | 'needs' | 'changed' | 'changed-dialog' | 'record' | 'setup'
interface Shown {
  what: What
  id?: string
}

function NeedsYou() {
  const metas = threads.map((m) => ({ ...m, environmentId: HOME }) as SessionMeta)
  const hosts = [{ host: HOME, environmentId: HOME, name: 'Studio Mac', state: 'online', asOf: now }] as const
  const rows = projectActivity({ metas, projects: [{ id: 'p1', environmentId: HOME, workspaceId: 'shop', name: 'shop' } as never], hosts, briefs: new Map(), summaries: new Map(), digests: new Map() }, now)
  const snapshot = { version: 1 as const, revision: 1, hosts, rows }
  const identity = workspaceIdentity({ primary: HOME, box: HOME, ownOrder: [], workOn: new Set(), reachable: new Set([HOME]), workspaces, links: [] })
  const [ports] = useState(() => ({ activity: { getSnapshot: () => snapshot }, identity, getRoute: () => ({ kind: 'overview', version: 2 }), interest: () => () => {} }) as unknown as FramePorts)
  return <Overview ports={ports} />
}
function Screen({ what, id, state }: Shown & { state: ServersState }) {
  const props: ServersPartProps = { env: HOME, state, call, serverId: id ?? null, onServer: () => {} }
  const none = () => {}
  switch (what) {
    case 'keys':
      return <Keys {...props} />
    case 'place':
      return <ServersPlace besideRail onClose={none} onToggleSidebar={none} />
    case 'server':
      return (
        <div className="@container/page flex w-full max-w-xl flex-col gap-6 overflow-y-auto p-6">
          <Keys {...props} />
          <Access {...props} />
          <Pairs {...props} />
          <Web {...props} />
        </div>
      )
    case 'group':
      return <GroupAccess {...props} groupId={id!} onClose={none} />
    case 'waits':
      return <Waits {...props} />
    case 'thread':
      return (
        <div className="flex min-h-0 flex-1 flex-col justify-end pb-4">
          <ColumnBand placement="hidden">
            <ThreadWaits threadId="t1" className="max-h-[45vh] overflow-y-auto py-2" />
            <div className="h-7" />
            <div className="h-24 rounded-xl border border-border bg-card" />
          </ColumnBand>
        </div>
      )
    case 'board':
      return (
        <div className="@container w-full max-w-3xl p-6">
          {threads.map((m) => (
            <MasterRowView
              key={m.id}
              {...({ meta: { ...m, environmentId: HOME, statusDetail: m.id === 't1' ? 'Asks to restart the shop' : 'Reading pg_stat_statements' }, digest: { since: now }, agents: null, landed: false, host: null, hostGlyph: () => null, onOpen: none, menu: { rowsFor: () => [], onPick: none, onOpenChange: none }, clock: '4m' } as unknown as Parameters<typeof MasterRowView>[0])}
              group={m.serverAsks ? 'needs' : 'working'}
            />
          ))}
        </div>
      )
    case 'needs':
      return <NeedsYou />
    case 'changed':
      return <ChangedKey {...props} serverId={id!} />
    case 'changed-dialog':
      return <ChangedKeyDialog {...props} serverId={id!} onClose={none} />
    case 'record':
      return <Record {...props} />
    case 'setup':
      return (
        <div className="grid flex-1 grid-cols-[repeat(auto-fit,minmax(18rem,1fr))] gap-px bg-border">
          {[HOME, 'box'].map((env) => (
            <div key={env} className="flex bg-background">
              <ServiceSetup env={env} service={{ state: 'absent', why: null, build: null, updateWaits: false, startedAt: null }} call={call} />
            </div>
          ))}
        </div>
      )
  }
}

let set: (shown: Shown | null) => void = () => {}
let put: (state: ServersState) => void = () => {}
let latest: ServersState | null = null
function App(): ReactNode {
  const [shown, setShown] = useState<Shown | null>(null)
  const [state, setState] = useState<ServersState | null>(null)
  set = setShown
  put = setState
  return (
    <div className="flex h-full flex-col bg-background text-foreground">
      {shown && state ? <Screen key={`${shown.what}:${shown.id ?? ''}`} {...shown} state={state} /> : null}
      <ConfirmHost />
    </div>
  )
}
const errors: string[] = []
createRoot(document.getElementById('root')!, { onUncaughtError: (err) => void errors.push(String(err)) }).render(<App />)

const read = async (): Promise<void> => {
  const state = await call('servers.state', {})
  if (state.rev === latest?.rev) return
  latest = state
  servers.store.setState({ env: HOME, state, linked: true, refused: null })
  put(state)
}
void (async () => {
  for (;;) {
    await read().catch(() => {})
    await new Promise((r) => setTimeout(r, 100))
  }
})()

const nameOf = (el: Element): string => el.getAttribute('aria-label') ?? el.textContent?.trim() ?? ''
const seen = (el: Element): boolean => el.checkVisibility() && !el.closest('[data-base-ui-inert],[inert]')
const find = (role: string, name: string): HTMLElement => {
  const el = [...document.querySelectorAll<HTMLElement>(role)].reverse().find((x) => nameOf(x) === name && seen(x))
  if (!el) throw new Error(`no ${role} named ${name}: ${[...document.querySelectorAll(role)].filter(seen).map(nameOf).join(' | ')}`)
  return el
}
;(window as unknown as { proof: unknown }).proof = {
  call,
  read,
  place,
  opened: () => opened,
  show: (shown: Shown) => flushSync(() => set(shown)),
  theme: (light: boolean) => document.documentElement.classList.toggle('theme-light', light),
  text: () => [document.body.innerText, ...errors].join('\n'),
  press: (name: string) => find('button,[role=menuitem]', name).click(),
  tick: (name: string) => find('[role=checkbox],[role=radio]', name).click(),
  pick: (words: string) => [...document.querySelectorAll<HTMLElement>('label')].find((l) => seen(l) && l.textContent!.startsWith(words))!.click(),
  fill(label: string, value: string): void {
    const at = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input,textarea')].find((x) => seen(x) && (x.getAttribute('aria-label') === label || (x.id && document.querySelector(`label[for="${x.id}"]`)?.textContent === label)))
    if (!at) throw new Error(`no field ${label}`)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(at), 'value')!.set!.call(at, value)
    at.dispatchEvent(new Event('input', { bubbles: true }))
  },
  /** what runs past its box, by its words: nothing should at any width */
  wide: () => [...document.querySelectorAll<HTMLElement>('body *')].filter((x) => seen(x) && x.getBoundingClientRect().right > innerWidth + 1).map((x) => (x.textContent ?? '').slice(0, 60))
}
