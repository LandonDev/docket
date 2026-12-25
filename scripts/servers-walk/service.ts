/**
 * The Servers service as scripts/e2e-servers.ts runs it: the shipped one (src/main/servers/engine/run.ts) in a process
 * the run holds, as systemd holds the box's, with one difference. A Linux window has no Keychain, so the shipped entry
 * keeps no key there; this one keeps them as the box does, in a folder of the run's own.
 *
 *   node service.cjs <folder> <socket> <the built service file>
 */
import { userInfo } from 'node:os'
import { guardProcess, runService } from '../../src/main/servers/engine/run'
import { boxProtection } from '../../src/main/servers/keys/secretStore'

process.umask(0o077)
const [dir, socket, file] = process.argv.slice(2)
const log = (line: string): void => console.log(`${new Date().toISOString()} ${line}`)
void runService({ dir, socket, file, build: 'walk', stay: false, protection: (at) => boxProtection(at, userInfo().username), log, exit: (code) => process.exit(code) }).then(
  (running) => guardProcess(running, log, (code) => process.exit(code)),
  (err: Error) => {
    console.error(err.message)
    process.exit(3)
  }
)
