import type { ServicePart } from '../parts'

/** The links between servers (docs/agents/servers.md "11. Links between servers"). */
export const pairsPart: ServicePart = {
  id: 'pairs',
  methods: [
    'servers.pairs.add',
    'servers.pairs.remove'
  ],
  handlers: {}
}
