import type { ServicePart } from '../parts'

/** The keys' and the secrets' (docs/agents/servers.md "2. Keys"). */
export const keysPart: ServicePart = {
  id: 'keys',
  methods: [
    'servers.secret.set',
    'servers.keys.make',
    'servers.keys.import',
    'servers.keys.rename',
    'servers.keys.install',
    'servers.keys.replace',
    'servers.keys.remove'
  ],
  handlers: {}
}
