import type { SessionMeta } from '@shared/events'
import { ServersError } from '@shared/servers/words'
import { jobBars } from '../browser/tools'
import { isFenced } from '../modelTests/fence'
import { insideRoots } from '../remote/fence'
import { isReviewSeat } from '../reviews/seats'
import type { FileBy } from './files'

/**
 * Whether a thread may use no server at all (docs/agents/servers.md "Access"), so it is listed no tool and every call
 * of it is refused: one its job keeps out, as it is from the browser, a review's seat, a fenced model test, and any
 * thread of a computer someone else manages. What the others may do on a server is the service's to judge.
 */
export function serversBarred(session: SessionMeta, metaOf: (id: string) => SessionMeta | null | undefined, managed: boolean): boolean {
  if (managed) return true
  let at: SessionMeta | null | undefined = session
  for (let hops = 0; at && hops < 32; hops++) {
    if (isReviewSeat(at.id) || isFenced(at.id)) return true
    at = at.parentId ? metaOf(at.parentId) : null
  }
  return jobBars(session, metaOf)
}

export interface FileReach {
  /** the folders the app manages here, as the path fence has them */
  managed(): readonly string[]
  /** a thread's own folders */
  threadRoots(sessionId: string): readonly string[]
  /** whether the thread stands in a job's fence: then its own folders alone */
  fenced(sessionId: string): boolean
  denied: readonly string[]
  /** a key, a sign-in or the app's own data, by its real path */
  secret(real: string): boolean
  /** a folder that holds one */
  holds(real: string): boolean
}

/**
 * The path fence of a copy to or from this computer (remote/fence.ts, ownerReads.ts): no key, sign-in or data of the
 * app's leaves or is written over, whoever asks. He copies any other file from his own desktop, and from a device
 * held to the managed folders only those; a thread's copy stays in its own folders and, outside a job, the managed ones.
 */
export function judgeFile(reach: FileReach, real: string, by: FileBy): void {
  const no = (what = 'that file'): never => {
    throw new ServersError('no-permission', { what, on: 'this computer' })
  }
  if (insideRoots(real, reach.denied)) no()
  if (reach.secret(real) || reach.holds(real)) no('a key, a sign-in or its own data')
  if (by.who === 'owner' ? by.wide : false) return
  const roots = by.who === 'owner' ? reach.managed() : [...reach.threadRoots(by.sessionId), ...(reach.fenced(by.sessionId) ? [] : reach.managed())]
  if (!insideRoots(real, roots)) no('a file outside the folders it may use')
}
