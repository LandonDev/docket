import type { ServicePart } from '../parts'

/** The terminal stream's: shells, their kept screens, viewers and who drives (docs/agents/servers.md "4. Terminal stream"). */
export const terminalsPart: ServicePart = {
  id: 'terminals',
  methods: [
    'servers.terminal.open',
    'servers.terminal.attach',
    'servers.terminal.drive',
    'servers.terminal.rename',
    'servers.terminal.text',
    'servers.terminal.type',
    'servers.terminal.close'
  ],
  handlers: {}
}
