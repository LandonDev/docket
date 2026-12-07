import { NEVER_AUTO_KINDS, type ActKind } from './acts'
import { deletesOf } from './deletes'

/**
 * What needs his press in Work, and what does not (the owner's decision of 2026-12-06, docs/agents/work-outbox.md
 * "Only what leaves him"): a send, a post, a share, a publish and a delete wait for him; an act that only puts his
 * own things in order runs when he asked the thread for the job. These read an act's facts, never its words, and
 * say only whether the act itself stays with him: whether the thread was asked is the host's to know (`askedUp`,
 * src/main/server/work/scope.ts), and both must hold before anything runs with no card.
 */

type Ref = { at?: unknown; host?: unknown }
type FileActFacts = {
  verb?: unknown
  request?: { refs?: Ref[]; to?: Ref; kind?: unknown }
  things?: { shared?: boolean }[]
  into?: { shared?: boolean }
  audience?: unknown
  fromAudience?: unknown
  oneAudience?: unknown
  noBin?: unknown
}

/**
 * A held `file.act` that stays with him: it makes no new content, deletes nothing, and keeps the thing itself where
 * the same people open it. A rename; a new folder; a move of things others can already open to another folder of the
 * same place, where that place opens to one set of people as a whole (`oneAudience`: a team's channel, a network
 * drive). Inside one place a move is one rename of the thing itself.
 *
 * Not a move into another place, a channel of the same team included: that is a copy and a delete of the original
 * (the payload's `fromAudience` marks it). Not a copy: a new file takes the rights of the folder it lands in. Not
 * one that deletes (a delete, a move off a drive with no bin, a move to another computer: `deletesOf`), not a new
 * file, and not his own file into a shared folder or a file out of one. In a OneDrive or a Google Drive each folder
 * has its own sharing, so a move there waits too. An act held before these facts were bound says nothing of them,
 * and waits.
 */
export function fileActStays(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false
  const p = payload as FileActFacts
  if (deletesOf('file.act', p)) return false
  if (p.verb === 'make') return p.request?.kind === 'folder'
  if (p.verb === 'rename') return true
  if (p.verb !== 'move') return false
  const to = p.request?.to
  if (to?.at === 'file' && (p.request?.refs ?? []).some((r) => r?.at === 'file' && r.host !== to.host)) return false
  const things = Array.isArray(p.things) ? p.things : []
  if (p.oneAudience !== true || p.fromAudience !== undefined) return false
  return things.length > 0 && things.every((t) => t?.shared === true) && p.into?.shared === true
}

/**
 * The model's flags that stay with him (src/shared/computer/policy.ts `CONFIRM_KINDS`): the ones his own words may
 * approve ahead and that send nothing. An upload and personal data go to someone else, so they wait as a send does.
 * Not `files`: the host cannot read where a drag or a page's Move to lands, and a move into another place shows the
 * thing to other people, which `files_move` holds.
 */
export const COMPUTER_FLAGS_STAY: readonly string[] = ['sign_in', 'site_permission', 'warning']

/**
 * A computer act the hold would keep that stays with him. `read` is the host's own reading of the screen
 * (src/shared/computer/outward.ts `OutwardRead`), `flag` the model's. Only a flag of `COMPUTER_FLAGS_STAY` on a call
 * the screen does not read as outward stays. Every call the screen reads waits for his press: a control that sends,
 * posts, publishes, shares, pays, deletes or removes, a page's own outward control, every step in a console, and
 * typing in a co-authoring editor, which reaches the people who have that file open as `office.edit` and
 * `google.edit` would (his ruling of 2026-11-23: an agent's change to a file others can open is held).
 */
export function computerActStays(read: { why?: string; kind?: string; outward?: boolean } | null | undefined, flag: string | null | undefined): boolean {
  if (read) return false
  return !!flag && COMPUTER_FLAGS_STAY.includes(flag)
}

/**
 * What a job's "Approve everything automatically" lets go (docs/agents/work-outbox.md "Approve everything
 * automatically"): an item held or live, not scheduled, of a kind any press may release (`NEVER_AUTO_KINDS`), and not
 * marked for his own press on it (`pressOnly`: what a change with no card could not do in place). The host's release,
 * the switch's question and `outbox_request` read this one rule; anything else that waits on him keeps its card.
 */
export function goesWithAuto(item: { state: string; kind: ActKind; scheduledFor?: number; pressOnly?: boolean }): boolean {
  return (item.state === 'held' || item.state === 'live') && item.scheduledFor === undefined && !NEVER_AUTO_KINDS.includes(item.kind) && item.pressOnly !== true
}
