import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { SERVICE_AGAIN_ENV, SERVICE_AGAIN_EXIT, SERVICE_DIR_ENV, SERVICE_SOCKET_ENV } from '@shared/servers/service'
import { guardProcess, runService } from './servers/engine/run'
import { boxProtection, safeStorageProtection, windowsKeyKept, type SafeStorageLike } from './servers/keys/secretStore'

/**
 * Entry of the Servers service (docs/agents/servers.md "The process"), built whole into
 * out/main/serversServiceProcess.js (scripts/lib/serversServiceBuild.ts). On the box systemd runs it with Node as a user
 * of its own (scripts/box/86-docket-servers.sh); on a Mac and a PC it is Docket's own program with `--docket-servers`
 * (boot.ts), which waits for Electron's ready before it requires this. It starts at once.
 */
process.umask(0o077)

const dir = process.env[SERVICE_DIR_ENV]
const socket = process.env[SERVICE_SOCKET_ENV]
/** The unit says it is kept: it stays with nobody connected, its group may open the socket, and its folder guards the keys. */
const kept = process.env.DOCKET_SERVERS_KEPT === '1'

interface ElectronHere {
  app: { getVersion(): string; getPath(name: 'userData'): string }
  safeStorage: SafeStorageLike
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const electron = process.versions.electron && !process.env.ELECTRON_RUN_AS_NODE ? (require('electron') as ElectronHere) : null
/** On the box the release's number stands in a file beside this one, so that this one is the same file while its code is. */
const version = (): string => {
  const beside = join(dirname(__filename), 'version')
  return electron?.app.getVersion() ?? (existsSync(beside) ? readFileSync(beside, 'utf8').trim().slice(0, 100) : 'unknown')
}

if (!dir || !socket) {
  console.error(`the Servers service needs ${SERVICE_DIR_ENV} and ${SERVICE_SOCKET_ENV}`)
  process.exit(2)
}
/** The unit's journal takes it on the box, `service.log` in its folder elsewhere (server/servers/launch.ts). */
const log = (line: string): void => console.log(kept ? line : `${new Date().toISOString()} ${line}`)
// a journal or a log that went away ends no session
for (const out of [process.stdout, process.stderr]) out.on('error', () => {})
/** Looked at until it is there, and never again: Windows' key does not leave the disk while this runs. */
let onDisk = !electron || process.platform !== 'win32'
const sealed = (): boolean => (onDisk ||= windowsKeyKept(electron!.app.getPath('userData')))
const serve = (): void => {
  void runService({
    dir,
    socket,
    build: version(),
    file: __filename,
    stay: kept,
    ...(kept ? { mode: 0o660 } : {}),
    protection: (at) => (electron ? safeStorageProtection(electron.safeStorage, process.platform, sealed) : boxProtection(at)),
    log,
    exit: (code) => process.exit(code)
  }).then(
    (running) => guardProcess(running, log, (code) => process.exit(code)),
    (err: Error) => {
      // another service in this folder is the usual reason: the first one stays, and whoever started this finds it
      console.error(err.message)
      process.exit(3)
    }
  )
}

if (!sealed() && process.env[SERVICE_AGAIN_ENV] !== '1') {
  // Ending is what writes it down: whoever started this starts it again. Not in this turn, though: a program that
  // ends before its loop has gone round once writes nothing (seen on Windows 11).
  log("made Windows' key, and starts again with it on the disk")
  setImmediate(() => process.exit(SERVICE_AGAIN_EXIT))
} else serve()
