import { z } from 'zod'
import { actingKind, mayAct, type Caller, type ComputerKind, type HostKind, type Target } from './computerKind'

/**
 * Moving a thread between any two of his computers (docs/box.md "Moving a thread between hosts", lane N5). A move
 * runs directly when the host that runs it is one end and holds a link to the other (the Mac and the box); otherwise
 * it goes to the box, which carries it between the two ends' sockets and keeps nothing (`remote/sessionMover.ts`
 * `relay`). Who may move what is `mayAct`'s `move` row, asked on the box for both ends and again by each end of
 * itself: the giver is an end for an `own` caller only once he turned that caller on, and a managed computer is never
 * an end.
 */

export { MOVE_FEATURE } from './moveFeature'

/** Who asked for a move, as the box vouches for it: a computer by its id and kind, or his phone (no id). */
export const MoveAskerSchema = z.object({
  environmentId: z.string().min(1).max(200).nullable(),
  kind: z.enum(['giver', 'own', 'given', 'managed', 'admin', 'phone'])
})
export type MoveAsker = z.infer<typeof MoveAskerSchema>

/** One end of a move as the box sees it: the box itself, a computer of a kind, or one it does not know (null). */
export type MoveEnd = HostKind | 'box' | null

const endTarget = (end: Exclude<MoveEnd, null>): Target => (end === 'box' ? 'box' : actingKind(end))

const endWords = (end: Target): string => (end === 'box' ? 'the box' : end === 'giver' ? 'the giving Mac' : `a ${end} computer`)

/**
 * The box's check of a move before it starts: `mayAct(caller, end, 'move')` for both ends. The giver's switch for an
 * `own` caller is the giver's to judge, so the box lets that cell through and the giver refuses until it is on.
 */
export function moveRefusal(p: { caller: Caller; from: MoveEnd; to: MoveEnd }): string | null {
  if (p.from === null) return 'the box does not know the computer the thread is on'
  if (p.to === null) return 'the box does not know that computer'
  for (const end of [p.from, p.to]) {
    const target = endTarget(end)
    if (mayAct(p.caller, target, 'move', { turnedOn: true })) continue
    if (target === 'managed') return 'a managed computer neither gives nor takes threads'
    if (p.caller === 'own' || p.caller === 'giver' || p.caller === 'phone') return `this computer may not move a thread to or from ${endWords(target)}`
    return 'only his own computers, the giving Mac and his phone move threads'
  }
  return null
}

/**
 * An end's own check of the asker the box vouched for: `mayAct(asker, this computer, 'move')`, with the giver's switch
 * for that asker. Null when it may.
 */
export function moveTermsHere(p: { asker: MoveAsker; self: ComputerKind | 'box'; turnedOn: boolean }): string | null {
  if (mayAct(p.asker.kind, p.self, 'move', { turnedOn: p.turnedOn })) return null
  if (p.self === 'giver' && p.asker.kind === 'own')
    return 'this Mac gives or takes threads for another of his computers only once he turns that computer on here (Settings → Computers)'
  if (p.self === 'managed') return 'a managed computer neither gives nor takes threads'
  return 'only his own computers, the giving Mac and his phone move threads here'
}

/** The kind a caller acts as for a move when the box has no giver yet (a box before the giver, a pair of test hosts): a full key is his. */
export function moveCallerOf(kind: HostKind | 'phone', giverClaimed: boolean): MoveAsker['kind'] {
  return kind === 'admin' && !giverClaimed ? 'giver' : kind
}

/** Where a move runs, for the host asked to run it. */
export type MoveRoute = 'push' | 'pull' | 'relay' | 'hub'

/**
 * How the host asked runs a move: `push` or `pull` when it is one end and reaches the other itself, `relay` when it
 * reaches both ends and is neither (the box), else `hub`: the box it links to runs it.
 */
export function moveRoute(p: { me: string; from: string; to: string; reach: (id: string) => boolean; hub: boolean }): MoveRoute | null {
  if (p.from === p.to) return null
  if (p.from === p.me && p.reach(p.to)) return 'push'
  if (p.to === p.me && p.reach(p.from)) return 'pull'
  if (p.from !== p.me && p.to !== p.me && p.reach(p.from) && p.reach(p.to) && !p.hub) return 'relay'
  return p.hub ? 'hub' : null
}
