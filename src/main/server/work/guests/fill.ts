import { gated } from '@shared/work/guestAccess'
import { chipIds, chipOf, GUEST_CHIP_RE, looseChip } from '@shared/work/guestChip'
import type { WorkCtx } from '../modules'
import { guestOrigin, guestUrl } from './links'
import { GuestStore, isLive } from './store'

/**
 * At a send, each guest link chip (`[[guest:<id>]]`, src/shared/work/guestChip.ts) becomes the link's address:
 * the one place an address enters something that reaches a person, and every send is his press (docs/agents/
 * work-guests.md "A thread's link"). A chip this host has no live, addressable link for stops the send in plain words,
 * so a raw chip never reaches anyone; LifeOS refuses one at its own sends too. A link filled here is covered: a
 * thread's gated link mails no code to anyone before this.
 */

export interface Outgoing {
  subject?: string
  text?: string
  html?: string
}

type Ctx = Pick<WorkCtx, 'db' | 'service'>

/** Every chip's address, or the words that stop the send. `what` names the thing sent: "mail", "reply". */
export function chipAddresses(ctx: Ctx, ids: readonly string[], what = 'mail'): Map<string, string> {
  const store = new GuestStore(ctx.db)
  const urls = new Map<string, string>()
  for (const id of ids) {
    const link = store.get(id)
    if (!link) throw new Error(`This ${what} holds a guest link this computer does not have (${chipOf(id)}). Take it out, or make the link again. Nothing was sent.`)
    if (!isLive(link)) throw new Error(`The guest link for ${link.name} to ${link.title} ${link.revokedAt !== null ? 'was revoked' : 'has ended'}, so this ${what} was not sent. Take it out, or make a new link.`)
    const secret = store.secret(id)
    const url = secret ? guestUrl(guestOrigin(ctx), id, secret) : null
    if (!url) throw new Error(`The guest link for ${link.name} to ${link.title} was made before Docket kept addresses. Replace its address in Settings, or make a new link. Nothing was sent.`)
    // His Send of a link's address covers its code mails (codes.ts): from here the address is out by his own press.
    if (gated(link.access)) store.cover(id)
    urls.set(id, url)
  }
  return urls
}

const plain = (text: string, urls: Map<string, string>): string => text.replace(GUEST_CHIP_RE, (_m, id: string) => urls.get(id)!)

/** In html a chip in the words becomes a link that reads as its address; one inside a tag (an href) becomes the address. */
const inHtml = (html: string, urls: Map<string, string>): string =>
  html
    .split(/(<[^>]*>)/)
    .map((part) => (part.startsWith('<') ? plain(part, urls) : part.replace(GUEST_CHIP_RE, (_m, id: string) => `<a href="${urls.get(id)!}">${urls.get(id)!}</a>`)))
    .join('')

/** What is sent, with every chip filled; unchanged when it holds none. Throws the words that stop the send. */
export function fillGuestChips<T extends Outgoing>(ctx: Ctx, out: T, what = 'mail'): T {
  const all = [out.subject, out.text, out.html].filter((v): v is string => typeof v === 'string')
  if (all.some((v) => looseChip(v))) throw new Error(`This ${what} holds a guest link chip that is not whole ("[[guest:" with no link after it). Take it out, or put the link's chip back as it was. Nothing was sent.`)
  const ids = chipIds(all.join('\n'))
  if (!ids.length) return out
  const urls = chipAddresses(ctx, ids, what)
  return {
    ...out,
    ...(typeof out.subject === 'string' ? { subject: plain(out.subject, urls) } : {}),
    ...(typeof out.text === 'string' ? { text: plain(out.text, urls) } : {}),
    ...(typeof out.html === 'string' ? { html: inHtml(out.html, urls) } : {})
  }
}

/** A mail's message filled and cleaned for the send: chips to addresses first, then the outgoing rules on its html. */
export function outgoingMessage<T extends { subject?: string; text?: string; html?: unknown }>(ctx: Ctx, message: T, clean: (html: string) => string): T & { html: string } {
  const filled = fillGuestChips(ctx, { ...message, html: String(message.html ?? '') })
  return { ...filled, html: clean(filled.html) }
}

/** Whether a mail or reply carries a guest link chip: it goes only on his own press, never under a grant. */
export const holdsChip = (out: Outgoing): boolean => [out.subject, out.text, out.html].some((v) => typeof v === 'string' && (chipIds(v).length > 0 || looseChip(v)))
