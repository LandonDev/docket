import { createContext, useContext } from 'react'
import { WorkspaceGlyph, workspaceLook } from '../../../chrome/WorkspaceGlyph'
import { MessageMultiple } from '../../../chrome/icons'
import { TruncateTip } from '../../../components/tip'
import type { Item } from './model'

/** The key a workspace's look is saved under: a linked copy draws its leader's. */
export const GlyphKey = createContext<(workspaceId: string) => string>((id) => id)

/** A workspace's glyph as its tab draws it; the home's chats have none of their own. */
export function SpaceGlyph({ space }: { space: Item['space'] }) {
  const keyOf = useContext(GlyphKey)
  const workspaceId = space.target?.workspaceId
  if (!workspaceId) return <MessageMultiple aria-hidden />
  const key = keyOf(workspaceId)
  return <WorkspaceGlyph {...workspaceLook(key)} projectKey={key} workspaceId={workspaceId} />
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
          {/* The project's own glyph goes here, before its name: under a
              workspace heading it takes the empty icon column. */}
          <TruncateTip text={project}>
            <span className="ov-project truncate">{project}</span>
          </TruncateTip>
        </>
      )}
    </span>
  )
}
