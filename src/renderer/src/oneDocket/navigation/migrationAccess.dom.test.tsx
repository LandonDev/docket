import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { takeComposerFiles } from '../../lib/composerDrafts'
import { registry, IDLE_STATUS } from '../../lib/connection'
import { HELLO } from '../../lib/connection/testing'
import { leaf, newTab, splitPane } from '../../lib/layout'
import { draftKeyOf, draftPicks, projectDrafts } from '../../lib/projectDrafts'
import { newSession } from '../../lib/session'
import { sessionStore } from '../../lib/tcserver/store'
import { workspaceStore } from '../../lib/tcserver/workspaces'
import { collectWorkspaceSnapshot, hydrateWorkspaceSnapshot } from '../../lib/workspaceSnapshot'
import { setEnabled } from '../switch'
import { canOpenDraft, paneOwner } from '../switch/paneOwnership'
import { restoreRefusedDraft } from '../switch/refusedDraft'
import { openNative } from './native'
import { overviewCaller } from './overviewCaller'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  sessionStore.mutate([])
  workspaceStore.reset()
  localStorage.clear()
  projectDrafts.reload()
})

const repo = (host: string) => {
  const workspace = {
    id: 'w-' + host,
    name: 'Same',
    git: true,
    path: '/shared',
    linkId: 'wl_shared',
    createdAt: 1
  }
  const project = {
    id: 'p-' + host,
    name: 'Same',
    workspaceId: workspace.id,
    linkId: 'pl_shared',
    cwd: workspace.path,
    createdAt: 1,
    archived: false,
    mode: 'local' as const,
    branch: null
  }
  return { environmentId: host, workspaces: [workspace], projects: [project] }
}

