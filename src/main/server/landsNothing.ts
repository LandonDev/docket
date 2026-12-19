import type { SessionMeta } from '@shared/events'
import { isTrial } from './modelTests/fence'

/**
 * A thread that lands nothing (docs/agents/prototype-threads.md): a
 * prototype, any subagent under one, and a subagent another host spawned
 * here from under one. That last child's parent has no row on this host,
 * so the host that spawned it says so with the spawn (`thread.spawn`'s
 * `noMerge`) and this host keeps a mark by the child's id; its own
 * subagents are found through it. A model-test attempt is a fourth
 * (modelTests/fence.ts). `merge_branch` refuses every one of them
 * (mergeReview.ts), and a spawn to another host carries the word on
 * (crossHostAgents.ts).
 */
export const NO_MERGE_PREFIX = 'nomerge:'

export interface LandsNothingDeps {
  get(sessionId: string): SessionMeta | null | undefined
  getSetting(key: string): string | null
}

export function landsNothing(session: Pick<SessionMeta, 'id' | 'parentId' | 'threadType'>, deps: LandsNothingDeps): boolean {
  let at: Pick<SessionMeta, 'id' | 'parentId' | 'threadType'> | null | undefined = session
  for (let hops = 0; at && hops < 16; hops++) {
    // A model-test attempt and its helpers land nothing either (modelTests/fence.ts).
    if (at.threadType === 'prototype' || isTrial(at.id) || deps.getSetting(`${NO_MERGE_PREFIX}${at.id}`) !== null) return true
    at = at.parentId ? deps.get(at.parentId) : null
  }
  return false
}
