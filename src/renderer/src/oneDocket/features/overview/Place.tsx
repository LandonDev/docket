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
 * row: the workspace's glyph in the title's icon column, its name, then the
 * project. Under a workspace's own heading (`grouped`) the line names the
 * project alone, and a thread with none has no line.
 */
export function Place({ item, grouped = false }: { item: Item; grouped?: boolean }) {
  const { space } = item
  const project = item.project && item.project !== space.name ? item.project : undefined
  if (grouped && !project) return null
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
      {project && (
        <>
          {!grouped && <span aria-hidden>/</span>}
          {/* A repo's mark goes before its name: under a workspace heading
              it takes the empty icon column. */}
          {item.mark && <ProjectMark group={item.mark} tab={item.markTab} size="sm" className="-mx-px" />}
          <TruncateTip text={project}>
            <span className="ov-project truncate">{project}</span>
          </TruncateTip>
        </>
      )}
    </span>
  )
}
