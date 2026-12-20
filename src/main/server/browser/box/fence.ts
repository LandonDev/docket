import { isIP } from 'node:net'
import { isForbiddenHostname, isPrivateAddress } from '../../remote/addressGuard'
import { address, isTempCodeOrigin, type TempCodeOrigins } from '../../remote/tempcodeOrigins'
import { lookPorts, refreshLookPorts, type LookPort } from '../../lookPorts'

/** The local-only listeners are never advertised to peers. Read them again for every connection. */
export function boxOrigins(origins: TempCodeOrigins, local: number, gateway: { port: number; scopedPorts: Record<string, number> } | undefined, tools: number | null): TempCodeOrigins {
  const ports = [local, tools, gateway?.port, ...Object.values(gateway?.scopedPorts ?? {})]
  return { ...origins, listenerPorts: [...new Set([...origins.listenerPorts, ...ports.filter((p): p is number => !!p)])] }
}

export interface PreviewGrant {
  port: LookPort
  current(): boolean
  verify(): Promise<boolean>
}

export async function previewGrant(thread: string, port?: number): Promise<PreviewGrant> {
  await refreshLookPorts({ listeners: true })
  const ours = lookPorts().filter((row) => row.sessionId === thread && (port === undefined || row.port === port))
  const selected = ours[0]
  if (ours.length !== 1 || !selected) throw new Error('Choose a live dev server of this thread by port.')
  const current = () => lookPorts().some((p) => p.sessionId === thread && p.host === selected.host && p.key === selected.key && p.port === selected.port)
  return { port: selected, current, verify: async () => { await refreshLookPorts({ listeners: true }); return current() } }
}

/** Applied to the original host and every resolved address. Only a preview's own context gets a grant. */
export function denied(host: string, port: number, origins: TempCodeOrigins, grant?: PreviewGrant): boolean {
  const authority = isIP(host) === 6 ? `[${host}]` : host
  const url = new URL(`http://${authority}:${port}`)
  if (isTempCodeOrigin(url.href, origins)) return true
  if (grant) {
    const loopback = url.hostname === '127.0.0.1' || url.hostname === '[::1]'
    return !loopback || !isIP(host) || url.hostname !== grant.port.host || port !== grant.port.port || !grant.current()
  }
  // Linux routes even a public address of this host locally, on every port.
  const target = address(url.hostname)
  if (origins.lanAddresses.some((local) => address(local) === target)) return true
  return isIP(host) ? isPrivateAddress(host) : isForbiddenHostname(host)
}
