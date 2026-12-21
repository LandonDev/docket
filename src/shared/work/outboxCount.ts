import type { ActKind, HeldState } from './acts'
import type { OutboxItem } from '../contract-work-outbox'

/**
 * Whether a held item waits on the owner: the one count the rail, Today,
 * the digest and the phone all show (docs/agents/work-outbox.md "One count").
 * Held, live and failed wait; so does an item that went out of date, until he
 * discards it. One being sent, one he scheduled, and one that went or was
 * discarded do not.
 */
export function needsHim(item: { state: HeldState | string; scheduledFor?: number | null; dismissedAt?: number | null }): boolean {
  if (item.scheduledFor != null) return false
  if (item.state === 'held' || item.state === 'live' || item.state === 'failed') return true
  return item.state === 'stale' && item.dismissedAt == null
}

/** A held act's noun and what his press does to it, for the outcome line. */
const HELD_NOUN: Record<ActKind, readonly [one: string, many: string, verb: string]> = {
  'mail.send': ['mail', 'mails', 'send'],
  'office.mail.send': ['mail', 'mails', 'send'],
  'chat.reply': ['message', 'messages', 'send'],
  'teams.post': ['message', 'messages', 'send'],
  'calendar.op': ['calendar change', 'calendar changes', 'approve'],
  'office.calendar.op': ['calendar change', 'calendar changes', 'approve'],
  'office.edit': ['file change', 'file changes', 'approve'],
  'google.edit': ['file change', 'file changes', 'approve'],
  'file.act': ['file change', 'file changes', 'approve'],
  'share.guestLink': ['share', 'shares', 'approve'],
  'share.google': ['share', 'shares', 'approve'],
  'form.publish': ['form', 'forms', 'publish'],
  'msform.publish': ['form', 'forms', 'publish'],
  'msform.make': ['form', 'forms', 'approve'],
  'msform.move': ['form', 'forms', 'approve'],
  'meet.publish': ['page', 'pages', 'publish'],
  'frameio.post': ['comment', 'comments', 'post'],
  'portal.submit': ['form', 'forms', 'submit'],
  'computer.act': ['step', 'steps', 'approve'],
  'addon.call': ['action', 'actions', 'approve']
}

/** "1 mail to send", "2 file changes to approve", "3 items to approve" when the kinds differ; null for none. */
export function heldWords(items: readonly Pick<OutboxItem, 'kind'>[]): string | null {
  if (!items.length) return null
  const nouns = new Set(items.map((i) => (HELD_NOUN[i.kind] ?? HELD_NOUN['addon.call']).join('|')))
  const [one, many, verb] = nouns.size === 1 ? (HELD_NOUN[items[0]!.kind] ?? HELD_NOUN['addon.call']) : (['item', 'items', 'approve'] as const)
  return `${items.length} ${items.length === 1 ? one : many} to ${verb}`
}

/**
 * A thread's waiting sends as one line, wherever one is said (its outcome, its row, the line over its composer): a
 * send that failed first, since that is the one to fix, else what is held ("2 mails to send"). Null for none.
 */
export function sendWords(items: readonly Pick<OutboxItem, 'kind' | 'state'>[]): { words: string; tone: 'failed' | 'held' } | null {
  if (items.some((i) => i.state === 'failed')) return { words: "Couldn't send", tone: 'failed' }
  const words = heldWords(items)
  return words ? { words, tone: 'held' } : null
}
