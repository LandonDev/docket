import type { ServersState } from '@shared/contract-servers'
import type { DoctorGetResult } from '@shared/contract'

/** doctor.get's line on the Servers service (docs/agents/servers.md): whether it runs, which build, how many servers it is connected to. */
export function serversDoctor(state: Pick<ServersState, 'service' | 'live'>): NonNullable<DoctorGetResult['servers']> {
  const { service } = state
  const connections = state.live.filter((l) => l.state === 'ready').length
  const words =
    service.state === 'ready'
      ? `Servers ${service.build ?? ''} runs, connected to ${connections} server${connections === 1 ? '' : 's'}.${service.updateWaits ? ' A newer one waits.' : ''}`.replace('  ', ' ')
      : (service.why ?? { starting: 'Servers is starting.', absent: 'Servers is not set up on this computer.', away: 'Servers is not answering.', old: 'Servers is running an older version.' }[service.state])
  return { state: service.state, build: service.build, updateWaits: service.updateWaits, since: service.startedAt, connections, words }
}
