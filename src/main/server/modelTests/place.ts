import type { HostEntry, HostsAnswer } from '@shared/hostFacts'
import type { Seat } from '@shared/modelTests'
import { pickHost, placeable } from '../placement'
import type { Placement } from './runner'

/**
 * Where an attempt runs (docs/agents/model-tests.md "Where an attempt runs"). Pure: the caller hands what this
 * computer can run and his computers as the box knows them (`hosts.facts`).
 *
 * This computer first, when it runs the seat's model: the test's repo is here and its results are kept here. Else
 * another of his own computers that says it has the model's app, by his order and the same rule every thread is
 * placed by (placement.ts `pickHost`). A fenced attempt runs only where the sandbox is: here with bubblewrap, else
 * a Linux computer of his (which refuses it itself if it has none). A test that starts from a repo goes only to a
 * computer that does not say it lacks the checkout, one that says it has it first. A computer that could take it but
 * is away makes the attempt wait, as does this one while it has not yet looked for its sandbox. One that is online
 * and cannot be asked (an older Docket, no link of its own) is no candidate and is never waited for. None at all
 * refuses it, in words.
 */
export interface PlaceFacts {
  here: { id: string; name: string }
  /** Why this computer cannot run the seat's model, or null. */
  runsHere(seat: Seat): string | null
  /** Why no fenced attempt runs here, or null (fence.ts `wallRefusal`). */
  wallHere(): string | null
  /** This computer has not yet looked for its sandbox (fence.ts `wallPending`): a fenced attempt waits for the answer. */
  wallPending?(): boolean
  /** His computers with their presence, facts and kind, and his order; null where this host keeps no table. */
  hosts(): HostsAnswer | null
  /** Whether this computer can ask that one now, itself: a socket it registered or a link this one holds, and that
   *  computer's Docket says it serves `thread.trial`. Never a computer reached only through the box, since the call
   *  is not carried for a third. Asked only of a computer that is online. */
  reaches(host: string): boolean
}

/** What an attempt asks of its computer. `project`: the link id of the project its test starts from, when it has one. */
export interface PlaceNeed {
  fenced: boolean
  project?: string | null
}

const list = (names: readonly string[]): string => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)

export function placeAttempt(seat: Seat, need: PlaceNeed, facts: PlaceFacts): Placement {
  const cannot = facts.runsHere(seat)
  if (!cannot && need.fenced && facts.wallPending?.()) return { nowhere: 'this computer is still starting', wait: true }
  const notHere = cannot ?? (need.fenced ? facts.wallHere() : null)
  if (!notHere) return { here: true }
  const table = facts.hosts()
  // Whether a computer has the test's checkout: yes, no, or it does not say (an older Docket, or facts not in yet).
  const hasRepo = (h: HostEntry): boolean | undefined => (need.project && h.facts.checkouts ? h.facts.checkouts.rows.some((r) => r.project === need.project && !r.notGit) : undefined)
  // His own computers that say they have the model's app; a fenced attempt only where bubblewrap runs; a repo's test
  // never where the computer says it has no checkout of it.
  const fit = (table?.hosts ?? []).filter(
    (h) => h.environmentId !== facts.here.id && placeable(h.kind) && h.facts.apps?.versions[seat.provider] !== undefined && (!need.fenced || h.platform === 'linux') && hasRepo(h) !== false
  )
  if (!fit.length) return { nowhere: notHere }
  // A computer that is online and cannot be asked (an older Docket that does not serve the call, or one reached only
  // through the box) will not take it however long the attempt waits: it is no candidate and nothing waits for it.
  const askable = fit.filter((h) => h.link !== 'up' || facts.reaches(h.environmentId))
  if (!askable.length) return { nowhere: `${notHere}, and ${list(fit.map((h) => h.name))} cannot be asked to run it (an older Docket, or no link of its own to this computer)` }
  const sure = askable.filter((h) => hasRepo(h) === true)
  const able = sure.length ? sure : askable
  const placed = pickHost({}, able.filter((h) => h.link === 'up'), table?.order ?? [], facts.here.id)
  const chosen = placed.host ? able.find((h) => h.environmentId === placed.host) : undefined
  if (chosen) return { host: chosen.environmentId, name: chosen.name }
  // Only a computer that is away is waited for.
  return { nowhere: `it waits for ${list(able.map((h) => h.name))}, away now`, wait: true }
}

/**
 * This computer's project for the workspace a test names: one in use (never archived), the one whose folder the test
 * starts from when there is one, else the workspace's own checkout (its `local` project, or the one at its path)
 * before any worktree project.
 */
export function projectFor<P extends { workspaceId: string; archived: boolean; cwd: string; mode: string }>(
  workspace: { id: string; path: string },
  projects: readonly P[],
  repo: string | null
): P | null {
  const live = projects.filter((p) => p.workspaceId === workspace.id && !p.archived)
  return (repo ? live.find((p) => p.cwd === repo) : undefined) ?? live.find((p) => p.cwd === workspace.path) ?? live.find((p) => p.mode === 'local') ?? live[0] ?? null
}