it.each(['box', 'mac'])(
  'keeps a refused split draft on %s through host loss, rollback and return from Overview',
  (host) => {
    setEnabled(true)
    const other = host === 'box' ? 'mac' : 'box'
    workspaceStore.hydrate([repo(host), repo(other)])
    const owner = { environmentId: host, id: 'w-' + host }
    const target = { host, workspaceId: owner.id, projectId: 'p-' + host }
    const draft = newSession(host, 'codex', '/shared', undefined, undefined, target)
    const neighbor = newSession(other, 'codex', '/shared', undefined, undefined, {
      workspaceId: 'w-' + other
    })
    const split = {
      ...newTab(draft.id),
      layout: splitPane(leaf(draft.id), draft.id, 'right', neighbor.id),
      focusedId: draft.id
    }
    const route = {
      version: 1,
      kind: 'thread',
      thread: { host, sessionId: draft.id },
      target
    } as const
    const caller = overviewCaller(route, { kind: 'tab', tabId: split.id })
    expect(caller.place).toBeUndefined()
    const key = draftKeyOf(draft, workspaceStore.getSnapshot())
    expect(key).toBe('link:pl_shared')
    const file = {
      id: 'a',
      name: 'note.txt',
      mimeType: 'text/plain',
      kind: 'file' as const,
      path: '/shared/note.txt',
      size: 4,
      environmentId: host
    }
    projectDrafts.put(key, {
      ...draftPicks(draft),
      segments: [{ text: 'Original' }],
      attachments: [file]
    })
    projectDrafts.holdSend(key, 'Original', [file])
    const snap = collectWorkspaceSnapshot(
      [split],
      [draft, neighbor],
      split.id,
      draft.cwd,
      [],
      (id) => id === neighbor.id,
      owner
    )
    workspaceStore.reset()
    workspaceStore.hydrate([repo(other)])
    const { container } = render(
      <>
        <div data-watch-column="">
          <div data-session-drop={draft.id}>
            <div data-composer-input="">Watch</div>
          </div>
        </div>
        <div data-session-drop={draft.id}>
          <div data-composer-input="">Later</div>
        </div>
        <div data-session-drop={neighbor.id}>
          <div data-composer-input="" tabIndex={0}>
            Other
          </div>
        </div>
      </>
    )
    const [watch, original, focused] =
      container.querySelectorAll<HTMLElement>('[data-composer-input]')
    original!.addEventListener('input', () => {
      projectDrafts.put(key, { segments: [{ text: original!.textContent! }] })
    })
    focused!.focus()
    const mine = vi.fn()
    const theirs = vi.fn()
    const release = [takeComposerFiles(draft.id, mine), takeComposerFiles(neighbor.id, theirs)]
    try {
      const refused = projectDrafts.settleSend(draft.id, false)!
      expect(refused).toMatchObject({
        id: draft.id,
        environmentId: host,
        projectId: target.projectId,
        workspaceId: owner.id
      })
      restoreRefusedDraft(draft.id, refused)
      expect(original!.textContent).toBe('Original\n\nLater')
      expect(watch!.textContent).toBe('Watch')
      expect(focused!.textContent).toBe('Other')
      expect(document.activeElement).toBe(focused)
      expect(mine).toHaveBeenCalledExactlyOnceWith([file])
      expect(theirs).not.toHaveBeenCalled()
      expect(projectDrafts.settleSend(draft.id, false)).toBeUndefined()
    } finally {
      release.forEach((off) => off())
    }

    // The link key still exists on the surviving machine. It must not claim the record.
    const surviving = workspaceStore.getSnapshot()
    expect(
      canOpenDraft(
        {
          environmentId: other,
          workspaceId: 'w-' + other,
          projectId: 'p-' + other,
          cwd: draft.cwd
        },
        surviving
      )
    ).toBe(false)
    projectDrafts.flush()
    setEnabled(false)
    projectDrafts.reload()
    setEnabled(true)
    const restored = hydrateWorkspaceSnapshot(snap, new Map([[neighbor.id, neighbor]]), undefined, {
      keyOf: (s) => draftKeyOf(s, surviving)
    })!
    const active = restored.sessions.find((s) => s.id === draft.id)!
    expect(restored.tabs[0]).toMatchObject({ layout: split.layout, focusedId: draft.id })
    expect(
      paneOwner(draft.cwd, active, restored.tabs[0], surviving, restored.selectedWorkspace)
    ).toEqual(owner)
    expect(projectDrafts.get(key)).toMatchObject({
      environmentId: host,
      attachments: [file],
      segments: [{ text: 'Original\n\nLater' }]
    })
    sessionStore.mutate(restored.sessions)
    const actions = {
      thread: vi.fn(async () => {}),
      restore: vi.fn(),
      draft: vi.fn(),
      chats: vi.fn(),
      workChats: vi.fn(),
      back: vi.fn(),
      newThread: vi.fn(),
      activateTab: vi.fn()
    }
    vi.spyOn(registry, 'statusOf').mockImplementation((id) => ({
      ...IDLE_STATUS,
      transport: 'open',
      lastHello: { ...HELLO, environmentId: id }
    }))
    if (caller.route.kind !== 'thread') throw Error('lost the exact draft')
    const open = (candidate: Parameters<typeof openNative>[0]) =>
      openNative(candidate, actions, null, () => undefined)
    expect(surviving.workspaces.map((w) => w.environmentId)).toEqual([other])
    expect(open(caller.route)).not.toBeNull()
    workspaceStore.reset()
    workspaceStore.hydrate([repo(host)])
    expect(open({ ...route, thread: { ...route.thread, host: other } })).not.toBeNull()
    expect(open({ ...route, target: { ...target, projectId: 'p-' + other } })).not.toBeNull()
    expect(actions.thread).not.toHaveBeenCalled()
    expect(actions.draft).not.toHaveBeenCalled()
    expect(open(caller.route)).toBeNull()
    expect(actions.thread).toHaveBeenCalledExactlyOnceWith(
      draft.id,
      undefined,
      undefined,
      expect.objectContaining(owner)
    )
  }
)
