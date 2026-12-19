// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { WorkspaceGlyph } from '../../../chrome/WorkspaceGlyph'
import { saveTabGroupMascot } from '../../../lib/tabGroups'
import { workspaceLayout, type LayoutSnapshot } from '../layout'
import { tabAppearance } from '../layout/appearance'
import type { Item } from './model'
import { SpaceGlyph, SpaceLooks } from './Place'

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
