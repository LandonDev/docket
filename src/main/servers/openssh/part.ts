import type { ServicePart } from '../parts'

/** The import; the OpenSSH connection the engine asks for lives beside it (docs/agents/servers.md "13. OpenSSH fallback and import"). */
export const opensshPart: ServicePart = {
  id: 'openssh',
  methods: [
    'servers.import.read',
    'servers.import.take'
  ],
  handlers: {}
}
