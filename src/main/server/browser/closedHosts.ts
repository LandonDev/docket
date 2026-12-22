import { isFormsHost } from '@shared/work/msforms'
import { isMirrorUrl } from '@shared/computer/outward'

/**
 * Sites no thread of a job drives in a browser of Docket's, on any computer: his mailbox (the Office tools reach it),
 * Microsoft Forms (the msform tools do) and a page that shows another machine.
 */

/**
 * His mailbox is reached through the Office tools, never driven: the
 * imported sign-in serves every tab, and Outlook on the web acts on bare
 * keys (Delete, E) that no hold can read as outward.
 */
export const AGENT_CLOSED_HOSTS = ['outlook.office.com', 'outlook.office365.com', 'outlook.live.com', 'outlook.cloud.microsoft']
export function closedToAgents(url: string): boolean {
  let host = ''
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return false
  }
  return AGENT_CLOSED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))
}

/** Why a job's thread neither opens, reads nor acts on this address, or null. */
export function jobPageRefusal(url: string): string | null {
  if (closedToAgents(url)) return 'refused: his mailbox is not driven in the browser: use the office_* tools for his mail and calendar'
  try {
    if (isFormsHost(new URL(url).hostname.toLowerCase().replace(/\.$/, ''))) return 'refused: Microsoft Forms pages are reached only through the msform tools; nothing was opened, read or pressed.'
  } catch {
    return null
  }
  return isMirrorUrl(url) ? 'refused: a page that shows another machine is not driven from a thread of a job' : null
}
