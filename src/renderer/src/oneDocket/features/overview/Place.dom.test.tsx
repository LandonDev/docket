// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { WorkspaceGlyph } from '../../../chrome/WorkspaceGlyph'
import { saveTabGroupMascot } from '../../../lib/tabGroups'
import { workspaceLayout, type LayoutSnapshot } from '../layout'
import { tabAppearance } from '../layout/appearance'
import type { Item } from './model'
import { Place, SpaceGlyph, SpaceLooks } from './Place'

const key = 'job:garden'
const legacy = '/repos/garden'
const space = { key, name: 'Garden', target: {} } as Item['space']

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
})

/** What the workspace's tab draws (frame/WorkspaceRow.tsx `glyph`). */
function tab(look?: ReturnType<NonNullable<LayoutSnapshot['look']>>) {
  const view = render(<WorkspaceGlyph {...tabAppearance(key, legacy, look).glyph} projectKey={key} workspaceId={null} />)
  const html = view.container.innerHTML
  view.unmount()
  return html
}

function place(rows = new Map([[key, { glyph: legacy, repoId: null }]])) {
  const view = render(<SpaceLooks value={rows}><SpaceGlyph space={space} /></SpaceLooks>)
  const html = view.container.innerHTML
  view.unmount()
  return html
}

it('draws the look the tab draws from the look he chose under the tab’s older key', () => {
  const plain = place()
  saveTabGroupMascot(legacy, 'ghost')
  expect(place()).toBe(tab())
  expect(place()).not.toBe(plain)
  // Read under the workspace's own key alone, the choice is missed.
  expect(place(new Map())).toBe(plain)
})

it('draws a look synced for the workspace over the older choice, as the tab does', () => {
  saveTabGroupMascot(legacy, 'ghost')
  const look = { color: 3, mascot: 'cat' }
  vi.spyOn(workspaceLayout, 'getSnapshot').mockReturnValue({ ...workspaceLayout.getSnapshot(), look: () => look })
  expect(place()).toBe(tab(look))
  expect(place()).not.toBe(tab())
})

const mark = { kind: 'code', key: 'code:wl_a', label: 'Seeds', copies: [], leader: { id: 'a' } } as unknown as Item['mark']
function line(extra: Partial<Item> = {}, grouped = false) {
  const item = { key: 'thread', space, row: { title: 'Sow the beds' }, ...extra } as unknown as Item
  const view = render(<Place item={item} grouped={grouped} />)
  const node = view.container.querySelector('.ov-space')
  const read = node && { text: node.textContent, mark: node.querySelector('[data-project-mark]')?.getAttribute('data-project-mark') ?? null }
  view.unmount()
  return read
}

it('names the workspace alone, and after it only another repo, a LifeOS project or the master of a thread listed apart', () => {
  expect(line()).toEqual({ text: 'Garden', mark: null })
  // The model hands over another repo of the tab with its mark, or a LifeOS project with none.
  expect(line({ project: 'Seeds', mark })).toEqual({ text: 'Garden/Seeds', mark: 'code:wl_a' })
  expect(line({ project: 'Spring plan' })).toEqual({ text: 'Garden/Spring plan', mark: null })
  // Under its master the row above already names the batch.
  expect(line({ master: 'Plant out' })).toEqual({ text: 'Garden', mark: null })
  // Found by a search or a save, it stands alone: the master takes the second place, and the repo's mark goes with the repo.
  expect(line({ master: 'Plant out', apart: true })).toEqual({ text: 'Garden/Plant out', mark: null })
  expect(line({ master: 'Plant out', apart: true, project: 'Seeds', mark })).toEqual({ text: 'Garden/Plant out', mark: null })
  expect(line({ master: 'Sow the beds', apart: true })).toEqual({ text: 'Garden', mark: null })
})

it('holds the second name alone under a workspace’s heading, and draws no line for a thread with none', () => {
  expect(line({}, true)).toBeNull()
  // A batch thread listed apart from its batch names its master there too.
  expect(line({ master: 'Plant out', apart: true }, true)).toEqual({ text: 'Plant out', mark: null })
  expect(line({ project: 'Seeds', mark }, true)).toEqual({ text: 'Seeds', mark: 'code:wl_a' })
  expect(line({ project: 'Spring plan' }, true)).toEqual({ text: 'Spring plan', mark: null })
})
