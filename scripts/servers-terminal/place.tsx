/** The window's half of scripts/e2e-servers-page.ts: the app's own Servers page over real SSH, the JSON link reduced to a POST and its pushes to an event stream. */
import { createRoot } from 'react-dom/client'
import './place.css'
import { ConfirmHost } from '../../src/renderer/src/chrome/ConfirmDialog'
import { registry } from '../../src/renderer/src/lib/connection/registry'
import { serversPort } from '../../src/renderer/src/lib/serversPort'
import { ServersPlace } from '../../src/renderer/src/surfaces/servers/ServersPlace'
import { page, pageStore } from '../../src/renderer/src/surfaces/servers/tabs'

const pushes = new Set<(push: unknown) => void>()
new EventSource('/push').onmessage = (e) => {
  for (const fn of pushes) fn(JSON.parse(String(e.data)))
}
const call = async (method: string, params?: unknown): Promise<unknown> => {
  const res = await fetch('/call', { method: 'POST', body: JSON.stringify({ method, params }) })
  const said = (await res.json()) as { result?: unknown; error?: string }
  if (said.error) throw new Error(said.error)
  return said.result
}
let wait = 0
const none = () => () => {}
const link = {
  connected: true,
  get transport() {
    return { url: location.href.replace(/^http/, 'ws') }
  },
  request: async (method: string, params?: unknown) => {
    if (wait) await new Promise((r) => setTimeout(r, wait))
    return call(method, params)
  },
  onPush: (fn: (push: unknown) => void) => (pushes.add(fn), () => void pushes.delete(fn)),
  onOpen: none,
  onClose: none
}
;(registry as unknown as { link(env: string): unknown }).link = () => link

const root = createRoot(document.getElementById('root')!)
const show = (): void =>
  root.render(
    <div className="flex h-full bg-background font-sans text-foreground">
      <ServersPlace besideRail onClose={() => {}} onToggleSidebar={() => {}} />
      <ConfirmHost />
    </div>
  )
;(window as unknown as Record<string, unknown>).proof = {
  page,
  layout: () => pageStore.getState().layout,
  cast: () => pageStore.getState().cast,
  run: (id: string, index?: number) => serversPort.run({ id, index } as never),
  slow: (ms: number) => (wait = ms)
}
if (new URLSearchParams(location.search).get('slow')) wait = 4_000
show()
