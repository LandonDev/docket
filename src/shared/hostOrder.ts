/**
 * Which Mac `mac` names (docs/agents/several-computers.md): the thread's own
 * Mac when it has one, else the default Mac, never a PC. Pure; the callers
 * read which hosts are Macs (the `build` each registered with), which are
 * online and which is the giver's.
 */

/**
 * Whether a host that registered here is a Mac, by its build's platform. One
 * that never said is taken for a Mac: only Macs registered before builds were
 * sent, and a PC's build always says win32.
 */
export function registeredAsMac(platform: string | null | undefined): boolean {
  return !platform || platform === 'darwin'
}

/**
 * The default Mac among the Macs online: the first of his order that is
 * online (the order is empty until he sets one), else the giver's Mac, else
 * the Mac whose id sorts first. Null when no Mac is online.
 */
export function defaultMac(order: readonly string[], macsOnline: readonly string[], giverMac: string | null): string | null {
  const online = new Set(macsOnline)
  const ordered = order.find((id) => online.has(id))
  if (ordered) return ordered
  if (giverMac && online.has(giverMac)) return giverMac
  return [...online].sort()[0] ?? null
}
