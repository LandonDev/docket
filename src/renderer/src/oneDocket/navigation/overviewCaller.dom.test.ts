// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { displayedRoute, overviewCaller } from './overviewCaller'

const workspaceKey = 'job:ops'
const view = { workspaceId: 'job', view: 'tasks' }
const current = { kind: 'view', environmentId: 'box', view } as const
const history = { cursor: 0, restoring: null, entries: [{ ...current, view: { ...view, task: 'original' } }] }

it('keeps the consumed item from the exact Work visit only', () => {
  const page = { version: 2, kind: 'page', workspaceKey, page: { view: 'tasks' } } as const
  expect(overviewCaller(page, current, history).route).toMatchObject({ workspaceKey, page: { task: 'original' } })
  const other = { ...page, workspaceKey: 'job:other' as const }
  expect(overviewCaller(other, { ...current, environmentId: 'other' }, history).route).toBe(other)
  const fresh = { ...page, page: { view: 'tasks', task: 'now' } }
  expect(overviewCaller(fresh, { ...current, view: { ...view, task: 'now' } }, history).route).toBe(fresh)
})

it('keeps the exact draft pane, editor tab and empty job without choosing a landing', () => {
  const workspace = { version: 2, kind: 'workspace', workspaceKey } as const
  const job = { kind: 'workspace', workspaceId: 'job', environmentId: 'box' } as const
  const editor = { kind: 'tab', tabId: 'editor' } as const
  expect(overviewCaller(workspace, job, history).place).toBe(job)
  expect(overviewCaller(workspace, editor, history).place).toBe(editor)
  const draft = { ...workspace, kind: 'thread', thread: { host: 'box', sessionId: 'draft' } } as const
  expect(overviewCaller(draft, editor, history)).toEqual({ route: draft })
})

it('identifies the child shown inside a Work pane without following a child on another computer', () => {
  const root = { version: 2, kind: 'thread', workspaceKey, thread: { host: 'box', sessionId: 'parent' } } as const
  const child = { id: 'child', environmentId: 'remote' }
  const host = (env: string) => (env === 'remote' ? 'box' : 'mac')
  expect(displayedRoute(root, child, host)).toEqual({ ...root, thread: { host: 'box', sessionId: 'child' } })
  expect(displayedRoute(root, null, host)).toBe(root)
  expect(displayedRoute(root, { ...child, environmentId: 'local' }, host)).toBe(root)
})
