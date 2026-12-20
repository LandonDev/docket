import type { KeyItem } from '@shared/keys'

/**
 * The keys broker (plan r7-browser §5 "The keys broker"): the one way into his passwords, in Docket's main process on a
 * computer that has 1Password. It lists items by title, username and saved sites, never a secret, and reveals one item's
 * sign-in fields only for a fill he approved, just before the fill; the caller drops them after. A source's error is
 * never passed on as it stands (a CLI's message could quote what it read): each becomes one of a few fixed sentences.
 *
 * His plan is Personal and has no vault per workspace: "it doesn't matter everything should have everything". Every
 * thread may list every item; his card decides each use.
 */

/** What a fill needs, held only in main for the length of one fill. */
export interface SignInSecret {
  username: string
  password: string
  /** the item's current one-time code from its authenticator, '' when it has none */
  totp: string
}

/** Where items come from: 1Password itself (onePassword.ts) or the stand-in (standIn.ts), behind one face. */
export interface KeysSource {
  readonly name: string
  /** why it cannot be used here now, or null */
  available(): Promise<string | null>
  list(): Promise<KeyItem[]>
  reveal(item: KeyItem): Promise<SignInSecret>
}

export const KEYS_WORDS = {
  off: "refused: sign-in with 1Password is off on this computer; he turns it on in Settings › Computer use. Ask him with browser_needs_you",
  none: 'needs you: no computer with 1Password is set up for Docket; ask him with browser_needs_you',
  locked: 'needs you: 1Password is locked or did not answer; ask him to unlock it, then try again',
  noItem: (id: string) => `refused: no 1Password item ${JSON.stringify(id)}; keys_list lists them`,
  failed: 'needs you: 1Password did not give the item; ask him with browser_needs_you'
} as const

/** A list is read again after this long: an item he adds shows within a minute. */
const LIST_MS = 60_000
/** What `keys_list` answers at most. */
export const LIST_MAX = 30

export class KeysBroker {
  private cache: { at: number; items: KeyItem[] } | null = null

  constructor(
    readonly source: KeysSource,
    private readonly now: () => number = Date.now
  ) {}

  private async items(): Promise<KeyItem[] | string> {
    if (this.cache && this.now() - this.cache.at < LIST_MS) return this.cache.items
    const why = await this.source.available().catch(() => KEYS_WORDS.none)
    if (why) return why
    try {
      const items = (await this.source.list()).map(clean)
      this.cache = { at: this.now(), items }
      return items
    } catch {
      return KEYS_WORDS.locked
    }
  }

  /** Items whose title, username or a saved site holds every word of the query; never a secret. */
  async list(query = ''): Promise<{ items: KeyItem[]; more: number } | string> {
    const all = await this.items()
    if (typeof all === 'string') return all
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const hits = all.filter((i) => words.every((w) => [i.title, i.username, ...i.sites].some((f) => f.toLowerCase().includes(w))))
    return { items: hits.slice(0, LIST_MAX), more: Math.max(0, hits.length - LIST_MAX) }
  }

  async item(id: string): Promise<KeyItem | string> {
    const all = await this.items()
    if (typeof all === 'string') return all
    return all.find((i) => i.id === id) ?? KEYS_WORDS.noItem(id.slice(0, 64))
  }

  /** One item's sign-in fields, for a fill he approved. */
  async reveal(item: KeyItem): Promise<SignInSecret | string> {
    try {
      const s = await this.source.reveal(item)
      if (!s.password && !s.totp) return KEYS_WORDS.failed
      return { username: s.username || item.username, password: s.password, totp: s.totp }
    } catch {
      return KEYS_WORDS.failed
    }
  }
}

/** An item as a thread may see it: each field cut to size, nothing else carried. */
function clean(i: KeyItem): KeyItem {
  return {
    id: String(i.id).slice(0, 64),
    title: String(i.title ?? '').slice(0, 120),
    username: String(i.username ?? '').slice(0, 200),
    sites: (i.sites ?? []).map((s) => String(s).slice(0, 500)).slice(0, 10),
    vault: String(i.vault ?? '').slice(0, 80)
  }
}
