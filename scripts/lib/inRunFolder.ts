/**
 * Runs a command with a temp folder of its own, removed at its end (testRunFolder.ts):
 *
 *   bun scripts/lib/inRunFolder.ts <command> [args…]
 *
 * Cargo starts every test binary of native/tc-computer-win through it (its .cargo/config.toml, scripts/in-run-folder.sh).
 */
import { spawn } from 'node:child_process'
import { constants } from 'node:os'
import { moveIntoRunFolder } from './testRunFolder'

const [command, ...args] = process.argv.slice(2)
if (!command) throw new Error('usage: inRunFolder.ts <command> [args…]')
moveIntoRunFolder()
const child = spawn(command, args, { stdio: 'inherit' })
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => child.kill(signal))
child.on('error', (e) => {
  console.error(String(e))
  process.exit(127)
})
child.on('exit', (code, signal) => process.exit(code ?? 128 + constants.signals[signal!]))
