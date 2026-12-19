/**
 * Import this first in a proof that launches an isolated copy and presses on it as its owner:
 *
 *   import './lib/asOwner'
 *
 * It makes the run's owner key before any other module reads the environment, so every copy launched with this
 * process's environment takes it (`TEMP_CODE_OWNER_KEY`), and every contract socket the proof opens on this
 * machine with the global `WebSocket` says it (scripts/lib/ownerKey.ts). A launch with an environment built by
 * hand adds `...ownerEnv()`; a socket of the `ws` package takes `asOwner(ws)`.
 */
import { ownerSockets } from './ownerKey'

ownerSockets()
