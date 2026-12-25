/** The window's half of scripts/e2e-servers-files.ts: the app's own files screen and copies list, with the link to its host reduced to a POST. */
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import './page.css'
import type { ServersState } from '../../src/shared/contract-servers'
import { ConfirmHost } from '../../src/renderer/src/chrome/ConfirmDialog'
import { Toaster } from '../../src/renderer/src/components/ui/toaster'
import { createKeyResolver } from '../../src/renderer/src/lib/appCommands'
import { registry } from '../../src/renderer/src/lib/connection/registry'
import { bindServer, invokeOn } from '../../src/renderer/src/lib/native'
import { saveFocused } from '../../src/renderer/src/lib/saveKey'
import { CopiesList } from '../../src/renderer/src/surfaces/servers/files/CopiesList'
import type { Computer } from '../../src/renderer/src/surfaces/servers/files/desk'
import { computerFiles, type Call } from '../../src/renderer/src/surfaces/servers/files/ends'
import { FilesScreen } from '../../src/renderer/src/surfaces/servers/files/FilesScreen'

const request = async <T,>(method: string, params?: unknown): Promise<T> => {
  const res = await fetch('/call', { method: 'POST', body: JSON.stringify({ method, params }) })
  const said = (await res.json()) as { result?: T; error?: string }
  if (said.error) throw new Error(said.error)
  return said.result as T
}
const link = { connected: true, request, onOpen: () => () => {}, onPush: () => () => {}, onClose: () => () => {} }
bindServer({ linkOf: () => link } as never)
Object.assign(registry, { link: () => link, linkOf: () => link, has: () => true })

// the app hears a key before its pages do, and keeps those it has a use for
const appKey = createKeyResolver()
addEventListener('keydown', (e) => {
  const command = appKey(e, { lightboxOpen: false })
  if (!command) return
  e.preventDefault()
  e.stopPropagation()
  if (command.id === 'save_all') void saveFocused()
}, true)

const computers: Computer[] = [{ files: computerFiles((command, args) => invokeOn('local', command, args), { link: 'local', env: 'env_mac', name: 'this Mac' }), label: 'This Mac', here: true }]
interface Shown {
  seat: string
  serverId: string
  /** he is on another page of the app */
  away?: boolean
  width?: number
}
let show: (next: Shown | null) => void = () => {}
const terminals: { serverId: string; folder: string }[] = []

function App() {
  const [state, setState] = useState<ServersState | null>(null)
  const [shown, setShown] = useState<Shown | null>(null)
  show = setShown
  useState(() => {
    new EventSource('/state').onmessage = (e) => setState(JSON.parse(e.data as string) as ServersState)
  })
  if (!state) return null
  return (
    <div className="flex h-full bg-background text-foreground">
      {shown && !shown.away ? (
        <main key={shown.seat} className="flex min-h-0 min-w-0 flex-1 flex-col" style={shown.width ? { flex: 'none', width: shown.width } : undefined}>
          <FilesScreen env="env_mac" state={state} call={request as Call} serverId={shown.serverId} onServer={() => {}} seat={shown.seat} onTerminal={(serverId, folder) => terminals.push({ serverId, folder })} computers={computers} />
          <CopiesList state={state} computers={computers} call={request as Call} />
        </main>
      ) : null}
      <ConfirmHost />
      <Toaster />
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)

/** its rows, without the bones that stand for them while they are read */
const rows = (side: string, within = ''): Element[] => [...(list(side)?.querySelectorAll(`${within} [data-files-name]`) ?? [])].filter((n) => !n.closest('[data-bones-layer], [skullet-loading], [data-bones=shown], [data-bones=copy]'))
const list = (side: string): HTMLElement | null => document.querySelector(`[data-servers-pane="${side}"] [role=listbox]`)
Object.assign(window, {
  proof: {
    call: request,
    terminals,
    show: (next: Shown | null) => flushSync(() => show(next)),
    names: (side: string) => rows(side).map((n) => n.textContent),
    picked: (side: string) => rows(side, '[aria-selected=true]').map((n) => n.textContent),
    folder: (side: string) => list(side)?.getAttribute('aria-label') ?? null,
    busy: (side: string) => list(side)?.getAttribute('aria-busy') === 'true',
    focus: (side: string) => list(side)?.focus(),
    /** the middle of a row, or of a side's empty floor */
    at: (side: string, name?: string) => {
      const row = name === undefined ? list(side) : rows(side).find((n) => n.textContent === name)?.closest('[role=option]')
      const box = row?.getBoundingClientRect()
      return box ? { x: box.x + Math.min(80, box.width / 2), y: name === undefined ? box.bottom - 20 : box.y + box.height / 2 } : null
    },
    press: (name: string, within = 'body') => {
      const b = [...document.querySelectorAll<HTMLElement>(`${within} button, ${within} [role=menuitem], ${within} [role=checkbox]`)].find((x) => (x.getAttribute('aria-label') ?? x.textContent)?.trim() === name)
      if (!b) throw new Error(`no button “${name}”`)
      b.click()
    }
  }
})
