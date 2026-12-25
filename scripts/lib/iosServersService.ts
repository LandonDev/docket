/** The Servers service of scripts/ios-servers-host.ts: the real engine over its test servers, behind a socket. */
import { openDoor } from '../../src/main/servers/door'
import { serve, type Ask, type Row } from './iosServersWire'
import { engineRig, HIM, thread } from './serversEngineRig'

async function main(socket: string, rows: Row[]): Promise<void> {
  const rig = engineRig()
  const ids: Record<string, string> = {}
  const groups: Record<string, string> = {}
  for (const s of rows) {
    if (s.group) groups[s.group] ??= (await rig.call('servers.group.save', { name: s.group })).id
    ids[s.name] = (await rig.add(s.name, s, { ...(s.group ? { groupId: groups[s.group] } : {}), ...(s.openssh ? { auth: { by: 'openssh', configHost: null } } : {}) })).id
    if (s.access) await rig.call('servers.access.set', { of: { at: 'server', id: ids[s.name] }, access: s.access })
  }
  await openDoor(rig.engine, socket)
  /** The question a security key brings, put as the engine puts it: no key is plugged in here, so nobody but he ends it. */
  const touch = async (serverId: string): Promise<null> => {
    void rig.engine['connections']['askHim'](serverId)({ kind: 'touch', what: 'id_ed25519_sk' })
    return null
  }
  serve(async (m: Extract<Ask, { call: unknown }> | Extract<Ask, { touch: unknown }>) => 'touch' in m ? touch(m.touch.serverId) : rig.ask(m.call.method as never, m.call.params as never, m.call.thread ? thread(m.call.thread) : HIM), () => rig.stop())
  process.send!({ ready: { ids } })
}
void main(process.argv[2], JSON.parse(process.argv[3]))
