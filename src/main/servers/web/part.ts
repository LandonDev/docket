import type { ServicePart } from '../parts'

/** Web apps through a server (docs/agents/servers.md "12. Web apps through a server"). */
export const webPart: ServicePart = {
  id: 'web',
  methods: [
    'servers.web.open',
    'servers.web.close'
  ],
  handlers: {}
}
