import { expect, it } from 'vitest'
import { mergeWorkspaceLayout as merge, parseWorkspaceLayout, WorkspaceLayoutSchema } from './workspaceLayout'

const yes = { at: 10, value: true }
const no = { at: 12, value: false }
const job = 'job:abc'

it('keeps the latest order, visibility and each individual star, including removals', () => {
  const a = { order: { at: 8, value: [job] }, workspaces: { [job]: { hidden: no, favorites: { mail: yes, tasks: yes } } } }
  const b = { order: { at: 11, value: [] }, workspaces: { [job]: { hidden: yes, favorites: { mail: no, files: yes } }, chats: { hidden: yes } } }
  const result = merge(a, b)
  expect(result).toEqual({
    order: b.order,
    workspaces: { [job]: { hidden: no, favorites: { mail: no, tasks: yes, files: yes } }, chats: { hidden: yes } }
  })
  expect(merge(b, a)).toEqual(result)
  expect(merge(result, a)).toBe(result)
  expect(merge(result, JSON.parse(JSON.stringify(result)))).toBe(result)
  expect(a.workspaces[job].favorites.mail).toBe(yes)
})

it('breaks equal-time ties the same way at both ends and keeps independent moves', () => {
  const a = { order: { at: 8, value: [job] }, workspaces: { chats: { hidden: yes } } }
  const b = { order: { at: 8, value: ['chats'] }, workspaces: { chats: { hidden: { ...yes, value: false } } } }
  expect(merge(a, b)).toEqual(merge(b, a))
  const move = { movedTo: { at: 5, value: 'code:wl_1' } }
  const from = 'code:pc:1'
  expect(merge({ workspaces: { [from]: move } }, { workspaces: { [from]: { hidden: no } } }).workspaces?.[from])
    .toEqual({ ...move, hidden: no })
})

it('rejects malformed writes and recovers intact rows from storage', () => {
  const bad = { order: { at: 1, value: [job, job] }, workspaces: {
    [job]: { favorites: { mail: yes } }, chats: { hidden: { at: -1, value: false } }, unknown: { hidden: yes }
  } }
  expect(WorkspaceLayoutSchema.safeParse(bad).success).toBe(false)
  expect(parseWorkspaceLayout(bad)).toEqual({ workspaces: { [job]: { favorites: { mail: yes } } } })
  expect(parseWorkspaceLayout(null)).toEqual({})
  expect(WorkspaceLayoutSchema.safeParse({ workspaces: { [job]: { favorites: { constructor: yes } } } }).success).toBe(false)
})
