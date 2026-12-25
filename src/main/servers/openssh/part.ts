import type { ServicePart } from '../parts'

/** No call is its own: the engine asks it for a sign-in (engine/connections.ts), and the host reads the config (server/servers/sshConfig.ts). */
export const opensshPart: ServicePart = { id: 'openssh', methods: [], handlers: {} }
