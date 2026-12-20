import type { HostEntry } from '@shared/hostFacts'
import { registeredAsMac } from '@shared/hostOrder'
import { placeable } from '../placement'

/**
 * Where a thread's pages live (docs/agents/browser.md "A page on another computer"): this computer when it opens pages;
 * else his Mac the thread already uses (its Mac bridge, computer/chooseMac.ts's rule), else the first of his Macs
 * placement offers for screen work; else a PC by `hosts.order`; else nowhere. Each candidate must be awake and say its
 * pages open (BROWSER_PAGES_OFFER). The choice holds for the thread while that computer answers, so its pages stay
 * where they are; a computer gone quiet is placed again at the next call.
 */

export interface BrowserPlaceDeps {
  /** pages open on this computer */
  here(): boolean
  /** the Mac the thread's bridge names, if any */
  bridgeMac(rootId: string): string | null
  /** his Macs, in the order placement offers them for screen work */
  macs(): readonly string[]
  /** his PCs, in `hosts.order` */
  pcs(): readonly string[]
  /** awake now, and its pages open there */
  opens(envId: string): boolean
}

export type BrowserPlace = { at: 'here' } | { at: string } | null

export class BrowserPlacer {
  private readonly kept = new Map<string, string>()

  constructor(private readonly deps: BrowserPlaceDeps) {}

  /** The computer a root thread's pages are on: 'here', a linked computer's id, or null. */
  place(rootId: string): BrowserPlace {
    if (this.deps.here()) return { at: 'here' }
    const kept = this.kept.get(rootId)
    if (kept && this.deps.opens(kept)) return { at: kept }
    const bridged = this.deps.bridgeMac(rootId)
    const at = [...(bridged ? [bridged] : []), ...this.deps.macs(), ...this.deps.pcs()].find((id) => this.deps.opens(id))
    if (!at) {
      this.kept.delete(rootId)
      return null
    }
    this.kept.set(rootId, at)
    return { at }
  }

  /** A linked computer's id for FarBrowser, or null when the pages are here or nowhere. */
  far(rootId: string): string | null {
    const p = this.place(rootId)
    return p && p.at !== 'here' ? p.at : null
  }

  /** The thread's pages are gone (it closed its last, or it was archived): the next call places it afresh. */
  forget(rootId: string): void {
    this.kept.delete(rootId)
  }
}

/** His computers a page may go to, from the box's host table: his own ones only, Macs first, each part in his order. */
export function placeOrder(table: { hosts: readonly Pick<HostEntry, 'environmentId' | 'platform' | 'kind'>[]; order: readonly string[] }, self: string): { macs: string[]; pcs: string[] } {
  const rank = (id: string): number => {
    const at = table.order.indexOf(id)
    return at < 0 ? table.order.length : at
  }
  const mine = table.hosts.filter((h) => h.environmentId !== self && placeable(h.kind)).sort((a, b) => rank(a.environmentId) - rank(b.environmentId))
  const mac = (h: (typeof mine)[number]): boolean => registeredAsMac(h.platform === 'unknown' ? null : h.platform)
  return { macs: mine.filter(mac).map((h) => h.environmentId), pcs: mine.filter((h) => !mac(h)).map((h) => h.environmentId) }
}
