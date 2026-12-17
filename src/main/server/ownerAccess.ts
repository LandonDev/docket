import type { Caller } from './work/modules'

/** Shared by the workspace catalog and Work. A local window or a client
 * key must hold the exact capability. Peers and model calls never qualify. */
export const NOT_A_PERSON =
  "forbidden: only the owner decides a held act, a grant or a tool's rule; a thread cannot"

export function mustBePerson(by: Caller, cap: 'approve' | 'admin'): void {
  // Only the two kinds a person calls as; any other, a kind added later included, is not him.
  if ((by.kind !== 'local' && by.kind !== 'remote') || by.peer !== undefined)
    throw new Error(NOT_A_PERSON)
  if (by.kind === 'remote' && by.audience !== 'client') throw new Error(NOT_A_PERSON)
  if (!by.caps.includes(cap)) throw new Error(NOT_A_PERSON)
}
