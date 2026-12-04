import { guestShaped } from '../remote/fence'
import type { Caller } from './modules'

export const ON_ANOTHER_COMPUTER = 'That file is on another computer; this needs it here.'
export const IN_THE_VM = 'That file is in the Windows VM; this needs it here.'

/**
 * Refuses, in plain words, a source a verb would open on this host when it names another host's file or one in the
 * Windows VM, for a remote key (docs/agents/remote-access.md "His own desktop's Work verbs"). His desktop's window
 * passes the path fence with such a source in every Work verb, so a verb that opens its file here, by the same
 * spelling, asks this first and never opens a file of this host that only shares the far one's name. A thread's
 * call and this host's own window keep their verb's own rule (a thread's word for the host is loose).
 */
export function refuseFar(host: string, by: Pick<Caller, 'kind'>, source: { host?: string | null; path: string }): void {
  if (by.kind !== 'remote') return
  // a remote key's window names a host by its id: any other word is not this host
  if (source.host && source.host !== host) throw new Error(ON_ANOTHER_COMPUTER)
  if (guestShaped(source.path) || (process.platform !== 'win32' && /^[A-Za-z]:[\\/]/.test(source.path))) throw new Error(IN_THE_VM)
}
