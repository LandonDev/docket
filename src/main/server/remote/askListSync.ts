import type { AskEvent } from '@shared/askList'
import { PreferenceSync, type PreferenceSyncDeps } from './preferenceSync'

/**
 * The ask list between his computers (docs/agents/asks-list.md "One list on every computer"). The record is a set of
 * events that are never edited, so the exchange is the preference sync's with a merge that only adds: on link-up
 * each side gives the other all it holds (`askList.get`, then `askList.set`), and each change after goes out as
 * the new events alone, to every link but the one it came from. A computer that was out of reach catches up at
 * its next link-up, and no computer is the list's home.
 */
export class AskListSync extends PreferenceSync<AskEvent[]> {
  constructor(deps: PreferenceSyncDeps<AskEvent[]>) {
    super(deps, 'askList', (push) => (push.push === 'askList' ? push.askList : undefined))
  }
}
