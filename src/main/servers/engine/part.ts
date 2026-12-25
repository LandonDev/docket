import type { ServicePart } from '../parts'
import { listHandlers } from './lists'

/** The service engine's: the list, the connections, commands, waits and the record (docs/agents/servers.md "1. Service engine"). */
export const enginePart: ServicePart = {
  id: 'engine',
  methods: [
    'servers.state',
    'servers.save',
    'servers.remove',
    'servers.group.save',
    'servers.group.remove',
    'servers.test',
    'servers.disconnect',
    'servers.access.set',
    'servers.jobs.set',
    'servers.hostKey.accept',
    'servers.signIn.answer',
    'servers.secret.ask',
    'servers.run',
    'servers.run.each',
    'servers.run.output',
    'servers.run.stop',
    'servers.waits.decide',
    'servers.pass.end',
    'servers.record'
  ],
  handlers: listHandlers
}
