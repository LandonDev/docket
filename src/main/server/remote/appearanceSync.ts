import { PreferenceSync, type PreferenceSyncDeps } from './preferenceSync'
import { mergeAppearance, parseAppearance, type Appearance, type AppearanceField } from '@shared/appearanceSync'
import { actingKind, type HostKind } from '@shared/computerKind'

/**
 * Themes and the composer's models, one record on every computer
 * (shared/appearanceSync.ts; docs/agents/appearance.md "On every computer").
 * No host is the home, so a choice never waits for the box:
 *
 *  - `AppearanceBook` is this host's record, in the store. A window's
 *    `appearance.set` and a peer's are one merge, field by field, newest wins;
 *    a field that moved reaches every client socket as an `appearance` push.
 *  - `AppearanceSync` runs where peer links are opened (a Mac, a PC): a change
 *    here goes to every open link; a link's push is merged and never sent
 *    back; at link-up each side takes the other's newer fields, so a choice
 *    made while the box was away reaches it when it is back.
 *  - A given or managed computer follows and writes none: the box refuses its
 *    link's write (`writesAppearance`), and the leg then only reads that link
 *    until it comes up again.
 */

export const APPEARANCE_KEY = 'appearance'

type Listener = (appearance: Appearance, changed: AppearanceField[]) => void

export class AppearanceBook {
  private readonly listeners = new Set<Listener>()

  constructor(private readonly store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void }) {}

  get(): Appearance {
    try {
      return parseAppearance(JSON.parse(this.store.getSetting(APPEARANCE_KEY) ?? '{}'))
    } catch {
      return {}
    }
  }

  /** Merges `incoming` and answers what moved; listeners hear only a real move. */
  take(incoming: Appearance): AppearanceField[] {
    const { appearance, changed } = mergeAppearance(this.get(), parseAppearance(incoming))
    if (!changed.length) return changed
    this.store.setSetting(APPEARANCE_KEY, JSON.stringify(appearance))
    for (const listener of this.listeners) listener(appearance, changed)
    return changed
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}

/** Whether a computer of this kind writes the shared record: the giver and his own; a given or managed one follows. */
export const writesAppearance = (kind: HostKind): boolean => {
  const acting = actingKind(kind)
  return acting === 'giver' || acting === 'own'
}

export const APPEARANCE_REFUSAL = 'forbidden: a given or managed computer follows themes and models and writes none'

export type AppearanceSyncDeps = PreferenceSyncDeps<Appearance>

export class AppearanceSync extends PreferenceSync<Appearance> {
  constructor(deps: AppearanceSyncDeps) {
    super(deps, 'appearance', push => push.push === 'appearance' ? push.appearance : undefined)
  }
}
