// What a thread's own agents wait on him for, in words: its row and the line above its composer say the same.
// Types only, so the One Docket activity model reads it without the store.
import type { SessionMeta } from '../tcserver/types'

type Asker = Pick<SessionMeta, 'id' | 'status' | 'statusDetail' | 'activity'>

/** "An agent has a question", "An agent needs approval", "3 agents are waiting": never "Needs you", which the row
 *  says before these words. Null with no asker. */
export function askWords(askers: readonly Pick<Asker, 'statusDetail' | 'activity'>[]): string | null {
  if (askers.length === 0) return null
  if (askers.length > 1) return `${askers.length} agents are waiting`
  // The host says "awaiting approval" or "awaiting answer", in `statusDetail` or, from an older one, in `activity`.
  const said = `${askers[0].statusDetail ?? ''} ${askers[0].activity ?? ''}`
  if (/approv/i.test(said)) return 'An agent needs approval'
  if (/answer|question/i.test(said)) return 'An agent has a question'
  return 'An agent is waiting'
}

/** An act on a server that waits for his press, by the thread or an agent of its: its card says which (surfaces/servers/ThreadWaits.tsx). */
export const SERVER_WAITS = 'Asks to use a server'

/** The same of the thread itself, said above its own composer: "It asked you a question", "It needs your approval".
 *  `card` is the open card its transcript holds, which wins: the host's record of a wait often says neither. */
export function ownAskWords(asker: Pick<Asker, 'statusDetail' | 'activity'>, card?: 'question' | 'approval' | null): string {
  const said = `${asker.statusDetail ?? ''} ${asker.activity ?? ''}`
  if (card === 'approval' || (!card && /approv/i.test(said))) return 'It needs your approval'
  if (card === 'question' || /answer|question/i.test(said)) return 'It asked you a question'
  return 'It waits on you'
}

/** The agents under a thread that wait on him, at any depth by `parentId`, in the tree's order. The thread's own
 *  wait is not here: its card in the transcript is that surface. */
export function waitingUnder<T extends Asker>(childrenOf: (id: string) => readonly T[], rootId: string): T[] {
  const found: T[] = []
  const seen = new Set<string>([rootId])
  const walk = (id: string): void => {
    for (const child of childrenOf(id)) {
      if (seen.has(child.id)) continue
      seen.add(child.id)
      if (child.status === 'waiting') found.push(child)
      walk(child.id)
    }
  }
  walk(rootId)
  return found
}
