import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * One guest socket, as the place that checks its token sees it (docs/agents/work-guests.md "Budgets by person").
 * Under a link that asks who its guest is, a socket is some person's only once its token is read, and the document's
 * token is read deep inside the collaboration server: the route runs each frame inside this record, and the
 * service's own verifier (serve.ts) names the person here, once. The page says nothing of who it is: the token does.
 */
export interface GuestSocket {
  link: string
  /** the person's principal, once a token of theirs was checked on this socket */
  principal?: string
  /** Counts this socket as the person's: null when it may stand, else the close it gets. Asked again, it holds a socket to its one person. */
  enter(principal: string): { code: number; reason: string } | null
  /** closes the socket; set where the socket is held */
  close?(code: number, reason: string): void
}

export const guestSocket = new AsyncLocalStorage<GuestSocket>()
