import type { ServicePart } from '../parts'

/** The files engine's: SFTP and transfers (docs/agents/servers.md "5. Files engine"). */
export const filesPart: ServicePart = {
  id: 'files',
  methods: [
    'servers.files.list',
    'servers.files.read',
    'servers.files.write',
    'servers.files.change',
    'servers.transfers.start',
    'servers.transfers.act'
  ],
  handlers: {}
}
