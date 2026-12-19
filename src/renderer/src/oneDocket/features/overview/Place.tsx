import { createContext, useContext, useSyncExternalStore } from 'react'
import { WorkspaceGlyph } from '../../../chrome/WorkspaceGlyph'
import { MessageMultiple } from '../../../chrome/icons'
import { TruncateTip } from '../../../components/tip'
import type { Row } from '../../frame/rows'
import { workspaceLayout } from '../layout'
import { tabAppearance } from '../layout/appearance'
import { ProjectMark } from '../layout/ProjectMark'
import type { Item } from './model'

/** Each workspace's tab row, by its key: where the tab bar reads a look from. */
export const SpaceLooks = createContext<ReadonlyMap<string, Pick<Row, 'glyph' | 'repoId'>>>(new Map())

/** A workspace's glyph, the one its tab draws; the home's chats have none of their own. */
export function SpaceGlyph({ space }: { space: Item['space'] }) {
  const row = useContext(SpaceLooks).get(space.key)
  const layout = useSyncExternalStore(workspaceLayout.subscribe, workspaceLayout.getSnapshot)
  if (!space.target) return <MessageMultiple aria-hidden />
  const look = tabAppearance(space.key, row?.glyph ?? space.key, layout.look?.(space.key))
  return <WorkspaceGlyph {...look.glyph} projectKey={space.key} workspaceId={row?.repoId} />
}

/**
 * Whose a thread is, on one line under its title in a panel, a brief and a
 * row: the workspace's glyph in the title's icon column and its name. A
 * second name follows only where the workspace cannot say it: the master of
 * a batch thread listed apart from its batch, else another repo of the tab
 * with its mark, else a LifeOS project. A code project is named nowhere.
 * Under a workspace's own heading (`grouped`) the line holds the repo or the
 * LifeOS project alone, and a thread with neither has no line.
 */
export function Place({ item, grouped = false }: { item: Item; grouped?: boolean }) {
  const { space } = item
  const master = !grouped && item.apart && item.master !== item.row.title ? item.master : undefined
  const second = master ?? (item.project && item.project !== space.name ? item.project : undefined)
  if (grouped && !second) return null
  return (
    <span className="ov-space" data-grouped={grouped || undefined}>
      {!grouped && (
        <>
          <SpaceGlyph space={space} />
          <TruncateTip text={space.name}>
            <span className="ov-space-name truncate">{space.name}</span>
          </TruncateTip>
        </>
      )}
      {second && (
        <>
          {!grouped && <span aria-hidden>/</span>}
          {!master && item.mark && <ProjectMark group={item.mark} tab={item.markTab} size="sm" className="-mx-px" />}
          <TruncateTip text={second}>
            <span className="ov-project truncate">{second}</span>
          </TruncateTip>
        </>
      )}
    </span>
  )
}
