import { BrowserEndpointsSchema, type BrowserEndpoints } from '@shared/browserEndpoints'
import type { Store } from '../db'

type Direction = 'inbound' | 'outbound'

const setting = (direction: Direction, id: string): string =>
  `remote.browserEndpoints.${direction}.${id}`

/** Each linked host's last browser endpoints, kept so the box browser's proxy fences them (work/browser/box/originProxy.ts). */
export class PeerBrowserEndpoints {
  private readonly saved = new Map<string, BrowserEndpoints | undefined>()

  constructor(private readonly store: Pick<Store, 'getSetting' | 'setSetting'>) {}

  receive(direction: Direction, id: string, endpoints: BrowserEndpoints): void {
    const key = setting(direction, id)
    const value = JSON.stringify(endpoints)
    if (value !== JSON.stringify(this.read(key))) {
      this.store.setSetting(key, value)
      this.saved.set(key, endpoints)
    }
  }

  snapshot(outbound: readonly string[], inbound: readonly string[]): { linkedEndpoints: BrowserEndpoints[] } {
    const keys = new Set(outbound.map((id) => setting('outbound', id)))
    for (const id of inbound) {
      // Only the link we dialed and whose hello we checked can answer for a saved host.
      if (!outbound.includes(id)) keys.add(setting('inbound', id))
    }
    const linkedEndpoints: BrowserEndpoints[] = []
    for (const key of keys) {
      const endpoints = this.read(key)
      if (endpoints) linkedEndpoints.push(endpoints)
    }
    return { linkedEndpoints }
  }

  private read(key: string): BrowserEndpoints | undefined {
    if (!this.saved.has(key)) {
      const raw = this.store.getSetting(key)
      let endpoints: BrowserEndpoints | undefined
      if (raw) {
        try {
          const parsed = BrowserEndpointsSchema.safeParse(JSON.parse(raw))
          if (parsed.success) endpoints = parsed.data
        } catch {
          // A bad stored row is an unknown peer, just as a missing row is.
        }
      }
      this.saved.set(key, endpoints)
    }
    return this.saved.get(key)
  }
}
