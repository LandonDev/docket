import type { KeyItem } from '@shared/keys'
import type { KeysSource, SignInSecret } from './broker'

/**
 * A stand-in for 1Password behind the broker's own face, with made-up items only: what the tests and the proof sign in
 * with, so no proof touches his 1Password. Main uses it only in an unpackaged build on data of its own with
 * `TEMP_CODE_KEYS_STAND_IN=1` (src/main/keys/hooks.ts); the installed app never does. Every value here is invented.
 */

export interface StandInItem extends KeyItem {
  secret: SignInSecret
}

export const STAND_IN_ITEMS: readonly StandInItem[] = [
  {
    id: 'standin00000000000000fern1',
    title: 'Fernhill Admin',
    username: 'admin@fernhill.example',
    sites: ['https://admin.fernhill.example'],
    vault: 'Stand-in',
    secret: { username: 'admin@fernhill.example', password: 'stand-in fern 7Qz!w', totp: '' }
  },
  {
    id: 'standin00000000000000shop1',
    title: 'Shop fixture',
    username: 'tester@shop.example',
    // a page on this computer matches only its exact origin: a proof names its fixture's (`withSite`)
    sites: ['http://localhost:5173'],
    vault: 'Stand-in',
    secret: { username: 'tester@shop.example', password: 'stand-in shop 3Kp#v', totp: '402913' }
  }
]

/** The stand-in's items with the shop fixture saved for one more exact origin: a proof's fixture site, on its own port. */
export function withSite(site: string | undefined, items: readonly StandInItem[] = STAND_IN_ITEMS): readonly StandInItem[] {
  if (!site || !/^https?:\/\/[a-z0-9.[\]:-]+$/i.test(site)) return items
  return items.map((i) => (i.id === 'standin00000000000000shop1' ? { ...i, sites: [...i.sites, site] } : i))
}

export class StandInKeys implements KeysSource {
  readonly name = 'stand-in'
  revealed = 0

  constructor(private readonly items: readonly StandInItem[] = STAND_IN_ITEMS) {}

  async available(): Promise<string | null> {
    return null
  }

  async list(): Promise<KeyItem[]> {
    return this.items.map(({ secret: _secret, ...item }) => item)
  }

  async reveal(item: KeyItem): Promise<SignInSecret> {
    const found = this.items.find((i) => i.id === item.id)
    if (!found) throw new Error('no such item')
    this.revealed++
    return { ...found.secret }
  }
}
